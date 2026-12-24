import { existsSync, openAsBlob, readFileSync, writeFileSync } from 'node:fs';
import { drive as driveApi, auth } from '@googleapis/drive';
import { vnDate } from './text.js';
import { removeFile } from './media.js';

const FOLDER = 'application/vnd.google-apps.folder';
const DOC = 'application/vnd.google-apps.document';
// Quyền hẹp nhất: chỉ thấy những file do chính phần mềm này tạo.
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';

export function googleAuth(cfg, redirectUri) {
  const client = new auth.OAuth2(cfg.googleId, cfg.googleSecret, redirectUri);
  if (existsSync(cfg.googleTokenFile)) client.setCredentials(JSON.parse(readFileSync(cfg.googleTokenFile, 'utf8')));
  client.on('tokens', (t) => {
    writeFileSync(cfg.googleTokenFile, JSON.stringify({ ...client.credentials, ...t }), { mode: 0o600 });
  });
  return client;
}

export function noteToText(n) {
  return [
    n.title, '',
    `Ngày: ${vnDate(n.created_at)}`, `Nhóm: ${n.area}`, `Loại: ${n.kind}`,
    n.tags ? `Thẻ: ${n.tags.split(' ').map((t) => '#' + t).join(' ')}` : null,
    n.summary ? `Tóm tắt: ${n.summary}` : null,
    n.content ? '\nNội dung gốc:' : null, n.content || null,
  ].filter((x) => x !== null).join('\n');
}

export function createDrive({ authClient, db, folderName, rootUrl, accessToken = async () => (await authClient.getAccessToken()).token }) {
  const api = driveApi({ version: 'v3', auth: authClient, timeout: 30_000, ...(rootUrl && { rootUrl }) });

  async function folder(key, name, parent) {
    const saved = db.getSetting(key);
    if (saved) {
      try {
        const { data } = await api.files.get({ fileId: saved, fields: 'id,trashed' });
        if (!data.trashed) return saved;
      } catch (e) {
        if (Number(e.status ?? e.code) !== 404) throw e;
      }
    }
    const { data } = await api.files.create({
      requestBody: { name, mimeType: FOLDER, ...(parent && { parents: [parent] }) }, fields: 'id',
    });
    db.setSetting(key, data.id);
    return data.id;
  }

  // Tải tệp gốc theo kiểu "resumable", cách Google khuyên dùng cho tệp trên 5 MB.
  async function uploadFile(n, metadata) {
    const blob = await openAsBlob(n.file_path, { type: n.file_mime });
    const base = rootUrl ?? 'https://www.googleapis.com/';
    const start = await fetch(`${base}upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': n.file_mime, 'X-Upload-Content-Length': String(blob.size),
      },
      body: JSON.stringify({ ...metadata, mimeType: n.file_mime, description: noteToText(n) }),
      signal: AbortSignal.timeout(30_000),
    });
    const session = start.headers.get('location');
    if (!start.ok || !session) throw new Error(`Drive không nhận tệp (${start.status})`);
    const res = await fetch(session, { method: 'PUT', body: blob, signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error(`Tải tệp lên Drive bị lỗi (${res.status})`);
    return res.json();
  }

  async function upload(n) {
    // Lần trước có thể đã tải lên xong nhưng bị ngắt giữa chừng: tìm lại để không tạo trùng.
    if (n.attempts > 0) {
      const { data } = await api.files.list({
        q: `appProperties has { key='khoYId' and value='${n.id}' } and trashed = false`,
        fields: 'files(id,webViewLink)',
      });
      if (data.files?.length) return data.files[0];
    }
    db.startAttempt(n.id);
    const top = await folder('folder:root', folderName);
    const parent = await folder(`folder:${n.area}`, n.area, top);
    const day = new Date(Date.parse(n.created_at) + 7 * 3600_000).toISOString().slice(0, 10);
    const ext = n.file_ext && !n.title.toLowerCase().endsWith(n.file_ext.toLowerCase()) ? n.file_ext : '';
    const metadata = { name: `${day} ${n.title}${ext}`, parents: [parent], appProperties: { khoYId: String(n.id) } };
    if (n.file_path) return uploadFile(n, metadata);
    const { data } = await api.files.create({
      requestBody: { ...metadata, mimeType: DOC },
      media: { mimeType: 'text/plain; charset=UTF-8', body: noteToText(n) },
      fields: 'id,webViewLink',
    });
    return data;
  }

  let running = null;
  async function syncOne(n) {
    if (n.drive_state === 'trash') {
      try {
        await api.files.update({ fileId: n.drive_id, requestBody: { trashed: true } });
      } catch (e) {
        if (Number(e.status ?? e.code) !== 404) throw e;
      }
      db.trashed(n.id);
    } else {
      const f = await upload(n);
      db.uploaded(f.id, f.webViewLink ?? '', n.id);
      // Bản gốc đã nằm trên Drive, không cần giữ thêm trên máy.
      await removeFile(n.file_path);
      db.forgetFile(n.id);
    }
  }
  // Một ghi chú lỗi không được chặn các ghi chú khác.
  async function syncAll() {
    let failed;
    for (const { id } of db.toSync()) {
      const n = db.note(id); // đọc lại vì ghi chú có thể vừa bị xóa
      if (!['pending', 'trash'].includes(n.drive_state)) continue;
      try { await syncOne(n); } catch (e) { failed ??= e; }
    }
    if (failed) throw failed;
  }
  return {
    // Mỗi lúc chỉ một lượt đồng bộ; lượt gọi sau chạy tiếp để không bỏ sót ghi chú mới.
    sync() {
      const next = (running ?? Promise.resolve()).catch(() => {}).then(syncAll);
      running = next;
      return next;
    },
    check: async () => (await api.about.get({ fields: 'user(displayName)' })).data,
  };
}

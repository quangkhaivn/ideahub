import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { drive as driveApi, auth } from '@googleapis/drive';
import { vnDate } from './text.js';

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
    '', 'Nội dung gốc:', n.content,
  ].filter((x) => x !== null).join('\n');
}

export function createDrive({ authClient, db, folderName, rootUrl }) {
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
    const { data } = await api.files.create({
      requestBody: {
        name: `${day} ${n.title}`, mimeType: DOC, parents: [parent], appProperties: { khoYId: String(n.id) },
      },
      media: { mimeType: 'text/plain; charset=UTF-8', body: noteToText(n) },
      fields: 'id,webViewLink',
    });
    return data;
  }

  let running = null;
  async function syncAll() {
    for (const n of db.toSync()) {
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
      }
    }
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

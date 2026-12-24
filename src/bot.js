import { fold, vnDate } from './text.js';
import { MEDIA_TYPES, cleanMime, extension, mediaLabel, mediaTitle, removeFile } from './media.js';

const MIN = '0000';
const MAX = '9999';

export const HELP = `*Kho Ý*
Nhắn bất cứ điều gì để lưu lại, kể cả ảnh, giọng nói, video và tệp.
Nên thêm chú thích cho ảnh và tệp để dễ tìm lại.

*tìm:* khách cũ (hoặc *?* khách cũ): tìm lại ghi chú
*gần đây*: 10 ghi chú mới nhất
*xóa*: bỏ ghi chú vừa lưu
*lưu:* nội dung: luôn lưu, không coi là câu hỏi

Thêm #congviec hoặc #cuocsong để chọn nhóm. Các #thẻ khác được giữ làm từ khóa.
Đừng gửi mật khẩu hay thông tin mật.`;

// Xếp loại không cần AI: theo từ mở đầu và hashtag.
export function simpleRead(text) {
  const f = fold(text);
  const tags = [...text.matchAll(/#([\p{L}\p{N}_-]+)/gu)].map((m) => m[1].toLowerCase());
  const areaTags = { congviec: 'Công việc', cuocsong: 'Cuộc sống' };
  const chosen = tags.map((t) => areaTags[fold(t)]).find(Boolean);
  const kind = /^y tuong\b/.test(f) ? 'Ý tưởng'
    : /^kien thuc\b/.test(f) ? 'Kiến thức'
    : /^(viec|can lam|nho)\b/.test(f) ? 'Việc cần làm' : 'Ghi chú';
  const line = text.split('\n').find((l) => l.trim())?.trim() ?? text;
  return {
    title: line.length > 70 ? line.slice(0, 70).replace(/\s+\S*$/, '') + '…' : line,
    summary: '', area: chosen ?? 'Cuộc sống', chosenArea: chosen, kind,
    tags: tags.filter((t) => !areaTags[fold(t)]),
  };
}

function dayStart(date, addDays = 0) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return null;
  const t = Date.parse(`${date}T00:00:00+07:00`);
  return Number.isNaN(t) ? null : new Date(t + addDays * 86400_000).toISOString();
}

const line = (n) => `- ${n.title} (${vnDate(n.created_at)})${n.drive_link ? `\n  ${n.drive_link}` : ''}`;

export function createBot({ db, drive, ai, download, log = console.error }) {
  async function trySync() {
    try { await drive.sync(); return true; } catch (e) { log('Chưa đồng bộ được Drive:', e.message); return false; }
  }

  async function save(msg, text, read, file) {
    const basic = simpleRead(text);
    if (file && !text) basic.title = mediaTitle(msg);
    const info = read
      ? {
        title: read.title.trim() || basic.title, summary: read.summary, kind: read.kind,
        area: basic.chosenArea ?? read.area,
        tags: [...new Set([...basic.tags, ...read.tags.map((t) => t.replace(/^#/, '').trim().replace(/\s+/g, '-')).filter(Boolean)])],
      }
      : basic;
    const saved = db.addNote({ sourceId: msg.id, createdAt: msg.at, content: text, ...info, file });
    await trySync();
    const n = db.note(saved.id);
    const where = n.drive_link || 'Đã giữ trên máy. Sẽ tự đưa lên Drive khi kết nối lại.';
    const tags = n.tags ? '\n' + n.tags.split(' ').map((t) => '#' + t).join(' ') : '';
    return `Đã lưu${file ? ' ' + mediaLabel(msg).toLowerCase() : ''}: *${n.title}*\n${n.area} · ${n.kind}${tags}\n${where}`;
  }

  async function find(question, read) {
    const from = dayStart(read?.from_date) ?? MIN;
    const to = dayStart(read?.to_date, 1) ?? MAX;
    const hits = db.search(`${question} ${read?.keywords ?? ''}`, from, to, 20);
    if (ai) {
      // Thêm ghi chú mới để không bỏ sót khi người dùng hỏi bằng từ khác với lúc ghi.
      const pool = new Map(hits.map((n) => [n.id, n]));
      for (const n of db.recent(from, to, 30)) if (pool.size < 30) pool.set(n.id, n);
      const notes = [...pool.values()];
      if (!notes.length) return 'Chưa có ghi chú nào phù hợp.';
      try {
        const r = await ai.answer(question, notes);
        const used = r.source_ids.map((id) => pool.get(id)).filter(Boolean);
        return r.answer + (used.length ? `\n\nNguồn:\n${used.map(line).join('\n')}` : '');
      } catch (e) { log('AI chưa trả lời được:', e.message); }
    }
    if (!hits.length) return 'Chưa tìm thấy ghi chú nào phù hợp.';
    return `Tìm thấy:\n${hits.slice(0, 10).map(line).join('\n')}`;
  }

  async function saveMedia(msg) {
    const text = msg.text.normalize('NFC').trim();
    let file;
    try {
      file = { path: await download(msg), mime: cleanMime(msg.media.mime), ext: extension(msg.media) };
    } catch (e) {
      log('Không tải được tệp từ WhatsApp:', e.message);
      return `Chưa lưu được ${mediaLabel(msg).toLowerCase()} này vì không tải về được. Bạn gửi lại giúp nhé.`;
    }
    let read = null;
    if (ai && text) {
      try { read = await ai.read(text, msg.at); } catch (e) { log('AI chưa xếp loại được:', e.message); }
    }
    return save(msg, text, read?.intent === 'luu' ? read : null, file);
  }

  return async function handle(msg) {
    if (msg.type === 'reaction') return null;
    if (MEDIA_TYPES.includes(msg.type) && msg.media) return saveMedia(msg);
    if (msg.type !== 'text') return 'Loại tin này chưa được lưu. Bạn có thể gửi chữ, ảnh, giọng nói, video hoặc tệp.';
    const text = msg.text.normalize('NFC').trim();
    if (!text) return null;
    const cmd = fold(text).replace(/[.!]+$/, '');

    if (['tro giup', 'help', 'menu', '?'].includes(cmd)) return HELP;
    if (cmd === 'gan day') {
      const notes = db.recent(MIN, MAX, 10);
      return notes.length ? `Gần đây:\n${notes.map(line).join('\n')}` : 'Chưa có ghi chú nào.';
    }
    if (['xoa', 'hoan tac'].includes(cmd)) {
      const [last] = db.recent(MIN, MAX, 1);
      if (!last) return 'Không có ghi chú nào để xóa.';
      db.deleteNote(last.id);
      await trySync();
      const state = db.note(last.id).drive_state;
      if (state === 'trashed' && last.file_path) await removeFile(last.file_path);
      const ok = state === 'trashed';
      return `Đã xóa: *${last.title}*\n${ok ? 'File trên Drive đã vào Thùng rác.' : 'File trên Drive sẽ được bỏ vào Thùng rác khi kết nối lại.'}`;
    }

    const forced = text.match(/^l[ưu]u\s*:\s*([\s\S]+)/iu);
    const query = text.match(/^(?:\?|t[ìi]m\s*:)\s*([\s\S]+)/iu);
    let read = null;
    if (ai) {
      try { read = await ai.read(forced?.[1] ?? query?.[1] ?? text, msg.at); } catch (e) { log('AI chưa xếp loại được:', e.message); }
    }
    if (forced) return save(msg, forced[1].trim(), read?.intent === 'luu' ? read : null);
    if (query) return find(query[1].trim(), read);
    if (read?.intent === 'hoi') return find(text, read);
    return save(msg, text, read);
  };
}

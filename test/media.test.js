import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { createBot } from '../src/bot.js';
import { createDrive } from '../src/drive.js';
import { createWhatsApp, readMessages } from '../src/whatsapp.js';

const quiet = () => {};
const tmp = (t) => { const d = mkdtempSync(path.join(tmpdir(), 'khoy-')); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };
const bytes = Buffer.from([0, 255, 1, 2, 250, 10, 13, 0, 7]);

// Tạo tin theo đúng cấu trúc webhook của WhatsApp.
let seq = 0;
const incoming = (type, media) => readMessages({ entry: [{ changes: [{ field: 'messages', value: {
  metadata: { phone_number_id: 'P' },
  messages: [{ id: `../w${++seq}`, from: '84912345678', timestamp: '1766200000', type, [type]: media }],
} }] }] }, 'P')[0];

async function fakeDrive(t) {
  const state = { files: [], fail: false, sessions: 0 };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c)).on('end', () => {
      const body = Buffer.concat(chunks);
      const json = (o, code = 200, h = {}) => res.writeHead(code, { 'Content-Type': 'application/json', ...h }).end(JSON.stringify(o));
      if (req.method === 'POST' && req.url.includes('uploadType=resumable')) {
        if (state.fail) return json({}, 503);
        state.pending = { meta: JSON.parse(body), auth: req.headers.authorization };
        state.sessions++;
        return json({}, 200, { Location: `http://127.0.0.1:${server.address().port}/session` });
      }
      if (req.method === 'PUT') {
        state.files.push({ ...state.pending, body, type: req.headers['content-type'] });
        return json({ id: 'file' + state.files.length, webViewLink: 'https://drive/file' + state.files.length });
      }
      if (req.method === 'PATCH') { state.trashed = req.url; return json({}); }
      if (req.method === 'GET' && req.url.startsWith('/drive/v3/files?')) return json({ files: [] });
      json({ id: 'folder', trashed: false, webViewLink: 'https://docs/x' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return { state, rootUrl: `http://127.0.0.1:${server.address().port}/` };
}

async function setup(t, { failDownloads = 0, ai = null } = {}) {
  const dir = tmp(t);
  const calls = [];
  const wa = createWhatsApp({ waVersion: 'v25.0', waPhoneId: 'P', waToken: 'TK', mediaDir: dir }, async (url, o) => {
    calls.push({ url, auth: o.headers.Authorization });
    if (url.startsWith('https://graph.')) return Response.json({ url: 'https://tai.example/x', file_size: bytes.length });
    return failDownloads-- > 0 ? new Response('', { status: 404 }) : new Response(bytes);
  }, 1);
  const db = openDb(':memory:');
  t.after(() => db.close());
  const { state, rootUrl } = await fakeDrive(t);
  const drive = createDrive({ db, folderName: 'Kho Ý', rootUrl, accessToken: async () => 'G' });
  return { dir, calls, db, state, drive, handle: createBot({ db, drive, ai, download: wa.download, log: quiet }) };
}

test('ảnh có chú thích: tải về, lên Drive nguyên vẹn, tìm được, dọn máy', async (t) => {
  const { dir, calls, state, handle } = await setup(t);
  const r = await handle(incoming('image', { id: 'M1', mime_type: 'image/jpeg', caption: 'Ý tưởng: bảng hiệu mới #congviec' }));
  assert.match(r, /Đã lưu ảnh: \*Ý tưởng: bảng hiệu mới #congviec\*\nCông việc · Ý tưởng\nhttps:\/\/drive\/file1/);
  assert.equal(calls[0].url, 'https://graph.facebook.com/v25.0/M1');
  assert.ok(calls.every((c) => c.auth === 'Bearer TK'));
  const f = state.files[0];
  assert.deepEqual(f.body, bytes);
  assert.equal(f.type, 'image/jpeg');
  assert.equal(f.auth, 'Bearer G');
  assert.match(f.meta.name, /^2025-12-20 .*\.jpg$/);
  assert.match(f.meta.description, /bảng hiệu mới/);
  assert.deepEqual(readdirSync(dir), []);
  assert.match(await handle({ id: 'q', type: 'text', text: '? bang hieu', at: new Date().toISOString() }), /bảng hiệu/);
});

test('giọng nói và tệp: đặt tên đúng', async (t) => {
  const { state, handle } = await setup(t);
  assert.match(await handle(incoming('audio', { id: 'A', mime_type: 'audio/ogg; codecs=opus', voice: true })), /Đã lưu giọng nói: \*Giọng nói 20\/12\/2025 10:06\*/);
  assert.match(state.files[0].meta.name, /\.ogg$/);
  assert.equal(state.files[0].meta.mimeType, 'audio/ogg');
  assert.match(await handle(incoming('document', { id: 'D', mime_type: 'application/pdf', filename: '../../bao gia.pdf' })), /Đã lưu tệp/);
  assert.match(state.files[1].meta.name, /bao gia\.pdf$/);
  assert.doesNotMatch(state.files[1].meta.name, /[\\/]|\.pdf\.pdf/);
  assert.match(await handle({ id: 'q', type: 'text', text: '? bao gia', at: new Date().toISOString() }), /bao gia\.pdf/);
});

test('tải lỗi tạm thời thì thử lại; lỗi hẳn thì báo và không lưu', async (t) => {
  const a = await setup(t, { failDownloads: 2 });
  assert.match(await a.handle(incoming('image', { id: 'M', mime_type: 'image/png' })), /Đã lưu ảnh/);
  const b = await setup(t, { failDownloads: 99 });
  assert.match(await b.handle(incoming('image', { id: 'M', mime_type: 'image/png' })), /Chưa lưu được ảnh/);
  assert.equal(b.db.recent('0', '9', 9).length, 0);
  assert.deepEqual(readdirSync(b.dir), []);
});

test('Drive lỗi: giữ tệp trên máy, lên sau, xóa vào Thùng rác', async (t) => {
  const { dir, db, state, drive, handle } = await setup(t);
  state.fail = true;
  assert.match(await handle(incoming('video', { id: 'V', mime_type: 'video/mp4', caption: 'xoa' })), /Đã giữ trên máy/);
  assert.deepEqual(readFileSync(path.join(dir, readdirSync(dir)[0])), bytes);
  state.fail = false;
  await drive.sync();
  assert.equal(state.files.length, 1);
  assert.deepEqual(readdirSync(dir), []);
  assert.match(await handle({ id: 'x', type: 'text', text: 'xóa', at: new Date().toISOString() }), /Thùng rác/);
  assert.match(state.trashed, /files\/file1/);
  assert.equal(db.recent('0', '9', 9).length, 0);
});

test('một tệp hỏng không chặn ghi chú khác', async (t) => {
  const { db, drive, state, handle } = await setup(t);
  state.fail = true;
  await handle(incoming('image', { id: 'M', mime_type: 'image/png' }));
  rmSync(db.note(1).file_path);
  state.fail = false;
  assert.match(await handle({ id: 'n', type: 'text', text: 'ghi chú chữ', at: new Date().toISOString() }), /https:\/\/docs/);
  assert.equal(db.note(2).drive_state, 'synced');
  await assert.rejects(drive.sync());
});

test('AI hỏng hoặc coi chú thích là câu hỏi thì ảnh vẫn được lưu', async (t) => {
  for (const read of [async () => { throw new Error('x'); }, async () => ({ intent: 'hoi' })]) {
    const { handle } = await setup(t, { ai: { read } });
    assert.match(await handle(incoming('image', { id: 'M', mime_type: 'image/png', caption: 'mẫu này thế nào?' })), /Đã lưu ảnh: \*mẫu này thế nào/);
  }
});

test('thả cảm xúc thì im lặng, vị trí thì báo chưa hỗ trợ', async (t) => {
  const { handle } = await setup(t);
  assert.equal(await handle(incoming('reaction', { emoji: 'x' })), null);
  assert.match(await handle(incoming('location', {})), /chưa được lưu/);
});

test('nâng cấp cơ sở dữ liệu của bản đầu, giữ nguyên ghi chú', (t) => {
  const file = path.join(tmp(t), 'cu.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE notes (id INTEGER PRIMARY KEY, source_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL,
    content TEXT NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, area TEXT NOT NULL, kind TEXT NOT NULL, tags TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0, drive_id TEXT, drive_link TEXT, drive_state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0);
    INSERT INTO notes (source_id, created_at, content, title, summary, area, kind, tags) VALUES ('a','2026','c','cũ','','x','y','')`);
  old.close();
  for (let i = 0; i < 2; i++) {
    const db = openDb(file);
    assert.equal(db.note(1).title, 'cũ');
    assert.equal(db.note(1).file_path, null);
    db.close();
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';
import { openDb } from '../src/db.js';
import { createBot } from '../src/bot.js';
import { createApp } from '../src/app.js';
import { createWhatsApp } from '../src/whatsapp.js';
import { createDrive } from '../src/drive.js';
import { createAi } from '../src/ai.js';
import { fold, splitMessage } from '../src/text.js';

const quiet = () => {};
const at = '2026-12-20T03:00:00.000Z';
let seq = 0;
const msg = (text, extra = {}) => ({ id: `m${++seq}`, from: '84912345678', type: 'text', text, at, ...extra });
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const okDrive = (db) => ({ sync: async () => { for (const n of db.toSync()) n.drive_state === 'trash' ? db.trashed(n.id) : db.uploaded('f' + n.id, 'https://drive/' + n.id, n.id); } });

function setup({ ai = null, drive } = {}) {
  const db = openDb(':memory:');
  return { db, handle: createBot({ db, drive: drive ?? okDrive(db), ai, log: quiet }) };
}

test('bỏ dấu và chia tin dài', () => {
  assert.equal(fold('Đặng Khách CŨ'), 'dang khach cu');
  const parts = splitMessage('một hai ba '.repeat(900));
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4000));
  assert.ok(splitMessage('x'.repeat(9000)).every((p) => p.length <= 4000));
});

test('không AI: lưu, xếp nhóm, tìm không dấu, xóa', async () => {
  const { db, handle } = setup();
  const r = await handle(msg('Ý tưởng: tặng gói vệ sinh máy cho khách cũ #congviec #khuyenmai'));
  assert.match(r, /Công việc · Ý tưởng/);
  assert.match(r, /#khuyenmai/);
  assert.match(r, /https:\/\/drive\/1/);
  assert.match(await handle(msg('? khach cu')), /vệ sinh máy/);
  assert.match(await handle(msg('tìm: khách cũ')), /vệ sinh máy/);
  assert.match(await handle(msg('? "ngoặc* OR (')), /Chưa tìm thấy/);
  assert.match(await handle(msg('Tìm hiểu về marketing')), /Đã lưu/);
  assert.match(await handle(msg('gần đây')), /marketing/);
  assert.match(await handle(msg('Xóa')), /Tìm hiểu/);
  assert.equal(db.note(2).drive_state, 'trashed');
  assert.match(await handle(msg('? marketing')), /Chưa tìm thấy/);
});

test('Drive lỗi: không mất ghi chú, tự lên sau', async () => {
  let down = true;
  const db = openDb(':memory:');
  const good = okDrive(db);
  const handle = createBot({ db, ai: null, log: quiet, drive: { sync: async () => { if (down) throw new Error('mất mạng'); return good.sync(); } } });
  assert.match(await handle(msg('ghi chú khi mất mạng')), /Đã giữ trên máy/);
  assert.equal(db.toSync().length, 1);
  down = false;
  await handle(msg('tin tiếp theo'));
  assert.equal(db.toSync().length, 0);
});

test('AI: xếp loại, hỏi lại, và hỏng thì vẫn lưu', async () => {
  const base = { title: 'Gói vệ sinh', summary: 'Tặng khách', area: 'Công việc', kind: 'Ý tưởng', tags: ['khách cũ'], keywords: '', from_date: '', to_date: '' };
  let seen;
  const ai = {
    read: async (t) => {
      if (t.includes('hỏng')) throw new Error('x');
      return t.includes('gì') ? { ...base, intent: 'hoi', keywords: 'vệ sinh', from_date: '2026-12-20', to_date: '2026-12-20' } : { ...base, intent: 'luu' };
    },
    answer: async (q, notes) => { seen = notes; return { answer: 'Có một ý tưởng.', source_ids: [1, 999] }; },
  };
  const { db, handle } = setup({ ai });
  assert.match(await handle(msg('tặng vệ sinh máy')), /\*Gói vệ sinh\*\nCông việc · Ý tưởng\n#khách-cũ/);
  await handle(msg('tin ngày khác', { at: '2026-12-22T03:00:00.000Z' }));
  const r = await handle(msg('Tôi có ý tưởng gì về khách?'));
  assert.match(r, /Có một ý tưởng[\s\S]*Nguồn:\n- Gói vệ sinh/);
  assert.deepEqual(seen.map((n) => n.id), [1]);
  assert.match(await handle(msg('AI hỏng nhưng cứ lưu')), /Đã lưu: \*AI hỏng/);
  assert.match(await handle(msg('lưu: nên làm gì tiếp?')), /Đã lưu/);
  assert.equal(db.recent('0', '9', 99).length, 4);
});

test('yêu cầu gửi AI đúng dạng, từ chối kết quả lỗi', async () => {
  let req, reason = 'end_turn';
  const out = { intent: 'luu', title: 'a', summary: '', area: 'Công việc', kind: 'Ý tưởng', tags: [], keywords: '', from_date: '', to_date: '' };
  const client = { beta: { messages: { create: async (r) => { req = r; return { stop_reason: reason, content: [{ type: 'thinking' }, { type: 'text', text: JSON.stringify(out) }] }; } } } };
  const ai = createAi({ model: 'claude-opus-5-6', client });
  assert.equal((await ai.read('x', '2026-12-20T18:00:00Z')).title, 'a');
  assert.match(req.messages[0].content, /2026-12-21/);
  reason = 'refusal';
  await assert.rejects(ai.read('x', at));
});

test('webhook: xác minh, chữ ký, số lạ, chống trùng, trả lời', async () => {
  const db = openDb(':memory:');
  const cfg = { waAppSecret: 's3', waVerifyToken: 'vt', waPhoneId: 'P1', waToken: 'T', waVersion: 'v25.0', owners: ['84912345678'] };
  const sent = [];
  const whatsapp = createWhatsApp(cfg, async (url, o) => { sent.push({ url, ...JSON.parse(o.body) }); return new Response('{}'); });
  const { server, work } = createApp({ cfg, db, whatsapp, log: quiet, handle: createBot({ db, drive: okDrive(db), ai: null, log: quiet }) });
  const base = `http://127.0.0.1:${await listen(server)}/webhook`;
  const post = (m, { secret = 's3', phone = 'P1' } = {}) => {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: phone }, messages: [m] } }] }] });
    return fetch(base, { method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex') } });
  };
  const m = { id: 'w1', from: '84912345678', timestamp: '1766200000', type: 'text', text: { body: 'ý tưởng thử' } };
  try {
    const v = await fetch(`${base}?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42`);
    assert.equal(await v.text(), '42');
    assert.equal((await fetch(`${base}?hub.mode=subscribe&hub.verify_token=sai&hub.challenge=42`)).status, 403);
    assert.equal((await fetch(base, { method: 'POST', body: '{}' })).status, 401);
    assert.equal((await post(m, { secret: 'sai' })).status, 401);
    assert.equal((await post({ ...m, id: 'w2', from: '84999999999' })).status, 200);
    assert.equal((await post({ ...m, id: 'w3' }, { phone: 'P2' })).status, 200);
    assert.equal((await post(m)).status, 200);
    assert.equal((await post(m)).status, 200);
    await work();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, '84912345678');
    assert.equal(sent[0].url, 'https://graph.facebook.com/v25.0/P1/messages');
    assert.equal(db.recent('0', '9999', 9).length, 1);
    await post({ ...m, id: 'w4', type: 'image', text: undefined });
    await work();
    assert.match(sent[1].text.body, /chưa được lưu/);
  } finally { server.close(); server.closeAllConnections(); }
});

test('Drive: gọi thư viện Google thật tới máy chủ giả', async () => {
  const calls = [];
  let n = 0, existing = [];
  const fake = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; }).on('end', () => {
      calls.push({ method: req.method, url: req.url, body: b });
      const isList = req.method === 'GET' && req.url.startsWith('/drive/v3/files?');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(isList ? { files: existing } : { id: 'id' + (++n), trashed: false, webViewLink: 'https://docs/' + n }));
    });
  });
  const port = await listen(fake);
  const db = openDb(':memory:');
  const drive = createDrive({ db, folderName: 'Kho Ý', authClient: undefined, rootUrl: `http://127.0.0.1:${port}/` });
  const add = (id) => db.addNote({ sourceId: id, createdAt: at, content: 'nội dung tiếng Việt', title: 'T ' + id, summary: '', area: 'Công việc', kind: 'Ghi chú', tags: [] });
  try {
    add('a');
    await Promise.all([drive.sync(), drive.sync()]);
    const uploads = () => calls.filter((c) => c.url.startsWith('/upload/'));
    assert.equal(uploads().length, 1);
    assert.match(uploads()[0].body, /nội dung tiếng Việt/);
    assert.match(uploads()[0].body, /google-apps\.document/);
    assert.match(db.note(1).drive_link, /https:\/\/docs/);
    // Bị ngắt sau khi tải lên: tìm lại file cũ, không tạo trùng.
    const b = add('b');
    db.startAttempt(b.id);
    existing = [{ id: 'old', webViewLink: 'https://docs/old' }];
    await drive.sync();
    assert.equal(uploads().length, 1);
    assert.equal(db.note(b.id).drive_id, 'old');
    db.deleteNote(b.id);
    await drive.sync();
    const last = calls.at(-1);
    assert.equal(last.method, 'PATCH');
    assert.match(last.url, /files\/old/);
    assert.deepEqual(JSON.parse(last.body), { trashed: true });
  } finally { fake.close(); fake.closeAllConnections(); }
});

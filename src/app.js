import http from 'node:http';
import { readMessages, validSignature } from './whatsapp.js';
import { normalizePhone } from './config.js';

const MAX_BODY = 4 * 1024 * 1024;

export function createApp({ cfg, db, handle, whatsapp, log = console.error }) {
  let working = null;
  async function drain() {
    for (let row; (row = db.nextInbox());) {
      const msg = JSON.parse(row.payload);
      let reply;
      try {
        reply = await handle(msg);
      } catch (e) {
        log('Lỗi khi xử lý tin nhắn:', e.message);
        reply = 'Có lỗi nên tin nhắn này chưa được xử lý. Bạn gửi lại giúp nhé.';
      }
      try { if (reply) await whatsapp.send(msg.from, reply); } catch (e) { log('Không gửi được trả lời:', e.message); }
      db.finishInbox(row.id);
    }
  }
  function work() {
    working ??= drain().catch((e) => log('Lỗi hàng đợi:', e.message)).finally(() => { working = null; });
    return working;
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const end = (code, body = '') => res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }).end(body);
    if (url.pathname !== '/webhook') return end(url.pathname === '/' ? 200 : 404, url.pathname === '/' ? 'Kho Ý đang chạy' : '');

    if (req.method === 'GET') {
      const q = url.searchParams;
      const ok = q.get('hub.mode') === 'subscribe' && cfg.waVerifyToken && q.get('hub.verify_token') === cfg.waVerifyToken;
      return ok ? end(200, q.get('hub.challenge') ?? '') : end(403);
    }
    if (req.method !== 'POST') return end(405);

    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { end(413); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      if (!validSignature(raw, req.headers['x-hub-signature-256'], cfg.waAppSecret)) return end(401);
      try {
        for (const m of readMessages(JSON.parse(raw), cfg.waPhoneId)) {
          if (!cfg.owners.includes(normalizePhone(m.from))) { log('Bỏ qua tin từ số không nằm trong OWNER_NUMBERS'); continue; }
          db.enqueue(m.id, JSON.stringify(m));
        }
      } catch (e) {
        log('Không đọc được webhook:', e.message);
        return end(500); // Meta sẽ gửi lại
      }
      end(200);
      work();
    });
  });
  return { server, work };
}

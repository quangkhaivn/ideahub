import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { googleAuth, SCOPE } from '../src/drive.js';

const cfg = loadConfig();
if (!cfg.googleId || !cfg.googleSecret) {
  console.error('Hãy điền GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trong file .env trước.');
  process.exit(1);
}
const state = randomBytes(16).toString('hex');
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname !== '/google') return res.writeHead(404).end();
  const say = (s) => res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(s);
  const code = url.searchParams.get('code');
  if (url.searchParams.get('state') !== state || !code) {
    return say('Chưa kết nối được. Hãy quay lại cửa sổ lệnh và thử lại.');
  }
  try {
    await client.getToken(code); // sự kiện "tokens" tự ghi file
    say('Đã kết nối Google Drive. Bạn có thể đóng trang này.');
    console.log('Đã kết nối Google Drive.');
  } catch (e) {
    say('Chưa kết nối được. Xem cửa sổ lệnh để biết lỗi.');
    console.error('Lỗi:', e.message);
    process.exitCode = 1;
  }
  server.close();
  server.closeAllConnections();
});
let client;
server.listen(0, '127.0.0.1', () => {
  client = googleAuth(cfg, `http://127.0.0.1:${server.address().port}/google`);
  console.log('Mở đường dẫn sau trong trình duyệt và đồng ý:\n');
  console.log(client.generateAuthUrl({ access_type: 'offline', prompt: 'consent', scope: [SCOPE], state }) + '\n');
});

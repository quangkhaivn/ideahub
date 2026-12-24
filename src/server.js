import { existsSync } from 'node:fs';
import { loadConfig, missingConfig } from './config.js';
import { openDb } from './db.js';
import { createWhatsApp } from './whatsapp.js';
import { createDrive, googleAuth } from './drive.js';
import { createAi } from './ai.js';
import { createBot } from './bot.js';
import { createApp } from './app.js';

const cfg = loadConfig();
const missing = missingConfig(cfg);
if (missing.length) {
  console.error('Thiếu trong file .env: ' + missing.join(', '));
  process.exit(1);
}
if (!existsSync(cfg.googleTokenFile)) {
  console.error('Chưa kết nối Google Drive. Hãy chạy: npm run google');
  process.exit(1);
}

const db = openDb(cfg.dbFile);
const drive = createDrive({ authClient: googleAuth(cfg), db, folderName: cfg.folderName });
const ai = cfg.ai ? createAi({ model: cfg.aiModel }) : null;
const whatsapp = createWhatsApp(cfg);
const handle = createBot({ db, drive, ai, download: whatsapp.download });
const { server, work } = createApp({ cfg, db, handle, whatsapp });

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Cổng ${cfg.port} đang được dùng. Đổi PORT trong .env.` : e.message);
  process.exit(1);
});
server.listen(cfg.port, '127.0.0.1', () => {
  console.log(`Kho Ý đang chạy tại http://localhost:${cfg.port} (AI: ${ai ? 'bật' : 'tắt'})`);
  work();
});
const sync = () => drive.sync().catch((e) => console.error('Chưa đồng bộ được Drive:', e.message));
sync();
setInterval(sync, 5 * 60_000);

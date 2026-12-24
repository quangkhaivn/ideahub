// Kiểm tra cấu hình mà không gửi tin nhắn hay tạo file nào.
import { existsSync } from 'node:fs';
import { loadConfig, missingConfig } from '../src/config.js';
import { createDrive, googleAuth } from '../src/drive.js';

const cfg = loadConfig();
let bad = false;
const report = (ok, name, detail = '') => { bad ||= !ok; console.log(`${ok ? '[OK]  ' : '[LỖI] '}${name}${detail ? ': ' + detail : ''}`); };

const missing = missingConfig(cfg);
report(!missing.length, 'File .env', missing.length ? 'thiếu ' + missing.join(', ') : '');

if (cfg.waToken && cfg.waPhoneId) {
  try {
    const r = await fetch(`https://graph.facebook.com/${cfg.waVersion}/${cfg.waPhoneId}?fields=display_phone_number`, {
      headers: { Authorization: `Bearer ${cfg.waToken}` }, signal: AbortSignal.timeout(20_000),
    });
    const j = await r.json();
    report(r.ok, 'WhatsApp', r.ok ? `số ${j.display_phone_number}` : j.error?.message);
  } catch (e) { report(false, 'WhatsApp', e.message); }
}
if (!existsSync(cfg.googleTokenFile)) report(false, 'Google Drive', 'chưa kết nối, hãy chạy: npm run google');
else {
  try {
    const { user } = await createDrive({ authClient: googleAuth(cfg), db: null }).check();
    report(true, 'Google Drive', user?.displayName);
  } catch (e) { report(false, 'Google Drive', e.message); }
}
if (cfg.ai) {
  try {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const m = await new Anthropic().models.retrieve(cfg.aiModel);
    report(true, 'AI', m.display_name);
  } catch (e) { report(false, 'AI', e.message); }
} else console.log('[--]  AI: đang tắt');
process.exitCode = bad ? 1 : 0;

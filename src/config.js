import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function normalizePhone(value) {
  const digits = String(value).replace(/\D/g, '');
  return digits.startsWith('0') ? '84' + digits.slice(1) : digits;
}

export function loadConfig() {
  const envFile = path.join(root, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const e = process.env;
  // Biến để trống sẽ khiến SDK tưởng là có khóa, nên xóa hẳn.
  if (!e.ANTHROPIC_API_KEY) delete e.ANTHROPIC_API_KEY;
  const dataDir = path.join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  return {
    waToken: e.WHATSAPP_TOKEN,
    waPhoneId: e.WHATSAPP_PHONE_NUMBER_ID,
    waAppSecret: e.WHATSAPP_APP_SECRET,
    waVerifyToken: e.WHATSAPP_VERIFY_TOKEN,
    waVersion: e.WHATSAPP_API_VERSION || 'v25.0',
    owners: (e.OWNER_NUMBERS || '').split(',').map(normalizePhone).filter(Boolean),
    googleId: e.GOOGLE_CLIENT_ID,
    googleSecret: e.GOOGLE_CLIENT_SECRET,
    folderName: e.DRIVE_FOLDER_NAME || 'Kho Ý',
    ai: (e.AI || 'tat').trim().toLowerCase() === 'bat',
    aiModel: e.AI_MODEL || 'claude-opus-5-6',
    port: Number(e.PORT || 3000),
    mediaDir: path.join(dataDir, 'media'),
    dbFile: path.join(dataDir, 'kho-y.db'),
    googleTokenFile: path.join(dataDir, 'google-token.json'),
  };
}

export function missingConfig(c) {
  const need = {
    WHATSAPP_TOKEN: c.waToken,
    WHATSAPP_PHONE_NUMBER_ID: c.waPhoneId,
    WHATSAPP_APP_SECRET: c.waAppSecret,
    WHATSAPP_VERIFY_TOKEN: c.waVerifyToken,
    OWNER_NUMBERS: c.owners.length,
    GOOGLE_CLIENT_ID: c.googleId,
    GOOGLE_CLIENT_SECRET: c.googleSecret,
  };
  return Object.keys(need).filter((k) => !need[k]);
}

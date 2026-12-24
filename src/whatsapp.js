import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MEDIA_TYPES, extension, removeFile } from './media.js';
import { splitMessage } from './text.js';

export function validSignature(rawBody, header, appSecret) {
  if (!appSecret || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const given = Buffer.from(header.slice(7), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Lấy các tin nhắn đến; bỏ qua thông báo đã gửi/đã đọc.
export function readMessages(body, phoneId) {
  const out = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages') continue;
      if (change.value?.metadata?.phone_number_id !== phoneId) continue;
      for (const m of change.value.messages ?? []) {
        if (!m.id || !m.from) continue;
        const seconds = Number(m.timestamp);
        const file = MEDIA_TYPES.includes(m.type) ? m[m.type] : null;
        out.push({
          id: m.id, from: m.from, type: m.type, text: m.text?.body ?? file?.caption ?? '',
          at: new Date(seconds ? seconds * 1000 : Date.now()).toISOString(),
          ...(file?.id && { media: { id: file.id, mime: file.mime_type, filename: file.filename, voice: file.voice === true } }),
        });
      }
    }
  }
  return out;
}

export function createWhatsApp(cfg, fetchFn = fetch, retryDelay = 2000) {
  const url = `https://graph.facebook.com/${cfg.waVersion}/${cfg.waPhoneId}/messages`;
  const headers = { Authorization: `Bearer ${cfg.waToken}` };

  async function fetchMedia(media, file) {
    // Địa chỉ tải chỉ sống 5 phút, nên mỗi lần thử đều xin địa chỉ mới.
    const info = await fetchFn(`https://graph.facebook.com/${cfg.waVersion}/${encodeURIComponent(media.id)}`, {
      headers, signal: AbortSignal.timeout(20_000),
    });
    if (!info.ok) throw new Error(`WhatsApp không cho địa chỉ tải tệp (${info.status})`);
    const { url: from, file_size: expected } = await info.json();
    if (!from?.startsWith('https://')) throw new Error('Địa chỉ tải tệp không hợp lệ');
    const res = await fetchFn(from, { headers, signal: AbortSignal.timeout(5 * 60_000) });
    if (!res.ok || !res.body) throw new Error(`Không tải được tệp (${res.status})`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(file));
    const { size } = await stat(file);
    if (!size || (expected && Number(expected) !== size)) throw new Error('Tệp tải về không đủ');
  }

  return {
    async download(msg) {
      await mkdir(cfg.mediaDir, { recursive: true });
      const file = path.join(cfg.mediaDir, createHash('sha256').update(msg.id).digest('hex') + extension(msg.media).replace(/[^.\w]/g, ''));
      for (let attempt = 1; ; attempt++) {
        try { await fetchMedia(msg.media, file); return file; } catch (e) {
          await removeFile(file);
          if (attempt === 3) throw e;
          await new Promise((r) => setTimeout(r, retryDelay * attempt));
        }
      }
    },
    async send(to, text) {
      for (const body of splitMessage(text)) {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${cfg.waToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text',
            text: { body, preview_url: false },
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => null))?.error;
          throw new Error(`WhatsApp báo lỗi ${res.status}: ${err?.message ?? 'không rõ'} (mã ${err?.code ?? '?'})`);
        }
      }
    },
  };
}

import { createHmac, timingSafeEqual } from 'node:crypto';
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
        out.push({
          id: m.id, from: m.from, type: m.type, text: m.text?.body ?? '',
          at: new Date(seconds ? seconds * 1000 : Date.now()).toISOString(),
        });
      }
    }
  }
  return out;
}

export function createWhatsApp(cfg, fetchFn = fetch) {
  const url = `https://graph.facebook.com/${cfg.waVersion}/${cfg.waPhoneId}/messages`;
  return {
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

import path from 'node:path';
import { rm } from 'node:fs/promises';

const LABELS = { image: 'Ảnh', audio: 'Giọng nói', video: 'Video', document: 'Tệp' };
export const MEDIA_TYPES = Object.keys(LABELS);

const EXT = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
  'audio/ogg': '.ogg', 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/amr': '.amr',
  'video/mp4': '.mp4', 'video/3gpp': '.3gp', 'application/pdf': '.pdf', 'text/plain': '.txt',
};

export const cleanMime = (m) => String(m || 'application/octet-stream').split(';')[0].trim().toLowerCase();

// Tên tệp do người gửi đặt: chỉ dùng làm tên hiển thị trên Drive, không dùng làm đường dẫn trên máy.
export function cleanName(name) {
  return String(name ?? '').replace(/[\\/\p{Cc}]+/gu, ' ').trim().slice(-150);
}

export function mediaLabel(m) {
  return m.type === 'audio' && !m.media.voice ? 'Âm thanh' : LABELS[m.type];
}

export function extension(media) {
  return path.extname(cleanName(media.filename)) || EXT[cleanMime(media.mime)] || '';
}

export function mediaTitle(m) {
  if (m.media.filename) return cleanName(m.media.filename);
  const when = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(m.at)).reduce((o, p) => ({ ...o, [p.type]: p.value }), {});
  return `${mediaLabel(m)} ${when.day}/${when.month}/${when.year} ${when.hour}:${when.minute}`;
}

export const removeFile = (file) => (file ? rm(file, { force: true }) : undefined);

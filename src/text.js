// Bỏ dấu tiếng Việt để tìm "khach cu" vẫn ra "khách cũ".
export function fold(s) {
  return String(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
}

export function words(s) {
  return fold(s).match(/[\p{L}\p{N}]+/gu) ?? [];
}

// Các từ quá phổ biến, chỉ làm nhiễu kết quả tìm kiếm.
const STOP = new Set(('toi minh ban co la gi nao ve cua cho va voi nhung cac mot thi ma da dang se o trong '
  + 'khi nay do hay khong duoc bao nhieu the thang tuan hom truoc qua y tuong ghi chu tim').split(' '));

export function searchTerms(s) {
  const all = [...new Set(words(s))];
  const useful = all.filter((w) => !STOP.has(w) && w.length > 1);
  return useful.length ? useful : all;
}

export function splitMessage(text, max = 4000) {
  const parts = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max / 2) cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function vnDate(iso) {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(new Date(iso));
}

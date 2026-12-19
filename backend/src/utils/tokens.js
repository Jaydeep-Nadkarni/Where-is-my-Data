import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';

// 256-bit random tokens. Only SHA-256 digests are stored server-side.
export const newToken = (prefix = '') => prefix + randomBytes(32).toString('base64url');
export const tokenHash = (token) => createHash('sha256').update(token).digest();

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    if (!(k in out)) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

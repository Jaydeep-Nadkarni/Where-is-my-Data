// Sensitive-data detectors for free text (D61). Pure functions; return kinds and masked samples, never raw values.
// Checksums (Luhn for cards, Verhoeff for Aadhaar) cut false positives; matches are still "pattern matches", not proof.
import { normalisePhone } from './identity.js';

const VERHOEFF_D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VERHOEFF_P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function verhoeffValid(num) {
  let c = 0;
  [...num].reverse().forEach((ch, i) => { c = VERHOEFF_D[c][VERHOEFF_P[i % 8][Number(ch)]]; });
  return c === 0;
}
export function luhnValid(num) {
  let sum = 0;
  [...num].reverse().forEach((ch, i) => { let d = Number(ch); if (i % 2) { d *= 2; if (d > 9) d -= 9; } sum += d; });
  return sum % 10 === 0;
}

export const mask = (v) => {
  const s = String(v);
  if (s.includes('@')) { const [u, d] = s.split('@'); return `${u.slice(0, 1)}•••@${d}`; }
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 6) return `${'•'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
  return `${s.slice(0, 2)}•••`;
};

export const KINDS = {
  card_number: { label: 'Card number (Luhn-valid)', severity: 'high' },
  aadhaar_like: { label: 'Aadhaar-like number (checksum-valid)', severity: 'high' },
  pan: { label: 'PAN', severity: 'high' },
  password: { label: 'Password or OTP in text', severity: 'high' },
  upi_id: { label: 'UPI ID', severity: 'medium' },
  phone: { label: 'Phone number', severity: 'medium' },
  email: { label: 'Email address', severity: 'medium' },
  address: { label: 'Postal address', severity: 'medium' },
  person_name: { label: 'Person name (labelled field)', severity: 'low' },
};

// Returns [{ kind, sample }] for one piece of text. A value is reported once per text.
export function detect(text) {
  const t = String(text ?? ''); const out = []; const seen = new Set();
  const add = (kind, v) => { const k = `${kind}:${v}`; if (!seen.has(k)) { seen.add(k); out.push({ kind, sample: kind === 'person_name' || kind === 'address' ? `${String(v).slice(0, 3)}•••` : mask(v) }); } };
  for (const m of t.matchAll(/\b(?:\d[ -]?){12,18}\d\b/g)) { const d = m[0].replace(/\D/g, ''); if (d.length >= 13 && d.length <= 19 && luhnValid(d) && !/^(\d)\1+$/.test(d)) add('card_number', d); }
  for (const m of t.matchAll(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g)) { const d = m[0].replace(/\D/g, ''); if (/^[2-9]/.test(d) && verhoeffValid(d)) add('aadhaar_like', d); }
  for (const m of t.matchAll(/\b[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]\b/g)) add('pan', m[0]);
  for (const m of t.matchAll(/\b(?:password|passwd|pwd|otp|pin)\s*(?:is|=|:)\s*\S+/gi)) add('password', m[0].split(/is|=|:/i).pop().trim());
  for (const m of t.matchAll(/\b[\w.-]{2,}@(?:ok(?:axis|hdfcbank|icici|sbi)|ybl|paytm|upi|ibl|axl|apl)\b/gi)) add('upi_id', m[0]);
  for (const m of t.matchAll(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g)) add('email', m[0].toLowerCase());
  for (const m of t.matchAll(/(?:\+91[\s-]?|0)?\d{5}[\s-]?\d{5}/g)) { const p = normalisePhone(m[0]); if (p) add('phone', p); }
  for (const m of t.matchAll(/\b\d{1,4},\s*\d*\w*\s+(?:Cross|Main|Road|Street|Nagar|Layout|Colony|Lane|Marg|Sector)\b[^.=\n]*/gi)) add('address', m[0]);
  for (const m of t.matchAll(/\bname=([A-Z][a-z]+(?: [A-Z][a-z]+)*)/g)) add('person_name', m[1]);
  return out;
}

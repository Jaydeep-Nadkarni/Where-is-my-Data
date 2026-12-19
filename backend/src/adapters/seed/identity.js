// Identifier normalisation for the seed app. Only exact, normalised identifiers are used as match keys
// for destructive actions (subject id, email, E.164 phone). Names and addresses are never match keys.

// Indian numbers as they appear in the seed: 9999912402, +91 99999 12402, 099999-12402, +91-9999912402.
export function normalisePhone(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let d = String(raw).replace(/[^\d+]/g, '');
  if (d.startsWith('+91')) d = d.slice(3);
  else if (d.startsWith('0091')) d = d.slice(4);
  else if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

// Every textual form the seed generator uses (see seed.py fmt()), plus the bare national number.
export function phoneVariants(e164) {
  const n = e164.slice(3);
  return [`+91 ${n.slice(0, 5)} ${n.slice(5)}`, `0${n.slice(0, 5)}-${n.slice(5)}`, `+91-${n}`, n];
}

export const normaliseEmail = (e) => (typeof e === 'string' && e.includes('@') ? e.trim().toLowerCase() : null);

// Finds phone-number-like substrings in free text and returns their normalised forms.
const PHONE_IN_TEXT = /(?:\+91[\s-]?|0)?\d{5}[\s-]?\d{5}/g;
export function phonesInText(text) {
  return (String(text).match(PHONE_IN_TEXT) ?? []).map(normalisePhone).filter(Boolean);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Replaces every occurrence of the subject's strong identifiers (and, only inside records already matched by a
// strong key, their name and address) with a redaction marker.
export function redactText(text, identity, { includeSoftValues = false, marker = '[redacted]' } = {}) {
  let out = String(text);
  const values = [identity.email, ...phoneVariants(identity.phone_e164)];
  if (includeSoftValues) values.push(identity.name, identity.address);
  for (const v of values.filter(Boolean).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(escapeRe(v), 'gi'), marker);
  }
  return out;
}

export function strongMatchInText(text, identity) {
  const t = String(text);
  if (identity.email && t.toLowerCase().includes(identity.email)) return 'email';
  if (phonesInText(t).includes(identity.phone_e164)) return 'phone';
  return null;
}

export const refPattern = (ref) => new RegExp(`(^|[^A-Za-z0-9_])${escapeRe(ref)}(?![A-Za-z0-9_])`);

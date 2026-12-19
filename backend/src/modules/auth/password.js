// Password hashing with scrypt (Node built-in; no native dependency).
// Format: scrypt$N$r$p$<salt b64url>$<hash b64url>. Parameters are stored per hash so they can be raised later.
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
export const DEFAULT_PARAMS = Object.freeze({ N: 2 ** 17, r: 8, p: 1 }); // ~128 MiB, OWASP-recommended minimum
const KEYLEN = 32;
const maxmem = (N, r) => 256 * N * r; // 2x the required 128*N*r

export async function hashPassword(password, params = DEFAULT_PARAMS) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, KEYLEN, { ...params, maxmem: maxmem(params.N, params.r) });
  return ['scrypt', params.N, params.r, params.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every(Number.isInteger) || N > 2 ** 20 || r > 32 || p > 16) return false;
  const salt = Buffer.from(parts[4], 'base64url');
  const expected = Buffer.from(parts[5], 'base64url');
  const key = await scryptAsync(password.normalize('NFKC'), salt, expected.length, { N, r, p, maxmem: maxmem(N, r) });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export const needsRehash = (stored, params = DEFAULT_PARAMS) => {
  const [, N, r, p] = stored.split('$').map(Number);
  return N !== params.N || r !== params.r || p !== params.p;
};

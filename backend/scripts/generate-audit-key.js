// Creates an Ed25519 private key for signing audit checkpoints. Refuses to overwrite an existing key,
// because checkpoints signed with a lost key can no longer be verified.
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadDotEnv, REPO_ROOT } from '../src/config/env.js';

loadDotEnv();
const path = resolve(REPO_ROOT, process.env.AUDIT_SIGNING_KEY_PATH || './keys/audit_ed25519.pem');
if (existsSync(path)) { console.error(`refusing to overwrite existing key at ${path}`); process.exit(1); }
const { privateKey } = generateKeyPairSync('ed25519');
mkdirSync(dirname(path), { recursive: true });
writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
console.log(`wrote ${path}`);

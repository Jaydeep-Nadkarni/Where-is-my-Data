// Loads .env from the repository root (if present) without overriding variables already set.
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export function loadDotEnv(path = join(REPO_ROOT, '.env')) {
  if (existsSync(path)) process.loadEnvFile(path); // Node >= 21.7; does not override existing vars
}

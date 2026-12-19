// Compares seed_app_pristine/ against the committed baseline hashes in docs/SEED_BASELINE_SHA256.txt.
// Read-only. Exit code 1 if the pristine copy is missing or differs from the baseline.
// The working seed_app/ is reported too; differences there are expected once the app has run.
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const baseline = readFileSync(join(root, 'docs', 'SEED_BASELINE_SHA256.txt'), 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => {
    const m = line.match(/^([0-9a-f]{64}) \*?(.+)$/);
    if (!m) throw new Error(`Bad baseline line: ${line}`);
    return { hash: m[1], file: m[2] };
  });

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

function check(dir) {
  const changed = [];
  for (const { hash, file } of baseline) {
    const p = join(root, dir, file);
    if (!existsSync(p)) changed.push(`${file} (missing)`);
    else if (sha(p) !== hash) changed.push(file);
  }
  return changed;
}

let failed = false;
if (!existsSync(join(root, 'seed_app_pristine'))) {
  console.error('seed_app_pristine/ is missing. Recreate it from git: git worktree or checkout of seed_app at the baseline commit.');
  failed = true;
} else {
  const p = check('seed_app_pristine');
  if (p.length) { console.error('PRISTINE COPY DIFFERS from baseline:', p); failed = true; }
  else console.log(`seed_app_pristine: all ${baseline.length} files match baseline`);
}
const w = check('seed_app');
console.log(w.length ? `seed_app (working copy) differs in: ${w.join(', ')}` : `seed_app: all ${baseline.length} files match baseline`);
process.exit(failed ? 1 : 0);

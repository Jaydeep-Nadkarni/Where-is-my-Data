// Copies the shared, dependency-free modules (domains, tracker registry) into the extension, which has no
// bundler. With --check it fails if the copies differ from packages/shared, so they cannot drift silently.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = (p) => fileURLToPath(new URL(p, import.meta.url));
const check = process.argv.includes('--check');
let stale = false;
for (const f of ['domains.js', 'trackers.js']) {
  const src = `// GENERATED from packages/shared/src/${f} by scripts/sync-shared.js. Do not edit here.\n` + readFileSync(root(`../../../packages/shared/src/${f}`), 'utf8');
  const dest = root(`../src/lib/${f}`);
  let cur = null; try { cur = readFileSync(dest, 'utf8'); } catch {}
  if (cur === src) continue;
  if (check) { console.error(`src/lib/${f} is out of date: run npm run sync-shared -w @wimd/extension`); stale = true; } else writeFileSync(dest, src);
}
if (stale) process.exit(1);

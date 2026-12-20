// Copies the shared, dependency-free modules (domains, trackers, safety score, form kinds) into the extension, which has no
// bundler. With --check it fails if the copies differ from packages/shared, so they cannot drift silently.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = (p) => fileURLToPath(new URL(p, import.meta.url));
const check = process.argv.includes('--check');
let stale = false;
// forms.js is also written as a classic script (exports removed) for the content script, which cannot be a module.
const jobs = [['domains.js', 'lib/domains.js'], ['trackers.js', 'lib/trackers.js'], ['safety.js', 'lib/safety.js'], ['forms.js', 'lib/forms.js'], ['forms.js', 'content-forms.js', true]];
for (const [f, out, classic] of jobs) {
  let body = readFileSync(root(`../../../packages/shared/src/${f}`), 'utf8');
  if (classic) body = body.replace(/^export /gm, '');
  const src = `// GENERATED from packages/shared/src/${f} by scripts/sync-shared.js. Do not edit here.\n` + body;
  const dest = root(`../src/${out}`);
  let cur = null; try { cur = readFileSync(dest, 'utf8'); } catch {}
  if (cur === src) continue;
  if (check) { console.error(`src/${out} is out of date: run npm run sync-shared -w @wimd/extension`); stale = true; } else writeFileSync(dest, src);
}
if (stale) process.exit(1);

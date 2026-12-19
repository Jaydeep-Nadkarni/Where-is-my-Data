// Usage: node src/db/migrate-cli.js up|status
import { loadDotEnv } from '../config/env.js';
import { loadConfig } from '../config/index.js';
import { createPool } from './pool.js';
import { migrateUp, status } from './migrator.js';

loadDotEnv();
const cmd = process.argv[2] ?? 'status';
const pool = createPool(loadConfig().databaseUrl, { max: 2 });

try {
  if (cmd === 'up') {
    const applied = await migrateUp(pool, { log: (m) => console.log(m) });
    console.log(applied.length ? `done: ${applied.length} migration(s) applied` : 'up to date');
  } else if (cmd === 'status') {
    const s = await status(pool);
    for (const a of s.applied) console.log(`applied  ${a.version}_${a.name}  ${a.applied_at.toISOString()}`);
    for (const p of s.pending) console.log(`pending  ${p.file}`);
    for (const p of s.problems) console.log(`PROBLEM  ${p}`);
    process.exitCode = s.problems.length ? 1 : 0;
  } else {
    console.error(`unknown command "${cmd}" (use up or status)`);
    process.exitCode = 2;
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

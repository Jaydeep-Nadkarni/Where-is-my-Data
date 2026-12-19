// Forward-only SQL migration runner.
// - Files: backend/migrations/NNNN_description.sql, applied in numeric order.
// - Each file runs in its own transaction and is recorded in schema_migrations with a SHA-256 checksum.
// - A file that was already applied and later edited is refused (checksum mismatch): write a new migration instead.
// - A PostgreSQL advisory lock prevents two runners applying migrations at once.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'migrations');
const FILE_RE = /^(\d{4})_([a-z0-9_]+)\.sql$/;
const LOCK_KEY = 726_973_001; // arbitrary constant, unique to this application

export const checksum = (sql) => createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');

export function loadMigrations(dir = MIGRATIONS_DIR) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const seen = new Set();
  return files.map((file) => {
    const m = file.match(FILE_RE);
    if (!m) throw new Error(`Invalid migration file name: ${file} (expected NNNN_name.sql)`);
    if (seen.has(m[1])) throw new Error(`Duplicate migration version ${m[1]}`);
    seen.add(m[1]);
    const sql = readFileSync(join(dir, file), 'utf8');
    return { version: m[1], name: m[2], file, sql, checksum: checksum(sql) };
  });
}

// Pure comparison of files on disk vs rows in schema_migrations.
export function plan(migrations, applied) {
  const byVersion = new Map(applied.map((a) => [a.version, a]));
  const problems = [];
  for (const a of applied) {
    const m = migrations.find((x) => x.version === a.version);
    if (!m) problems.push(`Applied migration ${a.version}_${a.name} is missing on disk`);
    else if (m.checksum !== a.checksum) problems.push(`Migration ${m.file} was modified after being applied`);
  }
  const pending = migrations.filter((m) => !byVersion.has(m.version));
  const lastApplied = applied.map((a) => a.version).sort().at(-1);
  for (const p of pending) {
    if (lastApplied && p.version < lastApplied) problems.push(`Migration ${p.file} is older than the latest applied (${lastApplied})`);
  }
  return { pending, problems };
}

const ENSURE_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    text PRIMARY KEY,
  name       text NOT NULL,
  checksum   text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

export async function status(pool, dir) {
  await pool.query(ENSURE_TABLE);
  const { rows } = await pool.query('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version');
  return { applied: rows, ...plan(loadMigrations(dir), rows) };
}

export async function migrateUp(pool, { dir, log = () => {} } = {}) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(ENSURE_TABLE);
    const { rows } = await client.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
    const { pending, problems } = plan(loadMigrations(dir), rows);
    if (problems.length) throw new Error(`Refusing to migrate:\n  - ${problems.join('\n  - ')}`);
    for (const m of pending) {
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [m.version, m.name, m.checksum]);
        await client.query('COMMIT');
        log(`applied ${m.file}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`Migration ${m.file} failed: ${err.message}`);
      }
    }
    return pending.map((m) => m.file);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    client.release();
  }
}

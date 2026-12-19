import pg from 'pg';

// One pool per process. All queries elsewhere must use parameter placeholders ($1, $2 …), never string building.
// role: when set (normally 'wimd_app'), every connection switches to that role at startup so that grants and
// row-level security apply. The migration runner passes no role and runs as the schema owner.
export function createPool(databaseUrl, { max = 10, role } = {}) {
  if (role && !/^[a-z_][a-z0-9_]*$/.test(role)) throw new Error('invalid role name');
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max,
    ...(role && { options: `-c role=${role}` }),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 10_000,
    application_name: 'wimd-backend',
  });
  // Idle-client errors (e.g. DB restart) must not crash the process; readiness will report them.
  pool.on('error', () => {});
  return pool;
}

// Runs fn(client) inside a transaction; rolls back on any error.
export async function withTransaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

import pg from 'pg';

// One pool per process. All queries elsewhere must use parameter placeholders ($1, $2 …), never string building.
export function createPool(databaseUrl, { max = 10 } = {}) {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max,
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

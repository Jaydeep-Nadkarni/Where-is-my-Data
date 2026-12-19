// Readiness checks for dependencies. Returns per-dependency status without exposing connection details.
const withTimeout = (promise, ms) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms).unref()),
]);

export function createHealthService({ pool, redis, timeoutMs = 2_000 }) {
  async function checkDatabase() {
    const started = Date.now();
    try {
      const { rows } = await withTimeout(pool.query("SELECT 1 AS ok, (SELECT count(*) FROM schema_migrations)::int AS migrations"), timeoutMs);
      return { status: 'up', latency_ms: Date.now() - started, migrations_applied: rows[0].migrations };
    } catch (err) {
      // 42P01 = schema_migrations missing: DB reachable but not migrated.
      if (err.code === '42P01') return { status: 'down', reason: 'not_migrated' };
      return { status: 'down', reason: 'unreachable' };
    }
  }

  async function checkRedis() {
    const started = Date.now();
    try {
      if (redis.status === 'wait' || redis.status === 'end') await withTimeout(redis.connect(), timeoutMs);
      const pong = await withTimeout(redis.ping(), timeoutMs);
      return pong === 'PONG' ? { status: 'up', latency_ms: Date.now() - started } : { status: 'down', reason: 'bad_reply' };
    } catch {
      return { status: 'down', reason: 'unreachable' };
    }
  }

  return {
    liveness: () => ({ status: 'ok' }),
    async readiness() {
      const [database, cache] = await Promise.all([checkDatabase(), checkRedis()]);
      const ready = database.status === 'up' && cache.status === 'up';
      return { status: ready ? 'ready' : 'not_ready', checks: { database, redis: cache } };
    },
  };
}

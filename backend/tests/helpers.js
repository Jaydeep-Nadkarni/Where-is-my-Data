import { createApp } from '../src/app.js';
import { createLogger } from '../src/utils/logger.js';

export const testConfig = (over = {}) => ({
  env: 'test', logLevel: 'silent',
  http: { host: '127.0.0.1', port: 0, corsOrigins: ['http://localhost:5173'] },
  databaseUrl: 'postgres://unused', redisUrl: 'redis://unused',
  ...over,
});

export const fakePool = (impl) => ({ query: impl ?? (async () => ({ rows: [{ ok: 1, migrations: 1 }] })) });
export const fakeRedis = (impl) => ({ status: 'ready', connect: async () => {}, ping: impl ?? (async () => 'PONG') });

// Starts an app on an ephemeral port; returns { url, close }.
export async function startApp({ config = testConfig(), pool = fakePool(), redis = fakeRedis(), logger = createLogger({ level: 'silent' }), extend } = {}) {
  const app = createApp({ config, pool, redis, logger });
  if (extend) extend(app);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) };
}

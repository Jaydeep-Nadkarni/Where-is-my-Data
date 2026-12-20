import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadDotEnv, REPO_ROOT } from './config/env.js';
import { loadConfig } from './config/index.js';
import { createLogger } from './utils/logger.js';
import { createPool } from './db/pool.js';
import { createRedis } from './db/redis.js';
import { loadSigner } from './modules/audit/chain.js';
import { createApp } from './app.js';
import { attachLive } from './modules/live/live.js';

loadDotEnv();
const config = loadConfig();
const logger = createLogger({ level: config.logLevel });

const keyPath = resolve(REPO_ROOT, config.auditSigningKeyPath);
if (!existsSync(keyPath)) {
  logger.fatal({ keyPath }, 'audit signing key not found; run: npm run keys:generate -w backend');
  process.exit(1);
}
const signer = loadSigner(readFileSync(keyPath, 'utf8'));

const pool = createPool(config.databaseUrl, { role: 'wimd_app' });
const redis = createRedis(config.redisUrl);
redis.connect().catch(() => logger.warn('redis not reachable at startup; auth endpoints will return 503 until it is'));
const app = createApp({ config, pool, redis, logger, signer });

// Detection worker: polls the event outbox (decision D29).
const stopWorker = app.locals.services.incidents.startWorker();
// Alerts worker (D62): raises notifications from deterministic rules once a minute.
const stopAlerts = app.locals.services.notifications.startWorker();

const server = app.listen(config.http.port, config.http.host, () => {
  logger.info({ host: config.http.host, port: config.http.port, env: config.env, audit_key_id: signer.keyId }, 'backend listening');
});
const { authService, tenantsService } = app.locals.services;
const live = attachLive(server, { bus: app.locals.liveBus, authService, tenantsService, corsOrigins: config.http.corsOrigins });

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  stopWorker();
  stopAlerts();
  live.close();
  server.close();
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

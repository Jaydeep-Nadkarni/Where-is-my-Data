import { loadDotEnv } from './config/env.js';
import { loadConfig } from './config/index.js';
import { createLogger } from './utils/logger.js';
import { createPool } from './db/pool.js';
import { createRedis } from './db/redis.js';
import { createApp } from './app.js';

loadDotEnv();
const config = loadConfig();
const logger = createLogger({ level: config.logLevel });
const pool = createPool(config.databaseUrl);
const redis = createRedis(config.redisUrl);
const app = createApp({ config, pool, redis, logger });

const server = app.listen(config.http.port, config.http.host, () => {
  logger.info({ host: config.http.host, port: config.http.port, env: config.env }, 'backend listening');
});

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'shutting down');
  server.close();
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

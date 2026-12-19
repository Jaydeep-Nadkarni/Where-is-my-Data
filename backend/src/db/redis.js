import { Redis } from 'ioredis';

// lazyConnect so that constructing the app never blocks; maxRetriesPerRequest keeps calls from hanging
// forever when Redis is down (readiness then reports it as unavailable).
export function createRedis(redisUrl) {
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 3_000,
    enableOfflineQueue: false,
  });
  client.on('error', () => {}); // surfaced through readiness checks instead of crashing
  return client;
}

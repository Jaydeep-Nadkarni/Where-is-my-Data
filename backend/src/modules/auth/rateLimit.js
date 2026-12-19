// Fixed-window rate limiter backed by Redis. Fails closed: if Redis cannot be reached the request is
// rejected with 503 rather than allowed through unthrottled.
import { createHash } from 'node:crypto';
import { AppError, unavailable } from '../../utils/errors.js';

const keyPart = (v) => createHash('sha256').update(String(v).toLowerCase()).digest('hex').slice(0, 32); // no raw emails/IPs in Redis

export function createRateLimiter(redis) {
  async function hit(name, id, { limit, windowMs }) {
    const key = `wimd:rl:${name}:${keyPart(id)}`;
    try {
      if (redis.status === 'wait') await redis.connect();
      const [[e1, count], [e2], [e3, ttl]] = await redis.multi().incr(key).pexpire(key, windowMs, 'NX').pttl(key).exec();
      if (e1 || e2 || e3) throw e1 || e2 || e3;
      return { allowed: count <= limit, count, retryAfterMs: ttl > 0 ? ttl : windowMs };
    } catch {
      throw unavailable('Rate limiter unavailable');
    }
  }

  // rules: [{ name, key: (req) => string|undefined, limit, windowMs }]
  function middleware(rules) {
    return async (req, res, next) => {
      try {
        for (const rule of rules) {
          const id = rule.key(req);
          if (id === undefined || id === null || id === '') continue;
          const r = await hit(rule.name, id, rule);
          if (!r.allowed) {
            res.set('Retry-After', String(Math.ceil(r.retryAfterMs / 1000)));
            return next(new AppError(429, 'rate_limited', 'Too many requests, try again later'));
          }
        }
        next();
      } catch (err) { next(err); }
    };
  }

  return { hit, middleware };
}

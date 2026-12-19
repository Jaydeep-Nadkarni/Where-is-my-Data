// Express application factory. Dependencies are injected so tests can supply their own.
import express from 'express';
import helmet from 'helmet';
import { requestId } from './middleware/requestId.js';
import { cors } from './middleware/cors.js';
import { requireJsonBody } from './middleware/jsonOnly.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { createHealthService } from './modules/health/health.service.js';

export const API_PREFIX = '/api/v1';
export const JSON_BODY_LIMIT = '100kb';

export function createApp({ config, pool, redis, logger, mountExtraRoutes }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false); // set explicitly when deployed behind Nginx
  app.set('query parser', 'simple'); // no nested objects from query strings

  app.use(requestId());
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, // API serves JSON only
    crossOriginResourcePolicy: { policy: 'same-site' },
  }));
  app.use(cors(config.http.corsOrigins));
  app.use(requireJsonBody());
  app.use(express.json({ limit: JSON_BODY_LIMIT, strict: true }));
  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => logger.info({
      request_id: req.id, method: req.method, path: req.path, status: res.statusCode,
      ms: Number(process.hrtime.bigint() - started) / 1e6,
    }, 'request'));
    next();
  });

  app.use(API_PREFIX, healthRoutes(createHealthService({ pool, redis })));
  // Domain modules (auth, tenants, consent, …) are mounted here from Phase 2 onwards.
  if (mountExtraRoutes) mountExtraRoutes(app); // test-only hook; routes still pass through all middleware

  app.use(notFoundHandler());
  app.use(errorHandler(logger));
  return app;
}

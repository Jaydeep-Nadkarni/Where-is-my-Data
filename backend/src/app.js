// Express application factory. Dependencies are injected so tests can supply their own.
import express from 'express';
import helmet from 'helmet';
import { requestId } from './middleware/requestId.js';
import { cors } from './middleware/cors.js';
import { requireJsonBody } from './middleware/jsonOnly.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { createHealthService } from './modules/health/health.service.js';
import { createAuditService } from './modules/audit/audit.service.js';
import { auditRoutes } from './modules/audit/audit.routes.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { loadSession, requireCsrf, checkOrigin } from './modules/auth/auth.middleware.js';
import { createRateLimiter } from './modules/auth/rateLimit.js';
import { createTenantsService } from './modules/tenants/tenants.service.js';
import { tenantsRoutes } from './modules/tenants/tenants.routes.js';
import { createServiceTokenService, serviceTokenRoutes } from './modules/service-tokens/serviceTokens.js';
import { createEventsService, eventsRoutes } from './modules/events/events.js';
import { createLineageService } from './modules/lineage/lineage.service.js';
import { lineageRoutes } from './modules/lineage/lineage.routes.js';
import { createDeletionService } from './modules/lineage/deletion.service.js';
import { createTraceService } from './modules/lineage/trace.service.js';
import { createPortalService } from './modules/portal/portal.service.js';
import { portalRoutes } from './modules/portal/portal.routes.js';
import { createIncidentsService } from './modules/incidents/incidents.service.js';
import { incidentsRoutes } from './modules/incidents/incidents.routes.js';
import { createOverviewService, overviewRoutes } from './modules/analytics/overview.js';
import { createDevicesService, devicesRoutes } from './modules/devices/devices.js';
import { createWebsitesService, websitesRoutes } from './modules/websites/websites.js';
import { createBreachService, breachRoutes } from './modules/breach/breachCheck.js';
import { createNetworkService, networkRoutes } from './modules/network/network.js';
import { createAiService, aiRoutes } from './modules/ai/ai.js';
import { createLlm } from './services/llm.js';
import { createExposureService } from './modules/lineage/exposure.service.js';
import { createInsightsService } from './modules/insights/insights.service.js';
import { createGovernanceService } from './modules/lineage/governance.service.js';
import { createNotificationsService, notificationsRoutes } from './modules/notifications/notifications.js';
import { createReportsService, reportsRoutes } from './modules/reports/reports.js';
import { insightsRoutes } from './modules/insights/insights.routes.js';
import { createLiveBus, livePublisher } from './modules/live/live.js';

export const API_PREFIX = '/api/v1';
export const JSON_BODY_LIMIT = '100kb';

// deps: { config, pool, redis, logger, signer?, passwordParams?, rateLimits?, mountExtraRoutes? }
// When signer is absent only the health module is mounted (used by infrastructure-level tests).
export function createApp({ config, pool, redis, logger, signer, passwordParams, rateLimits, mountExtraRoutes, hibpFetch, mlFetch, llmFetch }) {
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
  app.use(checkOrigin(config.http.corsOrigins));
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
  const liveBus = createLiveBus();
  app.locals.liveBus = liveBus;
  app.use(livePublisher(liveBus));

  if (signer) {
    const audit = createAuditService({ signer });
    const tenantsService = createTenantsService({ pool, audit });
    const authService = createAuthService({ pool, audit, tenants: tenantsService, passwordParams });
    const serviceTokens = createServiceTokenService({ pool, audit });
    const eventsService = createEventsService({ pool });
    const rateLimiter = createRateLimiter(redis);
    // Read at call time: tests point app.locals.seedAppDir at a scratch copy of the seed app.
    const getSeedDir = () => app.locals.seedAppDir ?? config.seedAppDir ?? null;
    const lineage = createLineageService({ pool, audit, getSeedDir });
    const incidents = createIncidentsService({ pool, audit, lineage, logger, onChange: (tenantId) => liveBus.publish(tenantId, 'incidents') });

    app.use(API_PREFIX, loadSession(authService), requireCsrf());
    app.use(API_PREFIX, authRoutes({ authService, tenantsService, rateLimiter, cookieSecure: config.cookieSecure, rateLimits }));
    app.use(API_PREFIX, tenantsRoutes({ tenantsService }));
    app.use(API_PREFIX, auditRoutes({ pool, auditService: audit, tenantsService }));
    app.use(API_PREFIX, serviceTokenRoutes({ serviceTokens, tenantsService }));
    app.use(API_PREFIX, eventsRoutes({ eventsService, serviceTokens, tenantsService }));
    const deletion = createDeletionService({ pool, audit, signer, lineage });
    const trace = createTraceService({ pool, lineage });
    const governance = createGovernanceService({ pool, lineage });
    app.use(API_PREFIX, lineageRoutes({ tenantsService, lineage, deletion, trace, exposure: createExposureService({ pool, lineage }), governance }));
    const llm = createLlm({ apiKey: config.llm?.apiKey, model: config.llm?.model, ...(llmFetch ? { fetchImpl: llmFetch, sleep: async () => {} } : {}) });
    let insights = null; // created below, once every service it reads from exists
    const portal = createPortalService({ pool, audit, lineage, deletion, noticeWriter: llm.enabled ? (i) => insights.noticeTemplate(i) : null, onChange: (tenantId) => { liveBus.publish(tenantId, 'subject-requests'); liveBus.publish(tenantId, 'subjects'); } });
    app.use(API_PREFIX, portalRoutes({ portal, tenantsService, rateLimiter, cookieSecure: config.cookieSecure }));
    app.use(API_PREFIX, incidentsRoutes({ tenantsService, incidents }));
    app.use(API_PREFIX, overviewRoutes({ tenantsService, overviewService: createOverviewService({ pool }) }));
    const devices = createDevicesService({ pool, audit });
    const breach = createBreachService({ pool, audit, apiKey: config.hibpApiKey, ...(hibpFetch ? { fetchImpl: hibpFetch } : {}) });
    app.use(API_PREFIX, devicesRoutes({ devices, tenantsService, rateLimiter }));
    app.use(API_PREFIX, websitesRoutes({ tenantsService, websites: createWebsitesService({ pool }) }));
    app.use(API_PREFIX, breachRoutes({ tenantsService, breach, rateLimiter }));
    app.use(API_PREFIX, networkRoutes({ tenantsService, network: createNetworkService({ pool }) }));
    const ai = createAiService({ pool, audit, mlUrl: config.mlEngineUrl, mlToken: config.mlEngineToken, ...(mlFetch ? { fetchImpl: mlFetch } : {}) });
    app.use(API_PREFIX, aiRoutes({ tenantsService, ai, rateLimiter }));
    insights = createInsightsService({ pool, llm, websites: createWebsitesService({ pool }), incidents, trace, ai, network: createNetworkService({ pool }) });
    app.use(API_PREFIX, insightsRoutes({ tenantsService, insights, rateLimiter }));
    const notifications = createNotificationsService({ pool, governance, network: createNetworkService({ pool }), lineage, logger, onChange: (tenantId) => liveBus.publish(tenantId, 'notifications') });
    app.use(API_PREFIX, notificationsRoutes({ tenantsService, notifications, onChange: (tenantId) => liveBus.publish(tenantId, 'notifications') }));
    app.use(API_PREFIX, reportsRoutes({ tenantsService, reports: createReportsService({ pool, audit, signer, incidents, trace }) }));
    app.locals.services = { audit, tenantsService, authService, serviceTokens, eventsService, lineage, incidents, devices, notifications };
  }
  if (mountExtraRoutes) mountExtraRoutes(app); // test-only hook; routes still pass through all middleware

  app.use(notFoundHandler());
  app.use(errorHandler(logger));
  return app;
}

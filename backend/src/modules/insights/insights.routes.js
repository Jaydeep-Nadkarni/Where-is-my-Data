// Routes for the AI features (D60). All tenant-scoped, rate-limited, and read-only except saving AI notes.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';

const T = z.object({ tenantId: z.uuid() });
const TI = T.extend({ id: z.uuid() });

export function insightsRoutes({ tenantsService, insights, rateLimiter }) {
  const r = Router();
  const base = [requireAuth(), tenantContext(tenantsService)];
  const limit = rateLimiter.middleware([{ name: 'llm', key: (req) => req.auth?.user.id, limit: 15, windowMs: 60_000 }]);
  // The assistant can look at websites, incidents, seed customers and devices, so it needs read access to all of them.
  const askPerms = ['websites.read', 'incidents.read', 'lineage.read', 'devices.read'].map(requirePermission);

  r.get('/tenants/:tenantId/insights/status', ...base, requirePermission('tenant.read'), (req, res) => res.json(insights.status()));
  r.post('/tenants/:tenantId/insights/ask', ...base, ...askPerms, limit,
    validate({ params: T, body: z.object({ question: z.string().trim().min(3).max(500) }).strict() }),
    async (req, res) => res.json(await insights.ask(req.ctx, req.valid.body.question)));
  r.get('/tenants/:tenantId/insights/fix-first', ...base, ...askPerms.slice(0, 3),
    validate({ params: T, query: z.object({ explain: z.enum(['0', '1']).optional() }).strict() }),
    async (req, res, next) => (req.valid.query.explain === '1' ? limit(req, res, next) : next()),
    async (req, res) => res.json(await insights.fixFirst(req.ctx, { explain: req.valid.query.explain === '1' })));
  r.get('/tenants/:tenantId/insights/digest', ...base, requirePermission('websites.read'), validate({ params: T }), async (req, res) => res.json({ digest: await insights.latestDigest(req.ctx) }));
  r.post('/tenants/:tenantId/insights/digest', ...base, requirePermission('websites.read'), requirePermission('incidents.read'), limit, validate({ params: T, body: z.object({}).strict() }),
    async (req, res) => res.status(201).json(await insights.digest(req.ctx)));
  r.get('/tenants/:tenantId/incidents/:id/explain', ...base, requirePermission('incidents.read'), validate({ params: TI }),
    async (req, res) => res.json({ explanation: await insights.latest(req.ctx, 'incident_explainer', req.valid.params.id) }));
  r.post('/tenants/:tenantId/incidents/:id/explain', ...base, requirePermission('incidents.read'), limit, validate({ params: TI, body: z.object({}).strict() }),
    async (req, res) => res.status(201).json(await insights.explainIncident(req.ctx, req.valid.params.id)));
  r.get('/tenants/:tenantId/policies/:id/insights', ...base, requirePermission('websites.read'), validate({ params: TI }),
    async (req, res) => res.json({ insights: await insights.latest(req.ctx, 'policy_insights', req.valid.params.id) }));
  r.post('/tenants/:tenantId/policies/:id/insights', ...base, requirePermission('websites.read'), limit, validate({ params: TI, body: z.object({}).strict() }),
    async (req, res) => res.status(201).json(await insights.policyInsights(req.ctx, req.valid.params.id)));
  return r;
}

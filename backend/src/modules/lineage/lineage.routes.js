// HTTP routes for the seed app integration, storage registry, lineage and read-only subject discovery.
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { SubjectRef } from '../subjects/subjects.js';

const T = z.object({ tenantId: z.uuid() });
const TS = T.extend({ subjectRef: SubjectRef });
const Empty = z.object({}).strict();

export function lineageRoutes({ tenantsService, lineage }) {
  const r = Router();
  const scoped = [requireAuth(), tenantContext(tenantsService)];
  const t = (path) => `/tenants/:tenantId${path}`;
  r.post(t('/integrations/seed-app'), ...scoped, requirePermission('lineage.manage'), validate({ params: T, body: Empty }), async (req, res) => {
    const out = await lineage.registerSeed(req.ctx);
    res.status(out.created ? 201 : 200).json(out);
  });
  r.get(t('/assets'), ...scoped, requirePermission('lineage.read'), validate({ params: T }), async (req, res) => {
    res.json({ assets: await lineage.listAssets(req.ctx.tenant.id) });
  });
  r.get(t('/lineage'), ...scoped, requirePermission('lineage.read'), validate({ params: T }), async (req, res) => {
    res.json(await lineage.lineage(req.ctx.tenant.id));
  });
  r.post(t('/subjects/:subjectRef/discover'), ...scoped, requirePermission('lineage.read'), validate({ params: TS, body: Empty }), async (req, res) => {
    res.json(await lineage.discover(req.ctx, req.valid.params.subjectRef));
  });
  r.get(t('/seed-data/:key'), ...scoped, requirePermission('lineage.manage'),
    validate({ params: T.extend({ key: z.string().regex(/^[a-z_]+\.[a-z_]+$/).max(40) }), query: z.object({ offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(100) }).strict() }),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json(await lineage.dump(req.ctx, req.valid.params.key, req.valid.query));
    });
  return r;
}

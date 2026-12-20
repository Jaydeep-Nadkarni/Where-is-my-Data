// HTTP routes for the seed app integration, storage registry, lineage, subject discovery and deletion (D54).
import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { SubjectRef } from '../subjects/subjects.js';

const T = z.object({ tenantId: z.uuid() });
const TS = T.extend({ subjectRef: SubjectRef });
const Empty = z.object({}).strict();

export function lineageRoutes({ tenantsService, lineage, deletion, trace, exposure, governance }) {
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
  // D61: simulated leak scenario over real storage, and the sensitive-data finder. Read-only.
  r.get(t('/exposure'), ...scoped, requirePermission('lineage.read'),
    validate({ params: T, query: z.object({ keys: z.string().regex(/^[a-z_.]+(,[a-z_.]+){0,9}$/) }).strict() }),
    async (req, res) => res.json(await exposure.blastRadius(req.ctx, [...new Set(req.valid.query.keys.split(','))])));
  // D62: retention scanner, data minimisation report, staff behaviour baseline. Read-only.
  r.get(t('/retention'), ...scoped, requirePermission('lineage.read'), validate({ params: T, query: z.object({ days: z.coerce.number().int().min(30).max(3650).optional() }).strict() }),
    async (req, res) => res.json(await governance.retention(req.ctx, { days: req.valid.query.days })));
  r.get(t('/minimisation'), ...scoped, requirePermission('lineage.read'), validate({ params: T }), async (req, res) => res.json(await governance.minimisation(req.ctx)));
  r.get(t('/staff-baseline'), ...scoped, requirePermission('incidents.read'), validate({ params: T }), async (req, res) => res.json(await governance.staffBaseline(req.ctx)));
  r.get(t('/sensitive-scan'), ...scoped, requirePermission('lineage.read'), validate({ params: T }), async (req, res) => res.json(await exposure.sensitive(req.ctx)));
  r.get(t('/seed-people'), ...scoped, requirePermission('lineage.read'),
    validate({ params: T, query: z.object({ q: z.string().max(100).default(''), offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict() }),
    async (req, res) => { res.json(await trace.people(req.ctx, req.valid.query)); });
  r.get(t('/subjects/:subjectRef/trace'), ...scoped, requirePermission('lineage.read'), validate({ params: TS }), async (req, res) => {
    res.json(await trace.trace(req.ctx, req.valid.params.subjectRef));
  });
  r.get(t('/seed-data/:key'), ...scoped, requirePermission('lineage.manage'),
    validate({ params: T.extend({ key: z.string().regex(/^[a-z_]+\.[a-z_]+$/).max(40) }), query: z.object({ offset: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(500).default(100) }).strict() }),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.json(await lineage.dump(req.ctx, req.valid.params.key, req.valid.query));
    });
  // Delete a person from the seed app's storage. The body must repeat the id as confirmation.
  r.post(t('/subjects/:subjectRef/delete'), ...scoped, requirePermission('lineage.manage'),
    validate({ params: TS, body: z.object({ confirm: z.string().max(200) }).strict() }), async (req, res) => {
      res.set('Cache-Control', 'no-store');
      res.status(201).json(await deletion.deleteSubject(req.ctx, req.valid.params.subjectRef, req.valid.body));
    });
  r.get(t('/deletions'), ...scoped, requirePermission('lineage.manage'), validate({ params: T }), async (req, res) => {
    res.json({ deletions: await deletion.list(req.ctx.tenant.id) });
  });
  const TI = T.extend({ id: z.uuid() });
  r.get(t('/deletions/:id'), ...scoped, requirePermission('lineage.manage'), validate({ params: TI }), async (req, res) => {
    res.json(await deletion.get(req.ctx.tenant.id, req.valid.params.id));
  });
  r.get(t('/deletions/:id/verify'), ...scoped, requirePermission('lineage.manage'), validate({ params: TI }), async (req, res) => {
    res.json(await deletion.verify(req.ctx.tenant.id, req.valid.params.id));
  });
  return r;
}

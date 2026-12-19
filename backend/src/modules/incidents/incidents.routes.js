import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { TRANSITIONS } from './incidents.service.js';

const STATUSES = Object.keys(TRANSITIONS);
const T = z.object({ tenantId: z.uuid() });
const TI = T.extend({ incidentId: z.uuid() });

export function incidentsRoutes({ tenantsService, incidents }) {
  const r = Router();
  const scoped = [requireAuth(), tenantContext(tenantsService)];
  const t = (p) => `/tenants/:tenantId${p}`;

  r.get(t('/incidents'), ...scoped, requirePermission('incidents.read'),
    validate({ params: T, query: z.object({ status: z.enum(STATUSES).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).strict() }),
    async (req, res) => { res.json({ incidents: await incidents.list(req.ctx.tenant.id, req.valid.query) }); });
  r.get(t('/incidents/:incidentId'), ...scoped, requirePermission('incidents.read'), validate({ params: TI }), async (req, res) => {
    res.json(await incidents.detail(req.ctx.tenant.id, req.valid.params.incidentId));
  });
  r.get(t('/incidents/:incidentId/affected'), ...scoped, requirePermission('incidents.read'),
    validate({ params: TI, query: z.object({ limit: z.coerce.number().int().min(1).max(1000).default(500), offset: z.coerce.number().int().min(0).default(0) }).strict() }),
    async (req, res) => { res.json({ subjects: await incidents.affected(req.ctx.tenant.id, req.valid.params.incidentId, req.valid.query) }); });
  r.get(t('/incidents/:incidentId/drafts'), ...scoped, requirePermission('incidents.read'), validate({ params: TI }), async (req, res) => {
    res.json(await incidents.drafts(req.ctx.tenant.id, req.valid.params.incidentId));
  });
  // Triage needs incidents.triage; decisions (confirm, false positive, containment, resolve) are checked in the service.
  r.post(t('/incidents/:incidentId/transition'), ...scoped, requirePermission('incidents.triage'),
    validate({ params: TI, body: z.object({ to: z.enum(STATUSES), note: z.string().trim().min(1).max(2000).optional() }).strict() }),
    async (req, res) => { res.json(await incidents.transition(req.ctx, req.valid.params.incidentId, req.valid.body)); });
  // Runs detection now over this server's whole outbox (the worker does the same every few seconds).
  r.post(t('/detection/run'), ...scoped, requirePermission('incidents.decide'), validate({ params: T, body: z.object({}).strict() }), async (req, res) => {
    res.json(await incidents.processOutbox());
  });
  return r;
}

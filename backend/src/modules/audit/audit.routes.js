import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from '../tenants/tenant.middleware.js';
import { withTenant } from '../../db/context.js';

const ListQuery = z.object({
  after_seq: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}).strict();

export function auditRoutes({ pool, auditService, tenantsService }) {
  const r = Router();
  const scoped = [requireAuth(), tenantContext(tenantsService)];

  r.get('/tenants/:tenantId/audit/events', ...scoped, requirePermission('audit.read'), validate({ query: ListQuery }), async (req, res) => {
    const { after_seq: afterSeq, limit } = req.valid.query;
    const events = await withTenant(pool, req.ctx.tenant.id, (c) => auditService.list(c, req.ctx.tenant.id, { afterSeq, limit }));
    res.json({ events, next_after_seq: events.length === limit ? events.at(-1).seq : null });
  });

  r.get('/tenants/:tenantId/audit/verify', ...scoped, requirePermission('audit.read'), async (req, res) => {
    res.json(await withTenant(pool, req.ctx.tenant.id, (c) => auditService.verify(c, req.ctx.tenant.id)));
  });

  r.get('/tenants/:tenantId/audit/checkpoints', ...scoped, requirePermission('audit.read'), async (req, res) => {
    res.json({ checkpoints: await withTenant(pool, req.ctx.tenant.id, (c) => auditService.listCheckpoints(c, req.ctx.tenant.id)) });
  });

  r.post('/tenants/:tenantId/audit/checkpoints', ...scoped, requirePermission('audit.checkpoint'), async (req, res) => {
    const tenantId = req.ctx.tenant.id;
    const out = await withTenant(pool, tenantId, async (c) => {
      const result = await auditService.createCheckpoint(c, tenantId);
      if (result.created) {
        // The checkpoint itself is recorded as the next chain entry (it is covered by the next checkpoint).
        await auditService.append(c, { tenantId, actor: { type: 'user', id: req.ctx.user.id }, action: 'audit.checkpoint_created', target: { type: 'checkpoint', id: result.checkpoint.id }, details: { up_to_seq: result.checkpoint.up_to_seq } });
      }
      return result;
    });
    res.status(out.created ? 201 : 200).json(out.checkpoint);
  });

  return r;
}

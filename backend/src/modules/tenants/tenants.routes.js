import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from './tenant.middleware.js';
import { ROLES } from './rbac.js';

const CreateTenant = z.object({ name: z.string().trim().min(1).max(120), mode: z.literal('enterprise') }).strict();
const AddMember = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), role: z.enum(ROLES) }).strict();
const ChangeRole = z.object({ role: z.enum(ROLES) }).strict();
const MemberParams = z.object({ tenantId: z.uuid(), userId: z.uuid() });

export function tenantsRoutes({ tenantsService }) {
  const r = Router();
  const scoped = [requireAuth(), tenantContext(tenantsService)];

  r.post('/tenants', requireAuth(), validate({ body: CreateTenant }), async (req, res) => {
    res.status(201).json(await tenantsService.createEnterpriseTenant(req.auth.user, req.valid.body));
  });

  r.get('/tenants/:tenantId', ...scoped, requirePermission('tenant.read'), (req, res) => {
    res.json({ ...req.ctx.tenant, role: req.ctx.role });
  });

  r.get('/tenants/:tenantId/members', ...scoped, requirePermission('members.read'), async (req, res) => {
    res.json({ members: await tenantsService.listMembers(req.ctx.tenant.id) });
  });

  r.post('/tenants/:tenantId/members', ...scoped, requirePermission('members.manage'), validate({ body: AddMember }), async (req, res) => {
    res.status(201).json(await tenantsService.addMember(req.ctx, req.valid.body));
  });

  r.patch('/tenants/:tenantId/members/:userId', ...scoped, requirePermission('members.manage'),
    validate({ params: MemberParams, body: ChangeRole }), async (req, res) => {
      res.json(await tenantsService.changeRole(req.ctx, req.valid.params.userId, req.valid.body.role));
    });

  // Any member may leave; removing someone else needs members.manage (checked in the service).
  r.delete('/tenants/:tenantId/members/:userId', ...scoped, validate({ params: MemberParams }), async (req, res) => {
    await tenantsService.removeMember(req.ctx, req.valid.params.userId);
    res.status(204).end();
  });

  return r;
}

// Single-user product (D51): each account has exactly one personal space, created at registration.
// No workspace creation and no members.
import { Router } from 'express';
import { requireAuth } from '../auth/auth.middleware.js';
import { tenantContext, requirePermission } from './tenant.middleware.js';

export function tenantsRoutes({ tenantsService }) {
  const r = Router();
  r.get('/tenants/:tenantId', requireAuth(), tenantContext(tenantsService), requirePermission('tenant.read'), (req, res) => {
    res.json({ ...req.ctx.tenant, role: req.ctx.role });
  });
  return r;
}

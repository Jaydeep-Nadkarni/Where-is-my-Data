import { z } from 'zod';
import { notFound, forbidden, unauthorized } from '../../utils/errors.js';
import { can } from './rbac.js';

const Uuid = z.uuid();

// Resolves :tenantId and the caller's membership. Non-members get 404 (not 403) so tenant ids
// cannot be probed. Sets req.ctx = { tenant, role, user }.
export function tenantContext(tenantsService) {
  return async (req, _res, next) => {
    try {
      if (!req.auth) return next(unauthorized());
      const id = req.params.tenantId;
      if (!Uuid.safeParse(id).success) return next(notFound('Tenant not found'));
      const m = await tenantsService.membership(id, req.auth.user.id);
      if (!m) return next(notFound('Tenant not found'));
      req.ctx = { tenant: { id: m.id, name: m.name, mode: m.mode, created_at: m.created_at }, role: m.role, user: req.auth.user };
      next();
    } catch (err) { next(err); }
  };
}

export function requirePermission(permission) {
  return (req, _res, next) => (can(req.ctx.role, permission) ? next() : next(forbidden(`Requires permission ${permission}`)));
}

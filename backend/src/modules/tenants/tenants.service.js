import * as repo from './tenants.repository.js';
import { findUserByEmail } from '../auth/auth.repository.js';
import { canAssign, can } from './rbac.js';
import { withTransaction } from '../../db/pool.js';
import { useTenant } from '../../db/context.js';
import { AppError, notFound, forbidden, conflict } from '../../utils/errors.js';

export function createTenantsService({ pool, audit }) {
  const actorOf = (user) => ({ type: 'user', id: user.id });

  // Used by registration (inside its transaction) and by POST /tenants.
  async function createTenantTx(client, { user, name, mode }) {
    const tenant = await repo.insertTenant(client, { name, mode, createdBy: user.id });
    await repo.insertMember(client, { tenantId: tenant.id, userId: user.id, role: 'owner' });
    await useTenant(client, tenant.id);
    await audit.append(client, { tenantId: tenant.id, actor: actorOf(user), action: 'tenant.created', target: { type: 'tenant', id: tenant.id }, details: { mode } });
    await audit.append(client, { tenantId: tenant.id, actor: actorOf(user), action: 'tenant.member_added', target: { type: 'user', id: user.id }, details: { role: 'owner' } });
    return { ...tenant, role: 'owner' };
  }

  async function createEnterpriseTenant(user, { name }) {
    return withTransaction(pool, (client) => createTenantTx(client, { user, name, mode: 'enterprise' }));
  }

  async function addMember(ctx, { email, role }) {
    if (ctx.tenant.mode === 'personal') throw new AppError(409, 'personal_tenant', 'Personal workspaces cannot have other members');
    if (!canAssign(ctx.role, role)) throw forbidden(`Your role cannot assign the ${role} role`);
    return withTransaction(pool, async (client) => {
      // Generic not-found: do not reveal whether an email is registered beyond what membership needs.
      const target = await findUserByEmail(client, email);
      if (!target) throw notFound('No registered user with that email');
      const added = await repo.insertMember(client, { tenantId: ctx.tenant.id, userId: target.id, role });
      if (!added) throw conflict('User is already a member');
      await useTenant(client, ctx.tenant.id);
      await audit.append(client, { tenantId: ctx.tenant.id, actor: actorOf(ctx.user), action: 'tenant.member_added', target: { type: 'user', id: target.id }, details: { role } });
      return { user_id: target.id, role };
    });
  }

  async function changeRole(ctx, targetUserId, role) {
    return withTransaction(pool, async (client) => {
      const members = await repo.lockMembers(client, ctx.tenant.id);
      const target = members.find((m) => m.user_id === targetUserId);
      if (!target) throw notFound('Member not found');
      if (!canAssign(ctx.role, target.role) || !canAssign(ctx.role, role)) throw forbidden('Your role cannot make this change');
      if (target.role === 'owner' && role !== 'owner' && members.filter((m) => m.role === 'owner').length === 1) {
        throw conflict('A tenant must keep at least one owner');
      }
      if (target.role === role) return { user_id: targetUserId, role };
      await repo.updateMemberRole(client, ctx.tenant.id, targetUserId, role);
      await useTenant(client, ctx.tenant.id);
      await audit.append(client, { tenantId: ctx.tenant.id, actor: actorOf(ctx.user), action: 'tenant.member_role_changed', target: { type: 'user', id: targetUserId }, details: { from: target.role, to: role } });
      return { user_id: targetUserId, role };
    });
  }

  async function removeMember(ctx, targetUserId) {
    return withTransaction(pool, async (client) => {
      const members = await repo.lockMembers(client, ctx.tenant.id);
      const target = members.find((m) => m.user_id === targetUserId);
      if (!target) throw notFound('Member not found');
      const self = targetUserId === ctx.user.id;
      if (!self && (!can(ctx.role, 'members.manage') || !canAssign(ctx.role, target.role))) throw forbidden('Your role cannot remove this member');
      if (target.role === 'owner' && members.filter((m) => m.role === 'owner').length === 1) throw conflict('A tenant must keep at least one owner');
      await repo.deleteMember(client, ctx.tenant.id, targetUserId);
      await useTenant(client, ctx.tenant.id);
      await audit.append(client, { tenantId: ctx.tenant.id, actor: actorOf(ctx.user), action: 'tenant.member_removed', target: { type: 'user', id: targetUserId }, details: { role: target.role } });
    });
  }

  return {
    createTenantTx,
    createEnterpriseTenant,
    addMember,
    changeRole,
    removeMember,
    membership: (tenantId, userId) => repo.findMembership(pool, tenantId, userId),
    listForUser: (userId) => repo.listTenantsForUser(pool, userId),
    listMembers: (tenantId) => repo.listMembers(pool, tenantId),
  };
}

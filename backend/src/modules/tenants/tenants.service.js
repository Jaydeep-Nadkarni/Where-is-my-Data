import * as repo from './tenants.repository.js';
import { useTenant } from '../../db/context.js';

export function createTenantsService({ pool, audit }) {
  const actorOf = (user) => ({ type: 'user', id: user.id });

  // Used by registration, inside its transaction.
  async function createTenantTx(client, { user, name, mode }) {
    const tenant = await repo.insertTenant(client, { name, mode, createdBy: user.id });
    await repo.insertMember(client, { tenantId: tenant.id, userId: user.id, role: 'owner' });
    await useTenant(client, tenant.id);
    await audit.append(client, { tenantId: tenant.id, actor: actorOf(user), action: 'tenant.created', target: { type: 'tenant', id: tenant.id }, details: { mode } });
    await audit.append(client, { tenantId: tenant.id, actor: actorOf(user), action: 'tenant.member_added', target: { type: 'user', id: user.id }, details: { role: 'owner' } });
    return { ...tenant, role: 'owner' };
  }

  return {
    createTenantTx,
    // Single-user product (D51): only the caller's own personal space is ever resolved or listed.
    membership: async (tenantId, userId) => {
      const m = await repo.findMembership(pool, tenantId, userId);
      return m && m.mode === 'personal' ? m : null;
    },
    listForUser: async (userId) => (await repo.listTenantsForUser(pool, userId)).filter((t) => t.mode === 'personal'),
  };
}

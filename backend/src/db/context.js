// Request-scoped database context. Row-level security policies read these settings, so every
// tenant-owned query must run inside withTenant() or withSystem(). Settings are transaction-local
// (set_config(..., true)) and vanish at COMMIT/ROLLBACK, so a pooled connection never leaks context.
import { withTransaction } from './pool.js';

export function withTenant(pool, tenantId, fn) {
  if (!tenantId) throw new Error('withTenant requires a tenant id');
  return withTransaction(pool, async (client) => {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    return fn(client);
  });
}

export function withSystem(pool, fn) {
  return withTransaction(pool, async (client) => {
    await client.query("SELECT set_config('app.system', 'on', true)");
    return fn(client);
  });
}

// Switch context inside an existing transaction (for flows that touch both the system chain and a tenant).
export const useTenant = (client, tenantId) => client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId ?? '']);
export const useSystem = (client, on = true) => client.query("SELECT set_config('app.system', $1, true)", [on ? 'on' : '']);

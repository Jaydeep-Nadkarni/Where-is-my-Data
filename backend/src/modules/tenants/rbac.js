// Role model. Roles are ordered; a permission names the minimum role that holds it.
export const ROLES = ['viewer', 'analyst', 'admin', 'owner'];
const rank = (role) => ROLES.indexOf(role);
export const atLeast = (role, min) => rank(role) >= rank(min) && rank(min) >= 0;

export const PERMISSIONS = Object.freeze({
  'tenant.read': 'viewer',
  'audit.read': 'analyst',
  'events.read': 'analyst',
  'members.read': 'admin',
  'members.manage': 'admin',
  'service_tokens.manage': 'admin',
  'audit.checkpoint': 'admin',
  'consent.read': 'analyst',
  'consent.manage': 'admin',
  'lineage.read': 'analyst',
  'lineage.manage': 'admin',
  'erasure.read': 'analyst',
  'erasure.manage': 'admin',
  'retention.manage': 'admin',
  'incidents.read': 'analyst',
  'incidents.triage': 'analyst',   // DETECTED → TRIAGE → INVESTIGATING
  'incidents.decide': 'admin',     // CONFIRMED / FALSE_POSITIVE / CONTAINMENT / RESOLVED
  'devices.read': 'analyst',
  'devices.manage': 'admin',
  'websites.read': 'analyst',
});

export function can(role, permission) {
  const min = PERMISSIONS[permission];
  if (!min) throw new Error(`unknown permission ${permission}`);
  return atLeast(role, min);
}

// Who may assign or change a role. Admins manage analysts and viewers; only owners touch admins and owners.
export function canAssign(actorRole, targetRole) {
  if (actorRole === 'owner') return true;
  if (actorRole === 'admin') return targetRole === 'analyst' || targetRole === 'viewer';
  return false;
}

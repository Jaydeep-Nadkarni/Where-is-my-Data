export async function insertTenant(db, { name, mode, createdBy }) {
  const { rows } = await db.query(
    'INSERT INTO tenants (name, mode, created_by) VALUES ($1, $2, $3) RETURNING id, name, mode, created_at', [name, mode, createdBy],
  );
  return rows[0];
}

export async function findTenant(db, tenantId) {
  const { rows } = await db.query('SELECT id, name, mode, created_at FROM tenants WHERE id = $1', [tenantId]);
  return rows[0] ?? null;
}

export async function findMembership(db, tenantId, userId) {
  const { rows } = await db.query(
    `SELECT t.id, t.name, t.mode, t.created_at, m.role
     FROM tenant_members m JOIN tenants t ON t.id = m.tenant_id
     WHERE m.tenant_id = $1 AND m.user_id = $2`, [tenantId, userId],
  );
  return rows[0] ?? null;
}

export async function listTenantsForUser(db, userId) {
  const { rows } = await db.query(
    `SELECT t.id, t.name, t.mode, m.role FROM tenant_members m JOIN tenants t ON t.id = m.tenant_id
     WHERE m.user_id = $1 ORDER BY t.mode DESC, t.created_at`, [userId],
  );
  return rows;
}

export async function insertMember(db, { tenantId, userId, role }) {
  const { rowCount } = await db.query(
    'INSERT INTO tenant_members (tenant_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [tenantId, userId, role],
  );
  return rowCount === 1;
}

export async function listMembers(db, tenantId) {
  const { rows } = await db.query(
    `SELECT u.id AS user_id, u.email, u.display_name, m.role, m.created_at
     FROM tenant_members m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1 ORDER BY m.created_at`, [tenantId],
  );
  return rows;
}

// Locks the tenant's membership rows so concurrent role changes cannot remove the last owner.
export async function lockMembers(db, tenantId) {
  const { rows } = await db.query('SELECT user_id, role FROM tenant_members WHERE tenant_id = $1 FOR UPDATE', [tenantId]);
  return rows;
}

export async function updateMemberRole(db, tenantId, userId, role) {
  await db.query('UPDATE tenant_members SET role = $3 WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId, role]);
}

export async function deleteMember(db, tenantId, userId) {
  await db.query('DELETE FROM tenant_members WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId]);
}

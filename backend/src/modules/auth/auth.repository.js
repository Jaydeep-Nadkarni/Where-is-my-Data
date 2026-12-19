// SQL for identities and sessions. users and sessions are global (not tenant-owned) tables.
const USER_COLS = 'id, email, display_name, status, created_at';

export async function insertUser(db, { email, passwordHash, displayName }) {
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING RETURNING ${USER_COLS}`, [email, passwordHash, displayName],
  );
  return rows[0] ?? null;
}

export async function findUserForLogin(db, email) {
  const { rows } = await db.query(`SELECT ${USER_COLS}, password_hash FROM users WHERE email = $1`, [email]);
  return rows[0] ?? null;
}

export async function findUserByEmail(db, email) {
  const { rows } = await db.query(`SELECT ${USER_COLS} FROM users WHERE email = $1`, [email]);
  return rows[0] ?? null;
}

export async function updatePasswordHash(db, userId, passwordHash) {
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, passwordHash]);
}

export async function insertSession(db, { tokenHash, userId, csrfToken, expiresAt }) {
  const { rows } = await db.query(
    `INSERT INTO sessions (token_hash, user_id, csrf_token, expires_at) VALUES ($1, $2, $3, $4) RETURNING id`,
    [tokenHash, userId, csrfToken, expiresAt],
  );
  return rows[0].id;
}

// Returns the session and its user if the session is unexpired, not idle-timed-out, and the user is active.
export async function findActiveSession(db, tokenHash, idleMs) {
  const { rows } = await db.query(
    `SELECT s.id AS session_id, s.csrf_token, s.last_seen_at, s.expires_at,
            u.id, u.email, u.display_name, u.status, u.created_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()
       AND s.last_seen_at > now() - ($2::int * interval '1 millisecond')
       AND u.status = 'active'`, [tokenHash, idleMs],
  );
  return rows[0] ?? null;
}

export async function touchSession(db, sessionId) {
  await db.query("UPDATE sessions SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - interval '60 seconds'", [sessionId]);
}

export async function deleteSession(db, sessionId) {
  await db.query('DELETE FROM sessions WHERE id = $1', [sessionId]);
}

export async function deleteExpiredSessions(db) {
  const { rowCount } = await db.query('DELETE FROM sessions WHERE expires_at <= now()');
  return rowCount;
}

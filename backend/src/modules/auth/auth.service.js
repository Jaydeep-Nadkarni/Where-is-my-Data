import * as repo from './auth.repository.js';
import { hashPassword, verifyPassword, needsRehash } from './password.js';
import { newToken, tokenHash } from '../../utils/tokens.js';
import { withTransaction } from '../../db/pool.js';
import { useSystem } from '../../db/context.js';
import { conflict, unauthorized } from '../../utils/errors.js';

export const SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000; // 12 h
export const SESSION_IDLE_MS = 30 * 60 * 1000; // 30 min

export function createAuthService({ pool, audit, tenants, passwordParams }) {
  // Computed once so unknown-email logins cost the same scrypt work as real ones (no timing oracle).
  const dummyHash = hashPassword(newToken(), passwordParams);

  async function register({ email, password, displayName }) {
    const passwordHash = await hashPassword(password, passwordParams);
    return withTransaction(pool, async (client) => {
      const user = await repo.insertUser(client, { email, passwordHash, displayName });
      if (!user) throw conflict('An account with this email already exists');
      await useSystem(client);
      await audit.append(client, { actor: { type: 'user', id: user.id }, action: 'user.registered', target: { type: 'user', id: user.id } });
      await useSystem(client, false);
      const personal = await tenants.createTenantTx(client, { user, name: 'Personal', mode: 'personal' });
      return { user, personal_tenant: personal };
    });
  }

  async function login({ email, password }) {
    const found = await repo.findUserForLogin(pool, email);
    const ok = found ? await verifyPassword(password, found.password_hash) : (await verifyPassword(password, await dummyHash), false);
    if (!ok || found.status !== 'active') {
      if (found) {
        await withTransaction(pool, async (c) => {
          await useSystem(c);
          await audit.append(c, { actor: { type: 'user', id: found.id }, action: 'auth.login_failed', target: { type: 'user', id: found.id }, details: { reason: ok ? 'disabled' : 'bad_password' } });
        });
      }
      throw unauthorized('Invalid email or password');
    }
    if (needsRehash(found.password_hash, passwordParams)) await repo.updatePasswordHash(pool, found.id, await hashPassword(password, passwordParams));

    const token = newToken('wimd_s_');
    const csrfToken = newToken();
    const sessionId = await withTransaction(pool, async (c) => {
      const id = await repo.insertSession(c, { tokenHash: tokenHash(token), userId: found.id, csrfToken, expiresAt: new Date(Date.now() + SESSION_ABSOLUTE_MS) });
      await useSystem(c);
      await audit.append(c, { actor: { type: 'user', id: found.id }, action: 'auth.login_succeeded', target: { type: 'session', id } });
      return id;
    });
    const { password_hash: _omit, ...user } = found;
    return { token, csrfToken, sessionId, user };
  }

  async function resolveSession(token) {
    if (typeof token !== 'string' || !token.startsWith('wimd_s_') || token.length > 100) return null;
    const s = await repo.findActiveSession(pool, tokenHash(token), SESSION_IDLE_MS);
    if (!s) return null;
    await repo.touchSession(pool, s.session_id);
    return {
      sessionId: s.session_id,
      csrfToken: s.csrf_token,
      user: { id: s.id, email: s.email, display_name: s.display_name, status: s.status, created_at: s.created_at },
    };
  }

  async function logout(session) {
    await withTransaction(pool, async (c) => {
      await repo.deleteSession(c, session.sessionId);
      await useSystem(c);
      await audit.append(c, { actor: { type: 'user', id: session.user.id }, action: 'auth.logout', target: { type: 'session', id: session.sessionId } });
    });
  }

  return { register, login, resolveSession, logout };
}

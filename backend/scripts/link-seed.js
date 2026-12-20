// Connects the seed app to one account's personal space (single-user product, D51).
// Usage: node scripts/link-seed.js <account email>
// Registers the seed storage registry for that space (idempotent), issues a fresh seed-hook service token,
// revokes older seed-hook tokens of that space, and writes the new token to the repo .env as WIMD_SERVICE_TOKEN.
// The token is never printed.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { loadDotEnv, REPO_ROOT } from '../src/config/env.js';
import { loadConfig } from '../src/config/index.js';
import { createPool } from '../src/db/pool.js';
import { withSystem } from '../src/db/context.js';
import { loadSigner } from '../src/modules/audit/chain.js';
import { createAuditService } from '../src/modules/audit/audit.service.js';
import { createLineageService } from '../src/modules/lineage/lineage.service.js';
import { createServiceTokenService } from '../src/modules/service-tokens/serviceTokens.js';

loadDotEnv();
const config = loadConfig();
const email = (process.argv[2] ?? '').trim().toLowerCase();
if (!email) { console.error('Usage: node scripts/link-seed.js <account email>'); process.exit(2); }

const signer = loadSigner(readFileSync(resolve(REPO_ROOT, config.auditSigningKeyPath), 'utf8'));
const pool = createPool(config.databaseUrl, { role: 'wimd_app' });
const audit = createAuditService({ signer });
try {
  const row = await withSystem(pool, async (c) => (await c.query(
    `SELECT u.id AS user_id, u.email, t.id AS tenant_id, t.name, t.mode FROM users u
     JOIN tenants t ON t.created_by = u.id AND t.mode = 'personal' WHERE lower(u.email) = $1`, [email])).rows[0]);
  if (!row) { console.error('No account with a personal space for that email.'); process.exit(1); }
  const ctx = { tenant: { id: row.tenant_id, name: row.name, mode: row.mode }, role: 'owner', user: { id: row.user_id } };

  const lineage = createLineageService({ pool, audit, getSeedDir: () => config.seedAppDir ?? null });
  const reg = await lineage.registerSeed(ctx);
  console.log(`seed app ${reg.created ? 'registered' : 'already registered'}: ${reg.assets} storage locations, ${reg.lineage_edges} lineage links`);

  const tokens = createServiceTokenService({ pool, audit });
  for (const t of await tokens.list(ctx)) if (t.source === 'seed_hook' && !t.revoked_at) await tokens.revoke(ctx, t.id);
  const { token } = await tokens.create(ctx, { name: 'seed app hook', source: 'seed_hook' });

  const envPath = join(REPO_ROOT, '.env');
  let env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  const line = `WIMD_SERVICE_TOKEN=${token}`;
  env = /^WIMD_SERVICE_TOKEN=.*$/m.test(env) ? env.replace(/^WIMD_SERVICE_TOKEN=.*$/m, line) : `${env.replace(/\s*$/, '\n')}${line}\n`;
  writeFileSync(envPath, env);
  console.log('new seed hook token written to .env (WIMD_SERVICE_TOKEN); older seed hook tokens revoked');
} finally {
  await pool.end();
}

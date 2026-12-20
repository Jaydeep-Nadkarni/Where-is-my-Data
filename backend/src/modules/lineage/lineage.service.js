// Storage registry and data lineage for integrated applications, plus subject discovery.
// The registry is copied from the verified seed manifest; discovery reads the seed's real storage through the adapter.
import { withTenant } from '../../db/context.js';
import { SEED_ASSETS, SEED_LINEAGE } from '../../adapters/seed/manifest.js';
import { createSeedAdapter } from '../../adapters/seed/seedAdapter.js';
import { getOrCreateSubject } from '../subjects/subjects.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';

export const seedNotRegistered = () => new AppError(409, 'integration_not_registered', 'Register the seed app integration for this tenant first');
const storageUnavailable = () => new AppError(503, 'integration_storage_unavailable', 'The seed app storage location is not configured on this server');

// getSeedDir: () => absolute path or null; read at call time so the location can be configured per environment.
export function createLineageService({ pool, audit, getSeedDir }) {
  function adapter() {
    const dir = getSeedDir();
    if (!dir) throw storageUnavailable();
    return createSeedAdapter({ rootDir: dir });
  }

  async function integrationFor(c, tenantId) {
    const { rows } = await c.query("SELECT id, kind, created_at FROM integrations WHERE tenant_id = $1 AND kind = 'seed_app'", [tenantId]);
    return rows[0] ?? null;
  }

  async function assetsByKey(c, tenantId) {
    const { rows } = await c.query('SELECT * FROM data_assets WHERE tenant_id = $1 ORDER BY key', [tenantId]);
    return new Map(rows.map((r) => [r.key, r]));
  }

  // Binds the (single) seed app to this tenant and records its storage registry and lineage. Idempotent per tenant.
  async function registerSeed(ctx) {
    const tenantId = ctx.tenant.id;
    return withTenant(pool, tenantId, async (c) => {
      let integration = await integrationFor(c, tenantId);
      const created = !integration;
      if (created) {
        try {
          integration = (await c.query(
            "INSERT INTO integrations (tenant_id, kind, created_by) VALUES ($1, 'seed_app', $2) RETURNING id, kind, created_at", [tenantId, ctx.user.id],
          )).rows[0];
        } catch (err) {
          if (err.code === '23505') throw conflict('The seed app is already bound to another tenant');
          throw err;
        }
      }
      for (const a of SEED_ASSETS) {
        await c.query(
          `INSERT INTO data_assets (tenant_id, integration_id, key, name, storage_type, location, subject_key, personal_fields, business_fields,
             discovery_method, erasure_strategy, verification_method)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (tenant_id, key) DO NOTHING`,
          [tenantId, integration.id, a.key, a.name, a.storage_type, a.location, a.subject_key, a.personal_fields, a.business_fields,
            a.discovery_method, a.erasure_strategy, a.verification_method],
        );
      }
      const assets = await assetsByKey(c, tenantId);
      for (const [from, to, relation, evidence] of SEED_LINEAGE) {
        await c.query(
          `INSERT INTO data_lineage (tenant_id, from_asset_id, to_asset_id, relation, evidence) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (from_asset_id, to_asset_id, relation) DO NOTHING`,
          [tenantId, assets.get(from).id, assets.get(to).id, relation, evidence],
        );
      }
      if (created) {
        await audit.append(c, { tenantId, actor: { type: 'user', id: ctx.user.id }, action: 'integration.registered',
          target: { type: 'integration', id: integration.id }, details: { kind: 'seed_app', assets: SEED_ASSETS.length, lineage_edges: SEED_LINEAGE.length } });
      }
      return { integration, created, assets: assets.size, lineage_edges: SEED_LINEAGE.length };
    });
  }

  const listAssets = (tenantId) => withTenant(pool, tenantId, async (c) => (await c.query(
    `SELECT id, key, name, storage_type, location, subject_key, personal_fields, business_fields, discovery_method, erasure_strategy,
            verification_method, created_at FROM data_assets WHERE tenant_id = $1 ORDER BY key`, [tenantId],
  )).rows);

  const lineage = (tenantId) => withTenant(pool, tenantId, async (c) => {
    const nodes = (await c.query('SELECT id, key, name, storage_type FROM data_assets WHERE tenant_id = $1 ORDER BY key', [tenantId])).rows;
    const edges = (await c.query(
      `SELECT l.id, f.key AS from_key, t.key AS to_key, l.relation, l.evidence FROM data_lineage l
       JOIN data_assets f ON f.id = l.from_asset_id JOIN data_assets t ON t.id = l.to_asset_id WHERE l.tenant_id = $1 ORDER BY f.key, t.key`, [tenantId],
    )).rows;
    return { nodes, edges, evidence_level: 'verified_by_inspection' };
  });

  // Read-only discovery for one subject. Returns locators and counts only: no personal values leave the adapter.
  async function discover(ctx, subjectRef) {
    const tenantId = ctx.tenant.id;
    await withTenant(pool, tenantId, async (c) => { if (!(await integrationFor(c, tenantId))) throw seedNotRegistered(); });
    const a = adapter();
    const identity = a.resolveIdentity(subjectRef);
    if (!identity) throw notFound('Subject not found in the seed app');
    const found = a.discover(identity);
    const summary = summarise(found);
    await withTenant(pool, tenantId, async (c) => audit.append(c, { tenantId, actor: { type: 'user', id: ctx.user.id }, action: 'subject.discovered',
      target: { type: 'data_subject', id: (await getOrCreateSubject(c, tenantId, subjectRef)).id }, details: { total: summary.total, uncertain: summary.uncertain, assets_with_data: summary.assets_with_data } }));
    return { subject_ref: subjectRef, identifiers_used: identifierTypes(identity), ...summary, assets: found };
  }

  // Owner-only read of the seed app's stored data, page by page. Audited (counts only).
  async function dump(ctx, key, { offset, limit }) {
    const tenantId = ctx.tenant.id;
    await withTenant(pool, tenantId, async (c) => { if (!(await integrationFor(c, tenantId))) throw seedNotRegistered(); });
    const out = adapter().dump(key, { offset, limit });
    if (!out) throw notFound('Unknown storage location');
    await withTenant(pool, tenantId, (c) => audit.append(c, { tenantId, actor: { type: 'user', id: ctx.user.id }, action: 'seed_data.viewed',
      target: { type: 'data_asset', id: key }, details: { offset, rows: out.rows.length } }));
    return { key, offset, limit, ...out };
  }

  return { registerSeed, listAssets, dump, lineage, discover, adapter, integrationFor, assetsByKey };
}

export function summarise(found) {
  let total = 0; let uncertain = 0; const withData = []; const errors = [];
  for (const [key, v] of Object.entries(found)) {
    if (v.error) { errors.push(key); continue; }
    total += v.found; uncertain += v.uncertain;
    if (v.found) withData.push(key);
  }
  return { total, uncertain, assets_with_data: withData, assets_with_errors: errors };
}

// Which identifier kinds were available as match keys (never their values).
export const identifierTypes = (identity) => ['subject_id', identity.email && 'email', identity.phone_e164 && 'phone'].filter(Boolean);

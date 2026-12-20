// Per-person trace (D56): for one seed customer, where their data is stored, how it was copied between those places
// (the verified lineage edges), who read or exported it (seed telemetry, actor ids unverified), which incidents
// included them, and what they were told or asked. Read-only. Places come from the adapter's discovery; nothing is
// claimed about systems outside the seed app.
import { withTenant } from '../../db/context.js';
import { SEED_ASSETS, SEED_LINEAGE } from '../../adapters/seed/manifest.js';
import { notFound } from '../../utils/errors.js';
import { seedNotRegistered } from './lineage.service.js';

const ASSET = Object.fromEntries(SEED_ASSETS.map((a) => [a.key, a]));

export function createTraceService({ pool, lineage }) {
  async function requireSeed(tenantId) {
    await withTenant(pool, tenantId, async (c) => {
      if (!(await lineage.integrationFor(c, tenantId))) throw seedNotRegistered();
    });
  }

  async function people(ctx, query) {
    await requireSeed(ctx.tenant.id);
    return lineage.adapter().people(query);
  }

  async function trace(ctx, ref) {
    const tenantId = ctx.tenant.id;
    await requireSeed(tenantId);
    const a = lineage.adapter();
    const identity = a.resolveIdentity(ref);
    if (!identity) throw notFound('Person not found in the seed app');
    const found = a.discover(identity);
    const stored = Object.entries(found).map(([key, v]) => ({
      key, name: ASSET[key]?.name ?? key, storage_type: ASSET[key]?.storage_type, fields: ASSET[key]?.personal_fields ?? [],
      found: v.found ?? 0, uncertain: v.uncertain ?? 0, error: v.error ?? null,
      matched_by: [...new Set((v.locators ?? []).map((l) => l.matched_by).filter(Boolean))],
    }));
    const has = new Set(stored.filter((s) => s.found > 0).map((s) => s.key));
    const flows = SEED_LINEAGE.filter(([from, to]) => has.has(from) && has.has(to)).map(([from, to, relation, evidence]) => ({ from, to, relation, evidence }));

    return withTenant(pool, tenantId, async (c) => {
      // Events that name this person directly, or list them among exported records.
      const accesses = (await c.query(
        `SELECT type, actor_id, bool_and(actor_verified) AS actor_verified, count(*)::int AS times, min(occurred_at) AS first_seen, max(occurred_at) AS last_seen,
                (array_agg(payload->'columns') FILTER (WHERE payload ? 'columns'))[1] AS columns,
                bool_or(payload->>'subject_ref' IS NULL) AS in_bulk
         FROM ingested_events
         WHERE tenant_id = $1 AND (payload->>'subject_ref' = $2 OR (jsonb_typeof(payload->'record_ids') = 'array' AND payload->'record_ids' ? $2))
         GROUP BY type, actor_id ORDER BY max(occurred_at) DESC LIMIT 50`, [tenantId, ref])).rows;
      const incidents = (await c.query(
        `SELECT i.id, i.title, i.status, i.severity, a.fields, a.basis, i.last_seen FROM incident_affected_subjects a JOIN incidents i ON i.id = a.incident_id
         WHERE a.tenant_id = $1 AND a.subject_ref = $2 ORDER BY i.last_seen DESC LIMIT 20`, [tenantId, ref])).rows;
      const subject = (await c.query('SELECT id, erased_at FROM data_subjects WHERE tenant_id = $1 AND external_ref = $2', [tenantId, ref])).rows[0];
      const messages = subject ? (await c.query('SELECT kind, subject_line, read_at, created_at FROM subject_messages WHERE subject_id = $1 ORDER BY created_at DESC LIMIT 20', [subject.id])).rows : [];
      const requests = subject ? (await c.query('SELECT kind, status, created_at, decided_at FROM subject_requests WHERE subject_id = $1 ORDER BY created_at DESC LIMIT 20', [subject.id])).rows : [];
      const deletions = (await c.query("SELECT id, status, created_at FROM deletion_requests WHERE tenant_id = $1 AND subject_id = (SELECT id FROM data_subjects WHERE tenant_id = $1 AND external_ref = $2) ORDER BY created_at DESC LIMIT 5", [tenantId, ref])).rows;
      return {
        subject_ref: ref, name: identity.name, erased_at: subject?.erased_at ?? null,
        stored, flows, accesses, incidents, messages, requests, deletions,
        evidence: { stored: 'verified by reading the seed app files now', flows: 'verified by inspecting the seed app code', accesses: 'reported by the seed app; actor ids not verified' },
      };
    });
  }

  return { people, trace };
}

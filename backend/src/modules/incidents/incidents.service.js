// Incidents: detection over the event outbox, affected-subject calculation, a human-driven lifecycle, and drafts.
// The worker can only create incidents in DETECTED; every later status is set by a named person.
import { withTenant } from '../../db/context.js';
import { bulkExport, readBurst, THRESHOLDS } from './rules.js';
import { AppError, notFound, forbidden } from '../../utils/errors.js';
import { can } from '../tenants/rbac.js';

export const TRANSITIONS = Object.freeze({
  DETECTED: ['TRIAGE', 'FALSE_POSITIVE'],
  TRIAGE: ['INVESTIGATING', 'FALSE_POSITIVE'],
  INVESTIGATING: ['CONFIRMED', 'FALSE_POSITIVE'],
  CONFIRMED: ['CONTAINMENT'],
  CONTAINMENT: ['RESOLVED'],
  FALSE_POSITIVE: ['RESOLVED'],
  RESOLVED: [],
});
const DECISIONS = new Set(['CONFIRMED', 'FALSE_POSITIVE', 'CONTAINMENT', 'RESOLVED']);
const CONFIRMED_STATES = new Set(['CONFIRMED', 'CONTAINMENT']);
const BATCH = 200;

export function createIncidentsService({ pool, audit, lineage, logger, onChange }) {
  // Personal fields per seed table, from the tenant's storage registry (falls back to none if not registered).
  async function personalFields(c, tenantId) {
    const { rows } = await c.query("SELECT key, personal_fields FROM data_assets WHERE tenant_id = $1 AND key LIKE 'sqlite.%'", [tenantId]);
    return new Map(rows.map((r) => [r.key.slice('sqlite.'.length), r.personal_fields]));
  }

  // Deterministic: users rows are subjects; orders/tickets map to their owner through the seed database.
  function affectedFrom(finding, pf) {
    const fields = finding.columns.filter((col) => (pf.get(finding.table) ?? []).includes(col));
    if (finding.table === 'users') {
      return { status: 'complete', subjects: finding.recordIds.map(String).map((ref) => ({ ref, fields, basis: `users row ${finding.rule === 'bulk_export' ? 'exported' : 'read'}` })) };
    }
    try {
      const { owners, unknown } = lineage.adapter().ownersOf(finding.table, finding.recordIds);
      const basis = finding.table === 'orders' ? 'owner of exported order' : 'owner of exported ticket';
      return { status: unknown.length ? 'partial' : 'complete', subjects: [...owners.keys()].map((ref) => ({ ref, fields, basis })) };
    } catch {
      return { status: 'partial', subjects: [] }; // seed storage unavailable: affected set could not be computed
    }
  }

  async function evaluate(c, e) {
    const out = [];
    const f1 = bulkExport(e);
    if (f1) out.push(f1);
    if (e.type === 'seed.user_read' && e.payload?.subject_ref && Number(e.payload.rows) > 0) {
      const { rows } = await c.query(
        `SELECT DISTINCT payload->>'subject_ref' AS ref FROM ingested_events
         WHERE tenant_id = $1 AND type = 'seed.user_read' AND actor_id = $2 AND (payload->>'rows')::int > 0
           AND occurred_at > $3::timestamptz - make_interval(mins => $4) AND occurred_at <= $3::timestamptz`,
        [e.tenant_id, e.actor_id, e.occurred_at, THRESHOLDS.readBurstWindowMinutes],
      );
      const f2 = readBurst(e, rows.length, rows.map((r) => r.ref));
      if (f2) out.push(f2);
    }
    return out;
  }

  async function record(c, e, finding, pf) {
    const tenantId = e.tenant_id;
    const affected = affectedFrom(finding, pf);
    const fields = [...new Set(affected.subjects.flatMap((s) => s.fields))];
    const open = (await c.query(
      "SELECT id FROM incidents WHERE tenant_id = $1 AND dedup_key = $2 AND status IN ('DETECTED','TRIAGE','INVESTIGATING') FOR UPDATE", [tenantId, finding.dedupKey],
    )).rows[0];
    let id;
    if (open) {
      id = open.id;
      await c.query(
        `UPDATE incidents SET last_seen = GREATEST(last_seen, $2), first_seen = LEAST(first_seen, $2), event_count = event_count + 1,
           record_count = record_count + $3, fields = ARRAY(SELECT DISTINCT unnest(fields || $4::text[]) ORDER BY 1),
           severity = CASE WHEN $5 = 'high' THEN 'high' ELSE severity END,
           affected_status = CASE WHEN $6 = 'partial' THEN 'partial' ELSE affected_status END WHERE id = $1`,
        [id, e.occurred_at, finding.rows, fields, finding.severity, affected.status],
      );
    } else {
      id = (await c.query(
        `INSERT INTO incidents (tenant_id, rule, dedup_key, severity, confidence, title, detection_reason, source, actor_id, actor_verified,
           resource, fields, record_count, affected_status, event_count, first_seen, last_seen)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,1,$15,$15) RETURNING id`,
        [tenantId, finding.rule, finding.dedupKey, finding.severity, finding.confidence, finding.title, finding.reason, e.source, e.actor_id,
          e.actor_verified, finding.resource, [...fields].sort(), finding.rows, affected.status, e.occurred_at],
      )).rows[0].id;
      await c.query("INSERT INTO incident_history (tenant_id, incident_id, to_status, actor_type, actor_id, note) VALUES ($1,$2,'DETECTED','system','detector',$3)",
        [tenantId, id, finding.reason]);
      await audit.append(c, { tenantId, actor: { type: 'system', id: 'detector' }, action: 'incident.detected', target: { type: 'incident', id },
        details: { rule: finding.rule, severity: finding.severity, event_id: e.event_id } });
    }
    await c.query(
      `INSERT INTO incident_evidence (tenant_id, incident_id, event_id, summary) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [tenantId, id, e.event_id, { type: e.type, actor_id: e.actor_id, actor_verified: e.actor_verified, occurred_at: new Date(e.occurred_at).toISOString(),
        resource: finding.resource, rows: finding.rows, columns: finding.columns }],
    );
    for (const s of affected.subjects) {
      await c.query(
        `INSERT INTO incident_affected_subjects (tenant_id, incident_id, subject_ref, fields, basis) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (incident_id, subject_ref) DO UPDATE SET fields = ARRAY(SELECT DISTINCT unnest(incident_affected_subjects.fields || EXCLUDED.fields) ORDER BY 1)`,
        [tenantId, id, s.ref, s.fields, s.basis],
      );
    }
    return { id, created: !open };
  }

  // Processes one batch of unprocessed events for one tenant. Safe to run in several processes (SKIP LOCKED).
  async function processTenant(tenantId) {
    return withTenant(pool, tenantId, async (c) => {
      const { rows: events } = await c.query(
        `SELECT * FROM ingested_events WHERE tenant_id = $1 AND processed_at IS NULL ORDER BY occurred_at, event_id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`, [tenantId],
      );
      if (!events.length) return { processed: 0, incidents_created: 0, incidents_updated: 0 };
      const pf = await personalFields(c, tenantId);
      let created = 0; let updated = 0;
      for (const e of events) {
        for (const finding of await evaluate(c, e)) {
          const r = await record(c, e, finding, pf);
          if (r.created) created += 1; else updated += 1;
        }
      }
      await c.query('UPDATE ingested_events SET processed_at = now() WHERE event_id = ANY($1::uuid[])', [events.map((e) => e.event_id)]);
      return { processed: events.length, incidents_created: created, incidents_updated: updated };
    });
  }

  async function processOutbox() {
    const { rows } = await pool.query('SELECT wimd_tenants_with_pending_events() AS id');
    const totals = { tenants: rows.length, processed: 0, incidents_created: 0, incidents_updated: 0 };
    for (const { id } of rows) {
      for (;;) {
        const r = await processTenant(id);
        totals.processed += r.processed; totals.incidents_created += r.incidents_created; totals.incidents_updated += r.incidents_updated;
        if (r.incidents_created || r.incidents_updated) onChange?.(id);
        if (r.processed < BATCH) break;
      }
    }
    return totals;
  }

  // In-process poller. Several backend processes may run it; SKIP LOCKED prevents double processing.
  function startWorker({ intervalMs = 5000 } = {}) {
    let running = false;
    const timer = setInterval(async () => {
      if (running) return;
      running = true;
      try { const t = await processOutbox(); if (t.processed) logger?.info(t, 'detection batch'); } catch (err) { logger?.error({ err: err.message }, 'detection worker failed'); } finally { running = false; }
    }, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  // ── reads ──
  const list = (tenantId, { status, limit = 50 }) => withTenant(pool, tenantId, async (c) => (await c.query(
    `SELECT i.*, (SELECT count(*)::int FROM incident_affected_subjects a WHERE a.incident_id = i.id) AS affected_subjects
     FROM incidents i WHERE i.tenant_id = $1 AND ($2::text IS NULL OR i.status = $2) ORDER BY i.last_seen DESC LIMIT $3`, [tenantId, status ?? null, limit],
  )).rows.map(view));

  async function load(c, tenantId, id, lock = false) {
    const r = (await c.query(`SELECT * FROM incidents WHERE tenant_id = $1 AND id = $2${lock ? ' FOR UPDATE' : ''}`, [tenantId, id])).rows[0];
    if (!r) throw notFound('Incident not found');
    return r;
  }

  const detail = (tenantId, id) => withTenant(pool, tenantId, async (c) => {
    const i = await load(c, tenantId, id);
    const evidence = (await c.query('SELECT event_id, summary, added_at FROM incident_evidence WHERE incident_id = $1 ORDER BY added_at', [id])).rows;
    const history = (await c.query('SELECT from_status, to_status, actor_type, actor_id, note, at FROM incident_history WHERE incident_id = $1 ORDER BY id', [id])).rows;
    const summary = await affectedSummary(c, id);
    return { ...view(i), evidence, history, affected: summary, allowed_transitions: TRANSITIONS[i.status] };
  });

  async function affectedSummary(c, id) {
    const { rows } = await c.query(
      `SELECT count(*)::int AS subjects, COALESCE(array_agg(DISTINCT f ORDER BY f) FILTER (WHERE f IS NOT NULL), '{}') AS fields
       FROM incident_affected_subjects a LEFT JOIN LATERAL unnest(a.fields) f ON true WHERE a.incident_id = $1`, [id],
    );
    const byField = (await c.query(
      'SELECT f AS field, count(*)::int AS subjects FROM incident_affected_subjects a, unnest(a.fields) f WHERE a.incident_id = $1 GROUP BY f ORDER BY f', [id],
    )).rows;
    return { subjects: (await c.query('SELECT count(*)::int AS n FROM incident_affected_subjects WHERE incident_id = $1', [id])).rows[0].n, fields: rows[0].fields, by_field: byField };
  }

  const affected = (tenantId, id, { limit = 500, offset = 0 }) => withTenant(pool, tenantId, async (c) => {
    await load(c, tenantId, id);
    return (await c.query('SELECT subject_ref, fields, basis FROM incident_affected_subjects WHERE incident_id = $1 ORDER BY subject_ref LIMIT $2 OFFSET $3', [id, limit, offset])).rows;
  });

  async function transition(ctx, id, { to, note }) {
    const tenantId = ctx.tenant.id;
    if (DECISIONS.has(to) && !can(ctx.role, 'incidents.decide')) throw forbidden('Requires permission incidents.decide');
    if (DECISIONS.has(to) && !note) throw new AppError(422, 'validation_failed', 'A note is required for this decision', [{ in: 'body', path: 'note', message: 'required' }]);
    return withTenant(pool, tenantId, async (c) => {
      const i = await load(c, tenantId, id, true);
      if (!TRANSITIONS[i.status].includes(to)) throw new AppError(409, 'invalid_transition', `Cannot move from ${i.status} to ${to}`, { allowed: TRANSITIONS[i.status] });
      const row = (await c.query('UPDATE incidents SET status = $2 WHERE id = $1 RETURNING *', [id, to])).rows[0];
      await c.query('INSERT INTO incident_history (tenant_id, incident_id, from_status, to_status, actor_type, actor_id, note) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [tenantId, id, i.status, to, 'user', ctx.user.id, note ?? null]);
      await audit.append(c, { tenantId, actor: { type: 'user', id: ctx.user.id }, action: 'incident.status_changed', target: { type: 'incident', id }, details: { from: i.status, to } });
      return view(row);
    });
  }

  // Plain-language drafts. Nothing is sent. Wording depends on whether a person has confirmed the incident.
  const drafts = (tenantId, id) => withTenant(pool, tenantId, async (c) => {
    const i = await load(c, tenantId, id);
    const a = await affectedSummary(c, id);
    const confirmed = CONFIRMED_STATES.has(i.status) || (i.status === 'RESOLVED' && (await c.query("SELECT 1 FROM incident_history WHERE incident_id = $1 AND to_status = 'CONFIRMED'", [id])).rowCount > 0);
    const state = confirmed ? 'confirmed' : (i.status === 'FALSE_POSITIVE' ? 'false_positive' : 'suspected');
    const fieldList = a.fields.length ? a.fields.join(', ') : 'no personal fields identified';
    const when = `${new Date(i.first_seen).toISOString()} to ${new Date(i.last_seen).toISOString()}`;
    const header = `DRAFT, not sent. Incident status: ${i.status} (${state}).`;
    return {
      state, sent: false,
      internal_alert: `${header}\n${i.title}. ${i.detection_reason}. ${a.subjects} people may be affected; fields involved: ${fieldList}. `
        + `The actor id was reported by the integrated application and is not verified. Review the evidence before deciding.`,
      affected_person_notice: confirmed
        ? `${header}\nWe are writing to tell you about an incident involving your personal data. Between ${when}, your ${fieldList} were accessed `
          + `in a way that was not authorised. We have taken steps to contain it. You can contact us to ask what data we hold about you.`
        : `${header}\nNo notice should be sent to affected people while the incident is ${state}. A notice can be drafted after a person confirms it.`,
      regulator_report: {
        draft: true, sent: false, status: i.status, assessment: state,
        nature: i.title, detection_reason: i.detection_reason, detection_method: `deterministic rule '${i.rule}' (confidence ${i.confidence}, not a measured accuracy)`,
        period: { first_seen: i.first_seen, last_seen: i.last_seen },
        source_system: i.source, resource: i.resource, actor: { id: i.actor_id, verified: i.actor_verified },
        records_accessed: i.record_count, affected_subjects: a.subjects, affected_subjects_complete: i.affected_status === 'complete',
        personal_fields: a.fields, by_field: a.by_field,
        containment: i.status === 'CONTAINMENT' || i.status === 'RESOLVED' ? 'recorded in incident history' : 'not yet recorded',
        note: 'Prepared from platform evidence for human review. Legal obligations and deadlines must be assessed by the organisation.',
      },
    };
  });

  function view(i) { const { tenant_id: _t, dedup_key: _d, ...rest } = i; return { ...rest, confidence: Number(rest.confidence) }; }

  return { processOutbox, processTenant, startWorker, list, detail, affected, transition, drafts };
}

// Deterministic detection rules over ingested seed telemetry. Each rule returns null or a finding.
// Confidence values are fixed per rule and describe how specific the rule is; they are NOT measured accuracy
// (there is no labelled evaluation set yet).
export const THRESHOLDS = Object.freeze({
  bulkExportRows: 50,          // one export of at least this many rows
  readBurstSubjects: 20,       // distinct profiles read by one actor ...
  readBurstWindowMinutes: 10,  // ... within this window
});

// Columns that make an access more serious. Field names come from the seed schema.
export const SENSITIVE_FIELDS = new Set(['email', 'phone', 'dob', 'address', 'pincode', 'ship_address', 'ship_phone', 'message']);
const EXPORTABLE = new Set(['users', 'orders', 'tickets']);

export function bulkExport(e) {
  if (e.type !== 'seed.admin_export') return null;
  const p = e.payload ?? {};
  if (!EXPORTABLE.has(p.table) || !(Number(p.rows) >= THRESHOLDS.bulkExportRows)) return null;
  const columns = Array.isArray(p.columns) ? p.columns.map(String) : [];
  const sensitive = columns.filter((c) => SENSITIVE_FIELDS.has(c));
  return {
    rule: 'bulk_export',
    dedupKey: `bulk_export:${e.actor_id}:${p.table}`,
    severity: sensitive.length ? 'high' : 'medium',
    confidence: 0.9,
    title: `Bulk export of the ${p.table} table`,
    reason: `Actor ${e.actor_id} exported ${p.rows} rows of ${p.table} in one request (threshold ${THRESHOLDS.bulkExportRows})`
      + (sensitive.length ? `, including sensitive columns: ${sensitive.join(', ')}` : ''),
    resource: `seed:${p.table}`,
    table: p.table,
    columns,
    recordIds: Array.isArray(p.record_ids) ? p.record_ids : [],
    rows: Number(p.rows),
  };
}

// recentDistinct: number of distinct subjects this actor read in the window, including this event.
export function readBurst(e, recentDistinct, subjectsInWindow) {
  if (e.type !== 'seed.user_read' || recentDistinct < THRESHOLDS.readBurstSubjects) return null;
  const columns = Array.isArray(e.payload?.columns) ? e.payload.columns.map(String) : [];
  return {
    rule: 'profile_read_burst',
    dedupKey: `profile_read_burst:${e.actor_id}`,
    severity: 'medium',
    confidence: 0.7,
    title: 'Unusual number of customer profiles read',
    reason: `Actor ${e.actor_id} read ${recentDistinct} distinct customer profiles within ${THRESHOLDS.readBurstWindowMinutes} minutes (threshold ${THRESHOLDS.readBurstSubjects})`,
    resource: 'seed:users',
    table: 'users',
    columns,
    recordIds: subjectsInWindow,
    rows: 1,
  };
}

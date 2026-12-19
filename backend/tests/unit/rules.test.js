import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bulkExport, readBurst, THRESHOLDS } from '../../src/modules/incidents/rules.js';
import { TRANSITIONS } from '../../src/modules/incidents/incidents.service.js';

const e = (type, payload) => ({ type, actor_id: 'staff_9', payload });

test('bulk export rule: threshold, table allowlist, severity from sensitive columns', () => {
  assert.equal(bulkExport(e('seed.admin_export', { table: 'users', rows: THRESHOLDS.bulkExportRows - 1, columns: ['email'] })), null);
  assert.equal(bulkExport(e('seed.admin_export', { table: 'other', rows: 999, columns: [] })), null);
  assert.equal(bulkExport(e('seed.user_read', { table: 'users', rows: 999 })), null);
  assert.equal(bulkExport(e('seed.admin_export', { table: 'orders', rows: 60, columns: ['id', 'item'] })).severity, 'medium');
  const f = bulkExport(e('seed.admin_export', { table: 'users', rows: 500, columns: ['id', 'email', 'phone'] }));
  assert.equal(f.severity, 'high');
  assert.equal(f.dedupKey, 'bulk_export:staff_9:users');
});

test('read burst rule fires only at the threshold', () => {
  assert.equal(readBurst(e('seed.user_read', {}), THRESHOLDS.readBurstSubjects - 1, []), null);
  assert.equal(readBurst(e('seed.user_read', {}), THRESHOLDS.readBurstSubjects, ['a']).rule, 'profile_read_burst');
});

test('lifecycle never skips investigation before confirmation and RESOLVED is final', () => {
  assert.ok(!TRANSITIONS.DETECTED.includes('CONFIRMED'));
  assert.ok(!TRANSITIONS.TRIAGE.includes('CONFIRMED'));
  assert.deepEqual(TRANSITIONS.RESOLVED, []);
});

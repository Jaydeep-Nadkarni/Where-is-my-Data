import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEnvelope, ApiError } from '../src/index.js';

const valid = () => ({
  event_id: randomUUID(),
  source: 'seed_hook',
  type: 'seed.admin_export',
  occurred_at: '2026-12-20T10:00:00+05:30',
  actor: { type: 'staff', id: 'staff_9', verified: false },
  evidence_level: 3,
  payload: { table: 'users', row_count: 500 },
});

test('accepts a well-formed event envelope', () => {
  assert.equal(EventEnvelope.safeParse(valid()).success, true);
});

test('rejects unknown top-level keys (strict)', () => {
  assert.equal(EventEnvelope.safeParse({ ...valid(), extra: 1 }).success, false);
});

test('rejects bad event type, evidence level, source and timestamp', () => {
  assert.equal(EventEnvelope.safeParse({ ...valid(), type: 'Export' }).success, false);
  assert.equal(EventEnvelope.safeParse({ ...valid(), evidence_level: 4 }).success, false);
  assert.equal(EventEnvelope.safeParse({ ...valid(), source: 'browser' }).success, false);
  assert.equal(EventEnvelope.safeParse({ ...valid(), occurred_at: 'yesterday' }).success, false);
});

test('actor must state whether it is verified', () => {
  const e = valid(); delete e.actor.verified;
  assert.equal(EventEnvelope.safeParse(e).success, false);
});

test('API error shape', () => {
  assert.equal(ApiError.safeParse({ error: { code: 'not_found', message: 'x' } }).success, true);
  assert.equal(ApiError.safeParse({ message: 'x' }).success, false);
});

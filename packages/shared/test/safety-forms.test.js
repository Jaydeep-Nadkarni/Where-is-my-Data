import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreSite, WARN_BELOW } from '../src/safety.js';
import { classifyField, kindsInForm } from '../src/forms.js';

test('a clean https site scores 100 with no deductions', () => {
  const r = scoreSite({ thirdParties: 2 });
  assert.equal(r.score, 100);
  assert.equal(r.level, 'good');
  assert.deepEqual(r.deductions, []);
});

test('every point lost is explained, and risky sites warn', () => {
  const r = scoreSite({
    insecure: true, thirdParties: 14,
    trackers: [{ category: 'session_replay', entity: 'Hotjar' }, { category: 'advertising', entity: 'Google' }, { category: 'social', entity: 'Meta' }],
    formKinds: ['email', 'card_number'],
  });
  assert.equal(r.score, 100 - r.deductions.reduce((a, d) => a + d.points, 0));
  assert.ok(r.deductions.every((d) => d.reason && d.evidence && d.points > 0));
  assert.ok(r.score < WARN_BELOW);
  assert.equal(r.warn, true);
  assert.ok(r.deductions.some((d) => /may be able to see it/.test(d.reason) && /inferred/.test(d.evidence)), 'inference is labelled');
});

test('tracker deductions are capped and the score never goes below 0', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ category: 'advertising', entity: `Ad${i}` }));
  const r = scoreSite({ insecure: true, formInsecure: true, thirdParties: 100, trackers: [...many, { category: 'session_replay', entity: 'X' }], formKinds: ['password'] });
  assert.ok(r.score >= 0);
  assert.equal(r.deductions.find((d) => /advertising/.test(d.reason)).points, 32);
});

test('fields are classified from attributes, never values', () => {
  assert.equal(classifyField({ type: 'email' }), 'email');
  assert.equal(classifyField({ type: 'text', name: 'mobile_number' }), 'phone');
  assert.equal(classifyField({ type: 'text', autocomplete: 'shipping street-address' }), 'address');
  assert.equal(classifyField({ type: 'text', name: 'aadhaar' }), 'government_id');
  assert.equal(classifyField({ type: 'text', id: 'cardNumber', label: 'Card number' }), 'card_number');
  assert.equal(classifyField({ type: 'text', name: 'fullName' }), 'name');
  assert.equal(classifyField({ type: 'text', name: 'pincode' }), 'postal_code');
  assert.equal(classifyField({ type: 'password' }), 'password');
  assert.equal(classifyField({ type: 'search', name: 'q' }), null);
  assert.equal(classifyField({ type: 'hidden', name: 'email' }), null);
  assert.equal(classifyField({ type: 'text', name: 'coupon' }), null);
});

test('only filled fields count', () => {
  assert.deepEqual(kindsInForm([
    { type: 'email', filled: true }, { type: 'tel', filled: false }, { type: 'text', name: 'first_name', filled: true },
  ]), ['email', 'name']);
});

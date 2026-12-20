import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalisePhone, redactText, strongMatchInText } from '../../src/adapters/seed/identity.js';


test('every seed phone format normalises to the same E.164 number', () => {
  for (const f of ['9999912402', '+91 99999 12402', '099999-12402', '+91-9999912402']) assert.equal(normalisePhone(f), '+919999912402', f);
  assert.equal(normalisePhone('12345'), null);
  assert.equal(normalisePhone(null), null);
});

test('text matching uses strong identifiers only; names are redacted only on request', () => {
  const id = { email: 'a.b402@example.com', phone_e164: '+919999912402', name: 'Ananya Kulkarni', address: '12, 4th Cross' };
  assert.equal(strongMatchInText('call me on 099999-12402', id), 'phone');
  assert.equal(strongMatchInText('Ananya Kulkarni wrote in', id), null);
  assert.equal(redactText('Ananya Kulkarni +91 99999 12402', id), 'Ananya Kulkarni [redacted]');
  assert.equal(redactText('Ananya Kulkarni +91 99999 12402', id, { includeSoftValues: true }), '[redacted] [redacted]');
});

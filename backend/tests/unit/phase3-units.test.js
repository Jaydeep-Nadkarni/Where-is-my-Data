import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { loadSigner } from '../../src/modules/audit/chain.js';
import { normalisePhone, redactText, strongMatchInText } from '../../src/adapters/seed/identity.js';
import { pseudonymFor } from '../../src/adapters/seed/seedAdapter.js';
import { CERTIFICATE_DOMAIN } from '../../src/modules/erasure/erasure.service.js';

const signer = loadSigner(generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }));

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

test('pseudonyms are stable per request and differ between requests', () => {
  assert.equal(pseudonymFor('r1', 'user_402'), pseudonymFor('r1', 'user_402'));
  assert.notEqual(pseudonymFor('r1', 'user_402'), pseudonymFor('r2', 'user_402'));
  assert.match(pseudonymFor('r1', 'user_402'), /^erased_[0-9a-f]{12}$/);
});

test('certificate signatures are domain-separated from audit checkpoints', () => {
  const payload = { a: 1 };
  const sig = signer.signDocument(CERTIFICATE_DOMAIN, payload);
  assert.equal(signer.verifyDocument(CERTIFICATE_DOMAIN, payload, sig), true);
  assert.equal(signer.verifyDocument(CERTIFICATE_DOMAIN, { a: 2 }, sig), false);
  assert.equal(signer.verify(payload, sig), false); // not valid as a checkpoint signature
  assert.throws(() => signer.signDocument('wimd-audit-checkpoint-v1', payload), /invalid document signing domain/);
});

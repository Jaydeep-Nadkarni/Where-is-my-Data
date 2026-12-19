import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadMigrations, plan, checksum } from '../../src/db/migrator.js';

function dirWith(files) {
  const d = mkdtempSync(join(tmpdir(), 'wimd-mig-'));
  for (const [n, s] of Object.entries(files)) writeFileSync(join(d, n), s);
  return d;
}

test('repository migrations load and are well-formed', () => {
  const m = loadMigrations();
  assert.ok(m.length >= 1);
  assert.equal(m[0].version, '0001');
});

test('loads in numeric order and rejects bad names and duplicate versions', () => {
  let d = dirWith({ '0002_b.sql': 'b', '0001_a.sql': 'a' });
  try { assert.deepEqual(loadMigrations(d).map((x) => x.version), ['0001', '0002']); } finally { rmSync(d, { recursive: true }); }
  d = dirWith({ 'init.sql': 'x' });
  try { assert.throws(() => loadMigrations(d), /Invalid migration file name/); } finally { rmSync(d, { recursive: true }); }
  d = dirWith({ '0001_a.sql': 'a', '0001_b.sql': 'b' });
  try { assert.throws(() => loadMigrations(d), /Duplicate/); } finally { rmSync(d, { recursive: true }); }
});

test('checksum ignores CRLF vs LF but detects content change', () => {
  assert.equal(checksum('a\r\nb'), checksum('a\nb'));
  assert.notEqual(checksum('a'), checksum('b'));
});

test('plan: pending, modified, missing and out-of-order migrations', () => {
  const files = [
    { version: '0001', name: 'a', file: '0001_a.sql', checksum: 'h1' },
    { version: '0002', name: 'b', file: '0002_b.sql', checksum: 'h2' },
  ];
  assert.deepEqual(plan(files, []).pending.map((p) => p.version), ['0001', '0002']);
  assert.deepEqual(plan(files, [{ version: '0001', name: 'a', checksum: 'h1' }]).pending.map((p) => p.version), ['0002']);
  assert.match(plan(files, [{ version: '0001', name: 'a', checksum: 'EDITED' }]).problems[0], /modified/);
  assert.match(plan(files, [{ version: '0003', name: 'c', checksum: 'x' }]).problems.join(), /missing on disk/);
  assert.match(plan(files, [{ version: '0002', name: 'b', checksum: 'h2' }]).problems.join(), /older than/);
});

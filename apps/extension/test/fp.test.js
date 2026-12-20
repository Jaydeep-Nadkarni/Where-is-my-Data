import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFpAggregator } from '../src/lib/collector.js';

test('fingerprint aggregator groups by day, page, technique and script host', () => {
  const a = createFpAggregator(3);
  a.add({ day: '2026-12-20', pageHost: 'a.com', technique: 'canvas', scriptHost: 'fp.io' });
  a.add({ day: '2026-12-20', pageHost: 'a.com', technique: 'canvas', scriptHost: 'fp.io' });
  a.add({ day: '2026-12-20', pageHost: 'a.com', technique: 'webgl', scriptHost: null });
  assert.equal(a.size, 2);
  const rows = a.take();
  assert.equal(rows.find((r) => r.technique === 'canvas').count, 2);
  assert.equal(rows.find((r) => r.technique === 'webgl').script_host, null);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['count', 'day', 'first_seen', 'last_seen', 'page_host', 'script_host', 'technique']);
  a.restore(rows); assert.equal(a.size, 2);
  for (const t of ['audio', 'fonts', 'x']) a.add({ day: 'd', pageHost: 'b.com', technique: t, scriptHost: null });
  assert.equal(a.size, 3); // capped
});

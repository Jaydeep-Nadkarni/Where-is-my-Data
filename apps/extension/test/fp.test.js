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

import { describeCookie, createKeyedQueue } from '../src/lib/collector.js';
test('cookie description keeps name, lifetime and flags, never the value', () => {
  const d = describeCookie({ name: '_ga', value: 'GA1.2.secret', domain: '.Google-Analytics.com', expirationDate: 1000 + 86400 * 400, secure: true, httpOnly: false, sameSite: 'no_restriction', session: false }, 1000);
  assert.deepEqual(d, { name: '_ga', cookie_domain: 'google-analytics.com', days: 400, secure: true, http_only: false, same_site: 'no_restriction' });
  assert.ok(!JSON.stringify(d).includes('secret'));
  assert.equal(describeCookie({ name: 's', domain: 'a.com', session: true, sameSite: 'weird' }).days, null);
  assert.equal(describeCookie({ name: 's', domain: 'a.com', session: true, sameSite: 'weird' }).same_site, 'unspecified');
});
test('keyed queue merges repeats', () => {
  const q = createKeyedQueue((r) => r.k, (o, n) => { o.n += n.n; });
  q.add({ k: 'a', n: 1 }); q.add({ k: 'a', n: 2 }); q.add({ k: 'b', n: 1 });
  assert.equal(q.size, 2); assert.equal(q.take().find((r) => r.k === 'a').n, 3);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { observe, createAggregator, summariseTab, MAX_KEYS, tabSafety, createFormAggregator } from '../src/lib/collector.js';

const ctx = { pageUrlForTab: (id) => (id === 7 ? 'https://www.shop.example.com/' : null), backendHost: '127.0.0.1' };
const d = (url, extra = {}) => ({ tabId: 7, url, type: 'script', timeStamp: Date.parse('2026-12-20T10:00:00Z'), ...extra });

test('observe keeps hostnames only and drops paths, queries and credentials', () => {
  const o = observe(d('https://user:secret@px.ads.example.net/collect?email=a@b.test&pw=hunter2'), ctx);
  assert.deepEqual(Object.keys(o).sort(), ['at', 'insecure', 'pageHost', 'requestHost', 'type']);
  assert.equal(o.requestHost, 'px.ads.example.net');
  assert.equal(o.pageHost, 'www.shop.example.com');
  assert.ok(!JSON.stringify(o).includes('hunter2') && !JSON.stringify(o).includes('collect'));
});

test('observe ignores background requests, non-web URLs and the backend itself', () => {
  assert.equal(observe(d('https://x.test/', { tabId: -1 }), ctx), null);
  assert.equal(observe(d('chrome-extension://abc/x.js'), ctx), null);
  assert.equal(observe(d('http://127.0.0.1:4000/api/v1/device/connections'), ctx), null);
});

test('main_frame requests define the page; unknown types become other', () => {
  assert.equal(observe(d('https://news.example.org/a', { tabId: 9, type: 'main_frame' }), ctx).pageHost, 'news.example.org');
  assert.equal(observe(d('https://x.test/', { type: 'beacon-ish' }), ctx).type, 'other');
});

test('aggregator counts, bounds memory and restores failed uploads', () => {
  const a = createAggregator();
  const o = observe(d('https://www.google-analytics.com/g'), ctx);
  a.add(o); a.add(o);
  const [row] = a.take();
  assert.equal(row.count, 2);
  assert.equal(a.size, 0);
  a.restore([row]);
  assert.equal(a.take()[0].count, 2);
  for (let i = 0; i < MAX_KEYS + 10; i += 1) a.add({ ...o, requestHost: `h${i}.test` });
  assert.equal(a.size, MAX_KEYS);
  assert.equal(a.dropped, 10);
});

test('tab summary separates first/third party and known trackers', () => {
  const s = summariseTab('www.shop.example.com', { 'cdn.shop.example.com': 4, 'www.google-analytics.com': 2, 'fonts.vendor.test': 1 });
  assert.equal(s.page, 'example.com');
  assert.equal(s.third_party, 2);
  assert.equal(s.trackers, 1);
  assert.equal(s.destinations[0].site, 'google-analytics.com');
});

test('http main frames are flagged and lower the tab score with a stated reason', () => {
  const o = observe(d('http://shop.example.com/', { type: 'main_frame' }), ctx);
  assert.equal(o.insecure, true);
  const s = summariseTab('shop.example.com', { 'shop.example.com': 3, 'static.hotjar.com': 2, 'www.google-analytics.com': 1 });
  const r = tabSafety(s, { insecure: true, formKinds: ['email'] });
  assert.ok(r.score < 50 && r.warn);
  assert.ok(r.deductions.some((x) => /HTTPS/.test(x.reason)));
  assert.ok(r.deductions.some((x) => /Hotjar/.test(x.reason)));
});

test('form records hold kinds and hosts only, aggregated per day', () => {
  const f = createFormAggregator();
  f.add({ day: '2026-12-20', pageHost: 'shop.example.com', actionHost: 'shop.example.com', kinds: ['email', 'phone'], secure: true, trackers: ['hotjar.com'] });
  f.add({ day: '2026-12-20', pageHost: 'shop.example.com', actionHost: 'shop.example.com', kinds: ['email', 'phone'], secure: true, trackers: ['google-analytics.com'] });
  const [r] = f.take();
  assert.equal(r.count, 2);
  assert.deepEqual(r.trackers_present.sort(), ['google-analytics.com', 'hotjar.com']);
  assert.deepEqual(Object.keys(r).sort(), ['action_host', 'count', 'day', 'first_seen', 'kinds', 'last_seen', 'page_host', 'secure', 'trackers_present']);
});

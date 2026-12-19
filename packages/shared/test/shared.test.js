import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registrableDomain, isThirdParty, hostOf } from '../src/domains.js';
import { classifyHost } from '../src/trackers.js';

test('registrable domain handles multi-part suffixes, IPs and junk', () => {
  assert.equal(registrableDomain('www.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(registrableDomain('shop.example.co.in'), 'example.co.in');
  assert.equal(registrableDomain('a.b.example.com'), 'example.com');
  assert.equal(registrableDomain('127.0.0.1'), '127.0.0.1');
  assert.equal(registrableDomain('localhost'), 'localhost');
  assert.equal(registrableDomain('bad host!'), null);
});

test('third-party is decided by registrable domain', () => {
  assert.equal(isThirdParty('www.example.com', 'cdn.example.com'), false);
  assert.equal(isThirdParty('www.example.com', 'www.google-analytics.com'), true);
});

test('hostOf keeps only the hostname of http(s) URLs', () => {
  assert.equal(hostOf('https://User:pw@Shop.Example.com:8443/path?q=secret#x'), 'shop.example.com');
  assert.equal(hostOf('chrome-extension://abc/page.html'), null);
  assert.equal(hostOf('not a url'), null);
});

test('tracker classification matches parent domains and leaves unknowns unclassified', () => {
  assert.deepEqual(classifyHost('stats.g.doubleclick.net'), { category: 'advertising', entity: 'Google', matched: 'doubleclick.net' });
  assert.equal(classifyHost('static.example.com'), null);
});

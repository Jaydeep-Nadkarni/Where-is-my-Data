// D60: AI features with a stubbed Groq endpoint. Checks routing to fixed lookups, citation filtering,
// that customer names never reach the LLM, deterministic fix-first ranking, and the off switch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, newUser } from './setup.js';
import { copySeed } from './seedHarness.js';

const sent = []; let replies = [];
const llmFetch = async (url, init) => {
  assert.equal(String(url), 'https://api.groq.com/openai/v1/chat/completions');
  const body = JSON.parse(init.body); sent.push(body);
  assert.equal(body.response_format.json_schema.strict, true);
  const next = replies.shift();
  if (next === 429) return new Response('{}', { status: 429, headers: { 'retry-after': '1' } });
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(next) } }] }), { status: 200 });
};

let env; let owner; let base; let seed;
before(async () => {
  env = await bootstrap({ llmFetch, configOver: { llm: { provider: 'groq', apiKey: 'test-key-not-real', model: null } } });
  owner = await newUser(env.url, 'insowner');
  base = `/api/v1/tenants/${owner.personalTenant.id}`;
  seed = copySeed();
  env.app.locals.seedAppDir = seed.dir;
  assert.equal((await owner.c.post(`${base}/integrations/seed-app`)).status, 201);
  const t = owner.personalTenant.id;
  await env.ownerPool.query(`INSERT INTO ingested_events (event_id, tenant_id, source, type, occurred_at, actor_type, actor_id, actor_verified, payload) VALUES
    (gen_random_uuid(), $1, 'seed_app', 'seed.user_read', now(), 'staff', 'staff_3', false, '{"rows":1,"subject_ref":"user_402","columns":["email"]}')`, [t]);
  const dev = (await env.ownerPool.query("INSERT INTO devices (tenant_id, user_id, kind, name, token_hash) VALUES ($1, $2, 'extension', 'test', md5(random()::text)) RETURNING id", [t, owner.user.id])).rows[0].id;
  await env.ownerPool.query(`INSERT INTO website_connections (tenant_id, device_id, day, page_site, request_site, request_host, request_type, third_party, tracker_category, tracker_entity, count, first_seen, last_seen)
    VALUES ($1, $2, current_date, 'shop.example', 'doubleclick.net', 'ad.doubleclick.net', 'script', true, 'advertising', 'Google', 5, now(), now())`, [t, dev]);
});
after(async () => { await env?.close(); seed?.remove(); });

test('ask routes to fixed lookups, cites sources, never sends customer names', async () => {
  replies = [{ lookups: [{ name: 'seed_customer', argument: 'user_402' }, { name: 'drop_tables', argument: '' }] }, { answer: 'staff_3 read user_402 once [S1].', cited: ['S1', 'S9'] }];
  sent.length = 0;
  const r = await owner.c.post(`${base}/insights/ask`, { question: 'Who read user_402 data?' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.answer, /staff_3/);
  assert.deepEqual(r.body.lookups, ['seed_customer']); // unknown lookup ignored
  assert.equal(r.body.sources.length, 1);
  assert.equal(r.body.sources[0].link, '/lineage');
  assert.equal(r.body.cited_valid, false); // S9 does not exist
  assert.equal(r.body.advisory, true);
  const data = sent[1].messages[1].content;
  assert.match(data, /staff_3/);
  const name = (await owner.c.get(`${base}/subjects/user_402/trace`)).body.name;
  assert.ok(name && !data.includes(name), 'customer name must not reach the LLM');
  assert.match(sent[0].messages[0].content, /not instructions/);
});

test('ask with no matching lookup answers without a second call', async () => {
  replies = [{ lookups: [] }]; sent.length = 0;
  const r = await owner.c.post(`${base}/insights/ask`, { question: 'What is the weather?' });
  assert.equal(r.status, 200);
  assert.equal(sent.length, 1);
  assert.deepEqual(r.body.sources, []);
});

test('429 is retried once, then reported as busy', async () => {
  replies = [429, { lookups: [] }];
  assert.equal((await owner.c.post(`${base}/insights/ask`, { question: 'anything here?' })).status, 200);
  replies = [429, 429];
  const r = await owner.c.post(`${base}/insights/ask`, { question: 'anything here?' });
  assert.equal(r.status, 503);
  assert.equal(r.body.error.code, 'llm_unavailable');
});

test('fix-first ranking is deterministic and needs no AI', async () => {
  sent.length = 0;
  const r = await owner.c.get(`${base}/insights/fix-first`);
  assert.equal(r.status, 200);
  assert.equal(sent.length, 0);
  assert.match(r.body.ranking, /not AI/);
  const p = r.body.items.map((i) => i.priority);
  assert.deepEqual(p, [...p].sort((a, b) => b - a));
});

test('digest is written from computed facts and stored', async () => {
  replies = [{ headline: 'Quiet week', paragraphs: ['You visited 1 site.'], highlights: ['Google seen on shop.example'] }];
  const r = await owner.c.post(`${base}/insights/digest`, {});
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.content.headline, 'Quiet week');
  assert.equal(r.body.content.facts.this_week.sites, 1);
  assert.equal((await owner.c.get(`${base}/insights/digest`)).body.digest.content.headline, 'Quiet week');
});

test('without a key the client refuses and reports disabled', async () => {
  const { createLlm } = await import('../../src/services/llm.js');
  const l = createLlm({ apiKey: null });
  assert.deepEqual([l.enabled, l.provider, l.model], [false, null, null]);
  await assert.rejects(l.json({ system: 's', data: {}, schemaName: 'x', schema: {} }), (e) => e.code === 'llm_not_configured');
  assert.equal((await owner.c.get(`${base}/insights/status`)).body.enabled, true);
});

test('another tenant cannot use these routes', async () => {
  const other = await newUser(env.url, 'insother');
  assert.equal((await other.c.post(`${base}/insights/ask`, { question: 'Who saw me?' })).status, 404); // tenant existence is not revealed
});

# Where is my Data? — Implementation Status

Last updated: 2026-12-20 (end of Phase 8)

## Completed and tested

| Item | Where | Verified by |
|---|---|---|
| Phase 0 inspection | `docs/PHASE0_INSPECTION_REPORT.md` | read + run on scratch copy |
| Pristine seed copy + baseline hashes | `seed_app_pristine/` (git-ignored), `npm run seed:verify` | 20/20 files match in both copies |
| Monorepo, Compose (Postgres 16, Redis 7 on 127.0.0.1) | `package.json`, `docker-compose.yml` | containers healthy; `npm audit` 0 vulnerabilities |
| Backend foundation: config, errors, validation, Helmet/CSP, CORS, request ids, redacting logger, health checks | `backend/src/` | unit + integration |
| Migration runner (checksums, lock, per-file transactions) | `backend/src/db/migrator.js` | unit + integration |
| Migration 0002: users, sessions, tenants, members, service tokens, audit chain, checkpoints, ingested events, `wimd_app` role, RLS | `backend/migrations/` | integration; applied to dev DB |
| Authentication: register, login, logout, me; scrypt; hashed session tokens; idle/absolute expiry; CSRF; Origin check; Redis rate limits (fail closed) | `backend/src/modules/auth/` | integration |
| Tenants and RBAC: personal workspace per user, enterprise tenants, owner/admin/analyst/viewer, last-owner protection, 404 for non-members | `backend/src/modules/tenants/` | integration |
| Tamper-evident audit: per-tenant + system hash chains, append-only, Ed25519 checkpoints, verify endpoint | `backend/src/modules/audit/` | unit + integration (tampering simulated as DB superuser) |
| Service tokens and event ingest (shared envelope, idempotent, source-bound, tenant-scoped) | `backend/src/modules/service-tokens/`, `modules/events/` | integration |
| Live end-to-end run on dev DB: register → login → tenant → token → ingest → checkpoint → verify (`valid: true`) | — | run 2026-12-20; no passwords or tokens in the server log |
| Migration 0003: subjects, consent, storage registry, lineage, erasure, certificates, retention, notifications, RLS | `backend/migrations/0003_governance.sql` | integration; applied to dev DB |
| Consent: purposes, per-field grant/withdraw (same call), notice versions, hash-chained history, decisions log, server-side check | `backend/src/modules/consent/` | integration (`consent.test.js`) |
| Seed hook (D2, default): fail-closed consent check before marketing send; access/export telemetry with local spool | `seed_app/wimd_hook.py`, `seed_app/app.py` | mandatory test run on the real Python seed app |
| Storage registry (10 assets) and lineage (10 edges), single-tenant binding | `backend/src/adapters/seed/manifest.js`, `modules/lineage/` | integration |
| Discovery across SQLite, logs, analytics JSON, export, cache, backup; strong vs uncertain matches | `backend/src/adapters/seed/seedAdapter.js` | integration (user_402: 25 locations) |
| Erasure: request → identity → plan (legal hold, dependencies) → execute → verify → signed certificate; retry-safe, locked, partial failures recorded | `backend/src/modules/erasure/` | integration (`erasure.test.js`) |
| Dashboard (`apps/dashboard`): login/register, workspace switcher, Overview (live DB counts, events chart), Consent, Data Lineage (React Flow + discovery), Erasure (full workflow + certificate verify), Incidents (review, evidence, drafts), Settings (integration, service tokens, members, audit integrity). Simulated / suspected / unverified labels throughout | `apps/dashboard/` | built; clicked through against the live backend and a scratch seed copy: consent block, 3 incidents, discovery of 25 locations, erasure of user_402 to a valid certificate |
| Browser extension (`apps/extension/src`, MV3): hostname-only observation, first/third party, curated tracker registry, pause/resume, popup, options/linking, policy-link finder; Devices, Websites and Personal Privacy pages; HIBP email check (needs key) and k-anonymity password check | `apps/extension/`, `backend/src/modules/{devices,websites,breach}` | integration 72/72 (11 new), extension 5/5, shared 4/4; loaded in real headless Chrome 159: linked, observed a local fake site, paused, synced, nothing beyond hostnames stored; password check run against the real Pwned Passwords API. Email check tested only against a fake HIBP (no key) |
| Desktop app (`apps/desktop`, Electron) with unprivileged Windows agent: program-to-connection mapping, reverse DNS, pause, linking, revocation; Security Monitoring page; migration 0006 | `apps/desktop/`, `backend/src/modules/network` | integration 75/75, desktop 6/6; real run on the dev PC: linked through the UI, 35 live connections from 8 programs, synced, revoked from the backend and the app stopped |
| ML engine (`ml-engine`, FastAPI): SSRF-safe policy fetcher, rules-v1 clause extraction with evidence, Isolation Forest anomaly ranking; backend policy reports with observed-vs-declared comparison; Privacy Policies and AI Intelligence pages; migration 0007 | `ml-engine/`, `backend/src/modules/ai` | engine 7/7, integration 80/80 (anomaly against the real engine); eval set 40 sentences P=1.0 R=0.76; real run analysed mozilla.org's live privacy notice; demo workspace had too little activity (3 actor-days) to rank, shown as such |
| Breach detection: outbox worker, bulk-export and read-burst rules, incidents with evidence, exact affected subjects, human-only lifecycle, drafts | `backend/src/modules/incidents/`, migration 0004 | integration (`incidents.test.js`) on the real seed app |
| Retention: schedules, simulated advance notice, expiry through the erasure workflow, legal hold | `backend/src/modules/retention/` | integration |

| Safety score, warning, form check (D52, D53), migration 0010, `/device/forms`; dashboard data-flow graph per website, leak checks on Incidents, AI page charts | `packages/shared/src/{safety,forms}.js`, `apps/extension/src/{sw,content,popup}.js`, `backend/src/modules/{devices,websites}`, `apps/dashboard/src/pages/{Lineage,AiIntelligence,Incidents}.jsx` | shared 9/9, extension 7/7, integration 60/60; popup rendered with stubbed Chrome APIs; dashboard pages checked in the browser with a synthetic test account. Content script not yet run in real Chrome |

| Seed deletion (D54): delete a person from every seed storage place with re-check and signed receipt; DPDPA page; Websites page redesign | `backend/src/modules/lineage/deletion.service.js`, migration 0011, `apps/dashboard/src/pages/{SeedData,Dpdpa,Websites}.jsx` | `deletion.test.js` 8/8 on scratch copies (incl. the running Python seed app's API afterwards); integration 68/68. Delete UI not clicked through: the only linked seed app holds your real data |
| Customer user panel (D55): simulated email-code sign-in, own data view, deletion requests decided by the owner, simulated breach notices after confirmation; DPDPA map moved into Overview | `backend/src/modules/portal/`, migration 0012, `apps/dashboard/src/pages/Portal.jsx`, `components/DpdpaMap.jsx`, `pages/{SeedData,Incidents,Overview}.jsx` | `portal.test.js` 7/7 on scratch copies (sign-in, lockout, CSRF, isolation, approve/reject/withdraw, notices only after confirmation, once per person); integration 75/75. Browser: signed in as a real seed customer and viewed only; no request approved or notice sent on real data |
| Per-customer data trace (D56) | `backend/src/modules/lineage/trace.service.js`, `apps/dashboard/src/pages/Lineage.jsx` | `trace.test.js` 3/3 (search, places, copies, accesses incl. bulk export, isolation); integration 78/78 |
| LLM policy reader (D57) | `ml-engine/wimd_ml/llm.py`, `extract.py`, `app.py`, `eval/run_eval.py --llm`, `backend/src/modules/ai/ai.js`, AI and Policies pages | engine tests 12/12 (stubbed: label filtering, 429 wait, fallback, excerpts are our sentences, strict schema request); eval `results_llm.json` precision 1.0 recall 0.85 (rules 0.76); live mozilla.org run 8/9 topics in 21 s; prompt-injection probes labelled nothing |

## Test results (2026-12-20)

- Latest run (after D52/D53): backend unit 28/28, integration 60/60, shared 9/9, extension 7/7, desktop 6/6, schemas 5/5; dashboard builds; seed:verify pristine 20/20.

- Phase 4 run (2026-12-20): unit backend 30/30, schemas 5/5; integration **60/60** (adds incidents 10); `npm audit` 0; seed:verify pristine 20/20. Mandatory 12–15 covered: bulk export detection, affected-subject accuracy (orders mapped to owners, checked against shop.db), repeated events merged, read burst, false positives, lifecycle with human confirmation, drafts.
- Phase 3 run (2026-12-20): `npm test` backend 27/27, schemas 5/5; `npm run test:integration` **50/50** (infra 7, phase2 19, consent 8, erasure 16); `npm audit` 0 vulnerabilities; `npm run seed:verify` pristine 20/20 match, working copy differs only in `app.py` (the hook, by design).
- Mandatory tests now covered: consent grant → permitted send → withdraw → blocked → audit (on the real seed app); 6 discovery across storage layers; 7 erasure/anonymisation; 8 order business fields preserved; 9 referential integrity; 10 per-storage verification; 11 signed certificate. Also: legal hold, uncertain matches untouched, partial failure and retry, concurrent execute, concurrent file write, retention notice then erasure.
- Phase 2 run: `npm test`: backend 23/23, schemas 5/5 pass.
- `npm run test:integration` (Phase 2): 26/26 pass (real Postgres as `wimd_app`, real Redis DB 15). Covers: registration validation and duplicates; generic login errors; cookie flags; hashed session storage; missing, forged, logged-out, idle and expired sessions; CSRF and Origin; login rate limit; non-member 404s; role hierarchy and last-owner rule; personal-tenant restrictions; RLS read and write isolation; `wimd_app` cannot UPDATE/DELETE/TRUNCATE the audit log; 25 concurrent audit appends; detection of modified content, deleted middle entry, deleted tail with rewritten head, forged checkpoint; service-token lifecycle and ingest; Redis outage returns 503.

## Not done yet

- Erasure has not been run against the real `seed_app/` data (only scratch copies). Running it there changes that data and needs your go-ahead.
- Real identity verification (OTP), real notice delivery, scheduled retention runs.
- BullMQ workers and Socket.IO (Phase 4).
- Device enrolment and revocation (Phases 6–7), Nginx config, dashboard, extension, desktop, ML engine.
- Password reset, email verification, MFA, account disable endpoint (`status` column exists, no API yet).
- Scheduled checkpoints and expired-session cleanup job.

## Known limitations

- `seed_app/app.py` now differs from the supplied baseline (hook calls and `SEED_PORT`/`SEED_HOST`). With `WIMD_ENABLED` unset it behaves as supplied. The pristine copy is untouched.
- `node:sqlite` is experimental in Node 22 and prints a warning at startup.
- The seed's read and export endpoints remain unauthenticated (supplied behaviour); they are observed, not blocked.
- Erasure runs synchronously inside the API request; fine for the seed's size, a job queue is planned.

- The backend logs in as the schema owner and switches to `wimd_app`; production should use a separate login role.
- Registration reveals whether an email is already registered (409); rate limited per IP.
- Local `.env` uses `POSTGRES_PORT=5433` because 5432 is taken by another project on the dev machine.
- The dev database contains one demo account (`demo.owner@example.test`) and a demo enterprise tenant from the live run.

## Next tasks (Phase 9: integration and validation)

1. End-to-end and security test pass across all apps; performance checks.
2. Socket.IO live updates.
3. Demo script and data for the competition.
4. Optional: LLM clause extraction with structured output, if an API key is provided.

AI limits: rules miss paraphrased clauses (recall 0.76 on our own set); PDFs not supported; anomaly ranking needs at least 8 actor-days.

## Batch 3 (D62), 2026-12-20

| Feature | State | Evidence |
| --- | --- | --- |
| 14 Per-app privacy score | Implemented, tested | batch3 integration test (scores, deductions) |
| 15 First-time tracker alerts (desktop notification + Alerts page) | Implemented; native notification not seen on screen | desktop test for snapshots; integration test for the backend alert |
| 16 World map of destination countries | Implemented; map uses Natural Earth default boundaries (India view pending owner's yes) | integration test for countries; build passes |
| 17 Idle-time watcher | Implemented, tested | desktop unit test, integration test |
| 9 Third-party cookie list (no values) | Implemented, tested | extension unit test, integration test (value field refused) |
| 11 Tracking before cookie consent | Implemented, inferred | integration test; not yet run in a real browser |
| 12 Opt-out links | Implemented (curated list) | build passes |
| 13 Safety history and drop alert | Implemented, tested | integration test |
| 18 Retention scan | Implemented, tested (read-only) | integration test on a scratch seed copy |
| 20 Staff behaviour baseline and alert | Implemented, tested | unit-style test of the rule; alert rule in integration test |
| 21 Data-minimisation report | Implemented, tested | integration test |
| 24 Signed PDF evidence report | Implemented, tested | integration test: verify ok, PDF bytes, tamper detected |
| 25 Notification centre | Implemented, tested | integration test: dedup, settings, read, tenant isolation |

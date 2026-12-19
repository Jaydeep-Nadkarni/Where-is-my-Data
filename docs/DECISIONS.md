# Where is my Data? — Decision Log

| # | Date | Decision | Status | Reason |
|---|---|---|---|---|
| D1 | 2026-12-20 | Keep seed at `seed_app/` (not `seed-app/`) | Proposed | README and run instructions use this path; renaming has no benefit |
| D2 | 2026-12-20 | Enforce consent with an in-process hook in `app.py`, fail-closed, no caching | **Default, implemented (user may override)** | Only option that cannot be bypassed by calling the seed directly; README permits hooks; ~3 added lines |
| D3 | 2026-12-20 | Erase by anonymising in place; never delete `users` rows | Decided, implemented | FK enforcement is off, so deletes would orphan orders silently; orders must stay as business records |
| D4 | 2026-12-20 | Identity keys for destructive actions: subject id, exact normalised email, exact E.164 phone only | Decided, implemented | 126 names are shared by 298 users |
| D5 | 2026-12-20 | Seed adapter written in Node (backend) using `node:sqlite`, fallback `better-sqlite3` | Decided, implemented (`node:sqlite`, no fallback needed) | Keeps erasure transactions in the backend; `node:sqlite` verified to open shop.db on Node 22.23 |
| D6 | 2026-12-20 | Product name: "Where is my Data?" | Decided by user | Confirmed by the user on 2026-12-19 |
| D7 | 2026-12-20 | access.log: pseudonymise subject id on erasure | **Default, implemented (user may override)** | It is security evidence but still links to the person |
| D8 | 2026-12-20 | Never run `seed.py` in place; keep a hashed pristine copy | Proposed | It deletes shop.db and rewrites all files |
| D9 | 2026-12-20 | Code identifier prefix `WIMD` (env vars `WIMD_*`, `wimd_hook.py`, DB `wimd`) | Proposed | The product name has spaces and a question mark, so code needs a short slug |
| D10 | 2026-12-20 | Phase 1 scope follows the master instructions: auth and tenants move to Phase 2 | Decided | User asked for Phase 1 only; master instructions list auth under Phase 2 |
| D11 | 2026-12-20 | Tests use built-in `node:test` + `fetch`; no test framework dependency | Decided | Avoids unnecessary dependencies; Node 22 provides both |
| D12 | 2026-12-20 | Migrations are forward-only plain SQL with checksums and an advisory lock | Decided | Reviewable, no auto-sync; edited migrations are refused |
| D13 | 2026-12-20 | Compose binds Postgres and Redis to 127.0.0.1 and requires passwords from `.env` | Decided | No default credentials, nothing exposed on the LAN |
| D14 | 2026-12-20 | Passwords hashed with Node's built-in scrypt (N=2^17) instead of argon2 | Decided | No native dependency on Windows; OWASP-acceptable parameters; stored per hash so they can be raised |
| D15 | 2026-12-20 | Opaque server-side sessions in PostgreSQL (hashed tokens), not JWTs | Decided | Immediate revocation on logout and account disable |
| D16 | 2026-12-20 | App queries run as non-owner role `wimd_app` with RLS on tenant-owned tables | Decided | Database enforces tenant isolation and append-only audit even if a query forgets a filter |
| D17 | 2026-12-20 | Audit rows store identifiers only (no names, emails, IPs) | Decided | The append-only log never conflicts with erasure |
| D18 | 2026-12-20 | One hash chain per tenant plus a system chain; Ed25519 checkpoints on request | Decided | Per-tenant verification; checkpoints make tail deletion detectable |
| D19 | 2026-12-20 | Ingested events go to a Postgres outbox; BullMQ workers added in Phase 4 | Decided | No queue without a consumer yet; outbox keeps events durable and idempotent |
| D20 | 2026-12-20 | Integration test Redis uses logical DB 15 | Decided | Keeps test rate-limit counters out of the development DB |
| D21 | 2026-12-20 | Uncertain matches (name only, or a phone number on another account's record) are reported in the plan and certificate and never changed | Decided | Avoids erasing another person's data on a weak match; matches D4 |
| D22 | 2026-12-20 | Erasure certificates are signed with the audit Ed25519 key under their own signing domain (`wimd-doc-erasure-certificate-v1`) | Decided | One key to protect; a certificate signature can never be replayed as an audit checkpoint |
| D23 | 2026-12-20 | Raw identifiers are stored on the erasure request only between planning and certificate issue, then replaced by SHA-256 digests | Decided | Logs and files can only be searched with raw values; afterwards the platform should not keep them |
| D24 | 2026-12-20 | A certificate is issued automatically only when every storage location verified; with exceptions, retry or finalise explicitly (certificate then lists the exceptions) | Decided | A certificate must describe what actually happened, and must not end retries silently |
| D25 | 2026-12-20 | Retention runs on request (`POST /retention/run`), synchronously; `as_of` simulation only outside production. A BullMQ scheduler follows in Phase 4 | Decided | Keeps the demo deterministic without a queue consumer yet |
| D26 | 2026-12-20 | Advance notices and completion notices are recorded as `simulated`; nothing is sent | Decided | No mail or SMS channel exists; nothing must claim a message was delivered |
| D27 | 2026-12-20 | `email_otp_simulated` is accepted as an identity method for the demo and is flagged as simulated in the audit event and certificate | Decided | No OTP channel yet; the certificate must not overstate identity assurance |
| D28 | 2026-12-20 | Seed storage location comes from `SEED_APP_DIR` (relative paths resolve from the repo root); tests point it at scratch copies | Decided | Tests and demos never touch `seed_app/` data |
| D29 | 2026-12-20 | Detection runs as an in-process outbox poller (`FOR UPDATE SKIP LOCKED`, every 5 s) instead of BullMQ | Decided | The Postgres outbox is already durable and safe across processes; BullMQ would add a dependency without a job that needs it yet. Revisit when scheduled jobs (retention, checkpoints) are added |
| D30 | 2026-12-20 | Detection rules are deterministic with fixed thresholds (bulk export ≥ 50 rows; ≥ 20 distinct profiles read by one actor in 10 min). Rule confidence is a fixed specificity label, not measured accuracy | Decided | No labelled data yet; ML anomaly scoring is Phase 8 and will be advisory |
| D31 | 2026-12-20 | The worker only creates incidents in DETECTED; every later status is set by a named person; CONFIRMED, FALSE_POSITIVE, CONTAINMENT and RESOLVED need admin and a note | Decided | Suspicion must never become a confirmed breach without human review |
| D32 | 2026-12-20 | Affected subjects are computed from record ids in the evidence: users rows directly, orders and tickets through their owner in shop.db; unknown ids mark the set as partial | Decided | Deterministic and checkable against the seed data |
| D33 | 2026-12-20 | Alert, affected-person and regulator texts are drafts only, never sent, and refuse to draft a person notice until confirmed | Decided | No external channel; avoids notifying on a suspicion |
| D34 | 2026-12-20 | Dashboard talks to the backend through the Vite proxy (same origin), so the SameSite=Strict session cookie and CSRF header work unchanged; CSRF token kept in memory only | Decided | No token in localStorage; no CORS credentials needed |
| D35 | 2026-12-20 | Navigation items for later phases are shown with a "later" label and an explanation page, never sample data | Decided | CLAUDE.md forbids hardcoded metrics presented as real |
| D36 | 2026-12-20 | Dashboard dev port is configurable (`WIMD_DASHBOARD_PORT`); on this machine Windows reserves 5082–5181, so 5300 is used locally and added to `CORS_ORIGINS` | Decided | Port 5173 cannot be bound here |
| D37 | 2026-12-20 | Add an external breach check to Personal mode in Phase 6: HIBP `breachedaccount` email lookup (needs paid API key `HIBP_API_KEY` from `.env`; user consent before each lookup; results shown as "reported by HIBP", not verified) and Pwned Passwords range API (free, k-anonymity, password never sent or stored) | Decided by user (decision card) | User asked to check breaches on the internet, not only seed data. Pricing checked 2026-12-20 on haveibeenpwned.com/Subscription: lowest tier from about $4.39/month billed annually; Pwned Passwords is free with no key |

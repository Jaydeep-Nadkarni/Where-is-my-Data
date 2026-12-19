# Where is my Data? — Decision Log

| # | Date | Decision | Status | Reason |
|---|---|---|---|---|
| D1 | 2026-12-20 | Keep seed at `seed_app/` (not `seed-app/`) | Proposed | README and run instructions use this path; renaming has no benefit |
| D2 | 2026-12-20 | Enforce consent with an in-process hook in `app.py`, fail-closed, no caching | **Needs approval** | Only option that cannot be bypassed by calling the seed directly; README permits hooks; ~3 added lines |
| D3 | 2026-12-20 | Erase by anonymising in place; never delete `users` rows | Proposed | FK enforcement is off, so deletes would orphan orders silently; orders must stay as business records |
| D4 | 2026-12-20 | Identity keys for destructive actions: subject id, exact normalised email, exact E.164 phone only | Proposed | 126 names are shared by 298 users |
| D5 | 2026-12-20 | Seed adapter written in Node (backend) using `node:sqlite`, fallback `better-sqlite3` | Proposed | Keeps erasure transactions in the backend; `node:sqlite` verified to open shop.db on Node 22.23 |
| D6 | 2026-12-20 | Product name: "Where is my Data?" | Decided by user | Confirmed by the user on 2026-12-19 |
| D7 | 2026-12-20 | access.log: pseudonymise subject id on erasure | **Needs approval** | It is security evidence but still links to the person |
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

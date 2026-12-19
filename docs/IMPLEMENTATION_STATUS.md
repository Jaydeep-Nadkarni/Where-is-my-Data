# Where is my Data? — Implementation Status

Last updated: 2026-12-20 (end of Phase 2)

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

## Test results (2026-12-20)

- `npm test`: backend 23/23, schemas 5/5 pass.
- `npm run test:integration`: 26/26 pass (real Postgres as `wimd_app`, real Redis DB 15). Covers: registration validation and duplicates; generic login errors; cookie flags; hashed session storage; missing, forged, logged-out, idle and expired sessions; CSRF and Origin; login rate limit; non-member 404s; role hierarchy and last-owner rule; personal-tenant restrictions; RLS read and write isolation; `wimd_app` cannot UPDATE/DELETE/TRUNCATE the audit log; 25 concurrent audit appends; detection of modified content, deleted middle entry, deleted tail with rewritten head, forged checkpoint; service-token lifecycle and ingest; Redis outage returns 503.

## Not done yet

- Seed hook, consent, data discovery, erasure, retention (Phase 3; decisions D2 and D7 still open).
- BullMQ workers and Socket.IO (Phase 4).
- Device enrolment and revocation (Phases 6–7), Nginx config, dashboard, extension, desktop, ML engine.
- Password reset, email verification, MFA, account disable endpoint (`status` column exists, no API yet).
- Scheduled checkpoints and expired-session cleanup job.

## Known limitations

- The backend logs in as the schema owner and switches to `wimd_app`; production should use a separate login role.
- Registration reveals whether an email is already registered (409); rate limited per IP.
- Local `.env` uses `POSTGRES_PORT=5433` because 5432 is taken by another project on the dev machine.
- The dev database contains one demo account (`demo.owner@example.test`) and a demo enterprise tenant from the live run.

## Next tasks (Phase 3, awaiting go-ahead and decisions D2, D7)

1. Consent tables (records + append-only hash-chained events) and API, field- and purpose-specific.
2. `wimd_hook.py` and the hook call in `app.py`; `/internal/consent/check` (fail closed).
3. Mandatory test: grant → marketing send OK → withdraw → blocked → audit shows both events.
4. Storage registry and seed discovery adapter; dry-run discovery of user_402.
5. Erasure workflow, verification and signed certificate; retention schedules.

# Where is my Data? — Implementation Status

Last updated: 2026-12-20 (end of Phase 1)

## Completed and tested

| Item | Where | Verified by |
|---|---|---|
| Phase 0 inspection | `docs/PHASE0_INSPECTION_REPORT.md` | read + run on scratch copy |
| Pristine seed copy + baseline hashes | `seed_app_pristine/` (git-ignored), `docs/SEED_BASELINE_SHA256.txt`, `npm run seed:verify` | script run: 20/20 files match in both copies |
| npm workspaces monorepo | `package.json` (`backend`, `packages/*`) | `npm install`, `npm audit`: 0 vulnerabilities |
| Docker Compose: PostgreSQL 16, Redis 7 | `docker-compose.yml` | both containers healthy; bound to 127.0.0.1; passwords required from `.env` |
| Validated config | `backend/src/config/` | unit tests |
| Express app: request ids, Helmet/CSP, allowlist CORS, JSON-only bodies, 100 kB limit, standard error shape, redacting logger | `backend/src/app.js`, `middleware/`, `utils/` | unit tests |
| Health: `GET /api/v1/health`, `GET /api/v1/health/ready` | `backend/src/modules/health/` | unit + integration + live run (200 → 503 when Postgres stopped → 200 after restart) |
| Forward-only migration runner (checksums, advisory lock, per-file transaction) | `backend/src/db/migrator.js`, `npm run migrate` | unit + integration |
| Migration 0001: pgcrypto, citext, `wimd_reject_mutation()`, `wimd_touch_updated_at()` | `backend/migrations/` | integration (applied to dev DB too) |
| Shared schemas: event envelope, actor (with `verified` flag), evidence level, API error | `packages/schemas/` | unit tests |

## Test results (2026-12-20)

- `npm test`: backend 17/17 pass, schemas 5/5 pass.
- `npm run test:integration` (real Postgres + Redis): 7/7 pass — migrate once, concurrent runners, edited-migration refusal, failed-migration rollback, append-only trigger, readiness up, readiness down on bad Redis credentials.

## Not done yet (by design, later phases)

- Authentication, tenants, RBAC, sessions/CSRF tokens, rate limiting (Phase 2). Claude.md lists auth under Phase 1; the master instructions put it in Phase 2, which is followed here.
- Audit chain, event ingest endpoint, BullMQ, Socket.IO (Phase 2).
- Seed hook, consent, erasure (Phase 3; decisions D2 and D7 still open).
- Nginx config, dashboard, extension, desktop, ML engine.

## Known limitations

- Local port 5432 was already used by another project's container on the dev machine, so the local `.env` uses `POSTGRES_PORT=5433`. `.env.example` keeps 5432.
- The app DB user owns the schema; a separate least-privilege runtime role (needed so append-only tables cannot be altered by the app) is planned for Phase 2.
- `node --test` runs files serially (`--test-concurrency=1`).

## Next tasks (Phase 2, awaiting go-ahead)

1. Migrations: tenants, users, tenant_members, sessions, devices, audit_events, audit_checkpoints; runtime DB role.
2. Auth: register/login/logout, argon2id, HttpOnly session cookie, CSRF token, login rate limit.
3. Tenant-scoped RBAC middleware and isolation tests.
4. Hash-chained audit log with Ed25519 checkpoints and `/audit/verify`.
5. Event ingest (`POST /internal/v1/events`) using the shared envelope.

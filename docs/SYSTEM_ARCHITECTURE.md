# Where is my Data? — System Architecture

Status: Phase 3. Implemented: backend foundation, auth, tenants/RBAC, audit chain, event ingest, consent with the seed hook, storage registry and lineage, discovery, erasure with certificates, retention, breach detection with incidents. Everything else below is proposed.

## Components

```text
 Chrome extension ─┐                         ┌─ ML engine (FastAPI, Python)
 Desktop app ──────┼─ HTTPS ─ Nginx ─ Backend (Node/Express modular monolith) ─┤
 Dashboard (React)─┘            │        │  PostgreSQL (governance DB)          └─ Redis + BullMQ (jobs)
                                │        │  Socket.IO (live updates)
                                │        └─ Seed adapter ── shop.db / JSON / logs (seed_app/)
                                └── seed_app/app.py :8000 ── wimd_hook.py ──> backend internal API
```

## Seed integration (verified facts drive this design; see PHASE0_INSPECTION_REPORT.md)

- The seed stays independently runnable with `python app.py`. With `WIMD_ENABLED` unset it behaves exactly as originally.
- **Enforcement**: a stdlib-only `wimd_hook.py` is called inside `app.py` before marketing send. It calls `POST /api/v1/internal/consent/check` (implemented) with a service token. Any error or timeout returns "deny" (fail-closed). No consent caching, so withdrawal applies to the very next request.
- **Telemetry**: the same hook posts access/export events (endpoint, actor, table, row ids, columns, row count). If the backend is unreachable, events go to an append-only spool file and are replayed.
- **Discovery/erasure** (implemented): `backend/src/adapters/seed/` reads and changes the seed's real storage (`node:sqlite` for shop.db, atomic rewrites for logs and JSON) at `SEED_APP_DIR`. The adapter exposes `resolveIdentity`, `discover`, `eraseAsset`, `integrity` and `businessSnapshot`; the erasure service in `modules/erasure` drives plan → execute → verify → certificate, and `modules/retention` reuses the same workflow for expiry.
- **Isolation**: in Docker the seed listens only on an internal network reachable by the backend/gateway.

## Backend modules

auth, tenants, devices, consent, audit, lineage (storage registry + discovery), erasure, retention, incidents, telemetry, websites, policies, risk, analytics, notifications. Each module: `routes → controller → service → repository`, plus validation schemas and tests. Services never import Express.

## Event pipeline

All producers (seed hook, extension, desktop agent, internal services) emit the shared envelope `{event_id, source, type, occurred_at, actor{type,id,verified}, evidence_level?, payload}` (`packages/schemas`). The tenant comes from the service token, never from the payload. **Implemented (Phase 2):** `POST /api/v1/internal/events` validates and stores events idempotently in `ingested_events`, which acts as an outbox (`processed_at IS NULL`). **Implemented (Phase 4):** an in-process poller (`modules/incidents`, decision D29) reads the outbox with SKIP LOCKED, runs deterministic rules and records incidents. **Planned:** ML anomaly scoring (advisory) and Socket.IO broadcasts.

## Authority boundaries

Deterministic code decides consent, erasure, authorisation, audit integrity and affected-subject sets. ML/LLM output is advisory and stored with confidence and source.

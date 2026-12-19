# Where is my Data? — System Architecture

Status: proposed (Phase 0). Nothing below is implemented yet except the seed app.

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
- **Enforcement**: a stdlib-only `wimd_hook.py` is called inside `app.py` before marketing send. It calls `POST /internal/v1/consent/check` with a service token. Any error or timeout returns "deny" (fail-closed). No consent caching, so withdrawal applies to the very next request.
- **Telemetry**: the same hook posts access/export events (endpoint, actor, table, row ids, columns, row count). If the backend is unreachable, events go to an append-only spool file and are replayed.
- **Discovery/erasure**: the backend seed adapter operates on files directly, guided by the storage registry. Each storage adapter implements `discover(subject)`, `plan(subject)`, `execute(plan)`, `verify(subject)`.
- **Isolation**: in Docker the seed listens only on an internal network reachable by the backend/gateway.

## Backend modules

auth, tenants, devices, consent, audit, lineage (storage registry + discovery), erasure, retention, incidents, telemetry, websites, policies, risk, analytics, notifications. Each module: `routes → controller → service → repository`, plus validation schemas and tests. Services never import Express.

## Event pipeline

All producers (seed hook, extension, desktop agent, internal services) emit a common envelope `{event_id, tenant_id, source, type, occurred_at, actor, payload, evidence_level}`. Ingest validates, writes to PostgreSQL, enqueues BullMQ jobs (detection rules, anomaly scoring), and broadcasts summaries via Socket.IO.

## Authority boundaries

Deterministic code decides consent, erasure, authorisation, audit integrity and affected-subject sets. ML/LLM output is advisory and stored with confidence and source.

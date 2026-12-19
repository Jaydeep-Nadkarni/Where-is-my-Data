# Where is my Data? — API Specification

## Part A — Seed app API (existing, unchanged) [VERIFIED-RUN]

Base: `http://localhost:8000`. No auth.

| Method | Path | Response | Logged |
|---|---|---|---|
| GET | `/api/users/{user_id}` | user object, or `{}` with 200 if unknown | access.log `admin=staff_1` |
| GET | `/api/orders/{user_id}` | array of orders for that user | no |
| GET | `/api/admin/export?table=users\|orders\|tickets` | full table array; 400 `{"error":"table"}` otherwise | access.log `admin=staff_9` |
| POST | `/api/marketing/send/{user_id}` | `{"sent_to": phone, "message": "Festive offer for you!"}`; 404 `{}` if unknown | app.log `marketing_sms_sent` with name and phone |

[PROPOSED] With the hook enabled, marketing send for a subject without granted `marketing` consent (fields `phone`, `name`) returns `403 {"error":"consent_required","purpose":"marketing"}` and logs nothing personal.

## Part B — Where is my Data? backend API

Base: `http://127.0.0.1:4000/api/v1`. JSON only (other body types get 415). Errors: `{"error":{"code","message","request_id","details?"}}`.

**Auth model.** Browsers use the `wimd_session` cookie (HttpOnly, SameSite=Strict, Path=/api, Secure in production; 12 h absolute, 30 min idle). Every POST/PUT/PATCH/DELETE made with a session must send `X-CSRF-Token` (value from login or `/auth/me`), and an `Origin` not in `CORS_ORIGINS` is rejected. Integrations use `Authorization: Bearer wimd_st_…` service tokens.

### Implemented and tested (Phase 2)

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/health`, `/health/ready` | anyone | readiness checks Postgres + Redis |
| POST | `/auth/register` | anyone | `{email, password (12–128), display_name}` → 201 `{user, personal_tenant}`; 409 duplicate; 10/h per IP |
| POST | `/auth/login` | anyone | `{email, password}` → 200 `{user, csrf_token}` + cookie; generic 401; 30/15 min per IP, 10/15 min per email; 503 if Redis down |
| POST | `/auth/logout` | session | 204, session deleted |
| GET | `/auth/me` | session | `{user, tenants:[{id,name,mode,role}], csrf_token}` |
| POST | `/tenants` | session | `{name, mode:"enterprise"}` → 201, caller becomes owner |
| GET | `/tenants/{id}` | viewer+ | non-members get 404 |
| GET | `/tenants/{id}/members` | admin+ | |
| POST | `/tenants/{id}/members` | admin+ | `{email, role}`; admins assign analyst/viewer only; personal tenants → 409 |
| PATCH | `/tenants/{id}/members/{userId}` | admin+ | `{role}`; last owner cannot be demoted (409) |
| DELETE | `/tenants/{id}/members/{userId}` | self, or admin+ | last owner cannot leave (409) |
| GET/POST | `/tenants/{id}/service-tokens` | admin+ | POST `{name, source}` → token shown once; enterprise only |
| DELETE | `/tenants/{id}/service-tokens/{tokenId}` | admin+ | revoke |
| GET | `/tenants/{id}/audit/events?after_seq&limit` | analyst+ | identifiers only, no personal details |
| GET | `/tenants/{id}/audit/verify` | analyst+ | `{valid, entries_verified, head, checkpoints:{total,valid}, problems:[{seq,reason}]}` |
| GET/POST | `/tenants/{id}/audit/checkpoints` | analyst+ / admin+ | POST signs the current head (Ed25519) |
| POST | `/internal/events` | service token | `{events:[EventEnvelope ×1–100]}` → 202 `{accepted, duplicates}`; source must match the token; `actor.verified` always stored as false |
| GET | `/tenants/{id}/events?type&limit` | analyst+ | ingested events, newest first |

### Planned (not implemented)

- Consent: `GET /subjects/{id}/consents`, `PUT /subjects/{id}/consents/{purpose}`, `GET /subjects/{id}/consent-events`; internal `POST /internal/consent/check`.
- Lineage: `GET /assets`, `POST /subjects/{id}/discover`.
- Erasure: `POST /erasure-requests`, `/verify-identity`, `/plan`, `/execute`, `GET /erasure-requests/{id}/certificate`.
- Retention, incidents, personal telemetry and policy analysis endpoints.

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

## Part B — Where is my Data? backend API [PROPOSED, not implemented]

Conventions: `/api/v1`, JSON, cookie session + CSRF token for browsers, device tokens for extension/desktop, service token for `/internal`. Errors: `{"error":{"code","message","details"}}`. All list endpoints paginated and tenant-scoped.

- Auth: `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- Consent: `GET /subjects/{id}/consents`, `PUT /subjects/{id}/consents/{purpose}` body `{fields:{name:bool,...}, notice_version}`, `GET /subjects/{id}/consent-events`, `GET /audit/verify`
- Internal: `POST /internal/v1/consent/check` `{subject_ref, purpose, fields}` → `{allowed, reason, decision_id}`; `POST /internal/v1/events`
- Lineage: `GET /assets`, `POST /subjects/{id}/discover` → findings per asset
- Erasure: `POST /erasure-requests`, `POST /erasure-requests/{id}/verify-identity`, `/plan`, `/execute`, `GET /erasure-requests/{id}`, `GET /erasure-requests/{id}/certificate`
- Retention: `GET/POST /retention-policies`, `GET /retention/schedule`
- Incidents: `GET /incidents`, `GET /incidents/{id}`, `POST /incidents/{id}/transition` `{to, note}` (CONFIRMED and notification sending need a human reviewer role), `GET /incidents/{id}/report-draft`
- Personal: `POST /telemetry/web`, `POST /telemetry/device`, `POST /policies/analyse` `{url}`, `GET /websites/{domain}`

This part will be updated as each endpoint is actually implemented.

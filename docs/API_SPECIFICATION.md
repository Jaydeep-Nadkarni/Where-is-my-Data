# Where is my Data? — API Specification

## Part A — Seed app API (existing, unchanged) [VERIFIED-RUN]

Base: `http://localhost:8000`. No auth.

| Method | Path | Response | Logged |
|---|---|---|---|
| GET | `/api/users/{user_id}` | user object, or `{}` with 200 if unknown | access.log `admin=staff_1` |
| GET | `/api/orders/{user_id}` | array of orders for that user | no |
| GET | `/api/admin/export?table=users\|orders\|tickets` | full table array; 400 `{"error":"table"}` otherwise | access.log `admin=staff_9` |
| POST | `/api/marketing/send/{user_id}` | `{"sent_to": phone, "message": "Festive offer for you!"}`; 404 `{}` if unknown | app.log `marketing_sms_sent` with name and phone |

[IMPLEMENTED, TESTED] With `WIMD_ENABLED=1`, marketing send for a subject without granted `marketing` consent (fields `phone`, `name`) returns `403 {"error":"consent_required","purpose":"marketing","reason":…}` and logs nothing personal. It also fails closed (403) when the backend is unreachable or the token is wrong. With `WIMD_ENABLED` unset the seed behaves exactly as supplied. `SEED_PORT` and `SEED_HOST` override the listen address (default 0.0.0.0:8000, as supplied).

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

### Implemented and tested (Phase 3)

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/tenants/{id}/consent/purposes` | viewer+ | |
| POST | `/tenants/{id}/consent/purposes` | admin+ | `{key, name, description, fields[], notice_version}`; 409 duplicate key |
| GET | `/tenants/{id}/subjects/{ref}/consents` | analyst+ | current state per purpose and field |
| PUT | `/tenants/{id}/subjects/{ref}/consents/{purpose}` | admin+ | staff records the subject's choice: `{fields:{phone:true,name:false}, notice_version?, context?}`. Grant and withdraw are the same call. Grants need the current notice version (409 `stale_notice`) |
| GET | `/tenants/{id}/subjects/{ref}/consent-history` | analyst+ | hash-chained consent events |
| GET | `/tenants/{id}/consent/decisions?limit` | analyst+ | every allow/deny decision |
| GET | `/tenants/{id}/consent/verify`, POST `/consent/checkpoints` | analyst+ / admin+ | consent chain verification and signed checkpoints |
| PUT | `/internal/subjects/{ref}/consents/{purpose}` | service token | the integrated app relays the subject's own choice |
| POST | `/internal/consent/check` | service token | `{subject_ref, purpose, fields[], operation?}` → `{allowed, reason}`; reasons: `unknown_purpose`, `field_not_in_purpose`, `no_consent_recorded`, `subject_erased`, `consent_not_granted` |
| POST | `/tenants/{id}/integrations/seed-app` | admin+ | binds the seed app to this tenant and records 10 storage assets and 10 lineage edges; 201 first time, 200 after; 409 if bound to another tenant |
| GET | `/tenants/{id}/assets` | analyst+ | storage registry |
| GET | `/tenants/{id}/lineage` | analyst+ | `{nodes, edges, evidence_level:"verified_by_inspection"}` |
| POST | `/tenants/{id}/subjects/{ref}/discover` | analyst+ | read-only; per-asset counts and locators (row ids, line numbers), never personal values; uncertain matches listed separately |
| PUT | `/tenants/{id}/subjects/{ref}/legal-hold` | admin+ | `{hold, reason}` (reason required to place a hold) |
| POST | `/tenants/{id}/erasure-requests` | admin+ | `{subject_ref}` → 201 `received`; 404 if not in the seed; 409 if one is open or the subject is already erased |
| GET | `/tenants/{id}/erasure-requests`, `/erasure-requests/{rid}` | analyst+ | detail includes per-storage actions; raw identifiers are never returned |
| POST | `/erasure-requests/{rid}/verify-identity` | admin+ | `{method: email_otp_simulated \| staff_document_check \| account_session, note?}` |
| POST | `/erasure-requests/{rid}/plan` | admin+ | legal hold → `blocked`; otherwise discovery, dependency analysis, per-storage actions → `planned` |
| POST | `/erasure-requests/{rid}/execute` | admin+ | erases or anonymises each storage, verifies each, checks SQLite integrity and preserved order fields → `completed` (certificate issued) or `completed_with_exceptions`. Retry-safe; concurrent calls get 409 `erasure_in_progress` |
| POST | `/erasure-requests/{rid}/certificate` | admin+ | finalise a `completed_with_exceptions` request; the certificate lists the exceptions |
| GET | `/erasure-requests/{rid}/certificate`, `/certificate/verify` | analyst+ | signed body; verify recomputes the hash and checks the Ed25519 signature |
| POST/GET | `/tenants/{id}/retention/schedules` | admin+ / analyst+ | `{subject_ref, reason, due_at, notice_days}`; one active schedule per subject |
| POST | `/retention/schedules/{sid}/cancel` | admin+ | |
| POST | `/tenants/{id}/retention/run` | admin+ | `{as_of?}` (simulation, refused in production). Per schedule: legal hold → blocked; notice window → simulated notice; due and notified → retention erasure through the same workflow |

### Implemented and tested (Phase 4)

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/tenants/{id}/incidents?status&limit` | analyst+ | with affected-subject counts |
| GET | `/tenants/{id}/incidents/{iid}` | analyst+ | evidence (event summaries, no personal values), history, affected summary by field, allowed transitions |
| GET | `/tenants/{id}/incidents/{iid}/affected?limit&offset` | analyst+ | subject refs, fields, basis |
| GET | `/tenants/{id}/incidents/{iid}/drafts` | analyst+ | internal alert, affected-person notice, regulator report; all `sent:false` |
| POST | `/tenants/{id}/incidents/{iid}/transition` | analyst+ (triage), admin+ (decisions) | `{to, note?}`; note required for decisions; 409 on invalid transition |
| POST | `/tenants/{id}/detection/run` | admin+ | runs the detector now (the worker also runs every 5 s) |

| GET | `/tenants/{id}/overview` | viewer+ | live counts for the dashboard (integration, assets, subjects, consent, erasure, retention, incidents, events by day) |

| GET | `/tenants/{id}/devices` | analyst+ | linked devices |
| POST | `/tenants/{id}/devices/enrolment-codes` | admin+ | `{kind}` → one-time code (10 min) |
| DELETE | `/tenants/{id}/devices/{deviceId}` | admin+ | revoke |
| POST | `/devices/enrol` | none (code) | `{code,name,kind}` → device token; rate-limited |
| GET | `/device/me` | device token | |
| POST | `/device/connections` | device token (extension) | `{connections:[{day,page_host,request_host,request_type,count,first_seen,last_seen,insecure?}]}` max 500; server classifies |
| POST | `/tenants/{id}/subjects/{ref}/delete` | owner | `{confirm}` must equal ref; deletes the person from all seed storage, returns per-storage results and signed receipt |
| GET | `/tenants/{id}/deletions`, `/deletions/{id}`, `/deletions/{id}/verify` | owner | history, detail, receipt signature check |
| GET | `/tenants/{id}/seed-people?q=&offset=&limit=` | owner | seed customers: id, name, city, erased, orders |
| GET | `/tenants/{id}/subjects/{ref}/trace` | owner | `stored[]`, `flows[]`, `accesses[]`, `incidents[]`, `messages[]`, `requests[]`, `deletions[]` with evidence labels |
| POST | `/portal/auth/start` | none, rate-limited | `{email}` → `{simulated:true, sent_to (masked), code, expires_in_seconds}`; 404 unless exactly one seed user has the email |
| POST | `/portal/auth/verify` | none, rate-limited | `{email, code}` → sets `wimd_portal` cookie, returns `{csrf_token}`; 401 on wrong/expired code (5 tries) |
| GET | `/portal/me` | panel cookie | own profile, orders, tickets, `stored_in`, requests, messages, fresh `csrf_token` |
| POST | `/portal/requests` | panel cookie + `X-Portal-CSRF` | `{kind:'deletion', reason?}` → 201 with `due_at` (90 days); 409 if one is open |
| POST | `/portal/requests/{id}/withdraw`, `/portal/messages/{id}/read`, `/portal/auth/logout` | panel cookie + `X-Portal-CSRF` | |
| GET | `/tenants/{id}/subject-requests` | owner | customer requests, pending first |
| POST | `/tenants/{id}/subject-requests/{rid}/decide` | owner | `{decision:'approve', confirm: ref}` runs the deletion, or `{decision:'reject', note}`; customer gets an inbox message |
| POST | `/tenants/{id}/incidents/{iid}/notify` | owner | simulated breach notice to each affected person; 409 unless the incident was confirmed; once per person |
| GET | `/tenants/{id}/incidents/{iid}/notifications` | owner | `{sent, read}` |
| POST | `/device/forms` | device token (extension) | `{forms:[{day,page_host,action_host,kinds[],secure,trackers_present[],count,first_seen,last_seen}]}` max 200; kinds from DATA_KINDS; no values accepted |
| GET | `/tenants/{id}/websites?days=` | owner | site summary with `safety` and `form_kinds` per site, tracker categories, `forms` (kind → sites) |
| GET | `/tenants/{id}/websites/{site}` | owner | destinations, `safety`, `forms` (kinds, destination, HTTPS, trackers present) for one site |
| GET | `/tenants/{id}/breach-check` | viewer+ | which checks are enabled |
| POST | `/tenants/{id}/breach-check/email` | viewer+ | `{consent:true}`; own account email only; HIBP |
| GET | `/tenants/{id}/breach-check/password-range/{prefix}` | viewer+ | 5 hex chars → Pwned Passwords range (text) |

| POST | `/device/network` | device token (desktop) | `{connections:[{day,process,remote_ip,remote_port,protocol:'tcp',remote_host,scope,connections,first_seen,last_seen}]}` max 500 |
| GET | `/tenants/{id}/network?days=` | analyst+ | programs and destinations from desktop agents (evidence level 1) |

| GET | `/tenants/{id}/ai/status` | viewer+ | engine configured, methods |
| GET/POST | `/tenants/{id}/policies` | analyst+ | list / `{url, site?}` analyse via ML engine, compare with observed trackers |
| GET | `/tenants/{id}/policies/{reportId}` | analyst+ | full report with excerpts |
| GET | `/tenants/{id}/anomaly` | analyst+ | latest anomaly run |
| POST | `/tenants/{id}/anomaly/run` | analyst+ | `{days}` rank actor-days with Isolation Forest |

ML engine (internal, 127.0.0.1:8100, bearer ML_ENGINE_TOKEN): `GET /health`, `POST /policy/analyse {url}`, `POST /anomaly/score {rows, contamination}`.

### Planned (not implemented)

- Personal telemetry and policy analysis endpoints.
- Scheduled retention runs (BullMQ) and live updates (Socket.IO).

## AI features (D60)

- `GET /tenants/:t/insights/status` returns {enabled, provider, model}.
- `POST /tenants/:t/insights/ask` {question} returns {answer, sources[{key,lookup,argument,link}], lookups, cited_valid, model, advisory}. 503 `llm_not_configured` / `llm_unavailable`.
- `GET /tenants/:t/insights/fix-first?explain=0|1` returns rule-ranked items, with optional AI tips.
- `GET|POST /tenants/:t/insights/digest` returns the latest digest or writes a new one.
- `GET|POST /tenants/:t/incidents/:id/explain` returns or writes the incident explainer.
- `GET|POST /tenants/:t/policies/:id/insights` returns or writes the TL;DR, red flags and contradictions.
- `POST /tenants/:t/incidents/:id/notify` accepts optional `{ai_wording: true}`.

## Batch 2 (D61)

- `GET /tenants/:t/tracking-reach?days=` returns companies with site_count, sites, share, domains.
- `POST /device/fingerprints` (extension token) {fingerprints:[{day,page_host,technique: canvas|webgl|audio|fonts,script_host|null,count,first_seen,last_seen}]}.
- `GET /tenants/:t/websites/:site` adds `fingerprinting[]`; `GET /websites` adds `sites[].fingerprinting`.
- `GET /tenants/:t/exposure?keys=a,b` (lineage.read) returns a simulated leak scenario over real storage.
- `GET /tenants/:t/sensitive-scan` (lineage.read) returns masked findings.
- `GET /portal/export` (panel session) returns the customer's data as a JSON download.

## Batch 3 (D62)

- `POST /device/network` rows accept optional `idle_connections` (int >= 0); the server adds `country` (offline GeoIP, public IPs only).
- `GET /tenants/:t/network` adds `processes[].privacy {version, score, level, deductions}`, `processes[].countries`, `idle_connections`, plus `countries[]`, `idle[]`, `geo_source`, `score_version`.
- `POST /device/cookies` (extension token) {cookies:[{day,page_host,cookie_domain,name,days|null,secure,http_only,same_site}]}; values are rejected (strict schema).
- `POST /device/consent` (extension token) {consent:[{day,page_host,banner,interacted,trackers_before[],visits,visits_with_trackers_before,first_seen,last_seen}]}.
- `GET /tenants/:t/websites/:site` adds `cookies[]`, `consent {banner_seen, visits, visits_with_trackers_before_banner, trackers_before}`, `history[] {day, score, level, trackers}`; `GET /websites` adds `sites[].cookies`, `tracker_cookies`, `trackers_before_consent`.
- `GET /tenants/:t/retention?days=` (lineage.read): customers with no activity for longer than the period (default from settings).
- `GET /tenants/:t/minimisation` (lineage.read): per data kind, places kept, extra copies, times read, suggestion.
- `GET /tenants/:t/staff-baseline` (incidents.read): per staff usual records/day, today, spike flag and rule.
- `GET /tenants/:t/notifications?unread=1`, `POST .../notifications/read {ids?}` (none = all), `POST .../notifications/scan`.
- `GET /tenants/:t/settings`, `PUT .../settings {retention_days?, alerts_off?[]}`; response includes `alert_kinds`.
- `POST /tenants/:t/reports {kind: incident|customer, ref}` (incidents.read + lineage.read) → 201 {id, sha256, key_id}; `GET .../reports`, `GET .../reports/:id/verify`, `GET .../reports/:id/pdf` (application/pdf).

## Free email breach check (D64)

- `GET /tenants/:t/breach-check` adds `email_provider` (`xposedornot` | `haveibeenpwned`) and `email_provider_name`; `email_check_enabled` is now always true.
- `POST /tenants/:t/breach-check/email {consent: true}` returns `source`, `source_name`, and breaches with optional `password_risk` and `industry` (XposedOrNot). 429 when the provider's limit is reached.

# Phase 0 — Repository and Seed Inspection Report

Date: 2026-12-20. Scope: read-only inspection. No original seed file was modified.

**Evidence labels used in this document**

- **[VERIFIED-READ]** confirmed by reading source or data files.
- **[VERIFIED-RUN]** confirmed by executing code against a scratch copy of the seed.
- **[INFERRED]** reasoned from the above but not executed.
- **[PROPOSED]** a design recommendation, not yet implemented.

Integrity: SHA-256 hashes of every seed data/log file were recorded before inspection and re-checked afterwards; `shop.db`, `logs/app.log` and `logs/access.log` are unchanged [VERIFIED-RUN]. All queries and the live server run were done on a copy in a temporary scratch folder.

---

## 1. Repository inventory [VERIFIED-READ]

```text
Code Bharat/
├── Claude.md                 project engineering instructions (only document supplied)
└── seed_app/
    ├── README.txt            run instructions, API list, rules ("plug in, do not rewrite")
    ├── app.py                Python stdlib HTTP server (~30 lines)
    ├── seed.py               data generator — DELETES and rebuilds shop.db and all data files
    ├── shop.db               SQLite, 4 tables
    ├── logs/app.log          1,289 lines (order_created 1037, ticket_opened 191, login_failed 61)
    ├── logs/access.log       300 lines of staff record reads
    └── data/
        ├── analytics/events_2026-01..11.json   11 files, 440 events total
        ├── exports/orders_export_2026-11.json  1,037 order rows
        ├── cache/session_cache.json            81 entries
        └── backups/users_backup_2026-10-31.json 500 user rows
```

- No git repository, no existing backend, dashboard, extension, desktop app, ML engine or other docs.
- Folder is `seed_app/` (underscore), not `seed-app/` as drawn in Claude.md.
- Local toolchain [VERIFIED-RUN]: Python 3.11.6, Node 22.23.4, npm 10.9.9, Git 2.50.1, Docker 29.9.2 CLI (daemon **not running**), no `psql`. Node's built-in `node:sqlite` opens `shop.db` (experimental warning).

## 2. Existing application architecture [VERIFIED-READ]

- Single-file `http.server` app, standard library only, binds **0.0.0.0:8000** (all interfaces).
- Each request opens a fresh SQLite connection (`q()`), returns rows as JSON. No ORM, no transactions beyond implicit.
- `log(file, line)` appends to `logs/*.log` on every sensitive call.
- No authentication, sessions, roles, consent or erasure logic (stated in README and code).
- Actors in logs are **hard-coded strings** (`admin=staff_1` for user reads, `admin=staff_9` for exports). They are not authenticated identities.
- `seed.py` uses `random.seed(402)`; it removes `shop.db` and overwrites logs and JSON. It must never be run against the originals [VERIFIED-READ].

## 3. Database schema report [VERIFIED-RUN]

| Table | Rows | Columns | Keys |
|---|---|---|---|
| users | 500 | id TEXT PK, name, email, phone, dob, city, pincode, address, created_at | PK `id` |
| orders | 1,037 | id INT PK, user_id NOT NULL → users(id), item, amount, status, ship_address, ship_phone, created_at | FK declared |
| tickets | 191 | id INT PK, user_id NOT NULL → users(id), subject, message, created_at | FK declared |
| marketing_list | 361 | email, name, phone, segment | **no PK, no user_id, no FK** |

Findings:

- `PRAGMA foreign_keys` is **0** on a fresh connection and `app.py` never enables it. Deleting a `users` row would silently orphan orders and tickets. Erasure must anonymise the user row in place (keep `id`) or enable FKs explicitly.
- No orphans today: 0 orders and 0 tickets without a user; every `marketing_list.email` matches a user email; no duplicate marketing emails.
- `orders.ship_address` equals `users.address` for all rows; `orders.ship_phone` uses 4 different phone formats.
- **Names are not unique**: 126 names are shared, covering 298 of 500 users. Name must never be an erasure or impact key.
- 45 users have a date of birth under 18 years (children's data; higher sensitivity).
- Order statuses: delivered 541, shipped 261, cancelled 235.

## 4. Storage and personal-data lineage inventory

Phone formats in the seed [VERIFIED-READ in `seed.py fmt()`]: `9999912402`, `+91 99999 12402`, `099999-12402`, `+91-9999912402`. All normalise to E.164 `+919999912402`.

| # | Asset | Type | Subject key | Personal fields | user_402 footprint [VERIFIED-RUN] |
|---|---|---|---|---|---|
| S1 | shop.db / users | SQLite | `id` | name, email, phone, dob, city, pincode, address, created_at | 1 row |
| S2 | shop.db / orders | SQLite | `user_id` | ship_address, ship_phone (business: item, amount, status, created_at) | 5 rows (ids 853–857) |
| S3 | shop.db / tickets | SQLite | `user_id` | message (free text with phone/email/address; one mentions a child's health) | 2 rows (146, 147) |
| S4 | shop.db / marketing_list | SQLite | **email** (exact) + normalised phone | email, name, phone, segment | 1 row |
| S5 | logs/app.log | flat log | `user=` token, plus email/phone in text | name, phone, email, address, ticket text, IP | 8 lines (5 order, 2 ticket, 1 login_failed) |
| S6 | logs/access.log | flat log | `GET /api/users/<id>` | subject id only, staff id | 1 line |
| S7 | data/analytics/*.json | JSON | `user` | city, device, `phone_hash_hint` (**plaintext phone, not a hash**) | **0 events** in all 11 files |
| S8 | data/exports/orders_export_2026-11.json | JSON | `user_id` | ship_address, ship_phone | 5 rows |
| S9 | data/cache/session_cache.json | JSON | object key | name, email, cart | 1 entry |
| S10 | data/backups/users_backup_2026-10-31.json | JSON backup | `id` | all user fields | 1 row; identical to DB for all 500 users |

Runtime lineage [VERIFIED-RUN]: `GET /api/users/<id>` appends to access.log; `GET /api/admin/export` appends to access.log; `POST /api/marketing/send/<id>` appends **name and phone** to app.log. So the app keeps creating new personal data in logs after any erasure scan; erasure must re-verify at the end.

```text
users ──< orders ──> orders_export (copy)        users ──> backup (copy)
  │  └─< tickets (free-text PII)                  users ──> session_cache (copy)
  └─ email/phone ~ marketing_list (no FK)          users ──> analytics (user id, phone, city)
  └─ app.log (order/ticket/login/marketing)        access.log (who read whom)
```

## 5. API endpoint inventory [VERIFIED-RUN]

| Method | Path | Behaviour | Side effect |
|---|---|---|---|
| GET | `/api/users/<id>` | full user row; **unknown id → 200 `{}`** | access.log `admin=staff_1 … rows=N` |
| GET | `/api/orders/<id>` | all orders of user `<id>` (path param is a user id) | none (not logged) |
| GET | `/api/admin/export?table=users\|orders\|tickets` | full table dump; other table → 400 | access.log `admin=staff_9 … rows=N` |
| POST | `/api/marketing/send/<id>` | returns `sent_to` phone and message; unknown → 404 | app.log `marketing_sms_sent … name … phone` |
| any | other | 404 `{"error":"not found"}` | — |

The export table name is interpolated into SQL but is checked against an allowlist first, so it is not injectable as written [VERIFIED-READ].

## 6. Security and privacy gaps

Verified in the seed:

1. No authentication or authorisation on any endpoint, including full-table export.
2. Server bound to all interfaces, so it is reachable from the LAN.
3. No consent check before marketing (the action the competition requires us to block).
4. Log actor names are fixed strings, so logs cannot attribute access.
5. Logs and `phone_hash_hint` store plaintext PII; ticket text contains sensitive free text.
6. Foreign keys are not enforced at runtime.
7. `marketing_list` has no subject id, so it links only by email or phone.
8. Unknown user returns 200, which hides failed lookups.
9. Backups and exports are uncontrolled full copies of personal data.
10. `seed.py` is a destructive rebuild script sitting next to the data.

Inferred risks: simultaneous log rewriting while `app.py` appends can lose lines; erasure of a live SQLite file needs transactions and a busy timeout.

## 7. Proposed integration points [PROPOSED]

| Need | Integration point | Notes |
|---|---|---|
| Consent enforcement on marketing | **In-process hook** in `app.py` (`privara_hook.py`, stdlib only), called before sending; fail-closed call to PRIVARA consent API | README allows "files, tables and hooks". About 3 added lines. With `PRIVARA_ENABLED` unset the app runs exactly as original. |
| Access/export telemetry | Same hook emits a structured event (actor, endpoint, table, row ids, fields) to the backend; spool file if backend is down | Gives exact records and fields for breach impact, instead of parsing log text. |
| Attributable actors | Hook reads an `X-Privara-Actor` header set by a PRIVARA gateway or a staff token | The seed's hard-coded staff ids stay in its own logs untouched. |
| Discovery and erasure | Backend **seed adapter** (Node) reading/writing SQLite, JSON and logs per the storage registry above | Anonymise in place, keep keys and business columns, atomic file replace, before/after hashes. |
| Network isolation | In Docker, the seed is reachable only from the backend network | Prevents bypassing the hook via direct port access. |

Identity resolution rule: destructive matches only on `users.id`, exact normalised email, or exact E.164 phone. Name and address are corroborating evidence only.

## 8. Final repository structure [PROPOSED]

The structure in Claude.md section 4, with two changes:

- keep the seed at `seed_app/` (unchanged path, as the README expects);
- add `seed_app/privara_hook.py` as the only new file inside the seed, plus a small hook call in `app.py` (needs your approval).

## 9. Implementation roadmap

See `IMPLEMENTATION_ROADMAP.md`. First tasks are listed in section 11 below.

## 10. Dependency and risk assessment

| Risk | Impact | Mitigation |
|---|---|---|
| Docker daemon not running | PostgreSQL/Redis unavailable | Start Docker Desktop, or install native PostgreSQL/Redis for Windows (Memurai) |
| `node:sqlite` is experimental | API churn | Pin Node 22.x; fall back to `better-sqlite3` (native build) |
| Running `seed.py` by mistake | destroys judging data | Keep a hashed pristine copy in `seed_app_pristine/` (ignored by git); document it |
| Live log rewriting races `app.py` | lost lines | erase with write-to-temp, atomic rename, post-verify; re-scan after |
| Free-text PII in tickets/logs | missed identifiers | regex for all 4 phone formats + email; report "unverified" where uncertain |
| Shared names | wrong-person erasure | never match on name |
| Backup erasure | backups may be immutable in real systems | treat registered local backup as erasable; report clearly |
| Scope (3 apps + backend + ML) | time | build the enterprise governance slice end to end first (consent, erasure, breach), then extension, desktop, ML |
| Chrome/desktop visibility limits | over-claiming | evidence levels L1–L3; metadata only |

## 11. First implementation tasks (awaiting approval)

1. Initialise git, `.gitignore`, pristine hashed seed copy, `.env.example` (Phase 1).
2. Docker Compose with PostgreSQL 16 and Redis 7; backend skeleton (Express, config, error handling, request validation, health check).
3. PostgreSQL migrations: tenants, users, tenant_members, data_subjects, consent_records, consent_events, audit_events.
4. Auth (session cookie + CSRF, argon2 password hashing) and tenant-scoped RBAC.
5. Consent module with hash-chained append-only events and signed checkpoints; concurrency via row locks.
6. `privara_hook.py` + hook call in `app.py`; mandatory test: grant → send OK → withdraw → send blocked (403) → audit shows both events.
7. Storage registry + seed discovery adapter; dry-run discovery of user_402 across S1–S10.

## Decisions needed from you

1. **Hook inside `app.py`** (recommended: small additive edit, real in-process enforcement) **or gateway only** (seed file untouched, but bypassable unless the port is isolated).
2. Product name in docs and UI: **PRIVARA** (your message) or "Where is my data?" (Claude.md). Docs currently use PRIVARA.
3. Erasure for `access.log` (S6): pseudonymise the subject id (recommended) or retain as security evidence with justification.

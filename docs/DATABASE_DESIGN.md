# Where is my Data? — Database Design

## Part A — Seed SQLite (`seed_app/shop.db`) [VERIFIED-RUN, read-only]

```sql
CREATE TABLE users(id TEXT PRIMARY KEY,name TEXT,email TEXT,phone TEXT,dob TEXT,city TEXT,pincode TEXT,address TEXT,created_at TEXT);
CREATE TABLE orders(id INTEGER PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),item TEXT,amount INTEGER,status TEXT,ship_address TEXT,ship_phone TEXT,created_at TEXT);
CREATE TABLE tickets(id INTEGER PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),subject TEXT,message TEXT,created_at TEXT);
CREATE TABLE marketing_list(email TEXT,name TEXT,phone TEXT,segment TEXT);
```

Counts: users 500, orders 1,037, tickets 191, marketing_list 361. FK enforcement is off by default (`PRAGMA foreign_keys=0`). No orphans at inspection time.

Policy: Where is my Data? does not alter the seed schema. Any Where is my Data? bookkeeping lives in PostgreSQL. (If a local table is ever needed in `shop.db`, it will be additive and approved first.)

Erasure changes seed **data**, never its schema: `users` rows are anonymised in place (id and created_at kept), order shipping fields are nulled, the subject's ticket messages are replaced, the marketing_list row is deleted. `PRAGMA foreign_key_check` and `integrity_check` run after every erasure.

## Part B — PostgreSQL governance DB

### Implemented (migrations 0001–0002)

| Table | Purpose | Protection |
|---|---|---|
| schema_migrations | applied migrations and checksums | owner; wimd_app SELECT only |
| users | global identities; scrypt password hash | no RLS (needed for login) |
| sessions | SHA-256 of session token, CSRF token, idle/absolute expiry | no RLS |
| tenants, tenant_members | workspaces (`personal`/`enterprise`) and roles | checked in the service layer; one personal tenant per user (unique index) |
| service_tokens | SHA-256 of integration tokens, bound source, revocation | RLS by tenant (lookup runs in system context) |
| audit_chain_heads | per-chain `seq` + head hash; its row lock serialises appends | RLS |
| audit_events | hash-chained log; `chain` = `system` or `tenant:<uuid>` | RLS; trigger blocks UPDATE/DELETE/TRUNCATE; wimd_app has SELECT/INSERT only |
| audit_checkpoints | Ed25519-signed chain heads | RLS; append-only trigger |
| ingested_events | event outbox, idempotent by `event_id` | RLS by tenant |

Runtime role: application connections run as `wimd_app` (startup option `-c role=wimd_app`), a non-owner role, so RLS and the narrowed grants apply. Context is transaction-local: `app.tenant_id` for tenant scope, `app.system = on` for the system chain and token lookup.

### Implemented (migration 0003, Phase 3)

| Table | Purpose | Protection |
|---|---|---|
| data_subjects | subject per tenant by `external_ref` (seed id, e.g. `user_402`); `legal_hold`, `erased_at` | RLS |
| consent_purposes | purpose key, fields[], current notice version | RLS |
| consent_records | current state per (subject, purpose, field); no row = never granted | RLS; written only with a consent-chain event in the same transaction |
| consent_decisions | every allow/deny enforcement decision | RLS; wimd_app SELECT/INSERT only |
| (consent history) | lives in `audit_events` under chain `consent:<tenant>` | hash-chained, append-only |
| integrations | binds the seed app to exactly one tenant (`UNIQUE(kind)`) | RLS |
| data_assets | storage registry: key, type, location, subject key, personal and business fields, discovery, erasure and verification methods | RLS |
| data_lineage | from/to asset, relation (`foreign_key`, `copy`, `derived`, `logged_by`, `linked_by_contact`), evidence | RLS |
| erasure_requests | kind, status, identity method, plan, identifiers (raw until certificate, then digests); one open request per subject | RLS |
| erasure_actions | per asset: planned/processed counts, outcome, verification, before/after SHA-256, attempts, error | RLS |
| erasure_certificates | signed body, body hash, key id | RLS; append-only trigger |
| retention_schedules | due date, notice days, status; one active per subject | RLS |
| notifications | advance and completion notices, `simulated` only | RLS; wimd_app SELECT/INSERT only |

### Implemented (migration 0004, Phase 4)

| Table | Purpose | Protection |
|---|---|---|
| incidents | rule, status, severity, confidence, reason, actor (unverified), resource, fields, counts, `affected_status`; one open incident per rule+actor+resource | RLS |
| incident_evidence | triggering ingested events with a summary | RLS; append-only |
| incident_affected_subjects | subject ref, fields, basis | RLS |
| incident_history | every status change, by whom, with note | RLS; append-only |
| `wimd_tenants_with_pending_events()` | SECURITY DEFINER; returns tenant ids only, for the worker | EXECUTE granted to wimd_app |

### Planned (later phases)

Conventions: UUID v7 primary keys (`gen_random_uuid()` fallback), `tenant_id` on every tenant-owned table, `created_at timestamptz`, migrations via plain SQL files run by a small migration runner (no auto-sync). RLS on tenant tables keyed by `current_setting('app.tenant_id')`.

| Table | Key columns |
|---|---|
| tenants | id, name, mode (personal/enterprise) |
| users | id, email (citext unique), password_hash, status |
| tenant_members | tenant_id, user_id, role (owner/admin/analyst/viewer) |
| devices | id, tenant_id, user_id, kind (extension/desktop), public_key, enrolled_at, revoked_at |
| data_subjects | id, tenant_id, external_ref (e.g. `user_402`), identifiers jsonb (normalised email, E.164 phone) |
| consent_records | tenant_id, subject_id, purpose, field, state, notice_version, updated_at, version (optimistic lock); unique(tenant, subject, purpose, field) |
| consent_events | id, tenant_id, seq bigint, subject_id, purpose, fields text[], action, notice_version, actor, context jsonb, occurred_at, prev_hash, hash; unique(tenant, seq) |
| audit_events | same chaining as consent_events, for all governance actions |
| audit_checkpoints | tenant_id, chain, up_to_seq, head_hash, signature (Ed25519), signed_at |
| data_assets | storage registry: id, tenant_id, name, type, location, subject_key, personal_fields, discovery_method, erasure_strategy, verification_method |
| data_lineage | from_asset, to_asset, relation (copy/fk/derived), evidence |
| erasure_requests | id, subject_id, kind (on_demand/retention), status, identity_verified_by, legal_hold, notice_sent_at, scheduled_for |
| erasure_actions | request_id, asset_id, locator, strategy, before_hash, after_hash, outcome (erased/anonymised/none_found/failed/unverified), attempts, idempotency_key |
| erasure_certificates | request_id, body jsonb, body_hash, signature |
| incidents, incident_evidence, incident_affected_subjects | lifecycle status, detection reason, confidence; evidence rows; subject + fields + basis |
| websites, third_party_domains, website_connections, network_events | personal-mode telemetry, minimised; evidence_level 1–3 |
| privacy_policies, policy_clauses, policy_comparisons | url, content_hash, version; clause text excerpt, category, confidence, verification_status |

Append-only enforcement: `REVOKE UPDATE, DELETE` on chain tables from the app role, plus a trigger that rejects UPDATE/DELETE.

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

## Part B — PostgreSQL governance DB [PROPOSED]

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

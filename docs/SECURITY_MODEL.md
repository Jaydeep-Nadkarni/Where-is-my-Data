# Where is my Data? — Security Model

## Seed app baseline [VERIFIED]

No auth, binds 0.0.0.0, unauthenticated full-table export, hard-coded actor ids in logs, plaintext PII in logs and analytics (`phone_hash_hint` is not a hash), FK enforcement off, destructive `seed.py` beside the data. These are intentional competition conditions; Where is my Data? mitigates them through the hook, gateway and network isolation, without rewriting the seed.

## Threats and controls [PROPOSED]

| Threat | Control |
|---|---|
| Bypassing consent by calling the seed directly | In-process hook (fail-closed) + seed only on internal Docker network |
| Forged consent or tampered history | Server-side enforcement only; append-only tables with UPDATE/DELETE blocked; SHA-256 hash chain; Ed25519-signed checkpoints; `/audit/verify` |
| Race between grant and withdraw | `SELECT … FOR UPDATE` on consent_records + per-tenant chain sequence in one transaction |
| Wrong-person erasure | Match only on subject id, exact normalised email, exact E.164 phone; names never used; uncertain matches reported, not erased |
| Partial erasure | Per-asset idempotent actions, before/after hashes, atomic file replace, post-verification, certificate lists failures |
| Cross-tenant access | tenant_id on all rows, RLS, repository layer requires tenant context, tests |
| Session/CSRF | HttpOnly SameSite cookies, CSRF tokens, argon2id, rate limits on auth |
| SSRF in policy fetching | https only, DNS resolve then block private/link-local/loopback ranges, re-check on redirect, size/time limits, no credentials |
| Prompt injection in policies | Policy text treated as data; structured output schema; no tool use from LLM; claims must cite an excerpt that exists in the source |
| Extension over-collection | No bodies, no cookies, no Authorization headers, no form values; domain + metadata only; local-first |
| Electron renderer compromise | contextIsolation on, nodeIntegration off, sandbox, validated IPC allowlist, privileged agent separate |
| Secret leakage | `.env` never committed; `.env.example` only; checkpoint signing key from env/file outside repo |

## Implemented controls (Phase 2, tested)

- Passwords: scrypt N=2^17, r=8, p=1 (Node built-in), parameters stored per hash, rehash on login when they change. Unknown-email logins still run scrypt, so response time does not reveal which emails exist.
- Sessions: 256-bit opaque tokens, only SHA-256 stored; HttpOnly, SameSite=Strict, Path=/api cookie; 30 min idle and 12 h absolute expiry; logout deletes the row.
- CSRF: synchroniser token header on every state-changing session request, JSON-only bodies, and an Origin allowlist.
- Rate limits in Redis with hashed keys (no raw emails or IPs). They fail closed with 503 when Redis is down.
- Tenant isolation: non-members get 404; role checks in middleware and services; PostgreSQL RLS on tenant-owned tables under the non-owner `wimd_app` role.
- Audit: SHA-256 hash chain per tenant plus a system chain; append-only through grants and a trigger; Ed25519-signed checkpoints. Verification detects edited rows, deleted or reordered rows, a rewritten head (once a later checkpoint exists) and forged signatures. Rows hold identifiers only, so erasing a person never requires rewriting the log.
- Service tokens: shown once, hashed at rest, bound to one enterprise tenant and one event source, revocable. Actor identities claimed by integrations are always stored as unverified.

Known gaps: the backend logs in as the schema owner and then switches role, so a compromised backend process could switch back (production needs a separate login role). A deleted tail is only detectable up to the latest checkpoint, and checkpoints are created on request (no schedule yet). The signing key is a local file. Registration returns 409 for an existing email, which reveals that the email is registered (mitigated by the per-IP rate limit).

## Honest limits

- HTTPS payloads are not visible to the extension or desktop agent; only metadata.
- Third-party erasure cannot be confirmed unless that party confirms.
- Detection output is suspicion until a human confirms.

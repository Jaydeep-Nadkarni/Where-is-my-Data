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

## Honest limits

- HTTPS payloads are not visible to the extension or desktop agent; only metadata.
- Third-party erasure cannot be confirmed unless that party confirms.
- Detection output is suspicion until a human confirms.

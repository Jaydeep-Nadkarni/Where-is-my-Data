# Where is my Data? — Product Requirements

Status: draft from Phase 0. The competition problem statement (CodeBharat 2026, PS 6) and its seed app are the primary acceptance specification. The only written requirement sources available are `Claude.md` and the user's master instructions; the original PS 6 text has not been supplied as a file. **Action: add the official problem statement to `docs/` so it can be quoted directly.**

## Products

- Browser extension (Chrome MV3), web dashboard, desktop app (Electron), shared backend, ML engine.
- Modes: Personal (individual privacy) and Enterprise (governance of an integrated app). Strict data isolation between modes and tenants.

## Acceptance requirements (enterprise, against the seed app)

| ID | Requirement | Acceptance test |
|---|---|---|
| C1 | Consent per purpose and per data field; no bundling | Two purposes toggled independently; field-level state stored |
| C2 | Grant and withdraw equally easy | Same UI control and API shape |
| C3 | Withdrawal blocks the action server-side | `POST /api/marketing/send/user_402` returns blocked after withdrawal |
| C4 | Append-only, hash-chained, checkpoint-signed consent log | Chain verification passes; tampering with any row is detected |
| C5 | Concurrent changes safe | Parallel grant/withdraw yields a consistent final state and complete chain |
| E1 | Discover subject across ≥2 real storage layers | user_402 found in SQLite, JSON, logs, cache, backup |
| E2 | On-demand erasure and scheduled retention expiry with advance notice (simulated) | Request → notice → execute |
| E3 | Preserve non-personal records and FK integrity | Orders 853–857 remain with item/amount/status; `PRAGMA foreign_key_check` clean |
| E4 | Post-erasure verification and signed certificate per storage | Certificate lists each location: erased / anonymised / none found / failed / unverified |
| B1 | Detect bulk access and exports | `GET /api/admin/export?table=users` raises an incident |
| B2 | Exact records, fields and affected subjects | Impact equals exported row ids and table columns |
| B3 | Suspicious vs confirmed; human review before confirmation or notification | Lifecycle DETECTED → … → RESOLVED, review gate enforced |
| B4 | Plain-language notice drafts and structured regulator report drafts | Generated from evidence only, marked as guidance |
| D1 | Unified dashboard on real stored data | No hard-coded metrics |

## Personal-mode requirements

Extension: observe request destinations, first/third party, tracker classification, policy discovery and analysis, declared vs observed comparison, evidence levels L1–L3, no passwords/tokens/auth headers. Desktop: process-to-connection metadata, pause/resume, sync controls, no claims about encrypted content.

## Non-goals and constraints

- No legal-compliance claims. All legal/privacy output is guidance.
- No claim of payload visibility for encrypted traffic.
- Synthetic data only.

## Added by user decision (2026-12-20)

- Personal mode: check whether the user's email appears in publicly known breaches (Have I Been Pwned) and whether a password appears in Pwned Passwords (k-anonymity). Opt-in per lookup; results are third-party reports, not verified by the platform. Planned for Phase 6 (D37).

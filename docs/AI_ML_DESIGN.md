# Where is my Data? — AI/ML Design

Status: proposed. No model exists yet; no accuracy claims are made.

| Component | Approach | Evaluation |
|---|---|---|
| Domain classifier | Curated labelled domain registry + suffix/rule matching first (analytics, advertising, social, payment, CDN, auth, support, unknown); supervised model only once a labelled set exists | Precision/recall on a held-out labelled list |
| Network anomaly (personal/desktop) | Per-device statistical baselines + Isolation Forest on request frequency, destination diversity, bytes, new-domain rate, hour of day, process | Synthetic injected anomalies; report false-positive rate |
| Enterprise access anomaly | Deterministic rules first (export of > N rows, > K distinct subjects per hour, off-hours, sensitive columns); Isolation Forest for ranking | Seed scenario: `/api/admin/export?table=users` must alert |
| Policy intelligence | Extraction (HTML/PDF) → normalisation → LLM with JSON schema per clause category → validator (excerpt must be a substring of the source) → comparison with observed domains | Small hand-labelled set of real policies |
| Explanations | LLM plain-language summaries from stored evidence, labelled as guidance | Human review |

Rules: LLM output is never authoritative for consent, erasure, affected-subject sets or incident confirmation. Every claim stores source URL, excerpt, document hash, confidence and verification status. Observed third-party connection ≠ proof of personal-data transfer.

## Current implementation (D57)

Policy sentences are split deterministically, then labelled by Groq `openai/gpt-oss-120b` under a strict JSON schema (category enum only). Excerpts are always our own sentences selected by index, so the model cannot invent quoted text. Keyword rules (rules-v1) label any sentence the LLM did not (off, failed, rate-limited, over 120 sentences). Evaluation on `eval/clauses.jsonl` (40 hand-written sentences, written by the team, not a benchmark): rules precision 1.0 / recall 0.76; LLM precision 1.0 / recall 0.85 (`eval/results_llm.json`). No accuracy claim is made for real policies.

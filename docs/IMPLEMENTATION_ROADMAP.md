# Where is my Data? — Implementation Roadmap

Priority: get the enterprise governance slice working end to end on the seed (it is what judges test with user_402), then personal mode.

| Phase | Deliverable | Exit test |
|---|---|---|
| 0 Inspection | This documentation | Done (see PHASE0_INSPECTION_REPORT.md) |
| 1 Foundation | git, pristine seed copy, Docker Compose (Postgres 16, Redis 7), backend skeleton, migration runner, `.env.example` | Done 2026-12-20 (see IMPLEMENTATION_STATUS.md) |
| 2 Core backend | auth, tenants, RBAC, audit chain, event ingest | Done 2026-12-20 (see IMPLEMENTATION_STATUS.md) |
| 3 Governance | consent + seed hook; storage registry; discovery; erasure; retention; certificates | Done 2026-12-20: mandatory consent test and tests 6–11 pass (see IMPLEMENTATION_STATUS.md) |
| 4 Breach | export/access events, rules, incidents, impact analysis, drafts | Done 2026-12-20: mandatory tests 12–15 pass |
| 5 Dashboard | React/Vite/Tailwind; personal and enterprise navigation; live updates | Done 2026-12-20 except live push (Socket.IO): enterprise screens on real data, clicked through end to end |
| 6 Extension + personal breach check (done 2026-12-20) | MV3 webRequest observation, classification, policy discovery; Personal-mode external breach check: HIBP email lookup (API key, explicit consent per lookup, results labelled "reported by HIBP") and Pwned Passwords k-anonymity check (only a 5-character SHA-1 prefix leaves the device) | Mandatory test 16; breach-check tests with HIBP test keys |
| 7 (done 2026-12-20) Desktop | Electron + Windows agent (`GetExtendedTcpTable`/ETW) | pause/resume, sync tests |
| 8 (done 2026-12-20) AI/ML | FastAPI service: domain classifier, anomaly, policy analyser | Mandatory test 17 + evaluation report |
| 9 Validation | e2e, security, performance, demo script | Full mandatory list executed |

First tasks (awaiting approval): see section 11 of PHASE0_INSPECTION_REPORT.md.

# Where is my Data? — Decision Log

| # | Date | Decision | Status | Reason |
|---|---|---|---|---|
| D1 | 2026-12-20 | Keep seed at `seed_app/` (not `seed-app/`) | Proposed | README and run instructions use this path; renaming has no benefit |
| D2 | 2026-12-20 | Enforce consent with an in-process hook in `app.py`, fail-closed, no caching | **Needs approval** | Only option that cannot be bypassed by calling the seed directly; README permits hooks; ~3 added lines |
| D3 | 2026-12-20 | Erase by anonymising in place; never delete `users` rows | Proposed | FK enforcement is off, so deletes would orphan orders silently; orders must stay as business records |
| D4 | 2026-12-20 | Identity keys for destructive actions: subject id, exact normalised email, exact E.164 phone only | Proposed | 126 names are shared by 298 users |
| D5 | 2026-12-20 | Seed adapter written in Node (backend) using `node:sqlite`, fallback `better-sqlite3` | Proposed | Keeps erasure transactions in the backend; `node:sqlite` verified to open shop.db on Node 22.23 |
| D6 | 2026-12-20 | Product name: "Where is my Data?" | Decided by user | Confirmed by the user on 2026-12-19 |
| D7 | 2026-12-20 | access.log: pseudonymise subject id on erasure | **Needs approval** | It is security evidence but still links to the person |
| D8 | 2026-12-20 | Never run `seed.py` in place; keep a hashed pristine copy | Proposed | It deletes shop.db and rewrites all files |
| D9 | 2026-12-20 | Code identifier prefix `WIMD` (env vars `WIMD_*`, `wimd_hook.py`, DB `wimd`) | Proposed | The product name has spaces and a question mark, so code needs a short slug |

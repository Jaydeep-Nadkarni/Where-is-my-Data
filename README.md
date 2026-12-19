# Where is my Data? — Privacy Intelligence & Governance Platform

CodeBharat 2026, PS 6. Status: Phase 1 (foundation) complete. See `docs/IMPLEMENTATION_STATUS.md`.

## Layout

- `seed_app/` — supplied competition seed app (unchanged). Run: `cd seed_app && python app.py` → http://localhost:8000. **Do not run `seed.py`; it deletes and rebuilds the data.**
- `backend/` — Node/Express API (health checks and migration runner so far).
- `packages/schemas/` — shared validation schemas.
- `docs/` — requirements, architecture, database, API, security, AI/ML, roadmap, status, decisions.

## Quick start (Windows, PowerShell)

Requires Node 22, Docker Desktop.

```powershell
Copy-Item .env.example .env   # then replace every change_me with a real local password
npm install
npm run infra:up              # PostgreSQL + Redis on 127.0.0.1
npm run migrate
npm test                      # unit tests
npm run test:integration      # needs the containers running
npm run dev:backend           # http://127.0.0.1:4000/api/v1/health/ready
npm run seed:verify           # checks seed files against baseline hashes
```

If port 5432 is taken, set `POSTGRES_PORT` and the port in `DATABASE_URL`/`TEST_DATABASE_URL` in `.env`.

All data is synthetic.

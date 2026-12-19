# Where is my Data? — Privacy Intelligence & Governance Platform

CodeBharat 2026, PS 6. Status: Phase 6 complete (governance backend, breach detection, dashboard, browser extension). Extension: chrome://extensions → Developer mode → Load unpacked → `apps/extension/src`, then link it from Dashboard → Devices. ML engine: `cd ml-engine && pip install -r requirements.txt && python -m uvicorn wimd_ml.app:app --port 8100` (start.bat does this). Desktop app: `npm start -w @wimd/desktop` and link it with a "Link a computer" code. Dashboard: `npm run dev:dashboard` (port `WIMD_DASHBOARD_PORT`, default 5173, with the backend on 4000). See `docs/IMPLEMENTATION_STATUS.md`.

## Layout

- `seed_app/` — supplied competition seed app. Data unchanged; `app.py` has the consent hook (decision D2), which is off unless `WIMD_ENABLED=1`. Run: `cd seed_app && python app.py` → http://localhost:8000. With the hook: also set `WIMD_BACKEND_URL` and `WIMD_SERVICE_TOKEN`. **Do not run `seed.py`; it deletes and rebuilds the data.**
- `backend/` — Node/Express API: auth, tenants/roles, tamper-evident audit log, event ingest. Endpoints in `docs/API_SPECIFICATION.md`.
- `packages/schemas/` — shared validation schemas.
- `docs/` — requirements, architecture, database, API, security, AI/ML, roadmap, status, decisions.

## Quick start (Windows, PowerShell)

Requires Node 22, Docker Desktop.

```powershell
Copy-Item .env.example .env   # then replace every change_me with a real local password
npm install
npm run infra:up              # PostgreSQL + Redis on 127.0.0.1
npm run migrate
npm run keys:generate -w backend   # once: Ed25519 key for audit checkpoints (git-ignored)
npm test                      # unit tests
npm run test:integration      # needs the containers running
npm run dev:backend           # http://127.0.0.1:4000/api/v1/health/ready
npm run seed:verify           # checks seed files against baseline hashes
```

If port 5432 is taken, set `POSTGRES_PORT` and the port in `DATABASE_URL`/`TEST_DATABASE_URL` in `.env`.

All data is synthetic.

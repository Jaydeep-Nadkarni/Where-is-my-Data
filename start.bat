@echo off
rem Starts Where is my Data? for local development: Postgres + Redis (Docker), migrations, backend, dashboard.
rem Each server opens in its own window; close those windows to stop them. Does not touch seed_app data.
setlocal
cd /d "%~dp0"

rem Port 5173 is reserved by Windows on some machines (5082-5181), so 5300 is the default here.
if "%WIMD_DASHBOARD_PORT%"=="" set WIMD_DASHBOARD_PORT=5300
set CORS_ORIGINS=http://localhost:%WIMD_DASHBOARD_PORT%,http://127.0.0.1:%WIMD_DASHBOARD_PORT%

where docker >nul 2>nul || (echo Docker is not installed or not on PATH. & exit /b 1)
docker info >nul 2>nul || (
  echo Starting Docker Desktop...
  docker desktop start
)

echo Starting Postgres and Redis...
docker compose up -d --wait || (echo Could not start containers. & exit /b 1)

if not exist node_modules (
  echo Installing dependencies...
  call npm install || exit /b 1
)
if not exist keys\audit_ed25519.pem (
  echo Generating the audit signing key...
  call npm run keys:generate -w backend || exit /b 1
)

echo Applying database migrations...
call npm run migrate || (echo Migrations failed. & exit /b 1)

echo Starting ML engine on http://127.0.0.1:8100 ...
start "WIMD ml-engine" /d "%~dp0ml-engine" cmd /k python -m uvicorn wimd_ml.app:app --host 127.0.0.1 --port 8100

echo Starting backend on http://127.0.0.1:4000 ...
start "WIMD backend" cmd /k "npm run dev:backend"

echo Starting dashboard on http://localhost:%WIMD_DASHBOARD_PORT% ...
start "WIMD dashboard" cmd /k "npm run dev:dashboard"

ping -n 6 127.0.0.1 >nul
start "" http://localhost:%WIMD_DASHBOARD_PORT%
echo Done. Close the backend and dashboard windows to stop them; run "npm run infra:down" to stop the containers.
endlocal

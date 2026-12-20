@echo off
rem Starts Where is my Data? for local development: Postgres + Redis (Docker), migrations, ML engine, backend, seed app (live reporting), dashboard.
rem Each server opens in its own window; close those windows to stop them. The seed app only reads its data; nothing here changes it.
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

echo Starting the seed app with live reporting on http://localhost:8000 ...
set WIMD_SERVICE_TOKEN=
for /f "tokens=1,* delims==" %%a in ('findstr /b "WIMD_SERVICE_TOKEN=" .env 2^>nul') do set "WIMD_SERVICE_TOKEN=%%b"
if "%WIMD_SERVICE_TOKEN%"=="" (
  echo No seed hook token in .env. Run: node backend\scripts\link-seed.js your@email  then start again.
  echo The seed app still starts, but it will not report to the dashboard.
)
set WIMD_ENABLED=1
set WIMD_BACKEND_URL=http://127.0.0.1:4000
start "WIMD seed app" /d "%~dp0seed_app" cmd /k python app.py
set WIMD_SERVICE_TOKEN=

echo Starting dashboard on http://localhost:%WIMD_DASHBOARD_PORT% ...
start "WIMD dashboard" cmd /k "npm run dev:dashboard"

ping -n 6 127.0.0.1 >nul
start "" http://localhost:%WIMD_DASHBOARD_PORT%
echo Done. Close the backend and dashboard windows to stop them; run "npm run infra:down" to stop the containers.
endlocal

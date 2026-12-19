@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo   Taskstick v3 - Local Test Launcher
echo ============================================================
echo.

if not exist "node_modules" (
  echo [!] node_modules missing. Running npm install...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

echo [1/2] Starting Local Sync Relay on http://localhost:8787 ...
start "Taskstick Sync Relay (8787)" /min cmd /k "cd /d ""%~dp0"" && npm run sync-server"

echo [2/2] Starting Angular Dev Server on http://localhost:4200 ...
echo       (Also reachable on your LAN Wi-Fi at port 4200)
echo.
call npx ng serve --host 0.0.0.0 --port 4200 --open

endlocal

@echo off
cd /d "%~dp0"
title Thumbnail BG Extractor (close this window to stop)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. See README.md step 1.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing required parts for the first time. Please wait 1-2 minutes...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

set "NODE_FLAG="
node --use-system-ca -e "0" >nul 2>nul && set "NODE_FLAG=--use-system-ca"

start "" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:3000"

echo.
echo Starting... the browser will open in a few seconds.
echo Keep this window open while you use the tool. Close it to stop.
echo.
node %NODE_FLAG% server.js

echo.
echo The server has stopped. Read the messages above for the reason.
pause

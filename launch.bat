@echo off
title APEX DRIFT 3D
cd /d "%~dp0"
set PORT=8080

:: Запускаем лёгкий локальный сервер в фоне
start "APEX DRIFT 3D Server" /min python -m http.server %PORT%
timeout /t 1 /nobreak >nul

:: Открываем как отдельное окно приложения (Edge или Chrome)
where msedge >nul 2>nul
if %errorlevel%==0 (
  start "" msedge --app=http://127.0.0.1:%PORT% --window-size=1280,760
  exit /b
)
where chrome >nul 2>nul
if %errorlevel%==0 (
  start "" chrome --app=http://127.0.0.1:%PORT% --window-size=1280,760
  exit /b
)
start "" "http://127.0.0.1:%PORT%"

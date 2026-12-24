@echo off
chcp 65001 >nul
title APEX DRIFT 3D
cd /d "%~dp0"
set PORT=8080

:: Закрываем старый python-сервер, чтобы не отдавал кэш прошлой папки
taskkill /f /im python.exe >nul 2>nul

:: Запускаем локальный сервер из текущей папки
start "APEX DRIFT 3D Server" /min python -m http.server %PORT%
timeout /t 1 /nobreak >nul

set URL=http://127.0.0.1:%PORT%/?v=%RANDOM%

where msedge >nul 2>nul
if %errorlevel%==0 (
  start "" msedge --app=%URL% --window-size=1280,760
  exit /b
)
where chrome >nul 2>nul
if %errorlevel%==0 (
  start "" chrome --app=%URL% --window-size=1280,760
  exit /b
)
start "" "%URL%"

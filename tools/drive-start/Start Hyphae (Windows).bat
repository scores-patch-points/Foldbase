@echo off
rem Opens this drive in a window that asks for the passphrase. Double-click it (Windows). It needs Node 22 or later, from https://nodejs.org
setlocal
set "OUT="
if exist "%~dp0drive.json" set "OUT=%~dp0."
if not defined OUT for /d %%D in ("%~dp0*") do if exist "%%D\drive.json" set "OUT=%%D"
if not defined OUT (echo There is no Hyphae folder beside this file.& pause& exit /b 1)
if not exist "%OUT%\tool\tools\seal-drive.mjs" (echo The program is not on this drive yet. It is put here once everything has been moved in.& pause& exit /b 1)
where node >nul 2>nul
if errorlevel 1 (echo Hyphae needs Node, a free program. Install it from https://nodejs.org and start this again.& pause& exit /b 1)
echo Hyphae opens in your browser. Keep this window open while you use it.
node "%OUT%\tool\tools\seal-drive.mjs" app "%OUT%"
if errorlevel 1 pause

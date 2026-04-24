@echo off
REM One-time shortcut installer.
REM Runs scripts/install-shortcut.ps1 to create Claudio shortcuts on the
REM Desktop and in the Start Menu, generating Claudio.ico if missing.

setlocal
pushd "%~dp0"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-shortcut.ps1"
set RC=%ERRORLEVEL%

popd

if %RC% NEQ 0 (
  echo.
  echo [setup] failed with exit code %RC%
  pause
  exit /b %RC%
)

echo.
pause

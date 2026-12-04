@echo off
REM Claudio one-click dev launcher.
REM 双击此文件即可起全部三个服务；拖到任务栏做固定快捷方式也可以。
REM Ctrl+C 一次关掉所有。

pushd "%~dp0"
REM Optional: run Electron from a local Windows application directory if present so Chromium sandbox stays enabled.
if not defined ELECTRON_OVERRIDE_DIST_PATH if exist "C:\Program Files\Claudio-Electron-Runtime\dist" (
  set "ELECTRON_OVERRIDE_DIST_PATH=C:\Program Files\Claudio-Electron-Runtime\dist"
)
call npm run dev
popd

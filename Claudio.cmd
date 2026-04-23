@echo off
REM Claudio one-click dev launcher.
REM 双击此文件即可起全部三个服务；拖到任务栏做固定快捷方式也可以。
REM Ctrl+C 一次关掉所有。

pushd "%~dp0"
call npm run dev
popd

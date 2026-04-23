# Claudio dev launcher (M0.5+)
# 一窗口并行跑 Python taste / Node server / Electron desktop。
# Ctrl+C 一次停所有（concurrently -k 会把兄弟进程全杀）。

$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
npm run dev

# Claudio dev launcher (M0.5)
# 在三个独立 PowerShell 窗口分别起 Python taste / Node server / Electron desktop。
# 关闭 Claudio 时手动关这三个窗口即可。

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Write-Host "[start-all] root = $root"

function Start-InNewTerminal($title, $wd, $cmd) {
  Write-Host "[start-all] launching $title ..."
  Start-Process -FilePath "powershell.exe" -ArgumentList @(
    "-NoExit",
    "-Command",
    "`$Host.UI.RawUI.WindowTitle = '$title'; Set-Location '$wd'; $cmd"
  )
}

Start-InNewTerminal 'Claudio:taste(py)'    "$root\apps\taste"    'uv run uvicorn main:app --port 8001 --reload'
Start-Sleep -Seconds 1
Start-InNewTerminal 'Claudio:server(node)' "$root\apps\server"   '$env:PORT=8080; npm run dev'
Start-Sleep -Seconds 1
Start-InNewTerminal 'Claudio:desktop'      "$root\apps\desktop"  'npm run dev'

Write-Host "[start-all] three terminals launched. Close each to stop its service."

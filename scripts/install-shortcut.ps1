# Create Claudio desktop shortcut.
# Generates a 48x48 .ico (dark bg + ON AIR green circle) on first run.
# Idempotent; safe to re-run.

$ErrorActionPreference = 'Stop'

$root     = Split-Path -Parent $PSScriptRoot
$cmdPath  = Join-Path $root 'Claudio.cmd'
$iconPath = Join-Path $root 'apps\desktop\main\Claudio.ico'
$desktop  = [Environment]::GetFolderPath('Desktop')
$linkPath = Join-Path $desktop 'Claudio.lnk'

# 1. Generate .ico if missing
if (-not (Test-Path $iconPath)) {
  Add-Type -AssemblyName System.Drawing
  $bmp = New-Object System.Drawing.Bitmap 48, 48
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::FromArgb(10, 10, 10))
  $brush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(12, 255, 127))
  $g.FillEllipse($brush, 8, 8, 32, 32)
  $brush.Dispose()
  $g.Dispose()

  $icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
  $fs = [System.IO.File]::Create($iconPath)
  $icon.Save($fs)
  $fs.Close()
  $icon.Dispose()
  $bmp.Dispose()
  Write-Host "[install-shortcut] icon generated: $iconPath"
}

# 2. Create desktop shortcut
$shell = New-Object -ComObject WScript.Shell
$link  = $shell.CreateShortcut($linkPath)
$link.TargetPath       = $cmdPath
$link.WorkingDirectory = $root
$link.IconLocation     = $iconPath
$link.Description      = 'Claudio - Personal AI Radio'
$link.WindowStyle      = 1
$link.Save()

Write-Host "[install-shortcut] shortcut created: $linkPath"
Write-Host ""
Write-Host "Double-click the desktop icon to launch Claudio."
Write-Host "Right-click -> Pin to taskbar (or Pin to Start) for one-click access."

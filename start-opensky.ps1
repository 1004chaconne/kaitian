# Opensky source launcher (brain: DeepSeek API, config in %APPDATA%\Opensky)
# Run: powershell -ExecutionPolicy Bypass -File "start-opensky.ps1"
# NOTE: ASCII-only for Windows PowerShell 5.1 encoding safety.

$ErrorActionPreference = "Stop"

# Project root = this script's directory
$Root = Split-Path -Parent $MyInvocation.MyCommand.Definition
Set-Location $Root

# Critical: clear ELECTRON_RUN_AS_NODE, else main.js runs as plain node -> "ipcMain.handle undefined".
# Do NOT use Remove-Item here: with ErrorActionPreference=Stop it throws if the var does not exist.
$env:ELECTRON_RUN_AS_NODE = $null

$Electron = Join-Path $Root "node_modules\electron\dist\electron.exe"
if (-not (Test-Path $Electron)) {
    Write-Host "[ERROR] electron.exe missing: $Electron" -ForegroundColor Red
    Read-Host "Press Enter to exit"
    exit 1
}

# No --user-data-dir: use Electron default %APPDATA%\Opensky so the saved DeepSeek config is read.
# Three switches: software rendering to dodge GPU crash; --no-sandbox as fallback.
$LaunchArgs = @(
    "--use-angle=swiftshader",
    "--disable-gpu-compositing",
    "--no-sandbox",
    "."
)

Write-Host "Starting Opensky (source build)..." -ForegroundColor Green
Write-Host "Working dir: $Root"
Write-Host "Brain config: %APPDATA%\Opensky\preferences.json (DeepSeek API)"
& $Electron @LaunchArgs

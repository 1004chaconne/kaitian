@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "OPENSKY_UIA=1"
if not exist "node_modules\electron\dist\electron.exe" (
  echo [ERROR] electron.exe not found.
  echo Please run "npm install" in this folder first.
  echo In China, use a mirror if the Electron download stalls:
  echo   set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
  echo   npm install
  pause
  exit /b 1
)
echo Starting Opensky (source build, brain: DeepSeek API)...
echo UIA precise click: ON
node_modules\electron\dist\electron.exe --use-angle=swiftshader --disable-gpu-compositing --no-sandbox .
if errorlevel 1 (
  echo.
  echo [ERROR] Opensky exited with code %errorlevel%.
  pause
)

@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -STA -Command "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Windows.Forms; $pick=New-Object Windows.Forms.OpenFileDialog; $pick.Filter='Raport GreenGO|Green-Go-*.json|JSON|*.json'; $pick.Title='Alege raportul descarcat din dashboardul privat'; if($pick.ShowDialog() -ne 'OK'){exit 2}; if ((Get-Item -LiteralPath $pick.FileName).Length -gt 20000000) {exit 1}; Get-Content -LiteralPath $pick.FileName -Encoding UTF8 -Raw | node mirror.mjs --import; exit $LASTEXITCODE"
if errorlevel 2 exit /b
if errorlevel 1 (
  echo Importul nu a reusit. Ultima versiune valida a fost pastrata.
  pause
  exit /b 1
)
start "" "%~dp0index.html"

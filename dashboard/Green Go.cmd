@echo off
setlocal
cd /d "%~dp0"
node launch.mjs
if errorlevel 1 (
  echo Nu am putut porni actualizarea. Poti consulta ultima versiune salvata.
  pause
)
start "" "%~dp0index.html"

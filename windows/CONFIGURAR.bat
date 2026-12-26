@echo off
title Configurar a app de marcacoes
fltmc >nul 2>&1
if errorlevel 1 (
  set "ESTE=%~f0"
  powershell -NoProfile -Command "Start-Process -FilePath $env:ESTE -Verb RunAs"
  exit /b
)
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%ProgramData%\EstudioApp\bin\instalar.ps1" -Configurar
echo.
pause

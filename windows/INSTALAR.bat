@echo off
title Instalar a app de marcacoes
if not exist "%~dp0instalar.ps1" (
  echo Extrai primeiro o zip todo para uma pasta e abre este ficheiro a partir dela.
  pause
  exit /b 1
)
fltmc >nul 2>&1
if errorlevel 1 (
  set "ESTE=%~f0"
  powershell -NoProfile -Command "Start-Process -FilePath $env:ESTE -Verb RunAs"
  exit /b
)
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1"
echo.
pause

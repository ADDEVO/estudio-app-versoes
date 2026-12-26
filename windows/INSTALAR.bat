@echo off
rem Abre as janelas de instalacao com permissao de administrador e fecha logo esta.
set "ESTE=%~dp0janelas.ps1"
start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File ' + [char]34 + $env:ESTE + [char]34)"

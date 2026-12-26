@echo off
title Endereco de teste - fecha esta janela para desligar
chcp 65001 >nul
set "BIN=%ProgramData%\EstudioApp\bin"
if not exist "%BIN%\cloudflared.exe" (
  echo Corre primeiro o INSTALAR.bat
  pause
  exit /b 1
)
set /p PORTA=<"%BIN%\porta.txt"
echo.
echo  Daqui a uns segundos aparece um quadro com um link que acaba em trycloudflare.com
echo  Abre esse link no telemovel. Serve para testar: muda sempre que abres esta janela.
echo  Para desligar, fecha a janela.
echo.
"%BIN%\cloudflared.exe" tunnel --url http://localhost:%PORTA%
pause

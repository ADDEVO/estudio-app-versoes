@echo off
rem No zip, este ficheiro chama-se INSTALAR.bat e fica ao lado da pasta app.
if not exist "%~dp0app\windows\INSTALAR.bat" (
  start "" /min powershell -NoProfile -WindowStyle Hidden -Command "Add-Type -AssemblyName System.Windows.Forms; [Windows.Forms.MessageBox]::Show('Falta um passo: clica no zip com o bot' + [char]227 + 'o direito do rato e escolhe Extrair tudo. Depois abre o INSTALAR na pasta que aparecer.', 'Instalar a app')"
  exit /b 1
)
call "%~dp0app\windows\INSTALAR.bat"

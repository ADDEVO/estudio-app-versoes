@echo off
rem No zip, este ficheiro chama-se INSTALAR.bat e fica ao lado da pasta app.
if not exist "%~dp0app\windows\INSTALAR.bat" (
  echo.
  echo  Falta um passo: fecha esta janela, clica no zip com o botao direito
  echo  e escolhe "Extrair tudo". Depois abre o INSTALAR na pasta que aparecer.
  echo.
  pause
  exit /b 1
)
call "%~dp0app\windows\INSTALAR.bat"

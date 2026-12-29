@echo off
REM Inicia o servidor local e abre a agenda no navegador.
REM A pagina precisa de http://localhost para o navegador guardar
REM a permissao do microfone.

cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  start "Servidor da Agenda" /min py -m http.server 8000
) else (
  start "Servidor da Agenda" /min python -m http.server 8000
)

timeout /t 2 >nul
start "" http://localhost:8000/index.html

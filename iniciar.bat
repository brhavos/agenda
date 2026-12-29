@echo off
REM Inicia o servidor PHP local e abre a agenda no navegador.
REM A pagina precisa de http://localhost para o navegador guardar
REM a permissao do microfone.

cd /d "%~dp0"

where php >nul 2>nul
if errorlevel 1 (
  echo PHP nao encontrado no PATH. Instale o PHP 5.6 e tente de novo.
  pause
  exit /b 1
)

start "Servidor da Agenda (PHP)" /min php -S localhost:8000 router.php

timeout /t 2 >nul
start "" http://localhost:8000/index.html

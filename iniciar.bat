@echo off
chcp 65001 >nul
title LVG Sistemas PDV
cd /d "%~dp0"

echo.
echo   ==========================================
echo    LVG Sistemas PDV - iniciando
echo   ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [ERRO] O Node.js nao esta instalado.
  echo   Instale a versao LTS 22 ou mais nova em https://nodejs.org/pt
  echo   e depois de instalar, de dois cliques neste arquivo de novo.
  echo.
  start "" "https://nodejs.org/pt"
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 22 (
  echo   [ERRO] Seu Node.js e a versao %NODE_MAJOR%. O LVG Sistemas PDV precisa da 22 ou mais nova.
  echo   Atualize em https://nodejs.org/pt e rode este arquivo de novo.
  echo.
  start "" "https://nodejs.org/pt"
  pause
  exit /b 1
)

if not exist "node_modules\better-sqlite3" (
  echo   Primeira execucao: instalando o sistema. Isso pode levar alguns minutos...
  echo.
  call npm install --omit=dev
  if errorlevel 1 (
    echo.
    echo   [ERRO] A instalacao falhou. Verifique sua conexao com a internet e tente de novo.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=3000
start "" /b cmd /c "timeout /t 3 /nobreak >nul & start "" http://localhost:%PORT%"

echo   Abrindo http://localhost:%PORT% no navegador...
echo   NAO FECHE ESTA JANELA enquanto estiver usando o sistema.
echo.
node src\server.js
echo.
echo   O sistema foi encerrado.
pause

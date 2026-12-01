@echo off
rem LVG Sistemas PDV: liga o servidor com o Node embutido (usado pelo atalho e pela tarefa do Windows).
cd /d "%~dp0"
set "DATA_DIR=%ProgramData%\LVG Sistemas PDV"
if "%PORT%"=="" set PORT=3000
if not exist "%DATA_DIR%" mkdir "%DATA_DIR%"
"%~dp0node\node.exe" src\server.js >> "%DATA_DIR%\servidor.log" 2>&1

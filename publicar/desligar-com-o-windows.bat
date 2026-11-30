@echo off
rem Pede permissao de administrador e faz o PDV Web parar de iniciar com o Windows.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File ""%~dp0ligar-com-o-windows.ps1"" -Remover'"

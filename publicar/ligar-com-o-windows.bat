@echo off
rem Pede permissao de administrador e configura o LVG Sistemas PDV para iniciar com o Windows.
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File ""%~dp0ligar-com-o-windows.ps1""'"

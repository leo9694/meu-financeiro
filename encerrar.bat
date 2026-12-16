@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0encerrar.ps1"
if errorlevel 1 pause

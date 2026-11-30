@echo off
cd /d "%~dp0"
rem start-app.cmd [--lan | --window]: --lan opens the app to the internal network (login always required; change the default password first); --window = the old app window
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0core\launch.ps1" %*

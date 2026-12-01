@echo off
cd /d "%~dp0"
rem start-app.cmd [--local]: the app opens to the internal network by default (login always required; change the default password first); --local = this computer only (--lan is still accepted)
powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0core\launch.ps1" %*

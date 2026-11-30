@echo off
rem Stops the Social Autopilot server (fixed port 46283; SA_PORT overrides).
powershell -NoProfile -Command "$p=if($env:SA_PORT){[int]$env:SA_PORT}else{46283};try{Invoke-RestMethod -Method Post -Uri \"http://127.0.0.1:$p/api/quit\" -TimeoutSec 2 | Out-Null}catch{}"

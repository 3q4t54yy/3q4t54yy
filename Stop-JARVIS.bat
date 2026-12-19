@echo off
chcp 65001 >nul
echo Остановка фонового сервиса JARVIS...
powershell -NoProfile -Command "$cfg = Get-Content -Raw 'config.json' | ConvertFrom-Json; Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:47821/shutdown' -Headers @{ Authorization = ('Bearer ' + $cfg.token) }"
echo Готово.
pause

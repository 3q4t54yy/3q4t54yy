@echo off
chcp 65001 >nul
title Установка JARVIS Windows Desktop v1.0.0
echo ==========================================================
echo   JARVIS — Установка локального ассистента для Windows
echo ==========================================================
echo.

where python >nul 2>&1
if errorlevel 1 (
  echo [Ошибка] Python 3.10+ не найден. Установите с https://www.python.org/downloads/
  pause
  exit /b 1
)

echo [1/4] Создание изолированного окружения .venv...
python -m venv .venv
call .venv\Scripts\activate.bat

echo [2/4] Установка зависимостей...
python -m pip install --upgrade pip
pip install -r requirements.txt

echo [3/4] Создание конфигурации и токена сопряжения...
python -c "import agent_server; cfg = agent_server.load_or_create_config(); print('Токен сопряжения:', cfg['token'])"

echo [4/4] Создание ярлыка на рабочем столе...
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\JARVIS.lnk'); $sc.TargetPath = '%~dp0Start-JARVIS-Background.bat'; $sc.WorkingDirectory = '%~dp0'; $sc.Description = 'JARVIS Personal AI Assistant'; $sc.Save()"

echo.
echo Готово! Откройте файл config.json, скопируйте поле "token"
echo и вставьте его в раздел "Мост Windows" в интерфейсе JARVIS.
echo.
start "" "%~dp0Start-JARVIS-Background.bat"
pause

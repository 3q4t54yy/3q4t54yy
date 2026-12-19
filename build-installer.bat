@echo off
chcp 65001 >nul
title Сборка JARVIS-Setup-x64.exe
echo [1/2] Сборка исполняемого файла JARVIS.exe (PyInstaller x64)...
call .venv\Scripts\activate.bat
if exist "jarvis.ico" (
  pyinstaller --noconfirm --onefile --windowed --icon=jarvis.ico --name JARVIS --hidden-import pystray._win32 jarvis_desktop.py
) else (
  pyinstaller --noconfirm --onefile --windowed --name JARVIS --hidden-import pystray._win32 jarvis_desktop.py
)

echo [2/2] Сборка установщика JARVIS-Setup-x64.exe (Inno Setup 6)...
where iscc >nul 2>&1
if errorlevel 1 (
  echo [Внимание] Inno Setup 6 (iscc.exe) не найден.
  echo Скачайте его с https://jrsoftware.org/isinfo.php
  echo Готовый портативный JARVIS.exe находится в папке dist\JARVIS.exe
  pause
  exit /b 0
)

iscc jarvis.iss
echo Установщик готов: Output\JARVIS-Setup-x64.exe
pause

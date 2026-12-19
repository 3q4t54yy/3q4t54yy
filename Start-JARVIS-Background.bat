@echo off
cd /d "%~dp0"
if exist ".venv\Scripts\pythonw.exe" (
  start "" ".venv\Scripts\pythonw.exe" "jarvis_desktop.py" --background
) else (
  start "" pythonw "jarvis_desktop.py" --background
)

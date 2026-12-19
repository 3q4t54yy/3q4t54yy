import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import type { PackageInfo, PackageManifestItem } from '../src/types/jarvis.ts';

export const PACKAGE_VERSION = '1.2.1';
export const PACKAGE_RELEASE_DATE = '2026-12-19';
export const PACKAGE_FILENAME = `JARVIS-Windows-Desktop-v${PACKAGE_VERSION}.zip`;

const AGENT_SERVER_PY = `"""
JARVIS Local Windows Automation Bridge (127.0.0.1:47821)
Безопасный локальный мост для реального управления Windows из интерфейса JARVIS.
Требует Bearer-токен сопряжения из config.json.
"""

from __future__ import annotations

import json
import os
import platform
import secrets
import shutil
import subprocess
import sys
import threading
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

try:
    import psutil
except ImportError:
    psutil = None

try:
    import pyautogui
except ImportError:
    pyautogui = None

HOST = "127.0.0.1"
PORT = 47821
APP_DIR = Path(__file__).resolve().parent
CONFIG_PATH = APP_DIR / "config.json"

ALLOWED_ORIGINS = {
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "https://jarvis-6707.ai.studio",
}

HOME = Path.home()
SAFE_ROOTS = [
    (HOME / "Desktop").resolve(),
    (HOME / "Documents").resolve(),
    (HOME / "Downloads").resolve(),
]

# Явный белый список безопасных приложений (никакого произвольного shell=True)
ALLOWED_APPS: dict[str, list[str]] = {
    "chrome": ["chrome.exe", "google chrome"],
    "google chrome": ["chrome.exe"],
    "edge": ["msedge.exe"],
    "calculator": ["calc.exe"],
    "калькулятор": ["calc.exe"],
    "notepad": ["notepad.exe"],
    "блокнот": ["notepad.exe"],
    "explorer": ["explorer.exe"],
    "проводник": ["explorer.exe"],
    "vscode": ["code.cmd", "code.exe", "code"],
    "vs code": ["code.cmd", "code.exe", "code"],
    "редактор кода": ["code.cmd", "code.exe", "code"],
    "telegram": ["telegram.exe"],
    "word": ["winword.exe"],
    "excel": ["excel.exe"],
    "paint": ["mspaint.exe"],
    "settings": ["ms-settings:"],
    "настройки": ["ms-settings:"],
}

PROCESS_KILL_MAP: dict[str, str] = {
    "chrome": "chrome.exe",
    "google chrome": "chrome.exe",
    "edge": "msedge.exe",
    "notepad": "notepad.exe",
    "блокнот": "notepad.exe",
    "calculator": "CalculatorApp.exe",
    "калькулятор": "CalculatorApp.exe",
    "paint": "mspaint.exe",
}

SHUTDOWN_CALLBACK = None


def load_or_create_config() -> dict[str, Any]:
    if CONFIG_PATH.exists():
        try:
            cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(cfg, dict) and cfg.get("token"):
                return cfg
        except Exception:
            pass
    cfg = {
        "token": secrets.token_urlsafe(24),
        "hotkey": "ctrl+alt+j",
        "startupEnabled": False,
        "micPrivacyLocked": False,
        "webUrl": "http://localhost:3000",
        "allowedOrigins": sorted(ALLOWED_ORIGINS),
    }
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    return cfg


def resolve_safe_path(raw_path: str) -> Path:
    text = (raw_path or "").strip()
    if not text:
        raise ValueError("Путь не указан.")
    lower = text.lower()
    if lower.startswith("desktop/") or lower.startswith("рабочий стол/"):
        candidate = (HOME / "Desktop" / text.split("/", 1)[1]).resolve()
    elif lower.startswith("documents/") or lower.startswith("документы/"):
        candidate = (HOME / "Documents" / text.split("/", 1)[1]).resolve()
    elif lower.startswith("downloads/") or lower.startswith("загрузки/"):
        candidate = (HOME / "Downloads" / text.split("/", 1)[1]).resolve()
    elif not os.path.isabs(text):
        candidate = (HOME / "Desktop" / text).resolve()
    else:
        candidate = Path(text).resolve()

    for root in SAFE_ROOTS:
        try:
            if os.path.commonpath([str(root), str(candidate)]) == str(root):
                return candidate
        except ValueError:
            continue
    raise PermissionError("Доступ разрешён только к папкам Desktop, Documents и Downloads.")


def find_executable(names: list[str]) -> str | None:
    for name in names:
        if name.endswith(":"):
            return name
        found = shutil.which(name)
        if found:
            return found
        # Стандартные пути Windows
        if sys.platform == "win32":
            common_dirs = [
                os.environ.get("ProgramFiles", r"C:\\Program Files"),
                os.environ.get("ProgramFiles(x86)", r"C:\\Program Files (x86)"),
                os.environ.get("LocalAppData", ""),
            ]
            subpaths = [
                Path("Google/Chrome/Application") / name,
                Path("Microsoft VS Code") / name,
                Path("Programs/Microsoft VS Code") / name,
                Path("Telegram Desktop") / name,
            ]
            for base in common_dirs:
                if not base:
                    continue
                for sub in subpaths:
                    full = Path(base) / sub
                    if full.exists():
                        return str(full)
    return None


def launch_app(target: str) -> dict[str, Any]:
    key = (target or "").strip().lower()
    candidates = ALLOWED_APPS.get(key)
    if not candidates:
        raise ValueError(f"Приложение «{target}» не входит в безопасный список запуска.")
    exe = find_executable(candidates)
    if not exe:
        return {"ok": False, "message": f"Приложение «{target}» не найдено на этом компьютере."}
    if exe.endswith(":"):
        os.startfile(exe)  # type: ignore[attr-defined]
    else:
        subprocess.Popen([exe], shell=False)
    return {"ok": True, "message": f"Запущено приложение: {target}", "executable": exe}


def close_app(target: str) -> dict[str, Any]:
    if sys.platform != "win32":
        return {"ok": False, "message": "Закрытие процессов доступно только в Windows."}
    key = (target or "").strip().lower()
    proc_name = PROCESS_KILL_MAP.get(key)
    if not proc_name:
        raise ValueError(f"Закрытие «{target}» не поддерживается из соображений безопасности.")
    res = subprocess.run(
        ["taskkill", "/IM", proc_name, "/T"],
        capture_output=True,
        text=True,
        shell=False,
    )
    if res.returncode == 0:
        return {"ok": True, "message": f"Приложение {target} закрыто."}
    return {"ok": False, "message": f"Не удалось закрыть {target}: возможно, оно не запущено."}


def open_safe_url(raw_url: str) -> dict[str, Any]:
    parsed = urllib.parse.urlparse((raw_url or "").strip())
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Разрешены только ссылки http:// и https://.")
    webbrowser.open(parsed.geturl(), new=2)
    return {"ok": True, "message": f"Открыта страница: {parsed.geturl()}"}


def chrome_search(query: str) -> dict[str, Any]:
    q = (query or "").strip()
    if not q:
        raise ValueError("Пустой поисковый запрос.")
    url = "https://www.google.com/search?q=" + urllib.parse.quote_plus(q)
    chrome_exe = find_executable(["chrome.exe"])
    if chrome_exe:
        subprocess.Popen([chrome_exe, url], shell=False)
    else:
        webbrowser.open(url, new=2)
    return {"ok": True, "message": f"Выполнен поиск в браузере: {q}", "url": url}


def execute_action(payload: dict[str, Any], confirmed: bool) -> dict[str, Any]:
    action = str(payload.get("action") or "").strip()
    target = str(payload.get("target") or "").strip()
    query = str(payload.get("query") or "").strip()
    path_str = str(payload.get("path") or "").strip()
    new_name = str(payload.get("newName") or "").strip()
    content = str(payload.get("content") or "")
    text = str(payload.get("text") or "")

    if action == "launch_app":
        return launch_app(target)
    if action == "close_app":
        if not confirmed:
            return {"ok": False, "needsConfirmation": True, "message": "Требуется подтверждение пользователя."}
        return close_app(target)
    if action == "open_url":
        return open_safe_url(target or query)
    if action == "chrome_search":
        return chrome_search(query or target)
    if action == "create_folder":
        folder = resolve_safe_path(path_str or target)
        folder.mkdir(parents=True, exist_ok=True)
        return {"ok": True, "message": f"Папка создана: {folder}", "path": str(folder)}
    if action == "create_file":
        file_path = resolve_safe_path(path_str or target)
        file_path.parent.mkdir(parents=True, exist_ok=True)
        file_path.write_text(content, encoding="utf-8")
        return {"ok": True, "message": f"Файл сохранён: {file_path}", "path": str(file_path)}
    if action == "rename_file":
        src = resolve_safe_path(path_str or target)
        if not src.exists():
            return {"ok": False, "message": f"Файл не найден: {src}"}
        if not new_name or "/" in new_name or "\\\\" in new_name or ".." in new_name:
            raise ValueError("Некорректное новое имя файла.")
        dst = resolve_safe_path(str(src.parent / new_name))
        src.rename(dst)
        return {"ok": True, "message": f"Переименовано в: {dst}", "path": str(dst)}
    if action == "delete_file":
        if not confirmed:
            return {"ok": False, "needsConfirmation": True, "message": "Удаление требует подтверждения."}
        src = resolve_safe_path(path_str or target)
        if not src.exists():
            return {"ok": False, "message": f"Файл не найден: {src}"}
        if src.is_dir():
            shutil.rmtree(src)
        else:
            src.unlink()
        return {"ok": True, "message": f"Удалено: {src}"}
    if action == "search_files":
        needle = (query or target).lower()
        if not needle:
            raise ValueError("Не указано имя файла для поиска.")
        matches: list[str] = []
        for root in SAFE_ROOTS:
            if not root.exists():
                continue
            for dirpath, _, filenames in os.walk(root):
                for fname in filenames:
                    if needle in fname.lower():
                        matches.append(str(Path(dirpath) / fname))
                        if len(matches) >= 25:
                            break
                if len(matches) >= 25:
                    break
        return {"ok": True, "message": f"Найдено файлов: {len(matches)}", "matches": matches}
    if action == "open_document":
        doc = resolve_safe_path(path_str or target)
        if not doc.exists():
            return {"ok": False, "message": f"Документ не найден: {doc}"}
        if sys.platform == "win32":
            os.startfile(str(doc))  # type: ignore[attr-defined]
        else:
            webbrowser.open(doc.as_uri())
        return {"ok": True, "message": f"Открыт документ: {doc}"}
    if action == "type_text":
        if not confirmed:
            return {"ok": False, "needsConfirmation": True, "message": "Ввод текста требует подтверждения."}
        if pyautogui is None:
            return {"ok": False, "message": "Пакет pyautogui не установлен."}
        pyautogui.write(text, interval=0.01)
        return {"ok": True, "message": "Текст введён в активное окно."}
    if action == "system_info":
        return {"ok": True, "info": collect_health(load_or_create_config())}
    if action == "manage_window":
        if sys.platform != "win32":
            return {"ok": False, "message": "Управление окнами доступно только в Windows."}
        win_act = str(payload.get("windowAction") or "minimize")
        if win_act == "minimize":
            subprocess.run(
                ["powershell", "-NoProfile", "-Command", "(New-Object -ComObject Shell.Application).MinimizeAll()"],
                shell=False,
                check=False,
            )
            return {"ok": True, "message": "Окна свёрнуты."}
        return {"ok": True, "message": f"Команда управления окном «{win_act}» обработана."}

    raise ValueError(f"Неизвестное действие Windows: {action}")


def collect_health(cfg: dict[str, Any]) -> dict[str, Any]:
    cpu = psutil.cpu_percent(interval=0.1) if psutil else None
    mem = psutil.virtual_memory() if psutil else None
    return {
        "connected": True,
        "version": "${PACKAGE_VERSION}",
        "platform": f"{platform.system()} {platform.release()}",
        "hostname": platform.node(),
        "cpuPercent": cpu,
        "ramPercent": round(mem.percent, 1) if mem else None,
        "ramUsedGb": round(mem.used / (1024 ** 3), 2) if mem else None,
        "ramTotalGb": round(mem.total / (1024 ** 3), 2) if mem else None,
        "trayActive": True,
        "startupEnabled": bool(cfg.get("startupEnabled", False)),
        "hotkey": str(cfg.get("hotkey", "ctrl+alt+j")),
    }


def make_handler(cfg: dict[str, Any]):
    class JarvisBridgeHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _is_origin_allowed(self, origin: str | None) -> bool:
            if not origin:
                return True
            allowed = set(cfg.get("allowedOrigins") or []) | ALLOWED_ORIGINS
            web_url = str(cfg.get("webUrl") or "")
            if web_url:
                parsed = urllib.parse.urlparse(web_url)
                if parsed.scheme and parsed.netloc:
                    allowed.add(f"{parsed.scheme}://{parsed.netloc}")
            return origin in allowed or origin.endswith(".run.app")

        def _send_json(self, status: int, body: dict[str, Any]) -> None:
            origin = self.headers.get("Origin")
            raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            if origin and self._is_origin_allowed(origin):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.end_headers()
            self.wfile.write(raw)

        def _check_auth(self) -> bool:
            auth = self.headers.get("Authorization") or ""
            expected = f"Bearer {cfg.get('token', '')}"
            return secrets.compare_digest(auth, expected)

        def do_OPTIONS(self) -> None:
            self._send_json(204, {})

        def do_GET(self) -> None:
            if self.path == "/health":
                if not self._check_auth():
                    self._send_json(401, {"error": "Неверный токен сопряжения JARVIS."})
                    return
                self._send_json(200, collect_health(cfg))
                return
            self._send_json(404, {"error": "Маршрут не найден."})

        def do_POST(self) -> None:
            if not self._check_auth():
                self._send_json(401, {"error": "Неверный токен сопряжения JARVIS."})
                return
            length = int(self.headers.get("Content-Length") or "0")
            if length > 262144:
                self._send_json(413, {"error": "Слишком большой запрос."})
                return
            raw_body = self.rfile.read(length).decode("utf-8") if length > 0 else "{}"
            try:
                data = json.loads(raw_body)
            except json.JSONDecodeError:
                self._send_json(400, {"error": "Некорректный JSON."})
                return

            if self.path == "/shutdown":
                self._send_json(200, {"ok": True, "message": "JARVIS завершает работу."})
                if SHUTDOWN_CALLBACK:
                    threading.Thread(target=SHUTDOWN_CALLBACK, daemon=True).start()
                return

            if self.path == "/action":
                try:
                    confirmed = bool(data.get("confirmed", False))
                    result = execute_action(data.get("command") or {}, confirmed=confirmed)
                    self._send_json(200, result)
                except PermissionError as exc:
                    self._send_json(403, {"ok": False, "error": str(exc)})
                except Exception as exc:
                    self._send_json(400, {"ok": False, "error": str(exc)})
                return

            self._send_json(404, {"error": "Маршрут не найден."})

    return JarvisBridgeHandler


def start_bridge_server(cfg: dict[str, Any]) -> ThreadingHTTPServer:
    server = ThreadingHTTPServer((HOST, PORT), make_handler(cfg))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server


if __name__ == "__main__":
    config = load_or_create_config()
    print(f"JARVIS Bridge запущен на http://{HOST}:{PORT}")
    print(f"Токен сопряжения: {config['token']}")
    srv = start_bridge_server(config)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        srv.shutdown()
`;

const JARVIS_DESKTOP_PY = `"""
JARVIS Desktop Background Service & System Tray Launcher (Windows x64)
Лёгкая архитектура:
- Системный трей Windows (pystray) — ~100 МБ ОЗУ без тяжёлого Electron.
- Глобальная горячая клавиша (по умолчанию Ctrl+Alt+J).
- Нативный запуск окна приложения через Microsoft Edge / Google Chrome --app=...
- Опциональный автозапуск Windows (HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run).
- Чистое завершение всех фоновых потоков командой Выход.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path

import agent_server

try:
    import pystray
    from PIL import Image, ImageDraw
except ImportError:
    pystray = None
    Image = None
    ImageDraw = None

try:
    import keyboard
except ImportError:
    keyboard = None

APP_NAME = "JARVIS Assistant"
APP_DIR = Path(__file__).resolve().parent


def create_tray_icon_image():
    size = 64
    img = Image.new("RGBA", (size, size), (7, 9, 13, 255))
    draw = ImageDraw.Draw(img)
    draw.ellipse((6, 6, 58, 58), outline=(56, 189, 248, 255), width=4)
    draw.ellipse((18, 18, 46, 46), outline=(14, 165, 233, 180), width=2)
    draw.ellipse((27, 27, 37, 37), fill=(56, 189, 248, 255))
    return img


def open_jarvis_window(url: str) -> None:
    app_arg = f"--app={url}"
    for browser in ("msedge.exe", "chrome.exe"):
        found = shutil.which(browser)
        if not found and sys.platform == "win32":
            for env_key in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData"):
                base = os.environ.get(env_key, "")
                if not base:
                    continue
                for rel in (
                    "Microsoft/Edge/Application/msedge.exe",
                    "Google/Chrome/Application/chrome.exe",
                ):
                    cand = Path(base) / rel
                    if cand.exists():
                        found = str(cand)
                        break
        if found:
            subprocess.Popen([found, app_arg, "--window-size=1280,820"], shell=False)
            return
    webbrowser.open(url, new=1)


def set_windows_startup(enabled: bool) -> None:
    if sys.platform != "win32":
        return
    import winreg

    key_path = r"Software\\Microsoft\\Windows\\CurrentVersion\\Run"
    pythonw = shutil.which("pythonw.exe") or sys.executable
    cmd = f'"{pythonw}" "{APP_DIR / "jarvis_desktop.py"}" --background'
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_SET_VALUE) as key:
        if enabled:
            winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, cmd)
        else:
            try:
                winreg.DeleteValue(key, APP_NAME)
            except FileNotFoundError:
                pass


def main() -> None:
    cfg = agent_server.load_or_create_config()
    background_only = "--background" in sys.argv
    web_url = str(cfg.get("webUrl") or "http://localhost:3000")
    hotkey = str(cfg.get("hotkey") or "ctrl+alt+j")

    server = agent_server.start_bridge_server(cfg)
    stop_event = threading.Event()

    def shutdown_all(icon=None, _item=None) -> None:
        stop_event.set()
        try:
            server.shutdown()
        except Exception:
            pass
        if keyboard:
            try:
                keyboard.unhook_all_hotkeys()
            except Exception:
                pass
        if icon is not None:
            icon.stop()

    agent_server.SHUTDOWN_CALLBACK = shutdown_all

    if keyboard:
        try:
            keyboard.add_hotkey(hotkey, lambda: open_jarvis_window(web_url))
        except Exception:
            pass

    if not background_only:
        open_jarvis_window(web_url)

    if pystray and Image:
        def toggle_startup(icon, _item):
            next_val = not bool(cfg.get("startupEnabled", False))
            cfg["startupEnabled"] = next_val
            agent_server.CONFIG_PATH.write_text(
                __import__("json").dumps(cfg, indent=2, ensure_ascii=False),
                encoding="utf-8",
            )
            set_windows_startup(next_val)

        menu = pystray.Menu(
            pystray.MenuItem("Открыть JARVIS", lambda icon, item: open_jarvis_window(web_url), default=True),
            pystray.MenuItem(
                "Автозапуск с Windows",
                toggle_startup,
                checked=lambda item: bool(cfg.get("startupEnabled", False)),
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Показать config.json (токен)", lambda icon, item: os.startfile(str(agent_server.CONFIG_PATH))),
            pystray.MenuItem("Выход из JARVIS", shutdown_all),
        )
        tray = pystray.Icon("jarvis_assistant", create_tray_icon_image(), f"JARVIS ({hotkey})", menu)
        tray.run()
    else:
        stop_event.wait()


if __name__ == "__main__":
    main()
`;

const REQUIREMENTS_TXT = `pystray==0.19.5
Pillow==11.0.0
keyboard==0.13.5
pyautogui==0.9.54
psutil==6.1.0
pyinstaller==6.11.1
`;

const SETUP_BAT = `@echo off
chcp 65001 >nul
title Установка JARVIS Windows Desktop v${PACKAGE_VERSION}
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
call .venv\\Scripts\\activate.bat

echo [2/4] Установка зависимостей...
python -m pip install --upgrade pip
pip install -r requirements.txt

echo [3/4] Создание конфигурации и токена сопряжения...
python -c "import agent_server; cfg = agent_server.load_or_create_config(); print('Токен сопряжения:', cfg['token'])"

echo [4/4] Создание ярлыка на рабочем столе...
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $sc = $ws.CreateShortcut([Environment]::GetFolderPath('Desktop') + '\\JARVIS.lnk'); $sc.TargetPath = '%~dp0Start-JARVIS-Background.bat'; $sc.WorkingDirectory = '%~dp0'; $sc.Description = 'JARVIS Personal AI Assistant'; $sc.Save()"

echo.
echo Готово! Откройте файл config.json, скопируйте поле "token"
echo и вставьте его в раздел "Мост Windows" в интерфейсе JARVIS.
echo.
start "" "%~dp0Start-JARVIS-Background.bat"
pause
`;

const START_BACKGROUND_BAT = `@echo off
cd /d "%~dp0"
if exist ".venv\\Scripts\\pythonw.exe" (
  start "" ".venv\\Scripts\\pythonw.exe" "jarvis_desktop.py" --background
) else (
  start "" pythonw "jarvis_desktop.py" --background
)
`;

const STOP_BAT = `@echo off
chcp 65001 >nul
echo Остановка фонового сервиса JARVIS...
powershell -NoProfile -Command "$cfg = Get-Content -Raw 'config.json' | ConvertFrom-Json; Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:47821/shutdown' -Headers @{ Authorization = ('Bearer ' + $cfg.token) }"
echo Готово.
pause
`;

const BUILD_INSTALLER_BAT = `@echo off
chcp 65001 >nul
title Сборка JARVIS-Setup-x64.exe
echo [1/2] Сборка исполняемого файла JARVIS.exe (PyInstaller x64)...
call .venv\\Scripts\\activate.bat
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
  echo Готовый портативный JARVIS.exe находится в папке dist\\JARVIS.exe
  pause
  exit /b 0
)

iscc jarvis.iss
echo Установщик готов: Output\\JARVIS-Setup-x64.exe
pause
`;

const GITHUB_WORKFLOW_YML = `name: Build & Release JARVIS Windows Installer (x64)

on:
  workflow_dispatch:
    inputs:
      version:
        description: "Release version (e.g. 1.0.1). Leave empty to read from tag or default 1.0.0."
        required: false
        type: string
  push:
    branches: [main]
    tags: ["v*"]

permissions:
  contents: write

jobs:
  build-and-release:
    runs-on: windows-latest

    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Determine release version
        id: meta
        shell: pwsh
        env:
          INPUT_VERSION: \${{ inputs.version }}
          GITHUB_REF_NAME_FULL: \${{ github.ref }}
        run: |
          $inputVer = "$env:INPUT_VERSION".Trim().TrimStart('v')
          if ($inputVer) {
            $ver = $inputVer
          } elseif ("$env:GITHUB_REF_NAME_FULL" -match "^refs/tags/v(.+)$") {
            $ver = $Matches[1]
          } elseif (Test-Path "package.json") {
            $pkg = Get-Content -Raw "package.json" | ConvertFrom-Json
            $ver = if ($pkg.version -and $pkg.version -ne "0.0.0") { $pkg.version } else { "${PACKAGE_VERSION}" }
          } else {
            $ver = "${PACKAGE_VERSION}"
          }
          if ($ver -notmatch '^\\d+\\.\\d+\\.\\d+(-[A-Za-z0-9.-]+)?$') {
            throw "Invalid release version format: $ver (expected e.g. 1.0.0)"
          }
          $tag = "v$ver"
          $date = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd")
          "version=$ver" | Out-File -FilePath $env:GITHUB_OUTPUT -Append
          "tag=$tag" | Out-File -FilePath $env:GITHUB_OUTPUT -Append
          "date=$date" | Out-File -FilePath $env:GITHUB_OUTPUT -Append
          Write-Host "Resolved release: $tag ($date)"

      - name: Set up Python 3.12 (x64)
        uses: actions/setup-python@v5
        with:
          python-version: "3.12"
          architecture: "x64"

      - name: Install Python build dependencies
        shell: pwsh
        run: |
          python -m pip install --upgrade pip
          if (Test-Path "requirements.txt") {
            pip install -r requirements.txt
          } else {
            pip install pystray==0.19.5 Pillow==11.0.0 keyboard==0.13.5 pyautogui==0.9.54 psutil==6.1.0 pyinstaller==6.11.1
          }

      - name: Verify Windows source files in repository root
        shell: pwsh
        run: |
          if (-not (Test-Path "jarvis.ico") -and (Test-Path "public/favicon.ico")) {
            Copy-Item "public/favicon.ico" "jarvis.ico"
          }
          $required = @(
            "jarvis_desktop.py",
            "agent_server.py",
            "jarvis.iss",
            "requirements.txt",
            "README-RU.md",
            "jarvis.ico"
          )
          $missing = $required | Where-Object { -not (Test-Path $_) }
          if ($missing.Count -gt 0) {
            Write-Host "Current repository root contents:"
            Get-ChildItem -Force | Select-Object -ExpandProperty Name | Write-Host
            throw "Missing required files in repository root: $($missing -join ', '). Move them out of nested subfolders into the root of 3q4t54yy/jarvis-desktop."
          }
          Write-Host "All required Windows source files found in repository root."

      - name: Ensure jarvis.ico is a valid Windows ICO file
        shell: pwsh
        run: |
          @'
          from pathlib import Path
          from PIL import Image

          ico = Path("jarvis.ico")
          raw = ico.read_bytes()
          if raw[:4] != b"\\x00\\x00\\x01\\x00":
              print("Converting non-ICO jarvis.ico to valid multi-size Windows ICO...")
              img = Image.open(ico).convert("RGBA")
              w, h = img.size
              if w != h:
                  side = min(w, h)
                  left = (w - side) // 2
                  top = (h - side) // 2
                  img = img.crop((left, top, left + side, top + side))
              img.save(
                  ico,
                  format="ICO",
                  sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
              )
          assert ico.read_bytes()[:4] == b"\\x00\\x00\\x01\\x00", "Invalid ICO header after conversion"
          print(f"Verified jarvis.ico ({ico.stat().st_size} bytes, header=00000100)")
          '@ | python -

      - name: Build JARVIS.exe (PyInstaller x64)
        shell: pwsh
        run: |
          $pyInstallerArgs = @(
            "--noconfirm",
            "--onefile",
            "--windowed",
            "--name", "JARVIS",
            "--paths", ".",
            "--hidden-import", "pystray._win32",
            "--hidden-import", "agent_server",
            "--icon=jarvis.ico",
            "jarvis_desktop.py"
          )
          pyinstaller @pyInstallerArgs
          if (-not (Test-Path "dist/JARVIS.exe")) {
            throw "PyInstaller failed: dist/JARVIS.exe was not created."
          }
          $exeSizeMb = [math]::Round((Get-Item "dist/JARVIS.exe").Length / 1MB, 2)
          Write-Host "Built dist/JARVIS.exe ($exeSizeMb MB)"

      - name: Install Inno Setup 6
        shell: pwsh
        run: choco install innosetup -y --no-progress

      - name: Build JARVIS-Setup-x64.exe (Inno Setup 6)
        shell: pwsh
        env:
          APP_VERSION: \${{ steps.meta.outputs.version }}
        run: |
          $iscc = "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe"
          if (-not (Test-Path $iscc)) {
            $cmd = Get-Command iscc -ErrorAction SilentlyContinue
            if (-not $cmd) { throw "ISCC.exe not found." }
            $iscc = $cmd.Source
          }
          & $iscc "/DMyAppVersion=$env:APP_VERSION" "jarvis.iss"
          if ($LASTEXITCODE -ne 0) {
            throw "Inno Setup exited with code $LASTEXITCODE."
          }
          if (-not (Test-Path "Output/JARVIS-Setup-x64.exe")) {
            throw "Inno Setup failed: Output/JARVIS-Setup-x64.exe was not created."
          }

      - name: Compute SHA-256 checksum and verify installer
        id: hash
        shell: pwsh
        run: |
          $exe = Get-Item "Output/JARVIS-Setup-x64.exe"
          if ($exe.Length -lt 100000) {
            throw "Installer file is unexpectedly small ($($exe.Length) bytes)."
          }
          $sha = (Get-FileHash -Algorithm SHA256 -Path $exe.FullName).Hash.ToLower()
          "$sha  JARVIS-Setup-x64.exe" | Set-Content -Path "Output/JARVIS-Setup-x64.exe.sha256" -Encoding ASCII
          $sizeMb = [math]::Round($exe.Length / 1MB, 2)
          "sha256=$sha" | Out-File -FilePath $env:GITHUB_OUTPUT -Append
          "size_mb=$sizeMb" | Out-File -FilePath $env:GITHUB_OUTPUT -Append
          Write-Host "Built JARVIS-Setup-x64.exe ($sizeMb MB) SHA-256: $sha"

      - name: Create or update GitHub Release with standalone .exe asset
        uses: softprops/action-gh-release@v2
        with:
          tag_name: \${{ steps.meta.outputs.tag }}
          name: "JARVIS Assistant \${{ steps.meta.outputs.tag }}"
          make_latest: "true"
          draft: false
          prerelease: false
          generate_release_notes: false
          body: |
            ## JARVIS Assistant \${{ steps.meta.outputs.tag }} (Windows x64)

            Готовый установщик Windows x64 (\`JARVIS-Setup-x64.exe\`) — без архивов ZIP и ручной установки зависимостей.

            - **Версия:** \`\${{ steps.meta.outputs.version }}\`
            - **Дата сборки:** \`\${{ steps.meta.outputs.date }}\`
            - **Файл:** \`JARVIS-Setup-x64.exe\` (\${{ steps.hash.outputs.size_mb }} MB)
            - **SHA-256:** \`\${{ steps.hash.outputs.sha256 }}\`

            ### Установка
            1. Скачайте файл **\`JARVIS-Setup-x64.exe\`** ниже.
            2. Запустите установщик двойным щелчком.
            3. Следуйте мастеру установки (ярлык на рабочем столе, меню «Пуск», опциональный автозапуск и удаление).
            4. Запустите **JARVIS** и общайтесь голосом на русском языке.
          files: |
            Output/JARVIS-Setup-x64.exe
            Output/JARVIS-Setup-x64.exe.sha256
`;

const JARVIS_ISS = `; Inno Setup 6 Script — JARVIS Personal AI Desktop Assistant (x64)
#ifndef MyAppVersion
  #define MyAppVersion "${PACKAGE_VERSION}"
#endif

[Setup]
AppId={{9A3F2B7C-4D1E-4982-8B10-4D7E21F0C8A1}
AppName=JARVIS Assistant
AppVersion={#MyAppVersion}
VersionInfoVersion={#MyAppVersion}
AppPublisher=JARVIS Desktop Project
DefaultDirName={autopf}\\JARVIS Assistant
DefaultGroupName=JARVIS Assistant
AllowNoIcons=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=Output
OutputBaseFilename=JARVIS-Setup-x64
SetupIconFile=jarvis.ico
UninstallDisplayIcon={app}\\JARVIS.exe
Compression=lzma
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "startup"; Description: "Запускать JARVIS в фоновом режиме при входе в Windows"; GroupDescription: "Автозапуск:"

[Files]
Source: "dist\\JARVIS.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "README-RU.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\\JARVIS Assistant"; Filename: "{app}\\JARVIS.exe"
Name: "{autodesktop}\\JARVIS Assistant"; Filename: "{app}\\JARVIS.exe"; Tasks: desktopicon
Name: "{userstartup}\\JARVIS Assistant"; Filename: "{app}\\JARVIS.exe"; Parameters: "--background"; Tasks: startup

[Run]
Filename: "{app}\\JARVIS.exe"; Description: "Запустить JARVIS сейчас"; Flags: nowait postinstall skipifsilent
`;

const README_RU = `# JARVIS — Десктоп-агент и установщик для Windows (v${PACKAGE_VERSION})

Этот пакет содержит **настоящий** рабочий клиент JARVIS для Windows 10/11 (x64), включая фоновый сервис в системном трее, глобальную горячую клавишу и сценарий сборки нативного установщика \`JARVIS-Setup-x64.exe\`.

## Состав пакета

- \`agent_server.py\` — локальный мост автоматизации Windows (\`http://127.0.0.1:47821\`) с Bearer-токеном и безопасным белым списком приложений.
- \`jarvis_desktop.py\` — фоновый процесс системного трея Windows (\`pystray\`), глобальная горячая клавиша \`Ctrl+Alt+J\`, автозапуск через реестр Windows и запуск интерфейса в лёгком окне \`--app=\`.
- \`Setup-JARVIS.bat\` — автоматическая установка окружения \`.venv\`, генерация токена и ярлык на рабочем столе.
- \`Start-JARVIS-Background.bat\` — запуск JARVIS в фоновом режиме (трей).
- \`Stop-JARVIS.bat\` — корректная остановка фонового процесса.
- \`build-installer.bat\` + \`jarvis.iss\` — сборка \`JARVIS.exe\` (PyInstaller) и установщика \`JARVIS-Setup-x64.exe\` (Inno Setup 6).

## Быстрый старт

1. Распакуйте архив в удобную папку (например, \`C:\\JARVIS\`).
2. Убедитесь, что установлен **Python 3.10+** (отметьте галочку *Add Python to PATH*).
3. Запустите \`Setup-JARVIS.bat\`.
4. Откройте созданный файл \`config.json\`:
   - При необходимости замените \`webUrl\` на URL вашего веб-интерфейса JARVIS.
   - Скопируйте значение \`token\`.
5. В веб-интерфейсе JARVIS откройте вкладку **Ассистент → Мост Windows**, вставьте токен и нажмите **Проверить подключение**.

## Как собрать \`JARVIS-Setup-x64.exe\`

1. Установите [Inno Setup 6](https://jrsoftware.org/isinfo.php) (бесплатно).
2. После \`Setup-JARVIS.bat\` запустите \`build-installer.bat\`.
3. Готовый установщик появится в \`Output\\JARVIS-Setup-x64.exe\`.

## Безопасность

- Мост слушает **только** локальный интерфейс \`127.0.0.1\`.
- Произвольный запуск команд оболочки отключён — разрешён только явный белый список приложений.
- Доступ к файлам ограничен папками \`Desktop\`, \`Documents\` и \`Downloads\`.
- Удаление файлов, закрытие приложений и ввод текста требуют подтверждения пользователя.
- Ключ ИИ-модели **никогда** не хранится в этом архиве — он остаётся на сервере.
`;

interface VirtualFile {
  path: string;
  role: string;
  content: string;
}

const VIRTUAL_FILES: VirtualFile[] = [
  { path: 'agent_server.py', role: 'Локальный мост автоматизации Windows (127.0.0.1:47821)', content: AGENT_SERVER_PY },
  { path: 'jarvis_desktop.py', role: 'Системный трей Windows, горячие клавиши и автозапуск', content: JARVIS_DESKTOP_PY },
  { path: 'Setup-JARVIS.bat', role: 'Автоматическая установка зависимостей и создание ярлыка', content: SETUP_BAT },
  { path: 'Start-JARVIS-Background.bat', role: 'Запуск в тихом фоновом режиме', content: START_BACKGROUND_BAT },
  { path: 'Stop-JARVIS.bat', role: 'Корректная остановка фонового сервиса', content: STOP_BAT },
  { path: 'build-installer.bat', role: 'Сборка JARVIS.exe и JARVIS-Setup-x64.exe', content: BUILD_INSTALLER_BAT },
  { path: 'jarvis.iss', role: 'Сценарий установщика Inno Setup 6 (x64, RU/EN)', content: JARVIS_ISS },
  { path: 'requirements.txt', role: 'Список Python-зависимостей с фиксированными версиями', content: REQUIREMENTS_TXT },
  { path: '.github/workflows/build-windows.yml', role: 'Автоматическая облачная сборка JARVIS-Setup-x64.exe на GitHub Actions', content: GITHUB_WORKFLOW_YML },
  { path: 'README-RU.md', role: 'Подробная инструкция по установке и безопасности', content: README_RU },
];

let cachedBuffer: Buffer | null = null;
let cachedInfo: PackageInfo | null = null;

export async function buildWindowsPackage(): Promise<{ buffer: Buffer; info: PackageInfo }> {
  if (cachedBuffer && cachedInfo) {
    return { buffer: cachedBuffer, info: cachedInfo };
  }

  const zip = new JSZip();
  const folder = zip.folder(`JARVIS-Windows-v${PACKAGE_VERSION}`)!;
  const files: PackageManifestItem[] = [];

  for (const file of VIRTUAL_FILES) {
    const diskPath = path.resolve(process.cwd(), file.path);
    const fileBuf = fs.existsSync(diskPath)
      ? fs.readFileSync(diskPath)
      : Buffer.from(file.content, 'utf-8');
    folder.file(file.path, fileBuf);
    files.push({
      path: file.path,
      role: file.role,
      bytes: fileBuf.byteLength,
    });
  }

  // Bundle real application icon if present
  const iconPath = path.resolve(process.cwd(), 'public', 'favicon.ico');
  if (fs.existsSync(iconPath)) {
    const iconBuf = fs.readFileSync(iconPath);
    folder.file('jarvis.ico', iconBuf);
    files.push({
      path: 'jarvis.ico',
      role: 'Иконка приложения JARVIS для ярлыка и установщика Windows',
      bytes: iconBuf.byteLength,
    });
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  const info: PackageInfo = {
    name: 'JARVIS Windows Desktop Agent',
    version: PACKAGE_VERSION,
    releaseDate: PACKAGE_RELEASE_DATE,
    filename: PACKAGE_FILENAME,
    totalBytes: buffer.byteLength,
    sha256,
    files,
    runtime: 'Windows 10 / 11 (x64) · Python 3.10+',
    installerTool: 'PyInstaller 6 + Inno Setup 6 (.exe x64)',
  };

  cachedBuffer = buffer;
  cachedInfo = info;
  return { buffer, info };
}

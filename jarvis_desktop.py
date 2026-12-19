"""
JARVIS Desktop Background Service & System Tray Launcher (Windows x64)
Лёгкая архитектура:
- Системный трей Windows (pystray) — ~100 МБ ОЗУ без тяжёлого Electron.
- Глобальная горячая клавиша (по умолчанию Ctrl+Alt+J).
- Нативный запуск окна приложения через Microsoft Edge / Google Chrome --app=...
- Опциональный автозапуск Windows (HKCU\Software\Microsoft\Windows\CurrentVersion\Run).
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

    key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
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

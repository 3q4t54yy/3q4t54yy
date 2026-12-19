"""
JARVIS Desktop App Launcher & 24/7 System Tray Service (Windows x64, v1.3.0)
- Запускает полноценный онлайн-интерфейс JARVIS (Charon / Fenrir / Puck, потоковый ИИ,
  24/7 непрерывный диалог, голосовая команда «Джарвис, стоп») в отдельном окне приложения
  Chrome / Edge (--app=...) без вкладок и адресной строки.
- Автоматически передаёт локальный Bearer-токен через URL hash (#bridgeToken=...),
  который не отправляется на веб-сервер и мгновенно очищается — мост Windows
  подключается сам без ручного копирования!
- Работает 24/7 в системном трее Windows (pystray) с горячей клавишей Ctrl+Alt+J.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
import urllib.parse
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
LOCAL_PANEL_URL = f"http://{agent_server.HOST}:{agent_server.PORT}/"


def build_jarvis_app_url(cfg: dict) -> str:
    base = str(cfg.get("webUrl") or agent_server.DEFAULT_WEB_URL).strip()
    try:
        base = agent_server.validate_web_url(base)
    except Exception:
        base = agent_server.DEFAULT_WEB_URL
    base_no_hash = base.split("#", 1)[0]
    token = urllib.parse.quote(str(cfg.get("token") or ""), safe="")
    if not token:
        return base_no_hash
    return f"{base_no_hash}#bridgeToken={token}"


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
    for browser in ("chrome.exe", "msedge.exe"):
        found = shutil.which(browser)
        if not found and sys.platform == "win32":
            for env_key in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData"):
                base = os.environ.get(env_key, "")
                if not base:
                    continue
                rel = (
                    "Google/Chrome/Application/chrome.exe"
                    if browser == "chrome.exe"
                    else "Microsoft/Edge/Application/msedge.exe"
                )
                cand = Path(base) / rel
                if cand.exists():
                    found = str(cand)
                    break
        if found:
            subprocess.Popen([found, app_arg, "--window-size=1360,860"], shell=False)
            return
    webbrowser.open(url, new=1)


def set_windows_startup(enabled: bool) -> None:
    if sys.platform != "win32":
        return
    import winreg

    key_path = r"Software\Microsoft\Windows\CurrentVersion\Run"
    if getattr(sys, "frozen", False):
        cmd = f'"{sys.executable}" --background'
    else:
        pythonw = shutil.which("pythonw.exe") or sys.executable
        cmd = f'"{pythonw}" "{Path(__file__).resolve()}" --background'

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
    hotkey = str(cfg.get("hotkey") or "ctrl+alt+j")
    app_url = build_jarvis_app_url(cfg)

    try:
        server = agent_server.start_bridge_server(cfg)
    except OSError:
        # JARVIS уже запущен 24/7 в фоне — просто открываем окно с автоподключением моста
        if not background_only:
            open_jarvis_window(app_url)
        return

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
            keyboard.add_hotkey(hotkey, lambda: open_jarvis_window(build_jarvis_app_url(cfg)))
        except Exception:
            pass

    if not background_only:
        open_jarvis_window(app_url)

    if pystray and Image:
        def toggle_startup(icon, _item):
            next_val = not bool(cfg.get("startupEnabled", False))
            cfg["startupEnabled"] = next_val
            agent_server.CONFIG_PATH.write_text(
                json.dumps(cfg, indent=2, ensure_ascii=False),
                encoding="utf-8",
            )
            set_windows_startup(next_val)

        menu = pystray.Menu(
            pystray.MenuItem(
                "Открыть JARVIS",
                lambda icon, item: open_jarvis_window(build_jarvis_app_url(cfg)),
                default=True,
            ),
            pystray.MenuItem(
                "Локальная панель моста",
                lambda icon, item: open_jarvis_window(LOCAL_PANEL_URL),
            ),
            pystray.MenuItem(
                "Автозапуск с Windows",
                toggle_startup,
                checked=lambda item: bool(cfg.get("startupEnabled", False)),
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem(
                "Открыть config.json",
                lambda icon, item: os.startfile(str(agent_server.CONFIG_PATH)),  # type: ignore[attr-defined]
            ),
            pystray.MenuItem("Выход из JARVIS", shutdown_all),
        )
        tray = pystray.Icon("jarvis_assistant", create_tray_icon_image(), f"JARVIS 24/7 ({hotkey})", menu)
        tray.run()
    else:
        stop_event.wait()


if __name__ == "__main__":
    main()

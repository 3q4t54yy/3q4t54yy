"""
JARVIS Standalone Windows Voice Assistant & Local Automation Bridge (127.0.0.1:47821)
Полностью самостоятельное приложение для Windows (v1.1.0) — НЕ требует открытия сайта!
- Встроенный голосовой интерфейс (микрофон ru-RU + мужская русская озвучка).
- Мгновенный локальный парсер русских команд (запуск/закрытие программ, Chrome, YouTube,
  поиск Google, папки и файлы, безопасный калькулятор, окна, время, статус ПК) — работает
  даже без интернета и без API-ключа.
- Опциональный ИИ-мозг прямо из Python (если задана переменная окружения GEMINI_API_KEY
  или поле "geminiApiKey" в %APPDATA%\\JARVIS Assistant\\config.json). Ключ никогда не
  передаётся в браузерное окно.
"""

from __future__ import annotations

import ast
import base64
import datetime
import io
import json
import operator
import os
import platform
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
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
    pyautogui.PAUSE = 0.04
except ImportError:
    pyautogui = None


def _init_dpi_awareness() -> None:
    """Keep ImageGrab screenshots and pyautogui click coordinates aligned 1:1 on HiDPI Windows."""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)  # type: ignore[attr-defined]
        except Exception:
            ctypes.windll.user32.SetProcessDPIAware()  # type: ignore[attr-defined]
    except Exception:
        pass


_init_dpi_awareness()

VERSION = "1.6.0"
HOST = "127.0.0.1"
PORT = 47821
DEFAULT_WEB_URL = "https://jarvis-6707.ai.studio"


def get_config_dir() -> Path:
    if getattr(sys, "frozen", False):
        base = os.environ.get("APPDATA") or str(Path.home())
        cfg_dir = Path(base) / "JARVIS Assistant"
        cfg_dir.mkdir(parents=True, exist_ok=True)
        return cfg_dir
    return Path(__file__).resolve().parent


APP_DIR = get_config_dir()
CONFIG_PATH = APP_DIR / "config.json"

ALLOWED_HOSTS = {
    f"{HOST}:{PORT}",
    f"localhost:{PORT}",
}

ALLOWED_ORIGINS = {
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    f"http://{HOST}:{PORT}",
    f"http://localhost:{PORT}",
    "https://jarvis-6707.ai.studio",
    "https://ais-dev-gwxsx6eyzoi7zicjgkxmj3-792130817017.asia-northeast1.run.app",
    "https://ais-pre-gwxsx6eyzoi7zicjgkxmj3-792130817017.asia-northeast1.run.app",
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
    "хром": ["chrome.exe"],
    "гугл хром": ["chrome.exe"],
    "браузер": ["chrome.exe", "msedge.exe"],
    "edge": ["msedge.exe"],
    "эдж": ["msedge.exe"],
    "calculator": ["calc.exe"],
    "калькулятор": ["calc.exe"],
    "notepad": ["notepad.exe"],
    "блокнот": ["notepad.exe"],
    "explorer": ["explorer.exe"],
    "проводник": ["explorer.exe"],
    "vscode": ["code.cmd", "code.exe", "code"],
    "vs code": ["code.cmd", "code.exe", "code"],
    "вс код": ["code.cmd", "code.exe", "code"],
    "редактор кода": ["code.cmd", "code.exe", "code"],
    "telegram": ["telegram.exe"],
    "телеграм": ["telegram.exe"],
    "телеграмм": ["telegram.exe"],
    "discord": ["discord.exe", "update.exe"],
    "дискорд": ["discord.exe", "update.exe"],
    "spotify": ["spotify.exe"],
    "спотифай": ["spotify.exe"],
    "steam": ["steam.exe"],
    "стим": ["steam.exe"],
    "obs": ["obs64.exe", "obs32.exe"],
    "обс": ["obs64.exe", "obs32.exe"],
    "zoom": ["zoom.exe"],
    "зум": ["zoom.exe"],
    "vlc": ["vlc.exe"],
    "word": ["winword.exe"],
    "ворд": ["winword.exe"],
    "excel": ["excel.exe"],
    "эксель": ["excel.exe"],
    "powerpoint": ["powerpnt.exe"],
    "paint": ["mspaint.exe"],
    "пэинт": ["mspaint.exe"],
    "пейнт": ["mspaint.exe"],
    "settings": ["ms-settings:"],
    "настройки": ["ms-settings:"],
    "параметры": ["ms-settings:"],
    "диспетчер задач": ["taskmgr.exe"],
    "taskmgr": ["taskmgr.exe"],
    "панель управления": ["control.exe"],
    "control": ["control.exe"],
    "ножницы": ["snippingtool.exe"],
    "snippingtool": ["snippingtool.exe"],
    "powershell": ["powershell.exe"],
    "cmd": ["cmd.exe"],
    "терминал": ["wt.exe", "cmd.exe"],
    "epic": ["EpicGamesLauncher.exe"],
    "epic games": ["EpicGamesLauncher.exe"],
    "эпик": ["EpicGamesLauncher.exe"],
    "notion": ["Notion.exe"],
    "ноушн": ["Notion.exe"],
    "figma": ["Figma.exe"],
    "фигма": ["Figma.exe"],
    "capcut": ["CapCut.exe"],
    "капкат": ["CapCut.exe"],
    "audacity": ["Audacity.exe"],
    "qbittorrent": ["qbittorrent.exe"],
    "winrar": ["WinRAR.exe"],
    "anydesk": ["AnyDesk.exe"],
}

PROCESS_KILL_MAP: dict[str, str] = {
    "chrome": "chrome.exe",
    "google chrome": "chrome.exe",
    "хром": "chrome.exe",
    "гугл хром": "chrome.exe",
    "edge": "msedge.exe",
    "notepad": "notepad.exe",
    "блокнот": "notepad.exe",
    "calculator": "CalculatorApp.exe",
    "калькулятор": "CalculatorApp.exe",
    "paint": "mspaint.exe",
    "telegram": "Telegram.exe",
    "телеграм": "Telegram.exe",
    "discord": "Discord.exe",
    "дискорд": "Discord.exe",
    "spotify": "Spotify.exe",
    "спотифай": "Spotify.exe",
    "steam": "steam.exe",
    "стим": "steam.exe",
    "vscode": "Code.exe",
    "vs code": "Code.exe",
    "word": "WINWORD.EXE",
    "excel": "EXCEL.EXE",
    "obs": "obs64.exe",
    "vlc": "vlc.exe",
    "epic": "EpicGamesLauncher.exe",
}

SHUTDOWN_CALLBACK = None

_SAFE_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
    ast.Mod: operator.mod,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}


def safe_math_eval(expr: str) -> float | None:
    cleaned = expr.lower()
    replacements = [
        ("умножить на", "*"),
        ("умножь на", "*"),
        ("разделить на", "/"),
        ("делить на", "/"),
        ("поделить на", "/"),
        ("плюс", "+"),
        ("прибавить", "+"),
        ("минус", "-"),
        ("отнять", "-"),
        ("в степени", "**"),
        ("×", "*"),
        ("÷", "/"),
        ("х", "*"),
        ("x", "*"),
        (",", "."),
    ]
    for src, dst in replacements:
        cleaned = cleaned.replace(src, f" {dst} ")
    cleaned = re.sub(r"[^0-9+\-*/().%\s]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned or not re.search(r"\d", cleaned):
        return None
    if not re.search(r"[+\-*/%]", cleaned):
        return None
    try:
        tree = ast.parse(cleaned, mode="eval")
    except SyntaxError:
        return None

    def _eval(node: ast.AST) -> float:
        if isinstance(node, ast.Expression):
            return _eval(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return float(node.value)
        if isinstance(node, ast.UnaryOp) and type(node.op) in _SAFE_OPS:
            return float(_SAFE_OPS[type(node.op)](_eval(node.operand)))
        if isinstance(node, ast.BinOp) and type(node.op) in _SAFE_OPS:
            left = _eval(node.left)
            right = _eval(node.right)
            if isinstance(node.op, ast.Pow) and abs(right) > 100:
                raise ValueError("Слишком большая степень.")
            return float(_SAFE_OPS[type(node.op)](left, right))
        raise ValueError("Неподдерживаемое выражение.")

    try:
        return _eval(tree)
    except Exception:
        return None


def format_number_ru(val: float) -> str:
    if abs(val - round(val)) < 1e-9:
        return f"{int(round(val)):,}".replace(",", " ")
    return f"{val:,.4f}".rstrip("0").rstrip(".").replace(",", " ").replace(".", ",")


def validate_web_url(raw: str) -> str:
    text = (raw or "").strip()
    if not text:
        raise ValueError("URL не указан.")
    if "://" not in text and re.match(r"^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:/.*)?$", text):
        text = "https://" + text
    parsed = urllib.parse.urlparse(text)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Разрешены только корректные адреса http:// и https://.")
    return parsed.geturl()


def load_or_create_config() -> dict[str, Any]:
    if CONFIG_PATH.exists():
        try:
            cfg = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(cfg, dict) and cfg.get("token"):
                changed = False
                current_url = str(cfg.get("webUrl") or "").strip()
                if not current_url or current_url in (
                    "http://localhost:3000",
                    "http://127.0.0.1:3000",
                    "https://ais-dev-gwxsx6eyzoi7zicjgkxmj3-792130817017.asia-northeast1.run.app",
                    "https://ais-pre-gwxsx6eyzoi7zicjgkxmj3-792130817017.asia-northeast1.run.app",
                ):
                    cfg["webUrl"] = DEFAULT_WEB_URL
                    changed = True
                if "geminiApiKey" not in cfg:
                    cfg["geminiApiKey"] = ""
                    changed = True
                if changed:
                    CONFIG_PATH.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
                return cfg
        except Exception:
            pass
    cfg = {
        "token": secrets.token_urlsafe(24),
        "hotkey": "ctrl+alt+j",
        "startupEnabled": False,
        "micPrivacyLocked": False,
        "webUrl": DEFAULT_WEB_URL,
        "geminiApiKey": "",
        "allowedOrigins": sorted(ALLOWED_ORIGINS),
    }
    CONFIG_PATH.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
    return cfg


def get_gemini_api_key(cfg: dict[str, Any]) -> str:
    return (os.environ.get("GEMINI_API_KEY") or str(cfg.get("geminiApiKey") or "")).strip()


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
        if sys.platform == "win32":
            common_dirs = [
                os.environ.get("ProgramFiles", r"C:\Program Files"),
                os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
                os.environ.get("LocalAppData", ""),
                os.environ.get("APPDATA", ""),
            ]
            subpaths = [
                Path("Google/Chrome/Application") / name,
                Path("Microsoft VS Code") / name,
                Path("Programs/Microsoft VS Code") / name,
                Path("Telegram Desktop") / name,
                Path("Spotify") / name,
                Path("Steam") / name,
                Path("obs-studio/bin/64bit") / name,
                Path("VideoLAN/VLC") / name,
                Path("Zoom/bin") / name,
                Path("Discord") / name,
            ]
            for base in common_dirs:
                if not base:
                    continue
                for sub in subpaths:
                    full = Path(base) / sub
                    if full.exists():
                        return str(full)
    return None


def _find_telegram_exe() -> str | None:
    """Finds Telegram Desktop across standard, portable, Start Menu, and custom drive locations."""
    if sys.platform != "win32":
        return shutil.which("telegram-desktop") or shutil.which("telegram")
    candidates: list[Path] = []
    for env_name in ("APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"):
        base = os.environ.get(env_name)
        if base:
            candidates.append(Path(base) / "Telegram Desktop" / "Telegram.exe")
            candidates.append(Path(base) / "Programs" / "Telegram Desktop" / "Telegram.exe")
    for drive in ("C:", "D:", "E:"):
        candidates.append(Path(f"{drive}\\Telegram Desktop\\Telegram.exe"))
        candidates.append(Path(f"{drive}\\Programs\\Telegram Desktop\\Telegram.exe"))
    for cand in candidates:
        try:
            if cand.exists():
                return str(cand)
        except Exception:
            continue
    return shutil.which("Telegram.exe") or shutil.which("telegram.exe")


def _launch_telegram_reliable(username: str | None = None) -> dict[str, Any]:
    """Launches Telegram Desktop OR Microsoft Store Telegram via exe, tg:// URI, or AppsFolder."""
    clean_user = (username or "").strip().lstrip("@")
    if clean_user and re.fullmatch(r"[A-Za-z0-9_]{4,32}", clean_user) and sys.platform == "win32":
        try:
            os.startfile(f"tg://resolve?domain={clean_user}")  # type: ignore[attr-defined]
            return {"ok": True, "message": f"Открываю чат @{clean_user} в Telegram.", "method": "tg_uri_resolve"}
        except Exception:
            pass

    exe = _find_telegram_exe()
    if exe:
        try:
            subprocess.Popen([exe], shell=False)
            return {"ok": True, "message": "Открываю Telegram.", "executable": exe, "method": "exe"}
        except Exception:
            pass

    if sys.platform == "win32":
        # tg:// resolves BOTH classic Telegram Desktop AND Microsoft Store Telegram UWP automatically!
        try:
            os.startfile("tg://")  # type: ignore[attr-defined]
            return {"ok": True, "message": "Открываю Telegram.", "method": "tg_uri"}
        except Exception:
            pass
        # Final fallback: launch Microsoft Store Telegram by AppID via explorer.exe shell:AppsFolder
        try:
            res = subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    "(Get-StartApps | Where-Object { $_.Name -like '*Telegram*' } | Select-Object -First 1 -ExpandProperty AppID)",
                ],
                capture_output=True,
                text=True,
                timeout=4,
                shell=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            app_id = (res.stdout or "").strip()
            if app_id:
                subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{app_id}"], shell=False)
                return {"ok": True, "message": "Открываю Telegram.", "method": "apps_folder"}
        except Exception:
            pass
        return {"ok": False, "message": "Telegram не найден на этом компьютере. Установи Telegram Desktop или Microsoft Store версию."}

    return {"ok": False, "message": "Запуск Telegram доступен только в Windows."}


WINDOW_FOCUS_ALIASES: dict[str, tuple[list[str], list[str]]] = {
    "youtube": (["youtube", "ютуб", "ютюб"], ["chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe"]),
    "ютуб": (["youtube", "ютуб", "ютюб"], ["chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe"]),
    "ютюб": (["youtube", "ютуб", "ютюб"], ["chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe"]),
    "chrome": (["google chrome", "chrome"], ["chrome.exe"]),
    "google chrome": (["google chrome", "chrome"], ["chrome.exe"]),
    "хром": (["google chrome", "chrome"], ["chrome.exe"]),
    "браузер": (["chrome", "edge", "firefox", "brave", "opera"], ["chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe"]),
    "edge": (["microsoft edge", "edge"], ["msedge.exe"]),
    "steam": (["steam"], ["steam.exe", "steamwebhelper.exe"]),
    "стим": (["steam"], ["steam.exe", "steamwebhelper.exe"]),
    "telegram": (["telegram", "unigram"], ["telegram.exe", "unigram.exe", "applicationframehost.exe"]),
    "телеграм": (["telegram", "unigram"], ["telegram.exe", "unigram.exe", "applicationframehost.exe"]),
    "телеграмм": (["telegram", "unigram"], ["telegram.exe", "unigram.exe", "applicationframehost.exe"]),
    "телегу": (["telegram", "unigram"], ["telegram.exe", "unigram.exe", "applicationframehost.exe"]),
    "тг": (["telegram", "unigram"], ["telegram.exe", "unigram.exe", "applicationframehost.exe"]),
    "discord": (["discord"], ["discord.exe"]),
    "дискорд": (["discord"], ["discord.exe"]),
    "spotify": (["spotify"], ["spotify.exe"]),
    "спотифай": (["spotify"], ["spotify.exe"]),
    "vscode": (["visual studio code"], ["code.exe"]),
    "vs code": (["visual studio code"], ["code.exe"]),
    "вс код": (["visual studio code"], ["code.exe"]),
    "notepad": (["блокнот", "notepad"], ["notepad.exe"]),
    "блокнот": (["блокнот", "notepad"], ["notepad.exe"]),
    "explorer": (["проводник", "file explorer"], ["explorer.exe"]),
    "проводник": (["проводник", "file explorer"], ["explorer.exe"]),
    "twitch": (["twitch"], ["chrome.exe", "msedge.exe", "firefox.exe"]),
    "твич": (["twitch"], ["chrome.exe", "msedge.exe", "firefox.exe"]),
    "github": (["github"], ["chrome.exe", "msedge.exe", "firefox.exe"]),
    "гитхаб": (["github"], ["chrome.exe", "msedge.exe", "firefox.exe"]),
    "вконтакте": (["вконтакте", "vk.com", "vk "], ["chrome.exe", "msedge.exe", "firefox.exe"]),
    "chatgpt": (["chatgpt"], ["chrome.exe", "msedge.exe", "firefox.exe"]),
    "gmail": (["gmail"], ["chrome.exe", "msedge.exe", "firefox.exe"]),
    "reddit": (["reddit"], ["chrome.exe", "msedge.exe", "firefox.exe"]),
    "кинопоиск": (["кинопоиск", "kinopoisk"], ["chrome.exe", "msedge.exe", "firefox.exe"]),
}

SITE_TITLE_KEYWORDS = {
    "youtube.com": "youtube",
    "twitch.tv": "twitch",
    "github.com": "github",
    "vk.com": "вконтакте",
    "chatgpt.com": "chatgpt",
    "mail.google.com": "gmail",
    "reddit.com": "reddit",
    "kinopoisk.ru": "кинопоиск",
    "web.telegram.org": "telegram",
    "web.whatsapp.com": "whatsapp",
}


_BROWSER_SITE_KEYWORDS = {
    "youtube",
    "ютуб",
    "twitch",
    "твич",
    "github",
    "гитхаб",
    "вконтакте",
    "vk",
    "chatgpt",
    "gmail",
    "reddit",
    "кинопоиск",
    "kinopoisk",
    "whatsapp",
}

_CHROMIUM_PROCS = {"chrome.exe", "msedge.exe", "brave.exe", "opera.exe", "vivaldi.exe"}

ALLOWED_HOTKEYS: dict[str, tuple[str, ...]] = {
    "enter": ("enter",),
    "escape": ("esc",),
    "esc": ("esc",),
    "tab": ("tab",),
    "space": ("space",),
    "backspace": ("backspace",),
    "ctrl+t": ("ctrl", "t"),
    "ctrl+w": ("ctrl", "w"),
    "ctrl+l": ("ctrl", "l"),
    "ctrl+f": ("ctrl", "f"),
    "ctrl+tab": ("ctrl", "tab"),
    "ctrl+shift+tab": ("ctrl", "shift", "tab"),
    "ctrl+shift+a": ("ctrl", "shift", "a"),
    "ctrl+c": ("ctrl", "c"),
    "ctrl+v": ("ctrl", "v"),
    "ctrl+a": ("ctrl", "a"),
    "ctrl+z": ("ctrl", "z"),
    "alt+tab": ("alt", "tab"),
    "alt+left": ("alt", "left"),
    "alt+right": ("alt", "right"),
    "alt+f4": ("alt", "f4"),
    "win+d": ("win", "d"),
    "win+e": ("win", "e"),
    "win+left": ("win", "left"),
    "win+right": ("win", "right"),
    "up": ("up",),
    "down": ("down",),
    "left": ("left",),
    "right": ("right",),
    "pageup": ("pageup",),
    "pagedown": ("pagedown",),
    "home": ("home",),
    "end": ("end",),
    "f5": ("f5",),
}

_WIN_VK_MAP: dict[str, int] = {
    "ctrl": 0x11,
    "shift": 0x10,
    "alt": 0x12,
    "win": 0x5B,
    "enter": 0x0D,
    "esc": 0x1B,
    "escape": 0x1B,
    "tab": 0x09,
    "space": 0x20,
    "backspace": 0x08,
    "up": 0x26,
    "down": 0x28,
    "left": 0x25,
    "right": 0x27,
    "pageup": 0x21,
    "pagedown": 0x22,
    "home": 0x24,
    "end": 0x23,
    "f4": 0x73,
    "f5": 0x74,
    "a": 0x41,
    "c": 0x43,
    "d": 0x44,
    "e": 0x45,
    "f": 0x46,
    "l": 0x4C,
    "t": 0x54,
    "v": 0x56,
    "w": 0x57,
    "z": 0x5A,
}


def _send_hotkey_native(*keys: str) -> None:
    """Instant native Win32 keybd_event hotkey sender (works even without pyautogui)."""
    if sys.platform != "win32":
        if pyautogui is None:
            raise RuntimeError("Пакет pyautogui не установлен.")
        pyautogui.hotkey(*keys)
        return
    try:
        user32, _ = _configure_win32_apis()
        KEYEVENTF_KEYUP = 0x0002
        vks: list[int] = []
        for k in keys:
            vk = _WIN_VK_MAP.get(k.lower())
            if vk is None:
                # Fallback to pyautogui for uncommon keys
                if pyautogui is not None:
                    pyautogui.hotkey(*keys)
                    return
                raise ValueError(f"Неизвестная клавиша: {k}")
            vks.append(vk)
        for vk in vks:
            user32.keybd_event(vk, 0, 0, None)
            time.sleep(0.015)
        for vk in reversed(vks):
            user32.keybd_event(vk, 0, KEYEVENTF_KEYUP, None)
            time.sleep(0.015)
    except Exception:
        if pyautogui is not None:
            pyautogui.hotkey(*keys)
        else:
            raise


def _set_clipboard_win32(text: str) -> bool:
    """Ultra-fast (<1ms) native Win32 UTF-16 clipboard setter — zero PowerShell startup lag."""
    if sys.platform != "win32":
        return False
    import ctypes
    from ctypes import wintypes

    CF_UNICODETEXT = 13
    GMEM_MOVEABLE = 0x0002

    user32 = ctypes.windll.user32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]

    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.restype = wintypes.BOOL
    kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
    kernel32.GlobalFree.restype = ctypes.c_void_p

    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.argtypes = []
    user32.EmptyClipboard.restype = wintypes.BOOL
    user32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
    user32.SetClipboardData.restype = ctypes.c_void_p
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = wintypes.BOOL

    raw = (text + "\x00").encode("utf-16-le")
    opened = False
    for _ in range(5):
        if user32.OpenClipboard(None):
            opened = True
            break
        time.sleep(0.02)
    if not opened:
        return False

    hmem = None
    try:
        user32.EmptyClipboard()
        hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(raw))
        if not hmem:
            return False
        ptr = kernel32.GlobalLock(hmem)
        if not ptr:
            kernel32.GlobalFree(hmem)
            return False
        ctypes.memmove(ptr, raw, len(raw))
        kernel32.GlobalUnlock(hmem)
        if not user32.SetClipboardData(CF_UNICODETEXT, hmem):
            kernel32.GlobalFree(hmem)
            return False
        # Ownership transfers to OS on SetClipboardData success
        hmem = None
        return True
    finally:
        user32.CloseClipboard()


def _paste_text_utf8(text: str) -> None:
    """Instant UTF-16 clipboard paste on Windows so Cyrillic/Latin never breaks on active keyboard layout."""
    if not text:
        return
    if sys.platform == "win32":
        if not _set_clipboard_win32(text):
            subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    "[Console]::InputEncoding=[System.Text.Encoding]::UTF8; $t=[Console]::In.ReadToEnd(); Set-Clipboard -Value $t",
                ],
                input=text.encode("utf-8"),
                shell=False,
                check=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        time.sleep(0.04)
        _send_hotkey_native("ctrl", "v")
    else:
        if pyautogui is None:
            raise RuntimeError("Пакет pyautogui не установлен.")
        pyautogui.write(text, interval=0.01)


def _configure_win32_apis():
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.windll.user32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]

    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.IsWindowVisible.restype = wintypes.BOOL

    user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    user32.GetWindowTextLengthW.restype = ctypes.c_int

    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowTextW.restype = ctypes.c_int

    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.GetWindowThreadProcessId.restype = wintypes.DWORD

    user32.IsIconic.argtypes = [wintypes.HWND]
    user32.IsIconic.restype = wintypes.BOOL

    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.ShowWindow.restype = wintypes.BOOL

    user32.GetForegroundWindow.argtypes = []
    user32.GetForegroundWindow.restype = wintypes.HWND

    user32.SetForegroundWindow.argtypes = [wintypes.HWND]
    user32.SetForegroundWindow.restype = wintypes.BOOL

    user32.BringWindowToTop.argtypes = [wintypes.HWND]
    user32.BringWindowToTop.restype = wintypes.BOOL

    user32.SetWindowPos.argtypes = [
        wintypes.HWND,
        wintypes.HWND,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.UINT,
    ]
    user32.SetWindowPos.restype = wintypes.BOOL

    user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
    user32.AttachThreadInput.restype = wintypes.BOOL

    user32.keybd_event.argtypes = [ctypes.c_ubyte, ctypes.c_ubyte, wintypes.DWORD, ctypes.c_void_p]
    user32.keybd_event.restype = None

    kernel32.GetCurrentThreadId.argtypes = []
    kernel32.GetCurrentThreadId.restype = wintypes.DWORD

    return user32, kernel32


def _bring_hwnd_to_front(hwnd: int) -> bool:
    import ctypes
    from ctypes import wintypes

    user32, kernel32 = _configure_win32_apis()
    SW_RESTORE = 9
    SW_SHOW = 5
    HWND_TOPMOST = wintypes.HWND(-1)
    HWND_NOTOPMOST = wintypes.HWND(-2)
    SWP_NOMOVE = 0x0002
    SWP_NOSIZE = 0x0001
    SWP_SHOWWINDOW = 0x0040
    VK_MENU = 0x12
    KEYEVENTF_KEYUP = 0x0002

    target = wintypes.HWND(int(hwnd))
    if user32.IsIconic(target):
        user32.ShowWindow(target, SW_RESTORE)
    else:
        user32.ShowWindow(target, SW_SHOW)

    fg_hwnd = user32.GetForegroundWindow()
    curr_tid = kernel32.GetCurrentThreadId()
    pid_tmp = wintypes.DWORD(0)
    fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, ctypes.byref(pid_tmp)) if fg_hwnd else 0
    attached = False
    try:
        if fg_tid and fg_tid != curr_tid:
            attached = bool(user32.AttachThreadInput(curr_tid, fg_tid, True))
        user32.BringWindowToTop(target)
        # Tap Alt before SetForegroundWindow to unlock Windows 10/11 foreground restriction
        user32.keybd_event(VK_MENU, 0, 0, None)
        user32.SetWindowPos(target, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.SetWindowPos(target, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.SetForegroundWindow(target)
        user32.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, None)
    except Exception:
        try:
            user32.SetForegroundWindow(target)
        except Exception:
            pass
    finally:
        if attached:
            try:
                user32.AttachThreadInput(curr_tid, fg_tid, False)
            except Exception:
                pass

    return bool(user32.GetForegroundWindow() == target.value)


def _list_visible_windows() -> list[tuple[int, str, str, bool]]:
    """Returns list of (hwnd, title_lower, proc_name_lower, is_jarvis_win) for real visible Windows apps."""
    if sys.platform != "win32":
        return []
    import ctypes
    from ctypes import wintypes

    user32, _ = _configure_win32_apis()
    results: list[tuple[int, str, str, bool]] = []
    EnumProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.EnumWindows.argtypes = [EnumProc, wintypes.LPARAM]
    user32.EnumWindows.restype = wintypes.BOOL

    def _cb(hwnd, _lparam):
        try:
            if not hwnd or not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value.strip()
            if not title:
                return True
            title_lower = title.lower()
            # Never match the standalone JARVIS desktop launcher window itself
            if "jarvis assistant" in title_lower or title_lower == "jarvis":
                return True
            is_jarvis_tab = "jarvis —" in title_lower or "jarvis-6707" in title_lower
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            proc_name = ""
            if psutil and pid.value:
                try:
                    proc_name = (psutil.Process(int(pid.value)).name() or "").lower()
                except Exception:
                    proc_name = ""
            results.append((int(hwnd), title_lower, proc_name, is_jarvis_tab))
        except Exception:
            pass
        return True

    user32.EnumWindows(EnumProc(_cb), 0)
    return results


def focus_window(query: str, allow_browser_fallback: bool = True) -> dict[str, Any]:
    if sys.platform != "win32":
        return {"ok": False, "message": "Переключение окон доступно только в Windows."}
    raw = (query or "").strip()
    key = raw.lower()
    if not key:
        return {"ok": False, "message": "Не указано окно для переключения."}

    title_keys, proc_keys = WINDOW_FOCUS_ALIASES.get(key, ([key], [f"{key}.exe"]))
    windows = _list_visible_windows()
    # Prioritize non-JARVIS windows so switching back to YouTube/Telegram never stalls on JARVIS tab
    ordered = sorted(windows, key=lambda w: (1 if w[3] else 0))

    # Pass 1: exact window title match (e.g. "YouTube" as active tab, or UWP Telegram inside ApplicationFrameHost)
    for hwnd, title_lower, _proc_name, is_jarvis in ordered:
        if is_jarvis:
            continue
        if any(tk in title_lower for tk in title_keys):
            _bring_hwnd_to_front(hwnd)
            return {"ok": True, "matched": "title", "message": f"Переключил на {raw}."}

    # Pass 2: matching process name (NEVER match generic applicationframehost.exe without title match!)
    for hwnd, _title_lower, proc_name, _is_jarvis in ordered:
        if not proc_name or proc_name == "applicationframehost.exe":
            continue
        if any(pk == proc_name for pk in proc_keys):
            if allow_browser_fallback or proc_name not in ("chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera.exe"):
                _bring_hwnd_to_front(hwnd)
                # Fast native Chromium Tab Search (Ctrl+Shift+A + <1ms UTF-16 paste + Enter)
                if allow_browser_fallback and key in _BROWSER_SITE_KEYWORDS and proc_name in _CHROMIUM_PROCS:
                    try:
                        time.sleep(0.14)
                        _send_hotkey_native("ctrl", "shift", "a")
                        time.sleep(0.16)
                        search_kw = title_keys[0] if title_keys else key
                        _paste_text_utf8(search_kw)
                        time.sleep(0.18)
                        _send_hotkey_native("enter")
                        return {"ok": True, "matched": "browser_tab_search", "message": f"Переключил на вкладку {raw}."}
                    except Exception:
                        pass
                return {"ok": True, "matched": "process", "message": f"Переключил на окно {raw}."}

    return {"ok": False, "message": f"Окно «{raw}» сейчас не открыто."}


def capture_screen_frame(max_width: int = 1280, quality: int = 70) -> dict[str, Any]:
    try:
        from PIL import Image, ImageGrab

        img = ImageGrab.grab()
        if img.width > max_width:
            ratio = max_width / float(img.width)
            new_size = (max_width, max(1, int(round(img.height * ratio))))
            img = img.resize(new_size, Image.Resampling.LANCZOS)
        rgb = img.convert("RGB")
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=quality, optimize=True)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return {
            "ok": True,
            "mimeType": "image/jpeg",
            "imageBase64": b64,
            "width": rgb.width,
            "height": rgb.height,
        }
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def launch_app(target: str) -> dict[str, Any]:
    key = (target or "").strip().lower()
    # Telegram gets dedicated Desktop + tg:// URI + Microsoft Store launcher
    if key in ("telegram", "телеграм", "телеграмм", "телегу", "тг"):
        focused = focus_window("telegram", allow_browser_fallback=False)
        if focused.get("ok"):
            return {"ok": True, "message": "Вернул Telegram — он уже открыт."}
        return _launch_telegram_reliable()

    # If app is already open, just focus it cleanly instead of opening duplicates!
    if sys.platform == "win32" and key in WINDOW_FOCUS_ALIASES:
        focused = focus_window(key, allow_browser_fallback=False)
        if focused.get("ok"):
            return {"ok": True, "message": f"Переключил на {target} — оно уже открыто."}

    candidates = ALLOWED_APPS.get(key)
    if not candidates:
        raise ValueError(f"Приложение «{target}» не найдено в списке запуска.")
    exe = find_executable(candidates)
    if not exe:
        return {"ok": False, "message": f"Приложение «{target}» не найдено на этом компьютере."}
    if exe.endswith(":"):
        os.startfile(exe)  # type: ignore[attr-defined]
    else:
        subprocess.Popen([exe], shell=False)
    return {"ok": True, "message": f"Открываю {target}.", "executable": exe}


def close_app(target: str) -> dict[str, Any]:
    if sys.platform != "win32":
        return {"ok": False, "message": "Закрытие процессов доступно только в Windows."}
    key = (target or "").strip().lower()
    proc_name = PROCESS_KILL_MAP.get(key)
    if not proc_name:
        raise ValueError(f"Закрытие «{target}» не поддерживается.")
    res = subprocess.run(
        ["taskkill", "/IM", proc_name, "/T"],
        capture_output=True,
        text=True,
        shell=False,
    )
    if res.returncode == 0:
        return {"ok": True, "message": f"Закрыл {target}."}
    return {"ok": False, "message": f"Не получилось закрыть {target} — похоже, оно не запущено."}


def _send_windows_vk(vk_code: int, presses: int = 1) -> None:
    if sys.platform != "win32":
        raise RuntimeError("Управление клавишами доступно только в Windows.")
    import ctypes
    user32 = ctypes.windll.user32  # type: ignore[attr-defined]
    KEYEVENTF_KEYUP = 0x0002
    for _ in range(max(1, min(15, int(presses)))):
        user32.keybd_event(vk_code, 0, 0, 0)
        user32.keybd_event(vk_code, 0, KEYEVENTF_KEYUP, 0)


def open_safe_url(raw_url: str, prefer_chrome: bool = False, reuse_existing: bool = False) -> dict[str, Any]:
    url = validate_web_url(raw_url)
    host = urllib.parse.urlparse(url).netloc.replace("www.", "")
    if reuse_existing and sys.platform == "win32":
        keyword = SITE_TITLE_KEYWORDS.get(host.lower()) or host.split(".")[0].lower()
        # Only reuse when opening root/home of the site — keep explicit search/video links opening fresh
        parsed_path = urllib.parse.urlparse(url).path.strip("/")
        if not parsed_path and keyword:
            focused = focus_window(keyword, allow_browser_fallback=False)
            if focused.get("ok"):
                return {"ok": True, "message": f"Вернул открытое окно {host}!", "url": url, "reused": True}
    if prefer_chrome:
        chrome_exe = find_executable(["chrome.exe"])
        if chrome_exe:
            subprocess.Popen([chrome_exe, url], shell=False)
            return {"ok": True, "message": f"Открываю {host} в Chrome.", "url": url}
    webbrowser.open(url, new=2)
    return {"ok": True, "message": f"Открываю {host}.", "url": url}


def chrome_search(query: str) -> dict[str, Any]:
    q = (query or "").strip()
    if not q:
        raise ValueError("Пустой поисковый запрос.")
    url = "https://www.google.com/search?q=" + urllib.parse.quote_plus(q)
    return open_safe_url(url, prefer_chrome=True)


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
            return {
                "ok": False,
                "needsConfirmation": True,
                "pendingCommand": {"action": "close_app", "target": target},
                "message": f"Подтвердите закрытие приложения «{target}».",
            }
        return close_app(target)
    if action == "open_url":
        return open_safe_url(
            target or query,
            prefer_chrome=True,
            reuse_existing=bool(payload.get("reuseExisting", False)),
        )
    if action == "chrome_search":
        res = chrome_search(query or target)
        return {**res, "message": f"Ищу в Google: {query or target}."}
    if action == "create_folder":
        folder = resolve_safe_path(path_str or target)
        folder.mkdir(parents=True, exist_ok=True)
        return {"ok": True, "message": f"Папка создана: {folder.name}", "path": str(folder)}
    if action == "create_file":
        file_path = resolve_safe_path(path_str or target)
        file_path.parent.mkdir(parents=True, exist_ok=True)
        if not file_path.exists():
            file_path.write_text(content, encoding="utf-8")
        return {"ok": True, "message": f"Файл создан: {file_path.name}", "path": str(file_path)}
    if action == "rename_file":
        src = resolve_safe_path(path_str or target)
        if not src.exists():
            return {"ok": False, "message": f"Файл не найден: {src}"}
        if not new_name or "/" in new_name or "\\" in new_name or ".." in new_name:
            raise ValueError("Некорректное новое имя файла.")
        dst = resolve_safe_path(str(src.parent / new_name))
        src.rename(dst)
        return {"ok": True, "message": f"Переименовано в: {dst.name}", "path": str(dst)}
    if action == "delete_file":
        if not confirmed:
            return {
                "ok": False,
                "needsConfirmation": True,
                "pendingCommand": {"action": "delete_file", "path": path_str or target},
                "message": f"Подтвердите удаление «{path_str or target}».",
            }
        src = resolve_safe_path(path_str or target)
        if not src.exists():
            return {"ok": False, "message": f"Файл не найден: {src}"}
        if src.is_dir():
            shutil.rmtree(src)
        else:
            src.unlink()
        return {"ok": True, "message": f"Удалено: {src.name}"}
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
                        if len(matches) >= 15:
                            break
                if len(matches) >= 15:
                    break
        if matches:
            return {"ok": True, "message": f"Найдено файлов: {len(matches)}", "matches": matches}
        return {"ok": True, "message": f"Файл «{needle}» не найден на рабочем столе, в документах и загрузках.", "matches": []}
    if action == "open_document":
        doc = resolve_safe_path(path_str or target)
        if not doc.exists():
            return {"ok": False, "message": f"Документ не найден: {doc}"}
        if sys.platform == "win32":
            os.startfile(str(doc))  # type: ignore[attr-defined]
        else:
            webbrowser.open(doc.as_uri())
        return {"ok": True, "message": f"Открыт документ: {doc.name}"}
    if action == "type_text":
        if not confirmed:
            return {
                "ok": False,
                "needsConfirmation": True,
                "pendingCommand": {"action": "type_text", "text": text},
                "message": f"Подтвердите ввод текста: «{text[:60]}».",
            }
        if pyautogui is None:
            return {"ok": False, "message": "Пакет pyautogui не установлен."}
        _paste_text_utf8(text)
        return {"ok": True, "message": "Текст введён в активное окно."}
    if action == "volume_control":
        vol_act = str(payload.get("volumeAction") or target or "up").strip().lower()
        steps = int(payload.get("steps") or 5)
        if vol_act in ("up", "loud", "громче"):
            _send_windows_vk(0xAF, presses=steps)
            return {"ok": True, "message": "Громкость увеличена."}
        if vol_act in ("down", "quiet", "тише"):
            _send_windows_vk(0xAE, presses=steps)
            return {"ok": True, "message": "Громкость уменьшена."}
        _send_windows_vk(0xAD, presses=1)
        return {"ok": True, "message": "Звук переключён."}
    if action == "media_control":
        med_act = str(payload.get("mediaAction") or target or "play_pause").strip().lower()
        if med_act in ("next", "следующий"):
            _send_windows_vk(0xB0, presses=1)
            return {"ok": True, "message": "Включаю следующий трек."}
        if med_act in ("prev", "previous", "предыдущий"):
            _send_windows_vk(0xB1, presses=1)
            return {"ok": True, "message": "Включаю предыдущий трек."}
        _send_windows_vk(0xB3, presses=1)
        return {"ok": True, "message": "Переключаю воспроизведение."}
    if action == "screenshot":
        try:
            from PIL import ImageGrab
            shots_dir = (HOME / "Desktop" / "JARVIS-Screenshots").resolve()
            shots_dir.mkdir(parents=True, exist_ok=True)
            fname = f"jarvis_{datetime.datetime.now().strftime('%Y-%m-%d_%H-%M-%S')}.png"
            out_path = shots_dir / fname
            img = ImageGrab.grab()
            img.save(out_path)
            return {"ok": True, "message": f"Скриншот сохранён на рабочем столе в папке JARVIS-Screenshots.", "path": str(out_path)}
        except Exception as exc:
            return {"ok": False, "message": f"Не удалось сделать скриншот: {exc}"}
    if action == "system_info":
        h = collect_health(load_or_create_config())
        parts = []
        if h["cpuPercent"] is not None:
            parts.append(f"процессор загружен на {h['cpuPercent']} процентов")
        if h["ramPercent"] is not None:
            parts.append(f"память занята на {h['ramPercent']} процентов")
        msg = "Состояние системы: " + (", ".join(parts) if parts else str(h["platform"])) + "."
        return {"ok": True, "message": msg, "info": h}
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
            return {"ok": True, "message": "Все окна свёрнуты."}
        if win_act == "restore":
            subprocess.run(
                ["powershell", "-NoProfile", "-Command", "(New-Object -ComObject Shell.Application).UndoMinimizeAll()"],
                shell=False,
                check=False,
            )
            return {"ok": True, "message": "Окна восстановлены."}
        if win_act == "maximize":
            _send_hotkey_native("win", "up")
            return {"ok": True, "message": "Развернул окно."}
        if win_act in ("back", "previous", "prev"):
            _send_hotkey_native("alt", "tab")
            return {"ok": True, "message": "Переключил на предыдущее окно."}
        if win_act == "focus":
            focus_target = target or query or ""
            res = focus_window(focus_target, allow_browser_fallback=True)
            if res.get("ok"):
                return res
            low_t = focus_target.lower()
            if low_t in ("telegram", "телеграм", "телеграмм", "телегу", "тг"):
                return _launch_telegram_reliable()
            if low_t in ALLOWED_APPS:
                return launch_app(low_t)
            return res
        return {"ok": True, "message": f"Готово: команда окна «{win_act}»."}
    if action == "click_screen":
        if pyautogui is None:
            return {"ok": False, "message": "Пакет pyautogui не установлен."}
        try:
            nx = float(payload.get("x"))
            ny = float(payload.get("y"))
        except (TypeError, ValueError):
            raise ValueError("Не указаны координаты x и y (0–1000) для клика.")
        screen_w, screen_h = pyautogui.size()
        nx = max(0.0, min(1000.0, nx))
        ny = max(0.0, min(1000.0, ny))
        px = max(2, min(int(screen_w) - 2, int(round((nx / 1000.0) * screen_w))))
        py = max(2, min(int(screen_h) - 2, int(round((ny / 1000.0) * screen_h))))
        btn = str(payload.get("button") or "left").strip().lower()
        if btn not in ("left", "right"):
            btn = "left"
        double_click = bool(payload.get("doubleClick", False))
        pyautogui.moveTo(px, py, duration=0.08)
        if double_click:
            pyautogui.doubleClick(px, py, button=btn)
            return {"ok": True, "message": "Дважды нажал на элемент.", "x": px, "y": py}
        pyautogui.click(px, py, button=btn)
        return {"ok": True, "message": "Нажал на элемент.", "x": px, "y": py}
    if action == "scroll_screen":
        if pyautogui is None:
            return {"ok": False, "message": "Пакет pyautogui не установлен."}
        if payload.get("x") is not None and payload.get("y") is not None:
            try:
                screen_w, screen_h = pyautogui.size()
                nx = max(0.0, min(1000.0, float(payload.get("x"))))
                ny = max(0.0, min(1000.0, float(payload.get("y"))))
                px = max(2, min(int(screen_w) - 2, int(round((nx / 1000.0) * screen_w))))
                py = max(2, min(int(screen_h) - 2, int(round((ny / 1000.0) * screen_h))))
                pyautogui.moveTo(px, py, duration=0.05)
            except (TypeError, ValueError):
                pass
        direction = str(payload.get("direction") or "down").strip().lower()
        try:
            amount = max(1, min(15, int(payload.get("amount") or 4)))
        except (TypeError, ValueError):
            amount = 4
        delta = amount * 120 if direction == "up" else -amount * 120
        pyautogui.scroll(delta)
        return {"ok": True, "message": "Прокрутил вверх." if direction == "up" else "Прокрутил вниз."}
    if action == "press_hotkey":
        hk = str(payload.get("hotkey") or target or "").strip().lower().replace(" ", "")
        keys = ALLOWED_HOTKEYS.get(hk)
        if not keys:
            raise ValueError(f"Сочетание клавиш «{hk}» не разрешено.")
        _send_hotkey_native(*keys)
        return {"ok": True, "message": f"Выполнил {hk}."}
    if action == "telegram_send":
        contact = str(payload.get("contact") or target or "").strip()
        msg_text = str(payload.get("text") or content or "").strip()
        send_now = bool(payload.get("sendNow", False))
        if not contact:
            raise ValueError("Не указан контакт для Telegram.")

        direct_username = contact.startswith("@") and bool(re.fullmatch(r"@[A-Za-z0-9_]{4,32}", contact))
        focused = focus_window("telegram", allow_browser_fallback=False)
        if direct_username:
            _launch_telegram_reliable(username=contact)
            time.sleep(0.9 if focused.get("ok") else 2.2)
            focus_window("telegram", allow_browser_fallback=False)
            if msg_text:
                time.sleep(0.25)
                _paste_text_utf8(msg_text)
                if send_now:
                    time.sleep(0.12)
                    _send_hotkey_native("enter")
                    return {"ok": True, "message": f"Отправил сообщение для {contact} в Telegram."}
                return {"ok": True, "message": f"Открыл чат {contact} и ввёл текст."}
            return {"ok": True, "message": f"Открыл чат {contact} в Telegram."}

        if not focused.get("ok"):
            launched = _launch_telegram_reliable()
            if not launched.get("ok"):
                return {"ok": False, "message": launched.get("message") or "Telegram не найден на компьютере."}
            ready = False
            for _ in range(16):
                time.sleep(0.5)
                if focus_window("telegram", allow_browser_fallback=False).get("ok"):
                    ready = True
                    break
            if not ready:
                return {"ok": False, "message": "Telegram запускается слишком долго. Повтори команду через пару секунд."}

        time.sleep(0.20)
        _send_hotkey_native("ctrl", "f")
        time.sleep(0.18)
        _send_hotkey_native("ctrl", "a")
        _send_hotkey_native("backspace")
        _paste_text_utf8(contact)
        time.sleep(0.65)
        _send_hotkey_native("down")
        time.sleep(0.12)
        _send_hotkey_native("enter")
        time.sleep(0.28)

        if msg_text:
            _paste_text_utf8(msg_text)
            if send_now:
                time.sleep(0.12)
                _send_hotkey_native("enter")
                return {"ok": True, "message": f"Отправил сообщение контакту {contact} в Telegram."}
            return {"ok": True, "message": f"Открыл чат с {contact} и ввёл текст."}
        return {"ok": True, "message": f"Открыл чат с {contact} в Telegram."}

    raise ValueError(f"Неизвестное действие Windows: {action}")


def collect_health(cfg: dict[str, Any]) -> dict[str, Any]:
    cpu = psutil.cpu_percent(interval=0.1) if psutil else None
    mem = psutil.virtual_memory() if psutil else None
    try:
        from PIL import ImageGrab as _IG  # noqa: F401
        pillow_ok = True
    except Exception:
        pillow_ok = False
    return {
        "connected": True,
        "version": VERSION,
        "platform": f"{platform.system()} {platform.release()}",
        "hostname": platform.node(),
        "cpuPercent": cpu,
        "ramPercent": round(mem.percent, 1) if mem else None,
        "ramUsedGb": round(mem.used / (1024 ** 3), 2) if mem else None,
        "ramTotalGb": round(mem.total / (1024 ** 3), 2) if mem else None,
        "trayActive": True,
        "startupEnabled": bool(cfg.get("startupEnabled", False)),
        "hotkey": str(cfg.get("hotkey", "ctrl+alt+j")),
        "webUrl": str(cfg.get("webUrl") or DEFAULT_WEB_URL),
        "aiConfigured": bool(get_gemini_api_key(cfg)),
        "pyautoguiReady": pyautogui is not None,
        "pillowReady": pillow_ok,
        "telegramFound": bool(_find_telegram_exe()),
    }


def _strip_wake_word(text: str) -> str:
    t = text.strip()
    t = re.sub(r"^(?:эй\s+)?(?:джарвис|jarvis|джарвиз|джервис)[,.:!\s]+", "", t, flags=re.IGNORECASE)
    return t.strip()


def _detect_folder_root(lower: str) -> str:
    if any(w in lower for w in ("документ", "documents")):
        return "Documents"
    if any(w in lower for w in ("загрузк", "downloads")):
        return "Downloads"
    return "Desktop"


def _sanitize_fs_name(name: str) -> str:
    cleaned = name.strip().strip("«»\"'.,!?;:")
    cleaned = re.sub(r'[<>:"/\\|?*]', "_", cleaned).strip()
    return cleaned[:80]


def ask_gemini_local(api_key: str, user_text: str, history: list[dict[str, str]]) -> str | None:
    """Опциональный прямой запрос к Gemini API с самого Windows (без сайта)."""
    if not api_key:
        return None
    contents: list[dict[str, Any]] = []
    for item in history[-6:]:
        role = "model" if item.get("role") == "assistant" else "user"
        txt = str(item.get("text") or "").strip()
        if txt:
            contents.append({"role": role, "parts": [{"text": txt}]})
    contents.append({"role": "user", "parts": [{"text": user_text}]})

    body = {
        "system_instruction": {
            "parts": [
                {
                    "text": (
                        "Ты — JARVIS, личный профессиональный голосовой ассистент пользователя на Windows. "
                        "Отвечай ТОЛЬКО по-русски, спокойно, чётко, без шуток и без сленга, на «ты», 1–2 предложения."
                    )
                }
            ]
        },
        "contents": contents,
        "generationConfig": {"temperature": 0.6, "maxOutputTokens": 300},
    }
    url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        candidates = data.get("candidates") or []
        parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
        reply = "".join(str(p.get("text") or "") for p in parts).strip()
        return reply or None
    except urllib.error.HTTPError as exc:
        if exc.code == 429:
            return "Превышен лимит запросов к ИИ. Подождите несколько секунд и повторите."
        return None
    except Exception:
        return None


def handle_voice_command(raw_text: str, cfg: dict[str, Any], history: list[dict[str, str]]) -> dict[str, Any]:
    original = (raw_text or "").strip()
    if not original:
        return {"ok": False, "reply": "Я вас не расслышал. Повторите, пожалуйста.", "source": "local"}

    text = _strip_wake_word(original)
    lower = text.lower()

    # 1. Приветствия и базовый диалог
    if not text or re.fullmatch(r"(привет|здравствуй|здравствуйте|хай|добрый день|доброе утро|добрый вечер|на связи|ты тут|слушаешь)[!.?]*", lower):
        return {"ok": True, "reply": "На связи. Какая задача?", "source": "local"}

    if re.search(r"(кто ты|как тебя зовут|что ты умеешь)", lower):
        return {
            "ok": True,
            "reply": (
                "Я Джарвис — твой голосовой ассистент на Windows. "
                "Переключаю окна и вкладки, кликаю по элементам на экране, отправляю сообщения в Telegram, "
                "открываю программы и работаю с файлами."
            ),
            "source": "local",
        }

    if re.search(r"(спасибо|благодарю|молодец|отлично|красавчик)", lower):
        return {"ok": True, "reply": "Принято. Обращайся.", "source": "local"}

    # 2. Время и дата
    if re.search(r"(который час|сколько времени|текущее время|время сейчас)", lower):
        now = datetime.datetime.now()
        return {"ok": True, "reply": f"Сейчас {now.strftime('%H:%M')}.", "source": "local"}

    if re.search(r"(какое сегодня число|какая дата|сегодняшняя дата|день недели)", lower):
        now = datetime.datetime.now()
        days = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"]
        months = [
            "января", "февраля", "марта", "апреля", "мая", "июня",
            "июля", "августа", "сентября", "октября", "ноября", "декабря",
        ]
        return {
            "ok": True,
            "reply": f"Сегодня {days[now.weekday()]}, {now.day} {months[now.month - 1]} {now.year} года.",
            "source": "local",
        }

    # 3. YouTube с поиском или без
    yt_search = re.search(r"(?:youtube|ютуб|ютюб).*?(?:найди|поиск|видео|включи)\s+(.+)$", text, flags=re.IGNORECASE)
    if yt_search:
        q = yt_search.group(1).strip()
        url = "https://www.youtube.com/results?search_query=" + urllib.parse.quote_plus(q)
        open_safe_url(url, prefer_chrome=True)
        return {"ok": True, "reply": f"Открываю YouTube и ищу «{q}».", "source": "windows", "action": "open_url"}

    if re.search(r"\b(открой|запусти|включи)\s+(?:youtube|ютуб|ютюб)\b", lower):
        open_safe_url("https://www.youtube.com", prefer_chrome=True)
        return {"ok": True, "reply": "Открываю YouTube.", "source": "windows", "action": "open_url"}

    # 4. Безопасный калькулятор
    calc_match = re.search(r"(?:посчитай|вычисли|сколько будет)\s+(.+)$", lower)
    math_candidate = calc_match.group(1) if calc_match else lower
    if calc_match or re.fullmatch(r"[\d\s+\-*/().,×÷]+", lower):
        val = safe_math_eval(math_candidate)
        if val is not None:
            formatted = format_number_ru(val)
            return {"ok": True, "reply": f"Результат: {formatted}.", "source": "local"}

    # 5. Закрытие приложений (всегда с подтверждением!)
    close_match = re.search(r"(?:закрой|заверши|выключи)\s+(.+)$", lower)
    if close_match:
        cand = close_match.group(1).strip().rstrip(".,!?")
        for app_key in sorted(PROCESS_KILL_MAP.keys(), key=len, reverse=True):
            if app_key in cand:
                res = execute_action({"action": "close_app", "target": app_key}, confirmed=False)
                return {
                    "ok": True,
                    "reply": res["message"],
                    "needsConfirmation": True,
                    "pendingCommand": res.get("pendingCommand"),
                    "source": "windows",
                }

    # 6. Создание папки
    folder_match = re.search(
        r"создай\s+папк[уи]\s+(?:(?:на\s+рабочем\s+столе|в\s+документах|в\s+загрузках)\s+)?(?:с\s+названием\s+|под\s+названием\s+|назови\s+)?(.+)$",
        text,
        flags=re.IGNORECASE,
    )
    if folder_match:
        root_name = _detect_folder_root(lower)
        raw_name = folder_match.group(1)
        raw_name = re.sub(r"\s*(на\s+рабочем\s+столе|в\s+документах|в\s+загрузках)\s*$", "", raw_name, flags=re.IGNORECASE)
        folder_name = _sanitize_fs_name(raw_name)
        if folder_name:
            res = execute_action({"action": "create_folder", "path": f"{root_name}/{folder_name}"}, confirmed=True)
            where = "на рабочем столе" if root_name == "Desktop" else ("в документах" if root_name == "Documents" else "в загрузках")
            return {"ok": res["ok"], "reply": f"Папка «{folder_name}» создана {where}.", "source": "windows", "path": res.get("path")}

    # 7. Создание текстового файла / документа
    file_match = re.search(
        r"создай\s+(?:текстовый\s+)?(?:файл|документ)\s+(?:с\s+названием\s+|под\s+названием\s+)?(.+)$",
        text,
        flags=re.IGNORECASE,
    )
    if file_match:
        root_name = _detect_folder_root(lower)
        raw_name = file_match.group(1)
        raw_name = re.sub(r"\s*(на\s+рабочем\s+столе|в\s+документах|в\s+загрузках)\s*$", "", raw_name, flags=re.IGNORECASE)
        fname = _sanitize_fs_name(raw_name)
        if fname:
            if "." not in fname:
                fname += ".txt"
            res = execute_action({"action": "create_file", "path": f"{root_name}/{fname}", "content": ""}, confirmed=True)
            return {"ok": res["ok"], "reply": f"Файл «{fname}» создан.", "source": "windows", "path": res.get("path")}

    # 8. Поиск файлов на ПК
    find_file_match = re.search(r"найди\s+файл\s+(.+)$", text, flags=re.IGNORECASE)
    if find_file_match:
        q = _sanitize_fs_name(find_file_match.group(1))
        if q:
            res = execute_action({"action": "search_files", "query": q}, confirmed=True)
            matches = res.get("matches") or []
            if matches:
                first_names = ", ".join(Path(m).name for m in matches[:3])
                return {
                    "ok": True,
                    "reply": f"Найдено {len(matches)}: {first_names}.",
                    "matches": matches,
                    "source": "windows",
                }
            return {"ok": True, "reply": f"Файл «{q}» не найден.", "source": "windows"}

    # 9. Поиск в Google
    search_match = re.search(r"(?:найди\s+в\s+интернете|найди\s+в\s+гугл[е]?|погугли|поищи|найди\s+информацию\s+о|найди)\s+(.+)$", text, flags=re.IGNORECASE)
    if search_match:
        q = search_match.group(1).strip().rstrip(".,!?")
        if q:
            chrome_search(q)
            return {"ok": True, "reply": f"Открываю поиск Google по запросу «{q}».", "source": "windows", "action": "chrome_search"}

    # 10. Свернуть окна
    if re.search(r"(сверни\s+.*окн|покажи\s+рабочий\s+стол|свернуть\s+всё|свернуть\s+все)", lower):
        res = execute_action({"action": "manage_window", "windowAction": "minimize"}, confirmed=True)
        return {"ok": res["ok"], "reply": res["message"], "source": "windows"}

    # 11. Состояние ПК
    if re.search(r"(состояние\s+компьютера|нагрузка|процессор|сколько\s+памяти|оперативк|статус\s+системы)", lower):
        h = collect_health(cfg)
        parts = [f"Система {h['platform']}"]
        if h["cpuPercent"] is not None:
            parts.append(f"процессор {h['cpuPercent']}%")
        if h["ramPercent"] is not None:
            parts.append(f"память {h['ramPercent']}% ({h['ramUsedGb']} из {h['ramTotalGb']} ГБ)")
        return {"ok": True, "reply": ", ".join(parts) + ".", "source": "windows", "info": h}

    # 12. Запуск приложений из белого списка
    open_match = re.search(r"(?:открой|запусти|включи|открыть)\s+(.+)$", lower)
    if open_match:
        target_phrase = open_match.group(1).strip().rstrip(".,!?")
        if target_phrase in ("гугл", "google"):
            open_safe_url("https://www.google.com", prefer_chrome=True)
            return {"ok": True, "reply": "Открываю Google.", "source": "windows"}
        if target_phrase in ("гитхаб", "github"):
            open_safe_url("https://github.com", prefer_chrome=True)
            return {"ok": True, "reply": "Открываю GitHub.", "source": "windows"}
        for app_key in sorted(ALLOWED_APPS.keys(), key=len, reverse=True):
            if app_key in target_phrase:
                try:
                    res = launch_app(app_key)
                    return {"ok": res["ok"], "reply": res["message"], "source": "windows"}
                except Exception as exc:
                    return {"ok": False, "reply": str(exc), "source": "windows"}

    # 13. Опциональный прямой ИИ-ответ (если настроен GEMINI_API_KEY в Windows / config.json)
    api_key = get_gemini_api_key(cfg)
    if api_key:
        ai_reply = ask_gemini_local(api_key, text, history)
        if ai_reply:
            return {"ok": True, "reply": ai_reply, "source": "ai"}

    return {
        "ok": True,
        "reply": (
            "Эта команда требует ИИ-модуля. Локальные команды Windows уже работают: "
            "попробуйте «открой Chrome», «создай папку Projects», «открой YouTube и найди музыку» "
            "или «сколько будет 125 умножить на 48». "
            "Для свободного общения добавьте свой ключ geminiApiKey в файл config.json."
        ),
        "source": "local",
    }


def render_local_panel(cfg: dict[str, Any]) -> bytes:
    token_json = json.dumps(str(cfg.get("token") or ""))
    hotkey_json = json.dumps(str(cfg.get("hotkey") or "ctrl+alt+j"))
    config_path_json = json.dumps(str(CONFIG_PATH))
    version_json = json.dumps(VERSION)
    ai_ready_json = json.dumps(bool(get_gemini_api_key(cfg)))

    html = f"""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>JARVIS Assistant — Windows</title>
  <style>
    * {{ box-sizing: border-box; }}
    :root {{
      --bg: #07090d;
      --surface: rgba(13, 17, 23, 0.94);
      --border: rgba(51, 65, 85, 0.7);
      --cyan: #38bdf8;
      --text: #f1f5f9;
      --muted: #94a3b8;
    }}
    body {{
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at 50% 8%, #0d243b 0%, var(--bg) 52%);
      color: var(--text);
      display: flex;
      flex-direction: column;
    }}
    header {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 14px 22px;
      border-bottom: 1px solid rgba(51, 65, 85, 0.45);
      background: rgba(7, 9, 13, 0.75);
    }}
    .brand {{ display: flex; align-items: center; gap: 10px; }}
    .dot {{ width: 9px; height: 9px; border-radius: 50%; background: var(--cyan); box-shadow: 0 0 12px var(--cyan); }}
    .brand h1 {{ font-size: 16px; margin: 0; letter-spacing: 0.04em; }}
    .brand span {{ font-size: 12px; color: var(--muted); }}
    .header-actions {{ display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }}
    main {{
      flex: 1;
      display: grid;
      grid-template-columns: 1fr 300px;
      gap: 0;
      min-height: 0;
    }}
    @media (max-width: 860px) {{
      main {{ grid-template-columns: 1fr; }}
      aside {{ border-left: none; border-top: 1px solid rgba(51, 65, 85, 0.45); }}
    }}
    .center {{
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 24px 22px 20px;
      gap: 18px;
      min-height: 0;
    }}
    .orb-wrap {{
      position: relative;
      width: 176px;
      height: 176px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      user-select: none;
    }}
    .orb-ring {{
      position: absolute;
      inset: 0;
      border-radius: 50%;
      border: 1.5px solid rgba(56, 189, 248, 0.35);
      transition: transform 0.25s, border-color 0.25s, box-shadow 0.25s;
    }}
    .orb-core {{
      width: 124px;
      height: 124px;
      border-radius: 50%;
      background: radial-gradient(circle at 38% 32%, #7dd3fc 0%, #0284c7 48%, #07192b 100%);
      box-shadow: 0 0 42px rgba(56, 189, 248, 0.42), inset 0 0 24px rgba(186, 230, 253, 0.35);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.14em;
      color: #f8fafc;
      transition: transform 0.2s, box-shadow 0.2s;
    }}
    .orb-wrap.listening .orb-ring {{
      border-color: #38bdf8;
      box-shadow: 0 0 38px rgba(56, 189, 248, 0.55);
      animation: pulse 1.2s ease-in-out infinite;
    }}
    .orb-wrap.speaking .orb-ring {{
      border-color: #7dd3fc;
      box-shadow: 0 0 44px rgba(125, 211, 252, 0.65);
      animation: pulse 0.75s ease-in-out infinite;
    }}
    .orb-wrap.thinking .orb-core {{ opacity: 0.85; }}
    @keyframes pulse {{
      0%, 100% {{ transform: scale(1); }}
      50% {{ transform: scale(1.09); }}
    }}
    .state-label {{ font-size: 13px; color: #bae6fd; font-weight: 600; min-height: 18px; text-align: center; }}
    .hint {{ font-size: 12px; color: var(--muted); text-align: center; max-width: 520px; }}
    .mic-row {{ display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; }}
    button {{
      cursor: pointer;
      border: 1px solid #334155;
      background: #111827;
      color: #e2e8f0;
      border-radius: 10px;
      padding: 8px 13px;
      font-size: 12px;
      font-weight: 600;
      transition: background 0.15s, border-color 0.15s;
    }}
    button:hover {{ background: #1e293b; border-color: #475569; }}
    button.primary {{
      background: #38bdf8;
      border-color: #38bdf8;
      color: #07090d;
      padding: 9px 18px;
      font-size: 13px;
    }}
    button.primary:hover {{ background: #7dd3fc; }}
    button.active {{ border-color: #38bdf8; color: #38bdf8; }}
    button.danger {{ border-color: rgba(248, 113, 113, 0.45); color: #fca5a5; }}
    .chat {{
      width: 100%;
      max-width: 720px;
      flex: 1;
      min-height: 170px;
      max-height: 320px;
      overflow-y: auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }}
    .msg {{
      padding: 9px 12px;
      border-radius: 10px;
      font-size: 13px;
      line-height: 1.45;
      max-width: 88%;
      word-break: break-word;
    }}
    .msg.user {{ align-self: flex-end; background: rgba(56, 189, 248, 0.14); border: 1px solid rgba(56, 189, 248, 0.3); color: #e0f2fe; }}
    .msg.assistant {{ align-self: flex-start; background: #0d131c; border: 1px solid rgba(51, 65, 85, 0.6); color: #e2e8f0; }}
    .msg .matches {{ margin-top: 6px; font-size: 11px; color: #94a3b8; font-family: ui-monospace, Consolas, monospace; }}
    .confirm-bar {{ display: flex; gap: 8px; margin-top: 8px; }}
    .input-row {{
      width: 100%;
      max-width: 720px;
      display: flex;
      gap: 8px;
    }}
    input, select {{
      background: #070b10;
      color: #f1f5f9;
      border: 1px solid #334155;
      border-radius: 10px;
      padding: 9px 12px;
      font-size: 13px;
      outline: none;
    }}
    input:focus, select:focus {{ border-color: #38bdf8; }}
    .input-row input {{ flex: 1; }}
    aside {{
      border-left: 1px solid rgba(51, 65, 85, 0.45);
      background: rgba(10, 14, 20, 0.85);
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      overflow-y: auto;
    }}
    .panel {{
      border: 1px solid rgba(51, 65, 85, 0.55);
      border-radius: 12px;
      padding: 12px;
      background: rgba(13, 17, 23, 0.85);
    }}
    .panel h3 {{ font-size: 12px; margin: 0 0 10px; color: #cbd5e1; text-transform: uppercase; letter-spacing: 0.05em; }}
    .kv {{ display: grid; grid-template-columns: 1fr 1fr; gap: 6px; font-size: 12px; }}
    .kv span {{ display: block; font-size: 10px; color: #64748b; }}
    .quick-grid {{ display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }}
    .voice-ctrl {{ display: flex; flex-direction: column; gap: 8px; font-size: 12px; color: #94a3b8; }}
    .voice-ctrl select {{ width: 100%; font-size: 12px; padding: 6px 8px; }}
    .path {{ font-size: 10px; color: #64748b; word-break: break-all; font-family: ui-monospace, Consolas, monospace; margin-top: 6px; }}
    input[type="range"] {{ padding: 0; accent-color: #38bdf8; width: 100%; }}
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <div class="dot"></div>
      <div>
        <h1>JARVIS Assistant</h1>
        <span id="headerMeta">Локальный голосовой ассистент Windows</span>
      </div>
    </div>
    <div class="header-actions">
      <button id="muteBtn" type="button">Звук: Вкл</button>
      <button id="stopSpeakBtn" type="button">Стоп голос</button>
      <button class="danger" id="shutdownBtn" type="button">Выход</button>
    </div>
  </header>

  <main>
    <section class="center">
      <div class="orb-wrap" id="orb" title="Нажмите, чтобы говорить (или Пробел)">
        <div class="orb-ring"></div>
        <div class="orb-core" id="orbText">JARVIS</div>
      </div>

      <div class="state-label" id="stateLabel">Готов к команде</div>

      <div class="mic-row">
        <button class="primary" id="micBtn" type="button">Говорить (микрофон)</button>
        <button id="testVoiceBtn" type="button">Проверить голос</button>
      </div>

      <div class="hint">
        Работает прямо в Windows без сайта. Скажите: «открой Chrome», «открой YouTube и найди музыку», «создай папку Projects на рабочем столе», «сколько будет 125 умножить на 48» или «найди файл отчёт».
      </div>

      <div class="chat" id="chat"></div>

      <form class="input-row" id="cmdForm">
        <input id="cmdInput" type="text" placeholder="Или напишите команду по-русски и нажмите Enter…" autocomplete="off" />
        <button class="primary" type="submit">Выполнить</button>
      </form>
    </section>

    <aside>
      <div class="panel">
        <h3>Голос и озвучка</h3>
        <div class="voice-ctrl">
          <label for="voiceSelect">Мужской русский голос</label>
          <select id="voiceSelect"></select>
          <label for="volRange">Громкость: <span id="volVal">100%</span></label>
          <input id="volRange" type="range" min="0" max="1" step="0.05" value="1" />
        </div>
      </div>

      <div class="panel">
        <h3>Компьютер</h3>
        <div class="kv">
          <div><span>Система</span><strong id="sysPlatform">—</strong></div>
          <div><span>ПК</span><strong id="sysHost">—</strong></div>
          <div><span>CPU</span><strong id="sysCpu">—</strong></div>
          <div><span>ОЗУ</span><strong id="sysRam">—</strong></div>
        </div>
        <div style="margin-top: 8px; display: flex; gap: 6px;">
          <button id="refreshBtn" type="button" style="flex: 1;">Обновить</button>
        </div>
      </div>

      <div class="panel">
        <h3>Быстрые действия</h3>
        <div class="quick-grid">
          <button type="button" data-quick="открой chrome">Chrome</button>
          <button type="button" data-quick="открой калькулятор">Калькулятор</button>
          <button type="button" data-quick="открой блокнот">Блокнот</button>
          <button type="button" data-quick="открой vs code">VS Code</button>
          <button type="button" data-quick="открой проводник">Проводник</button>
          <button type="button" data-quick="создай папку Projects на рабочем столе">Папка Projects</button>
          <button type="button" data-quick="сверни все окна">Свернуть окна</button>
          <button type="button" data-quick="состояние компьютера">Статус ПК</button>
        </div>
      </div>

      <div class="panel">
        <h3>Режим ИИ</h3>
        <div style="font-size: 11px; color: #94a3b8; line-height: 1.45;" id="aiStatusText"></div>
        <div class="path" id="configPath"></div>
      </div>
    </aside>
  </main>

  <script>
    const TOKEN = {token_json};
    const HOTKEY = {hotkey_json};
    const CFG_PATH = {config_path_json};
    const VER = {version_json};
    const AI_READY = {ai_ready_json};

    const chatEl = document.getElementById('chat');
    const orbEl = document.getElementById('orb');
    const orbTextEl = document.getElementById('orbText');
    const stateEl = document.getElementById('stateLabel');
    const micBtn = document.getElementById('micBtn');
    const muteBtn = document.getElementById('muteBtn');
    const voiceSelect = document.getElementById('voiceSelect');
    const volRange = document.getElementById('volRange');
    const volVal = document.getElementById('volVal');
    const cmdInput = document.getElementById('cmdInput');

    document.getElementById('headerMeta').textContent = 'Windows v' + VER + ' · Горячая клавиша: ' + HOTKEY;
    document.getElementById('configPath').textContent = CFG_PATH;
    document.getElementById('aiStatusText').textContent = AI_READY
      ? 'Прямой ИИ-модуль активен (ключ найден в системе/config.json).'
      : 'Локальные команды Windows работают без ключей и без интернета. Для свободных ответов ИИ добавьте "geminiApiKey" в config.json.';

    let muted = false;
    let volume = 1;
    let listening = false;
    let busy = false;
    let history = [];
    let recognition = null;
    let selectedVoiceURI = '';

    function setState(mode, label) {{
      orbEl.className = 'orb-wrap' + (mode ? ' ' + mode : '');
      stateEl.textContent = label;
      if (mode === 'listening') {{
        orbTextEl.textContent = 'СЛУШАЮ';
        micBtn.textContent = 'Остановить микрофон';
        micBtn.className = 'primary active';
      }} else if (mode === 'speaking') {{
        orbTextEl.textContent = 'ГОВОРЮ';
        micBtn.textContent = 'Говорить (микрофон)';
        micBtn.className = 'primary';
      }} else if (mode === 'thinking') {{
        orbTextEl.textContent = 'ДУМАЮ';
      }} else {{
        orbTextEl.textContent = 'JARVIS';
        micBtn.textContent = 'Говорить (микрофон)';
        micBtn.className = 'primary';
      }}
    }}

    function loadVoices() {{
      if (!('speechSynthesis' in window)) return;
      const voices = window.speechSynthesis.getVoices();
      const ru = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith('ru'));
      const list = ru.length ? ru : voices;
      voiceSelect.textContent = '';
      list.forEach((v) => {{
        const opt = document.createElement('option');
        opt.value = v.voiceURI;
        opt.textContent = v.name + ' (' + v.lang + ')';
        voiceSelect.appendChild(opt);
      }});
      const malePref = list.find((v) => /pavel|dmitr|maxim|yuri|male|антон|павел|дмитрий|иван/i.test(v.name));
      if (malePref) {{
        selectedVoiceURI = malePref.voiceURI;
        voiceSelect.value = malePref.voiceURI;
      }} else if (list[0]) {{
        selectedVoiceURI = list[0].voiceURI;
        voiceSelect.value = list[0].voiceURI;
      }}
    }}

    if ('speechSynthesis' in window) {{
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }}

    voiceSelect.addEventListener('change', () => {{
      selectedVoiceURI = voiceSelect.value;
    }});

    volRange.addEventListener('input', () => {{
      volume = Number(volRange.value);
      volVal.textContent = Math.round(volume * 100) + '%';
    }});

    muteBtn.addEventListener('click', () => {{
      muted = !muted;
      muteBtn.textContent = muted ? 'Звук: Выкл' : 'Звук: Вкл';
      if (muted && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    }});

    function stopSpeaking() {{
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
      if (!listening && !busy) setState('', 'Готов к команде');
    }}

    document.getElementById('stopSpeakBtn').addEventListener('click', stopSpeaking);

    function speak(text) {{
      if (muted || !text || !('speechSynthesis' in window)) {{
        if (!listening && !busy) setState('', 'Готов к команде');
        return;
      }}
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'ru-RU';
      utter.rate = 1.03;
      utter.pitch = 0.94;
      utter.volume = volume;
      const voices = window.speechSynthesis.getVoices();
      const match = voices.find((v) => v.voiceURI === selectedVoiceURI);
      if (match) utter.voice = match;
      utter.onstart = () => setState('speaking', 'Говорю…');
      utter.onend = () => {{ if (!listening && !busy) setState('', 'Готов к команде'); }};
      utter.onerror = () => {{ if (!listening && !busy) setState('', 'Готов к команде'); }};
      window.speechSynthesis.speak(utter);
    }}

    function addMsg(role, text, extra) {{
      const div = document.createElement('div');
      div.className = 'msg ' + role;
      div.textContent = text;

      if (extra && Array.isArray(extra.matches) && extra.matches.length) {{
        const list = document.createElement('div');
        list.className = 'matches';
        extra.matches.slice(0, 8).forEach((m) => {{
          const line = document.createElement('div');
          line.textContent = '• ' + m;
          list.appendChild(line);
        }});
        div.appendChild(list);
      }}

      if (extra && extra.needsConfirmation && extra.pendingCommand) {{
        const bar = document.createElement('div');
        bar.className = 'confirm-bar';
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'danger';
        okBtn.textContent = 'Подтвердить';
        okBtn.addEventListener('click', async () => {{
          bar.remove();
          const res = await api('/action', {{
            method: 'POST',
            body: JSON.stringify({{ command: extra.pendingCommand, confirmed: true }})
          }});
          addMsg('assistant', res.message || 'Выполнено.');
          speak(res.message || 'Выполнено.');
        }});
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.textContent = 'Отмена';
        cancelBtn.addEventListener('click', () => {{
          bar.remove();
          addMsg('assistant', 'Действие отменено.');
        }});
        bar.appendChild(okBtn);
        bar.appendChild(cancelBtn);
        div.appendChild(bar);
      }}

      chatEl.appendChild(div);
      chatEl.scrollTop = chatEl.scrollHeight;
    }}

    async function api(path, opts) {{
      const res = await fetch(path, Object.assign({{
        headers: {{
          'Authorization': 'Bearer ' + TOKEN,
          'Content-Type': 'application/json'
        }}
      }}, opts || {{}}));
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || data.message || ('HTTP ' + res.status));
      return data;
    }}

    async function refreshHealth() {{
      try {{
        const h = await api('/health', {{ method: 'GET' }});
        document.getElementById('sysPlatform').textContent = h.platform || 'Windows';
        document.getElementById('sysHost').textContent = h.hostname || '—';
        document.getElementById('sysCpu').textContent = (h.cpuPercent ?? '—') + '%';
        document.getElementById('sysRam').textContent = h.ramPercent != null
          ? h.ramPercent + '% (' + h.ramUsedGb + '/' + h.ramTotalGb + ' ГБ)'
          : '—';
      }} catch {{
        setState('', 'Нет связи с локальным мостом');
      }}
    }}

    async function runCommand(text) {{
      const cmd = (text || '').trim();
      if (!cmd || busy) return;
      stopSpeaking();
      busy = true;
      setState('thinking', 'Выполняю…');
      addMsg('user', cmd);
      history.push({{ role: 'user', text: cmd }});
      try {{
        const res = await api('/command', {{
          method: 'POST',
          body: JSON.stringify({{ text: cmd, history: history.slice(-6) }})
        }});
        const reply = res.reply || res.message || 'Готово.';
        addMsg('assistant', reply, res);
        history.push({{ role: 'assistant', text: reply }});
        busy = false;
        speak(reply);
      }} catch (err) {{
        busy = false;
        const msg = 'Ошибка: ' + err.message;
        addMsg('assistant', msg);
        setState('', 'Готов к команде');
      }}
    }}

    function toggleMic() {{
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {{
        addMsg('assistant', 'Распознавание речи не поддерживается этим браузером. Используйте Chrome или Edge.');
        return;
      }}
      if (listening && recognition) {{
        recognition.stop();
        return;
      }}
      stopSpeaking();
      recognition = new SR();
      recognition.lang = 'ru-RU';
      recognition.interimResults = true;
      recognition.continuous = false;
      let finalTranscript = '';

      recognition.onstart = () => {{
        listening = true;
        setState('listening', 'Слушаю… говорите по-русски');
      }};

      recognition.onresult = (event) => {{
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {{
          const t = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalTranscript += t;
          else interim += t;
        }}
        if (interim) setState('listening', '«' + interim.trim() + '»');
      }};

      recognition.onerror = (event) => {{
        listening = false;
        if (event.error === 'not-allowed') {{
          addMsg('assistant', 'Разрешите доступ к микрофону для окна JARVIS (значок замка/микрофона вверху).');
        }} else if (event.error !== 'no-speech' && event.error !== 'aborted') {{
          addMsg('assistant', 'Ошибка микрофона: ' + event.error);
        }}
        setState('', 'Готов к команде');
      }};

      recognition.onend = () => {{
        listening = false;
        const heard = finalTranscript.trim();
        if (heard) runCommand(heard);
        else if (!busy) setState('', 'Готов к команде');
      }};

      try {{
        recognition.start();
      }} catch {{
        listening = false;
        setState('', 'Готов к команде');
      }}
    }}

    orbEl.addEventListener('click', toggleMic);
    micBtn.addEventListener('click', toggleMic);

    document.getElementById('testVoiceBtn').addEventListener('click', () => {{
      speak('Джарвис на связи. Голосовой модуль и управление Windows работают штатно.');
    }});

    document.getElementById('cmdForm').addEventListener('submit', (e) => {{
      e.preventDefault();
      const val = cmdInput.value.trim();
      cmdInput.value = '';
      if (val) runCommand(val);
    }});

    document.querySelectorAll('button[data-quick]').forEach((btn) => {{
      btn.addEventListener('click', () => runCommand(btn.dataset.quick));
    }});

    document.getElementById('refreshBtn').addEventListener('click', refreshHealth);

    document.getElementById('shutdownBtn').addEventListener('click', async () => {{
      if (!confirm('Остановить JARVIS?')) return;
      try {{
        await api('/shutdown', {{ method: 'POST', body: '{{}}' }});
        window.close();
      }} catch {{
        setState('', 'Остановлен');
      }}
    }});

    document.addEventListener('keydown', (e) => {{
      if (e.code === 'Space' && document.activeElement !== cmdInput) {{
        e.preventDefault();
        toggleMic();
      }}
    }});

    addMsg('assistant', 'Джарвис запущен локально на Windows. Нажмите «Говорить» или кнопку Пробел и дайте команду на русском языке.');
    refreshHealth();
    window.setInterval(refreshHealth, 15000);
  </script>
</body>
</html>
"""
    return html.encode("utf-8")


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
            return origin in allowed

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
            clean_path = urllib.parse.urlparse(self.path).path
            if clean_path in ("/", "/index.html"):
                host_hdr = (self.headers.get("Host") or "").strip().lower()
                if host_hdr and host_hdr not in ALLOWED_HOSTS:
                    self._send_json(403, {"error": "Forbidden host header."})
                    return
                body = render_local_panel(cfg)
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("X-Frame-Options", "DENY")
                self.send_header("Cache-Control", "no-store")
                self.send_header(
                    "Content-Security-Policy",
                    "default-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:;",
                )
                self.end_headers()
                self.wfile.write(body)
                return

            if clean_path == "/health":
                if not self._check_auth():
                    self._send_json(401, {"error": "Неверный токен сопряжения JARVIS."})
                    return
                self._send_json(200, collect_health(cfg))
                return

            if clean_path == "/screen":
                if not self._check_auth():
                    self._send_json(401, {"error": "Неверный токен сопряжения JARVIS."})
                    return
                frame = capture_screen_frame()
                self._send_json(200 if frame.get("ok") else 500, frame)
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

            clean_path = urllib.parse.urlparse(self.path).path

            if clean_path == "/command":
                try:
                    result = handle_voice_command(
                        str(data.get("text") or ""),
                        cfg,
                        data.get("history") if isinstance(data.get("history"), list) else [],
                    )
                    self._send_json(200, result)
                except Exception as exc:
                    self._send_json(400, {"ok": False, "reply": str(exc)})
                return

            if clean_path == "/config":
                try:
                    new_url = validate_web_url(str(data.get("webUrl") or ""))
                    cfg["webUrl"] = new_url
                    CONFIG_PATH.write_text(json.dumps(cfg, indent=2, ensure_ascii=False), encoding="utf-8")
                    self._send_json(200, {"ok": True, "webUrl": new_url})
                except Exception as exc:
                    self._send_json(400, {"ok": False, "error": str(exc)})
                return

            if clean_path == "/shutdown":
                self._send_json(200, {"ok": True, "message": "JARVIS завершает работу."})
                if SHUTDOWN_CALLBACK:
                    threading.Thread(target=SHUTDOWN_CALLBACK, daemon=True).start()
                return

            if clean_path == "/action":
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
    print(f"JARVIS Standalone v{VERSION} запущен на http://{HOST}:{PORT}")
    print(f"Конфигурация: {CONFIG_PATH}")
    srv = start_bridge_server(config)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        srv.shutdown()

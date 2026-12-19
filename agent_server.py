"""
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
                os.environ.get("ProgramFiles", r"C:\Program Files"),
                os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"),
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
        if not new_name or "/" in new_name or "\\" in new_name or ".." in new_name:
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
        "version": "1.0.0",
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

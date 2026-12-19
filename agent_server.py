"""
JARVIS Local Windows Automation Bridge & Desktop Control Panel (127.0.0.1:47821)
Безопасный локальный мост для реального управления Windows из интерфейса JARVIS.
Требует Bearer-токен сопряжения из config.json для API-команд (/health, /action, /config, /shutdown).
На http://127.0.0.1:47821/ отдаёт встроенную панель управления JARVIS Desktop,
чтобы приложение никогда не показывало ошибку ERR_CONNECTION_REFUSED на localhost:3000.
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

VERSION = "1.0.1"
HOST = "127.0.0.1"
PORT = 47821
DEFAULT_WEB_URL = "https://ais-dev-gwxsx6eyzoi7zicjgkxmj3-792130817017.asia-northeast1.run.app"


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


def validate_web_url(raw: str) -> str:
    text = (raw or "").strip()
    if not text:
        raise ValueError("URL не указан.")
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
                if not current_url or current_url in ("http://localhost:3000", "http://127.0.0.1:3000"):
                    cfg["webUrl"] = DEFAULT_WEB_URL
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
    url = validate_web_url(raw_url)
    webbrowser.open(url, new=2)
    return {"ok": True, "message": f"Открыта страница: {url}"}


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
    }


def render_local_panel(cfg: dict[str, Any]) -> bytes:
    token_json = json.dumps(str(cfg.get("token") or ""))
    web_url_json = json.dumps(str(cfg.get("webUrl") or DEFAULT_WEB_URL))
    hotkey_json = json.dumps(str(cfg.get("hotkey") or "ctrl+alt+j"))
    config_path_json = json.dumps(str(CONFIG_PATH))
    version_json = json.dumps(VERSION)

    html = f"""<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>JARVIS Assistant — Панель Windows</title>
  <style>
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: radial-gradient(circle at 50% 0%, #0d2138 0%, #07090d 55%);
      color: #e2e8f0;
      padding: 28px;
    }}
    .wrap {{ max-width: 920px; margin: 0 auto; }}
    header {{ display: flex; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 24px; }}
    h1 {{ font-size: 26px; margin: 0; letter-spacing: -0.02em; color: #f8fafc; }}
    .sub {{ font-size: 13px; color: #94a3b8; margin-top: 4px; }}
    .status {{ font-size: 13px; color: #38bdf8; font-weight: 600; white-space: nowrap; }}
    .grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin-bottom: 16px; }}
    .card {{
      background: rgba(13, 17, 23, 0.92);
      border: 1px solid rgba(51, 65, 85, 0.75);
      border-radius: 16px;
      padding: 20px;
    }}
    .card h2 {{ font-size: 15px; margin: 0 0 12px; color: #f1f5f9; }}
    label {{ display: block; font-size: 12px; color: #94a3b8; margin-bottom: 6px; }}
    input {{
      width: 100%;
      background: #070b10;
      color: #f1f5f9;
      border: 1px solid #334155;
      border-radius: 10px;
      padding: 10px 12px;
      font-size: 13px;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      outline: none;
    }}
    input:focus {{ border-color: #38bdf8; }}
    .row {{ display: flex; gap: 10px; flex-wrap: wrap; margin-top: 12px; }}
    button {{
      cursor: pointer;
      border: 1px solid #334155;
      background: #111827;
      color: #e2e8f0;
      border-radius: 10px;
      padding: 9px 14px;
      font-size: 13px;
      font-weight: 600;
      transition: background 0.15s, border-color 0.15s;
    }}
    button:hover {{ background: #1e293b; border-color: #475569; }}
    button.primary {{
      background: #38bdf8;
      border-color: #38bdf8;
      color: #07090d;
    }}
    button.primary:hover {{ background: #7dd3fc; }}
    button.danger {{ border-color: rgba(248, 113, 113, 0.45); color: #fca5a5; }}
    .quick {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }}
    .meta {{ display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 13px; color: #cbd5e1; }}
    .meta div span {{ display: block; font-size: 11px; color: #64748b; }}
    .msg {{
      margin-top: 12px;
      min-height: 20px;
      font-size: 12px;
      color: #38bdf8;
    }}
    .msg.err {{ color: #fca5a5; }}
    .path {{ font-size: 11px; color: #64748b; margin-top: 8px; word-break: break-all; font-family: ui-monospace, Consolas, monospace; }}
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>JARVIS Assistant</h1>
        <div class="sub" id="subtitle">Локальный сервис Windows · Ctrl+Alt+J</div>
      </div>
      <div class="status" id="statusText">● Мост Windows активен</div>
    </header>

    <div class="card" style="margin-bottom: 16px;">
      <h2>Голосовой веб-интерфейс JARVIS</h2>
      <label for="webUrl">Адрес веб-интерфейса (dev или опубликованный URL JARVIS)</label>
      <input id="webUrl" type="url" placeholder="https://..." />
      <div class="row">
        <button class="primary" id="openWebBtn" type="button">Открыть голосовой JARVIS</button>
        <button id="saveUrlBtn" type="button">Сохранить адрес</button>
      </div>
      <div class="msg" id="webMsg"></div>
    </div>

    <div class="grid">
      <div class="card">
        <h2>Токен сопряжения (Bearer)</h2>
        <label for="tokenInput">Вставьте этот токен в веб-интерфейсе JARVIS → Мост Windows</label>
        <input id="tokenInput" type="text" readonly />
        <div class="row">
          <button id="copyTokenBtn" type="button">Копировать токен</button>
        </div>
        <div class="path" id="configPath"></div>
      </div>

      <div class="card">
        <h2>Состояние компьютера</h2>
        <div class="meta">
          <div><span>Система</span><strong id="sysPlatform">—</strong></div>
          <div><span>Имя ПК</span><strong id="sysHost">—</strong></div>
          <div><span>CPU</span><strong id="sysCpu">—</strong></div>
          <div><span>ОЗУ</span><strong id="sysRam">—</strong></div>
        </div>
        <div class="row" style="margin-top: 16px;">
          <button id="refreshBtn" type="button">Обновить</button>
          <button class="danger" id="shutdownBtn" type="button">Остановить JARVIS</button>
        </div>
      </div>
    </div>

    <div class="card">
      <h2>Быстрые команды Windows (работают локально без интернета)</h2>
      <div class="quick">
        <button type="button" data-action="launch_app" data-target="chrome">Открыть Chrome</button>
        <button type="button" data-action="launch_app" data-target="calculator">Калькулятор</button>
        <button type="button" data-action="launch_app" data-target="notepad">Блокнот</button>
        <button type="button" data-action="launch_app" data-target="vscode">VS Code</button>
        <button type="button" data-action="launch_app" data-target="explorer">Проводник</button>
        <button type="button" data-action="create_folder" data-path="Desktop/Projects">Папка Projects</button>
      </div>
      <div class="row" style="margin-top: 14px;">
        <input id="searchQuery" type="text" placeholder="Поиск в Google (например: новости ИИ)" style="flex: 1; min-width: 200px;" />
        <button id="searchBtn" type="button">Найти в Google</button>
      </div>
      <div class="msg" id="actionMsg"></div>
    </div>
  </div>

  <script>
    const TOKEN = {token_json};
    const INITIAL_URL = {web_url_json};
    const HOTKEY = {hotkey_json};
    const CFG_PATH = {config_path_json};
    const VER = {version_json};

    const webUrlEl = document.getElementById('webUrl');
    const tokenEl = document.getElementById('tokenInput');
    const cfgPathEl = document.getElementById('configPath');
    const subtitleEl = document.getElementById('subtitle');
    const webMsgEl = document.getElementById('webMsg');
    const actionMsgEl = document.getElementById('actionMsg');

    webUrlEl.value = INITIAL_URL;
    tokenEl.value = TOKEN;
    cfgPathEl.textContent = 'Конфигурация: ' + CFG_PATH;
    subtitleEl.textContent = 'Локальный сервис Windows v' + VER + ' · Горячая клавиша: ' + HOTKEY;

    function setMsg(el, text, isErr) {{
      el.textContent = text;
      el.className = isErr ? 'msg err' : 'msg';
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
      }} catch (err) {{
        document.getElementById('statusText').textContent = '● Нет связи с мостом';
      }}
    }}

    async function saveUrl() {{
      const url = webUrlEl.value.trim();
      const data = await api('/config', {{
        method: 'POST',
        body: JSON.stringify({{ webUrl: url }})
      }});
      setMsg(webMsgEl, 'Адрес сохранён: ' + data.webUrl, false);
      return data.webUrl;
    }}

    document.getElementById('saveUrlBtn').addEventListener('click', async () => {{
      try {{ await saveUrl(); }} catch (err) {{ setMsg(webMsgEl, err.message, true); }}
    }});

    document.getElementById('openWebBtn').addEventListener('click', async () => {{
      try {{
        const url = await saveUrl();
        const res = await api('/action', {{
          method: 'POST',
          body: JSON.stringify({{ command: {{ action: 'open_url', target: url }}, confirmed: true }})
        }});
        setMsg(webMsgEl, res.message || 'Открыто в браузере.', false);
      }} catch (err) {{
        setMsg(webMsgEl, err.message, true);
      }}
    }});

    document.getElementById('copyTokenBtn').addEventListener('click', async () => {{
      try {{
        await navigator.clipboard.writeText(TOKEN);
        setMsg(webMsgEl, 'Токен скопирован в буфер обмена.', false);
      }} catch {{
        tokenEl.select();
        document.execCommand('copy');
        setMsg(webMsgEl, 'Токен скопирован.', false);
      }}
    }});

    document.querySelectorAll('button[data-action]').forEach((btn) => {{
      btn.addEventListener('click', async () => {{
        const cmd = {{ action: btn.dataset.action }};
        if (btn.dataset.target) cmd.target = btn.dataset.target;
        if (btn.dataset.path) cmd.path = btn.dataset.path;
        try {{
          const res = await api('/action', {{
            method: 'POST',
            body: JSON.stringify({{ command: cmd, confirmed: true }})
          }});
          setMsg(actionMsgEl, res.message || 'Выполнено.', !res.ok);
        }} catch (err) {{
          setMsg(actionMsgEl, err.message, true);
        }}
      }});
    }});

    document.getElementById('searchBtn').addEventListener('click', async () => {{
      const q = document.getElementById('searchQuery').value.trim();
      if (!q) return setMsg(actionMsgEl, 'Введите поисковый запрос.', true);
      try {{
        const res = await api('/action', {{
          method: 'POST',
          body: JSON.stringify({{ command: {{ action: 'chrome_search', query: q }}, confirmed: true }})
        }});
        setMsg(actionMsgEl, res.message || 'Поиск выполнен.', !res.ok);
      }} catch (err) {{
        setMsg(actionMsgEl, err.message, true);
      }}
    }});

    document.getElementById('refreshBtn').addEventListener('click', refreshHealth);

    document.getElementById('shutdownBtn').addEventListener('click', async () => {{
      if (!confirm('Остановить фоновый сервис JARVIS?')) return;
      try {{
        await api('/shutdown', {{ method: 'POST', body: '{{}}' }});
        document.getElementById('statusText').textContent = '● Остановлен';
        setMsg(actionMsgEl, 'JARVIS завершает работу.', false);
      }} catch (err) {{
        setMsg(actionMsgEl, err.message, true);
      }}
    }});

    refreshHealth();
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
    print(f"JARVIS Bridge v{VERSION} запущен на http://{HOST}:{PORT}")
    print(f"Конфигурация: {CONFIG_PATH}")
    print(f"Токен сопряжения: {config['token']}")
    srv = start_bridge_server(config)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        srv.shutdown()

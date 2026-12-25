import type { BridgeHealth, WindowsActionPayload } from '../types/jarvis';

function cleanBaseUrl(url: string): string {
  const trimmed = (url || 'http://127.0.0.1:47821').trim().replace(/\/+$/, '');
  if (trimmed.startsWith('http://127.0.0.1') || trimmed.startsWith('http://localhost')) {
    return trimmed;
  }
  return 'http://127.0.0.1:47821';
}

export async function probeWindowsBridge(
  bridgeUrl: string,
  bridgeToken: string
): Promise<BridgeHealth> {
  const base = cleanBaseUrl(bridgeUrl);
  const checkedAt = new Date().toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (!bridgeToken.trim()) {
    return {
      connected: false,
      checking: false,
      lastChecked: checkedAt,
      error: 'Укажите локальный токен сопряжения из файла config.json.',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3000);

  try {
    const res = await fetch(`${base}/health`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${bridgeToken.trim()}`,
      },
      signal: controller.signal,
    });

    if (res.status === 401) {
      return {
        connected: false,
        checking: false,
        lastChecked: checkedAt,
        error: 'Локальный агент ответил отказом: проверьте токен сопряжения.',
      };
    }

    if (!res.ok) {
      return {
        connected: false,
        checking: false,
        lastChecked: checkedAt,
        error: `Агент вернул код ${res.status}.`,
      };
    }

    const data = await res.json();
    return {
      connected: true,
      checking: false,
      version: data.version,
      platform: data.platform,
      hostname: data.hostname,
      cpuPercent: typeof data.cpuPercent === 'number' ? data.cpuPercent : undefined,
      ramPercent: typeof data.ramPercent === 'number' ? data.ramPercent : undefined,
      ramUsedGb: typeof data.ramUsedGb === 'number' ? data.ramUsedGb : undefined,
      ramTotalGb: typeof data.ramTotalGb === 'number' ? data.ramTotalGb : undefined,
      trayActive: Boolean(data.trayActive),
      startupEnabled: Boolean(data.startupEnabled),
      hotkey: typeof data.hotkey === 'string' ? data.hotkey : undefined,
      lastChecked: checkedAt,
    };
  } catch {
    return {
      connected: false,
      checking: false,
      lastChecked: checkedAt,
      error: 'Локальный мост Windows (127.0.0.1:47821) не запущен.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function dispatchWindowsAction(
  bridgeUrl: string,
  bridgeToken: string,
  command: WindowsActionPayload,
  confirmed: boolean
): Promise<{ ok: boolean; message: string; needsConfirmation?: boolean }> {
  const base = cleanBaseUrl(bridgeUrl);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${base}/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bridgeToken.trim()}`,
      },
      body: JSON.stringify({ command, confirmed }),
      signal: controller.signal,
    });
    const data = await res.json();
    if (!res.ok || data.ok === false) {
      return {
        ok: false,
        needsConfirmation: Boolean(data.needsConfirmation),
        message: data.error || data.message || 'Не удалось выполнить действие на компьютере.',
      };
    }
    return {
      ok: true,
      message: data.message || 'Команда выполнена на Windows.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchWindowsScreenFrame(
  bridgeUrl: string,
  bridgeToken: string
): Promise<{ mimeType: 'image/jpeg'; data: string } | null> {
  const base = cleanBaseUrl(bridgeUrl);
  if (!bridgeToken.trim()) return null;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`${base}/screen`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${bridgeToken.trim()}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; imageBase64?: string; mimeType?: string };
    if (data?.ok && typeof data.imageBase64 === 'string' && data.imageBase64.length > 100) {
      return { mimeType: 'image/jpeg', data: data.imageBase64 };
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function stopWindowsBridge(
  bridgeUrl: string,
  bridgeToken: string
): Promise<boolean> {
  const base = cleanBaseUrl(bridgeUrl);
  try {
    const res = await fetch(`${base}/shutdown`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bridgeToken.trim()}`,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}


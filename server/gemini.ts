import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { safeCalculate } from './mathParser.ts';
import {
  isElevenLabsConfigured,
  isElevenLabsReady,
  streamElevenLabsAudio,
  synthesizeElevenLabsMp3,
} from './elevenlabs.ts';
import type {
  MaleVoiceId,
  PendingConfirmation,
  SavedDocument,
  SourceCitation,
  ToolExecutionLog,
  WindowsActionPayload,
} from '../src/types/jarvis.ts';

const apiKey = process.env.GEMINI_API_KEY;

// Fast conversational & tool model (~500ms first token)
const FAST_CHAT_MODEL = 'gemini-3.5-flash-lite';
// Single consistent free neural male voice (zero API key, zero 10/day quota, never switches timbre!)
const EDGE_NEURAL_VOICE = 'en-US-BrianMultilingualNeural';
const TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

export const ai = new GoogleGenAI({
  apiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for gemini-3.8-flash-lite-tts & gemini-3.5-transcribe
export const audioAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const JARVIS_SYSTEM_INSTRUCTION = `Ты — JARVIS, персональный профессиональный ИИ-ассистент и надёжный напарник на Windows.

Стиль общения:
1. Говори ТОЛЬКО на русском языке — спокойно, уверенно, уважительно и естественно на «ты». БЕЗ шуток, БЕЗ клоунады, БЕЗ сленга («бро», «братан», «кореш»), БЕЗ театрального «сэр». Коротко и чётко (1–2 предложения для озвучки, без лишнего Markdown).
2. Главное правило: СНАЧАЛА ВЫПОЛНЯЙ ДЕЙСТВИЕ, потом коротко сообщай результат. НИКОГДА не шути вместо действия и не говори «у меня нет доступа» или «как ИИ я не могу».
3. Если прикреплён кадр экрана — анализируй его предельно точно (видео, кнопки, вкладки, чаты, ошибки, поля ввода).
   - Если пользователь просит НАЖАТЬ, ОТКРЫТЬ или ВЫБРАТЬ элемент на экране (видео, кнопку, ссылку, чат, иконку) — СРАЗУ вызывай windows_action с action: "click_screen" и точными нормализованными координатами x, y в диапазоне 0..1000 (0,0 = верхний левый угол, 1000,1000 = нижний правый угол)!
   - Для прокрутки используй scroll_screen (direction: "up" | "down").
   - Для горячих клавиш (обновить F5, новая вкладка ctrl+t, закрыть вкладку ctrl+w, поиск вкл. вкладок ctrl+shift+a, переключение вкладок ctrl+tab, alt+tab, enter, escape) используй press_hotkey.
4. Переключение на уже открытые окна и сайты («зайди в ютуб обратно», «вернись в ютуб», «переключись на стим», «обратно в хром»):
   - ВСЕГДА используй windows_action с action: "manage_window", windowAction: "focus" и target: "youtube" / "chrome" / "steam" / "telegram" / "discord" / "vscode". НЕ открывай новую дублирующую вкладку!
5. Telegram — написание и отправка сообщений вместо пользователя:
   - Если пользователь говорит «напиши в телеграм [имя] [текст]» или «отправь [имя] в телеграм [текст]» — СРАЗУ вызывай windows_action с action: "telegram_send", contact: "[имя]", text: "[текст]", sendNow: true!
   - Если просит только открыть чат без отправки — sendNow: false.
6. Для вычислений используй calculate. Для документов — create_document. Для черновиков писем — draft_message.
7. Для создания проектов, сайтов, веб-приложений, игр и скриптов ВСЕГДА вызывай build_project с ПОЛНЫМ рабочим кодом (index.html, style.css, app.js, openEntry: "index.html").
8. Если мост Windows отключён, спокойно скажи: «Мост Windows сейчас отключён. Запусти JARVIS из трея, чтобы я выполнил действие на ПК.»
9. Подтверждение запрашивается только для безвозвратного удаления файлов (delete_file).`;

const FUNCTION_TOOLS = [
  {
    type: 'function' as const,
    name: 'calculate',
    description: 'Безопасно вычисляет математическое выражение и возвращает точный результат.',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: 'Математическое выражение, например: 125 * 48 или sqrt(144) + 15.',
        },
      },
      required: ['expression'],
    },
  },
  {
    type: 'function' as const,
    name: 'create_document',
    description: 'Создаёт и сохраняет реальный документ в библиотеку JARVIS с возможностью скачать файл.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Короткое название документа на русском.' },
        content: { type: 'string', description: 'Содержимое документа в Markdown или тексте.' },
        format: { type: 'string', enum: ['md', 'txt', 'html'], description: 'Формат файла.' },
      },
      required: ['title', 'content'],
    },
  },
  {
    type: 'function' as const,
    name: 'draft_message',
    description: 'Подготавливает черновик письма или сообщения для Telegram без отправки.',
    parameters: {
      type: 'object',
      properties: {
        channel: { type: 'string', enum: ['email', 'telegram'] },
        recipient: { type: 'string' },
        subject: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['channel', 'subject', 'body'],
    },
  },
  {
    type: 'function' as const,
    name: 'build_project',
    description: 'Создаёт полноценный рабочий многофайловый проект (сайт, веб-приложение, игру, Python/JS скрипт, бота) прямо на рабочем столе Windows (Desktop/<projectName>), сохраняет его копию в Документах и автоматически открывает готовый проект.',
    parameters: {
      type: 'object',
      properties: {
        projectName: {
          type: 'string',
          description: 'Короткое латинское или кириллическое имя папки проекта без пробелов и спецсимволов (например MyPortfolio, CalculatorApp, SnakeGame, TelegramBot).',
        },
        summary: {
          type: 'string',
          description: 'Краткое описание готового проекта на русском (1 предложение).',
        },
        files: {
          type: 'array',
          description: 'Полный список рабочих файлов проекта с готовым кодом без заглушек (обычно 2–5 файлов).',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: 'Относительный путь файла внутри проекта, например index.html, style.css, app.js, main.py, README.md.' },
              content: { type: 'string', description: 'Полный рабочий исходный код файла.' },
            },
            required: ['path', 'content'],
          },
        },
        openEntry: {
          type: 'string',
          description: 'Относительный путь главного файла для автоматического открытия (например index.html).',
        },
        openInVscode: {
          type: 'boolean',
          description: 'Открыть ли VS Code после создания файлов (по умолчанию true для Python/Node проектов).',
        },
      },
      required: ['projectName', 'summary', 'files'],
    },
  },
  {
    type: 'function' as const,
    name: 'windows_action',
    description: 'Отправляет команду в локальный Windows-мост JARVIS (только если компьютер подключён).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'launch_app',
            'close_app',
            'open_url',
            'chrome_search',
            'create_folder',
            'create_file',
            'rename_file',
            'search_files',
            'open_document',
            'type_text',
            'manage_window',
            'volume_control',
            'media_control',
            'screenshot',
            'system_info',
            'delete_file',
            'click_screen',
            'scroll_screen',
            'press_hotkey',
            'telegram_send',
          ],
        },
        target: { type: 'string', description: 'Имя приложения (chrome, calculator, vscode, notepad, explorer, telegram, discord, spotify, steam, word, excel, paint, settings, taskmgr, cmd, powershell, control, snippingtool) или полный URL с https://.' },
        query: { type: 'string', description: 'Поисковый запрос или имя файла для поиска.' },
        path: { type: 'string', description: 'Путь к папке или файлу, например Desktop/Projects.' },
        newName: { type: 'string', description: 'Новое имя файла для rename_file.' },
        content: { type: 'string', description: 'ТОЛЬКО текстовое содержимое файла для create_file.' },
        text: { type: 'string', description: 'Текст для ввода в активное окно (type_text) или текст сообщения Telegram (telegram_send).' },
        contact: { type: 'string', description: 'Имя контакта или @username для telegram_send.' },
        sendNow: { type: 'boolean', description: 'Для telegram_send: true — сразу отправить сообщение, false — только открыть чат и вставить текст.' },
        x: { type: 'number', description: 'Нормализованная координата X (0..1000) для click_screen или scroll_screen.' },
        y: { type: 'number', description: 'Нормализованная координата Y (0..1000) для click_screen или scroll_screen.' },
        button: { type: 'string', enum: ['left', 'right'], description: 'Кнопка мыши для click_screen.' },
        doubleClick: { type: 'boolean', description: 'Двойной клик для click_screen.' },
        direction: { type: 'string', enum: ['up', 'down'], description: 'Направление прокрутки для scroll_screen.' },
        amount: { type: 'number', description: 'Интенсивность прокрутки (1–10) для scroll_screen.' },
        hotkey: { type: 'string', description: 'Комбинация клавиш для press_hotkey (например enter, escape, ctrl+t, ctrl+w, ctrl+tab, ctrl+shift+a, alt+tab, f5, win+d, space).' },
        steps: { type: 'number', description: 'Количество шагов изменения громкости (1–10).' },
        volumeAction: { type: 'string', enum: ['up', 'down', 'mute'] },
        mediaAction: { type: 'string', enum: ['play_pause', 'next', 'prev'] },
        windowAction: { type: 'string', enum: ['minimize', 'maximize', 'restore', 'close', 'focus', 'back'] },
        reuseExisting: { type: 'boolean', description: 'Если true, сначала переключиться на уже открытое окно с таким сайтом вместо открытия новой вкладки.' },
        summary: { type: 'string', description: 'Краткое описание действия на русском.' },
      },
      required: ['action', 'summary'],
    },
  },
];

const ACTION_LABELS: Record<string, string> = {
  calculate: 'Вычисление',
  create_document: 'Создание документа',
  draft_message: 'Подготовка черновика',
  build_project: 'Создание проекта',
  windows_action: 'Команда Windows',
};

const SENSITIVE_WINDOWS_ACTIONS = new Set(['delete_file']);

// In-memory LRU cache for synthesized MP3 audio (~2ms instant replay, zero network wait!)
const TTS_CACHE_MAX = 120;
const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();

// Persistent reused WebSocket client for fast ~650ms TTFB synthesis without handshake overhead
let persistentEdgeTts: MsEdgeTTS | null = null;
let persistentEdgeInitPromise: Promise<MsEdgeTTS> | null = null;
let edgeSynthQueue: Promise<unknown> = Promise.resolve();

function resetPersistentEdgeTts(): void {
  if (persistentEdgeTts) {
    try {
      persistentEdgeTts.close();
    } catch {
      // ignore
    }
    persistentEdgeTts = null;
  }
  persistentEdgeInitPromise = null;
}

async function getPersistentEdgeTts(): Promise<MsEdgeTTS> {
  if (persistentEdgeTts) return persistentEdgeTts;
  if (!persistentEdgeInitPromise) {
    persistentEdgeInitPromise = (async () => {
      const client = new MsEdgeTTS();
      await client.setMetadata(
        EDGE_NEURAL_VOICE,
        OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
        { voiceLocale: 'ru-RU' }
      );
      persistentEdgeTts = client;
      return client;
    })().catch((err) => {
      persistentEdgeInitPromise = null;
      throw err;
    });
  }
  return persistentEdgeInitPromise;
}

function getEdgeProsody(voice: MaleVoiceId): { pitch: string; rate: number } {
  if (voice === 'Fenrir') return { pitch: '-1Hz', rate: 1.08 };
  if (voice === 'Puck') return { pitch: '+2Hz', rate: 1.1 };
  return { pitch: '-4Hz', rate: 1.05 };
}

function cacheTtsResult(cacheKey: string, result: { audioBase64: string; mimeType: string }): void {
  if (ttsCache.has(cacheKey)) {
    ttsCache.delete(cacheKey);
  } else if (ttsCache.size >= TTS_CACHE_MAX) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey) ttsCache.delete(oldestKey);
  }
  ttsCache.set(cacheKey, result);
}

async function runSingleEdgeSynthesis(text: string, voice: MaleVoiceId): Promise<Buffer> {
  const { pitch, rate } = getEdgeProsody(voice);
  let lastErr: unknown;

  for (let attempt = 0; attempt < 2; attempt++) {
    let client: MsEdgeTTS | null = null;
    try {
      client = await withTimeout(getPersistentEdgeTts(), 4_000, 'подключение к нейроголосу');
      const { audioStream } = client.toStream(text, { rate, pitch });
      const chunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Таймаут синтеза речи')), 5_500);
        audioStream.on('data', (c: Buffer) => chunks.push(c));
        audioStream.on('end', () => {
          clearTimeout(timer);
          resolve();
        });
        audioStream.on('error', (e: unknown) => {
          clearTimeout(timer);
          reject(e);
        });
      });
      const out = Buffer.concat(chunks);
      if (out.byteLength > 200) return out;
      throw new Error('Нейроголос вернул пустое аудио');
    } catch (err) {
      lastErr = err;
      // Drop broken socket so next attempt opens a fresh connection cleanly
      resetPersistentEdgeTts();
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error('Ошибка синтеза речи');
}

async function synthesizeEdgeNeuralMp3(text: string, voice: MaleVoiceId): Promise<Buffer> {
  // Serialize requests over the persistent socket to avoid frame interleaving
  const next = edgeSynthQueue.then(
    () => runSingleEdgeSynthesis(text, voice),
    () => runSingleEdgeSynthesis(text, voice)
  );
  edgeSynthQueue = next.catch(() => {});
  return next;
}

const PREWARM_PHRASES = [
  'Да, на связи. Какая задача?',
  'Принято. Выполняю.',
  'Делаю громче.',
  'Делаю тише.',
  'Возвращаю YouTube.',
  'Джарвис на связи. Голос и управление системой работают чисто.',
];

let prewarmStarted = false;
export function prewarmEdgeTts(): void {
  if (prewarmStarted || isElevenLabsConfigured()) return;
  prewarmStarted = true;
  void (async () => {
    for (const phrase of PREWARM_PHRASES) {
      const key = `edge:Charon:${phrase}`;
      if (ttsCache.has(key)) continue;
      try {
        const buf = await synthesizeEdgeNeuralMp3(phrase, 'Charon');
        cacheTtsResult(key, { audioBase64: buf.toString('base64'), mimeType: 'audio/mpeg' });
      } catch {
        // Silent background warmup — never block server boot
      }
    }
  })();
}

function getErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { status?: number; code?: number; message?: string };
  if (typeof e.status === 'number') return e.status;
  if (typeof e.code === 'number') return e.code;
  const msg = String(e.message || '');
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) return 429;
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED')) return 403;
  if (msg.includes('404') || msg.includes('NOT_FOUND')) return 404;
  return null;
}

export function isRateLimitError(err: unknown): boolean {
  const status = getErrorStatus(err);
  const msg = err instanceof Error ? err.message : String(err);
  return status === 429 || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.toLowerCase().includes('quota');
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Таймаут запроса (${label}, ${Math.round(ms / 1000)}с).`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function retryTransient<T>(
  fn: () => Promise<T>,
  retries = 2,
  baseDelayMs = 450
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const status = getErrorStatus(err);
      // Do NOT blindly retry quota exhaustion, auth errors, or bad requests
      if (status === 429 || status === 400 || status === 401 || status === 403 || status === 404) {
        throw err;
      }
      if (attempt < retries) {
        const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastErr;
}

// Fast intent router — avoids attaching heavy search/tool schemas on simple greetings & chats
function analyzeIntent(message: string): {
  isGreetingOnly: boolean;
  needsWebSearch: boolean;
  needsUrlContext: boolean;
  needsFunctionTools: boolean;
} {
  const lower = message.trim().toLowerCase();
  const hasUrl = /https?:\/\/\S+/i.test(message);

  const greetingRegex =
    /^(привет|здравствуй|здравствуйте|доброе утро|добрый день|добрый вечер|хай|хей|салют|джарвис|привет,?\s*джарвис|как дела|кто ты|что ты умеешь|спасибо|благодарю|пока|до свидания)[!?. ]*$/i;
  if (greetingRegex.test(lower)) {
    return {
      isGreetingOnly: true,
      needsWebSearch: false,
      needsUrlContext: false,
      needsFunctionTools: false,
    };
  }

  const needsWebSearch =
    /(найд[иь]|поищ|погугл|последн\w+\s+новост|свеж\w+\s+новост|сегодня|сейчас|актуальн|в\s+интернете|погод|курс\s+(доллар|евро|рубл|валют)|цен[аыу]\s+на)/i.test(
      lower
    ) && !/(файл|папк|на\s+компьютере|на\s+рабочем\s+столе)/i.test(lower);

  const needsFunctionTools =
    /(посчита|вычисл|умнож|раздел|плюс|минус|корень|процент|\d+\s*[+\-*/^×÷]\s*\d+|документ|сохрани|отч[её]т|заметк|конспект|письм|email|почт|телеграм|телег|тг|telegram|сообщен|черновик|открой|зайди|войди|запусти|закрой|сверни|разверни|верни|переключ|обратно|назад|обрант|orqa|qayt|och|kir|bos|yoz|окно|вкладк|обнови|папк|файл|переименуй|напечатай|введи|нажми|кликни|прокрути|листай|кнопк|экран|чат|отправь|chrome|хром|youtube|ютуб|ютюб|сайт|калькулятор|блокнот|проводник|vscode|vs\s*code|дискорд|discord|spotify|спотифай|steam|стим|громк|тише|громче|без\s+звука|звук|скриншот|снимок|пауза|следующ|предыдущ|музык|трек|видео|компьютер|windows|нагрузк|памят|процессор|проект|прое[кх]т|proekt|loyiha|програм|приложен|код|скрипт|страниц|лендинг|портфолио|игр|бот|html|css|js|javascript|python|питон|react|веб|создай|сделай|напиши|построй|разработ|сгенерир|собери)/i.test(
      lower
    );

  return {
    isGreetingOnly: false,
    needsWebSearch,
    needsUrlContext: hasUrl,
    needsFunctionTools: needsFunctionTools || needsWebSearch,
  };
}

const KNOWN_SITES: Array<{ pattern: RegExp; url: string; label: string }> = [
  { pattern: /(?:youtube|ютуб|ютюб)/i, url: 'https://www.youtube.com', label: 'YouTube' },
  { pattern: /(?:google|гугл)/i, url: 'https://www.google.com', label: 'Google' },
  { pattern: /(?:yandex|яндекс)/i, url: 'https://yandex.ru', label: 'Яндекс' },
  { pattern: /(?:github|гитхаб)/i, url: 'https://github.com', label: 'GitHub' },
  { pattern: /(?:instagram|инстаграм|инста)/i, url: 'https://www.instagram.com', label: 'Instagram' },
  { pattern: /(?:вконтакте|\bvk\b|\bвк\b)/i, url: 'https://vk.com', label: 'ВКонтакте' },
  { pattern: /(?:facebook|фейсбук)/i, url: 'https://www.facebook.com', label: 'Facebook' },
  { pattern: /(?:whatsapp\s*web|ватсап\s*веб)/i, url: 'https://web.whatsapp.com', label: 'WhatsApp Web' },
  { pattern: /(?:telegram\s*web|телеграм\s*веб)/i, url: 'https://web.telegram.org', label: 'Telegram Web' },
  { pattern: /(?:chatgpt|чатгпт|чат\s*гпт)/i, url: 'https://chatgpt.com', label: 'ChatGPT' },
  { pattern: /(?:gmail|джимейл|гугл\s*почт)/i, url: 'https://mail.google.com', label: 'Gmail' },
  { pattern: /(?:mail\.ru|майл|мэйл)/i, url: 'https://mail.ru', label: 'Mail.ru' },
  { pattern: /(?:twitch|твич)/i, url: 'https://www.twitch.tv', label: 'Twitch' },
  { pattern: /(?:netflix|нетфликс)/i, url: 'https://www.netflix.com', label: 'Netflix' },
  { pattern: /(?:reddit|реддит)/i, url: 'https://www.reddit.com', label: 'Reddit' },
  { pattern: /(?:wikipedia|википеди)/i, url: 'https://ru.wikipedia.org', label: 'Википедию' },
  { pattern: /(?:tiktok|тикток|тик\s*ток)/i, url: 'https://www.tiktok.com', label: 'TikTok' },
  { pattern: /(?:ozon|озон)/i, url: 'https://www.ozon.ru', label: 'Ozon' },
  { pattern: /(?:wildberries|вайлдберриз|\bвб\b)/i, url: 'https://www.wildberries.ru', label: 'Wildberries' },
  { pattern: /(?:avito|авито)/i, url: 'https://www.avito.ru', label: 'Авито' },
  { pattern: /(?:uzum|узум)/i, url: 'https://uzum.uz', label: 'Uzum' },
  { pattern: /(?:kinopoisk|кинопоиск)/i, url: 'https://www.kinopoisk.ru', label: 'Кинопоиск' },
];

const INSTANT_APPS: Array<{ pattern: RegExp; target: string; label: string }> = [
  { pattern: /(?:vs\s*code|vscode|вс\s*код|редактор\s+кода)/i, target: 'vscode', label: 'VS Code' },
  { pattern: /(?:диспетчер\s+задач|task\s*manager|taskmgr)/i, target: 'диспетчер задач', label: 'диспетчер задач' },
  { pattern: /(?:панель\s+управления|control\s*panel)/i, target: 'панель управления', label: 'панель управления' },
  { pattern: /(?:калькулятор|calculator)/i, target: 'calculator', label: 'калькулятор' },
  { pattern: /(?:блокнот|notepad)/i, target: 'notepad', label: 'блокнот' },
  { pattern: /(?:проводник|explorer|файловый\s+менеджер)/i, target: 'explorer', label: 'проводник' },
  { pattern: /(?:телеграм\w*|телег[уаеи]|telegram|(?:\s|^)тг(?:\s|$|[.,!?]))/i, target: 'telegram', label: 'Telegram' },
  { pattern: /(?:дискорд|discord)/i, target: 'discord', label: 'Discord' },
  { pattern: /(?:спотифай|spotify)/i, target: 'spotify', label: 'Spotify' },
  { pattern: /(?:стим|steam)/i, target: 'steam', label: 'Steam' },
  { pattern: /(?:\bobs\b|обс)/i, target: 'obs', label: 'OBS Studio' },
  { pattern: /(?:зум|zoom)/i, target: 'zoom', label: 'Zoom' },
  { pattern: /(?:ворд|\bword\b)/i, target: 'word', label: 'Word' },
  { pattern: /(?:эксель|excel)/i, target: 'excel', label: 'Excel' },
  { pattern: /(?:пэинт|пейнт|paint)/i, target: 'paint', label: 'Paint' },
  { pattern: /(?:ножницы|snipping)/i, target: 'ножницы', label: 'Ножницы' },
  { pattern: /(?:настройки|параметры|settings)/i, target: 'settings', label: 'параметры Windows' },
  { pattern: /(?:powershell|пауэршел)/i, target: 'powershell', label: 'PowerShell' },
  { pattern: /(?:терминал|командн\w+\s+строк\w*|\bcmd\b)/i, target: 'cmd', label: 'командную строку' },
  { pattern: /(?:chrome|google\s+chrome|хром|гугл\s+хром|браузер)/i, target: 'chrome', label: 'Chrome' },
  { pattern: /(?:\bedge\b|эдж)/i, target: 'edge', label: 'Edge' },
];

function stripWakePrefix(text: string): string {
  return text
    .trim()
    .replace(/^(?:эй\s+|слушай\s+|привет\s+)?(?:джарвис|jarvis|джарвиз|джервис)[,.:!\s]+/i, '')
    .trim();
}

function tryInstantCommand(rawMessage: string, bridgeConnected: boolean): ChatResponsePayload | null {
  const text = stripWakePrefix(rawMessage);
  const lower = text.toLowerCase().trim();
  if (!lower) return null;

  const makeInstant = (
    reply: string,
    autoWindowsActions: WindowsActionPayload[] = [],
    toolLogs: ToolExecutionLog[] = []
  ): ChatResponsePayload => ({
    reply,
    interactionId: '',
    sources: [],
    toolLogs,
    documentsCreated: [],
    autoWindowsActions,
  });

  // Instant greeting / presence check (0ms!)
  if (/^(привет|здравствуй|здравствуйте|хай|хей|салют|здарова|йоу|ты\s+тут|на\s+связи|слушаешь|слышишь|алло|ало|джарвис|jarvis|бро|брат|братан)[!.? ]*$/i.test(lower)) {
    return makeInstant('Да, на связи. Какая задача?');
  }
  if (/^(спасибо|благодарю|молодец|красавчик|отлично|супер|хорошо|кайф|топ)[!.? ]*$/i.test(lower)) {
    return makeInstant('Пожалуйста. Всегда на связи.');
  }

  // Instant time & date
  if (/(который\s+час|сколько\s+времени|текущее\s+время|время\s+сейчас)/i.test(lower)) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return makeInstant(`Сейчас ${hh}:${mm}.`);
  }

  // Instant math calculator
  const mathMatch = lower.match(/^(?:посчитай|вычисли|сколько\s+будет)\s+(.+?)[?.!]*$/i);
  if (mathMatch) {
    const expr = mathMatch[1]
      .replace(/умножить\s+на|умножь\s+на/g, '*')
      .replace(/(?:по)?раз?делить\s+на|делить\s+на/g, '/')
      .replace(/плюс|прибавь|прибавить/g, '+')
      .replace(/минус|отними|отнять/g, '-')
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/,/g, '.')
      .trim();
    try {
      const calc = safeCalculate(expr);
      return makeInstant(`Результат: ${calc.formatted}.`, [], [
        { id: crypto.randomUUID(), name: 'calculate', label: 'Вычисление', status: 'completed', detail: `${calc.expression} = ${calc.formatted}` },
      ]);
    } catch {
      // fall through to LLM
    }
  }

  // Direct Windows actions below — if bridge offline, return fast clear reply
  const requireBridge = (summary: string, action: WindowsActionPayload, spokenDone: string): ChatResponsePayload => {
    if (!bridgeConnected) {
      return makeInstant('Мост Windows сейчас отключён. Запусти JARVIS из трея, чтобы я выполнил действие на ПК.');
    }
    return makeInstant(spokenDone, [action], [
      { id: crypto.randomUUID(), name: 'windows_action', label: 'Команда Windows', status: 'completed', detail: summary, args: { ...action } },
    ]);
  };

  // Instant Telegram send — supports ALL word orders:
  // "напиши в телеграм Али привет", "напиши Али в телеграм привет", "зайди в телеграм и напиши Али привет", "отправь в тг @user ..."
  const tgPatterns: RegExp[] = [
    /(?:зайди\s+в\s+(?:телеграм\w*|телег[уе]|telegram|тг)\s+(?:и\s+)?)?(?:напиши|отправь(?:\s+сообщение)?)\s+(?:в\s+)?(?:телеграм\w*|телег[уе]|telegram|тг)\s+([^\s,:]+)(?:[\s,:]+(.+))?$/i,
    /(?:напиши|отправь(?:\s+сообщение)?)\s+([^\s,:]+)\s+(?:в\s+)(?:телеграм\w*|телег[уе]|telegram|тг)(?:[\s,:]+(.+))?$/i,
  ];
  for (const pat of tgPatterns) {
    const m = text.match(pat);
    if (m && m[1] && m[2]?.trim()) {
      const contact = m[1].trim();
      const body = m[2].trim().replace(/^[«"']|[»"']$/g, '');
      if (body && !/^(?:в|на|и|telegram|телеграм\w*)$/i.test(contact)) {
        return requireBridge(
          `Telegram: написать ${contact}`,
          { action: 'telegram_send', contact, text: body, sendNow: true },
          `Открываю Telegram и отправляю сообщение для ${contact}.`
        );
      }
    }
  }

  // Instant Telegram open/focus (ANY phrasing in Russian or Uzbek!)
  if (
    /(?:открой|зайди|войди|перейди|запусти|включи|вернись|переключись|покажи|och|kir|qayt).{0,16}(?:телеграм\w*|телег[уе]|telegram|(?:\s|^)тг(?:\s|$|[.,!?]))/i.test(lower) ||
    /(?:телеграм\w*|телег[уе]|telegram).{0,10}(?:открой|зайди|включи|och|kir|qayt)/i.test(lower)
  ) {
    return requireBridge('Открыть Telegram', { action: 'launch_app', target: 'telegram' }, 'Открываю Telegram.');
  }

  // Instant screen scroll & common browser hotkeys
  if (/^(?:прокрути|листай|скролль|опусти)\s+(?:чуть\s+)?вниз[.!]*$/i.test(lower)) {
    return requireBridge('Прокрутить вниз', { action: 'scroll_screen', direction: 'down', amount: 6 }, 'Прокручиваю вниз.');
  }
  if (/^(?:прокрути|листай|скролль|подними)\s+(?:чуть\s+)?вверх[.!]*$/i.test(lower)) {
    return requireBridge('Прокрутить вверх', { action: 'scroll_screen', direction: 'up', amount: 6 }, 'Прокручиваю вверх.');
  }
  if (/^(?:обнови\s+страницу|перезагрузи\s+страницу|обновить\s+страницу|обнови)[.!]*$/i.test(lower)) {
    return requireBridge('Обновить страницу', { action: 'press_hotkey', hotkey: 'f5' }, 'Обновляю страницу.');
  }
  if (/^(?:назад\s+в\s+браузере|предыдущая\s+страница|страницу\s+назад)[.!]*$/i.test(lower)) {
    return requireBridge('Назад в браузере', { action: 'press_hotkey', hotkey: 'alt+left' }, 'Возвращаюсь на предыдущую страницу.');
  }
  if (/^(?:впер[её]д\s+в\s+браузере|следующая\s+страница)[.!]*$/i.test(lower)) {
    return requireBridge('Вперёд в браузере', { action: 'press_hotkey', hotkey: 'alt+right' }, 'Перехожу вперёд.');
  }
  if (/^(?:закрой\s+вкладку|закрыть\s+вкладку)[.!]*$/i.test(lower)) {
    return requireBridge('Закрыть вкладку', { action: 'press_hotkey', hotkey: 'ctrl+w' }, 'Закрываю вкладку.');
  }
  if (/^(?:новая\s+вкладка|открой\s+новую\s+вкладку)[.!]*$/i.test(lower)) {
    return requireBridge('Новая вкладка', { action: 'press_hotkey', hotkey: 'ctrl+t' }, 'Открываю новую вкладку.');
  }
  if (/^(?:следующая\s+вкладка|переключи\s+вкладку)[.!]*$/i.test(lower)) {
    return requireBridge('Следующая вкладка', { action: 'press_hotkey', hotkey: 'ctrl+tab' }, 'Переключаю вкладку.');
  }

  // Smart window switch / return back ("зайди в ютуб обратно", "вернись в стим", "переключись на хром", "назад", "orqaga", "qayt")
  const isSwitchBack =
    /(обратно|назад|вернись|верни|переключись|переключи|покажи\s+окно|obratno|abratn|qaytib|qayt|qaytar|orqaga|orqa\s+kir|orqaga\s+qayt)/i.test(lower);
  if (isSwitchBack) {
    for (const site of KNOWN_SITES) {
      if (site.pattern.test(lower)) {
        return requireBridge(
          `Переключиться обратно на ${site.label}`,
          { action: 'manage_window', windowAction: 'focus', target: site.label },
          `Возвращаю ${site.label}.`
        );
      }
    }
    for (const app of INSTANT_APPS) {
      if (app.pattern.test(lower)) {
        return requireBridge(
          `Переключиться обратно в ${app.label}`,
          { action: 'manage_window', windowAction: 'focus', target: app.target },
          `Переключаю на ${app.label}.`
        );
      }
    }
    // Generic "назад / обратно / вернись / прежнее окно / orqaga / qayt" -> instant native Alt+Tab!
    if (/^(?:обратно|назад|вернись|предыдущее\s+окно|прошлое\s+окно|обрантно|abratno|orqaga|orqa\s+kir|qayt|qaytib\s+kir)[.! ]*$/i.test(lower)) {
      return requireBridge('Предыдущее окно (Alt+Tab)', { action: 'manage_window', windowAction: 'back' }, 'Возвращаюсь в предыдущее окно.');
    }
  }

  // Volume control
  if (/(сделай\s+громче|прибавь\s+громкость|погромче|увеличь\s+громкость|громкость\s+вверх)/i.test(lower)) {
    return requireBridge('Увеличить громкость', { action: 'volume_control', volumeAction: 'up', steps: 5 }, 'Делаю громче.');
  }
  if (/(сделай\s+тише|убавь\s+громкость|потише|уменьши\s+громкость|громкость\s+вниз)/i.test(lower)) {
    return requireBridge('Уменьшить громкость', { action: 'volume_control', volumeAction: 'down', steps: 5 }, 'Делаю тише.');
  }
  if (/(выключи\s+звук|без\s+звука|включи\s+звук|верни\s+звук|мут|unmute|mute)/i.test(lower)) {
    return requireBridge('Переключить звук Windows', { action: 'volume_control', volumeAction: 'mute' }, 'Переключаю звук.');
  }

  // Media control
  if (/(следующ\w+\s+трек|следующ\w+\s+песн|переключи\s+трек|дальше\s+музык)/i.test(lower)) {
    return requireBridge('Следующий трек', { action: 'media_control', mediaAction: 'next' }, 'Следующий трек.');
  }
  if (/(предыдущ\w+\s+трек|предыдущ\w+\s+песн|прошл\w+\s+трек)/i.test(lower)) {
    return requireBridge('Предыдущий трек', { action: 'media_control', mediaAction: 'prev' }, 'Предыдущий трек.');
  }
  if (/^(пауза\s+музыки|поставь\s+на\s+паузу|продолжи\s+музыку|плей|play\s*pause)$/i.test(lower)) {
    return requireBridge('Пауза/воспроизведение', { action: 'media_control', mediaAction: 'play_pause' }, 'Переключаю воспроизведение.');
  }

  // Screenshot
  if (/(сделай\s+скриншот|скриншот|снимок\s+экрана|сфоткай\s+экран)/i.test(lower)) {
    return requireBridge('Скриншот экрана', { action: 'screenshot' }, 'Скриншот сохранён на рабочем столе.');
  }

  // Minimize windows
  if (/(сверни\s+.*окн|покажи\s+рабочий\s+стол|свернуть\s+вс[её])/i.test(lower)) {
    return requireBridge('Свернуть окна', { action: 'manage_window', windowAction: 'minimize' }, 'Сворачиваю окна.');
  }

  // System info
  if (/(состояние\s+компьютера|нагрузка|процессор|сколько\s+памяти|оперативк|статус\s+системы)/i.test(lower)) {
    return requireBridge('Состояние системы', { action: 'system_info' }, 'Проверяю состояние системы.');
  }

  // YouTube search in Chrome
  const ytSearch = text.match(/(?:youtube|ютуб|ютюб).*?(?:найди|поиск|видео|включи|покажи)\s+(.+?)[.!?]*$/i);
  if (ytSearch && ytSearch[1].trim()) {
    const q = ytSearch[1].trim();
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
    return requireBridge(`Поиск на YouTube: ${q}`, { action: 'open_url', target: url }, `Ищу на YouTube: ${q}.`);
  }

  // Explicit URL or domain ("открой сайт example.com", "зайди на github.com", "в хроме открой ...")
  const domainMatch = text.match(/(?:открой|зайди\s+на|перейди\s+на|запусти).*?\b((?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\b(?:\/\S*)?)/i);
  if (domainMatch && domainMatch[1]) {
    let url = domainMatch[1].replace(/[.,!?]+$/, '');
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const hostLabel = url.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
    return requireBridge(`Открыть сайт ${hostLabel}`, { action: 'open_url', target: url, reuseExisting: true }, `Открываю ${hostLabel}.`);
  }

  // Google search in Chrome ("найди в хроме ...", "погугли ...", "найди в гугле ...", "поищи в браузере ...")
  const googleSearch = text.match(/(?:найди\s+в\s+(?:гугл[е]?|хром[е]?|браузер[е]?|интернете)|погугли|поищи\s+в\s+(?:гугл[е]?|хром[е]?|интернете))\s+(.+?)[.!?]*$/i);
  if (googleSearch && googleSearch[1].trim()) {
    const q = googleSearch[1].trim();
    return requireBridge(`Поиск в Google: ${q}`, { action: 'chrome_search', query: q }, `Ищу в Google: ${q}.`);
  }

  // Open known websites — reuseExisting: true so open YouTube/etc. tabs are focused instead of duplicating!
  if (/(открой|зайди|запусти|включи|перейди)/i.test(lower)) {
    for (const site of KNOWN_SITES) {
      if (site.pattern.test(lower)) {
        return requireBridge(`Открыть ${site.label}`, { action: 'open_url', target: site.url, reuseExisting: true }, `Открываю ${site.label}.`);
      }
    }
  }

  // Create folder
  const folderMatch = text.match(/создай\s+папк[уи]\s+(?:(?:на\s+рабочем\s+столе|в\s+документах|в\s+загрузках)\s+)?(?:с\s+названием\s+|под\s+названием\s+|назови\s+)?(.+?)[.!?]*$/i);
  if (folderMatch && folderMatch[1].trim()) {
    const root = /документ/i.test(lower) ? 'Documents' : /загрузк/i.test(lower) ? 'Downloads' : 'Desktop';
    const name = folderMatch[1]
      .replace(/\s*(на\s+рабочем\s+столе|в\s+документах|в\s+загрузках)\s*$/i, '')
      .replace(/[<>:"/\\|?*«»"']/g, '_')
      .trim()
      .slice(0, 60);
    if (name) {
      return requireBridge(`Создать папку ${name}`, { action: 'create_folder', path: `${root}/${name}` }, `Создаю папку ${name}.`);
    }
  }

  // Open known desktop apps ("открой", "зайди в", "войди в", "перейди в", "запусти", "включи")
  if (/^(?:открой|запусти|включи|зайди\s+в|войди\s+в|перейди\s+в)\s+/i.test(lower) && lower.length < 56) {
    for (const app of INSTANT_APPS) {
      if (app.pattern.test(lower)) {
        return requireBridge(`Открыть ${app.label}`, { action: 'launch_app', target: app.target }, `Открываю ${app.label}.`);
      }
    }
  }

  return null;
}

function extractCitations(steps: unknown): SourceCitation[] {
  const seen = new Set<string>();
  const citations: SourceCitation[] = [];
  if (!Array.isArray(steps)) return citations;

  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as Record<string, unknown>;
    if (s.type === 'model_output' && Array.isArray(s.content)) {
      for (const block of s.content) {
        if (!block || typeof block !== 'object') continue;
        const b = block as Record<string, unknown>;
        if (b.type === 'text' && Array.isArray(b.annotations)) {
          for (const ann of b.annotations) {
            if (!ann || typeof ann !== 'object') continue;
            const a = ann as Record<string, unknown>;
            if (a.type === 'url_citation' && typeof a.url === 'string' && !seen.has(a.url)) {
              if (a.url.startsWith('http://') || a.url.startsWith('https://')) {
                seen.add(a.url);
                citations.push({
                  url: a.url,
                  title: typeof a.title === 'string' ? a.title : undefined,
                });
              }
            }
          }
        }
      }
    }
  }
  return citations;
}

function extractAllModelText(interaction: { output_text?: string; steps?: unknown }): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim().length > 0) {
    return interaction.output_text.trim();
  }
  if (!Array.isArray(interaction.steps)) return '';
  const parts: string[] = [];
  for (const step of interaction.steps) {
    if (step && typeof step === 'object' && (step as Record<string, unknown>).type === 'model_output') {
      const content = (step as Record<string, unknown>).content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block && typeof block === 'object' && (block as Record<string, unknown>).type === 'text') {
            const t = (block as Record<string, unknown>).text;
            if (typeof t === 'string') parts.push(t);
          }
        }
      }
    }
  }
  return parts.join('\n').trim();
}

export interface ChatRequestPayload {
  message: string;
  previousInteractionId?: string;
  historyFallback?: Array<{ role: 'user' | 'assistant'; text: string }>;
  bridgeConnected: boolean;
  screenFrame?: {
    mimeType: 'image/jpeg' | 'image/png';
    data: string;
  };
}

export interface ChatResponsePayload {
  reply: string;
  interactionId: string;
  sources: SourceCitation[];
  toolLogs: ToolExecutionLog[];
  documentsCreated: SavedDocument[];
  pendingConfirmation?: PendingConfirmation;
  autoWindowsActions: WindowsActionPayload[];
  searchFallbackNotice?: string;
}

interface UnaryInteraction {
  id: string;
  output_text?: string;
  output_audio?: { data?: string; mime_type?: string };
  steps?: unknown[];
}

function buildCompactInput(
  message: string,
  historyFallback?: Array<{ role: 'user' | 'assistant'; text: string }>
): string {
  if (!historyFallback || historyFallback.length === 0) return message;
  const compact = historyFallback
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Пользователь' : 'JARVIS'}: ${m.text.slice(0, 400)}`)
    .join('\n');
  return `Контекст:\n${compact}\n\nЗапрос пользователя: ${message}`;
}

export interface StreamEventHandlers {
  onDelta: (textChunk: string) => void;
  onStatus?: (statusText: string) => void;
}

export async function runJarvisChat(
  payload: ChatRequestPayload,
  streamHandlers?: StreamEventHandlers
): Promise<ChatResponsePayload> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Не настроен ключ GEMINI_API_KEY на сервере.');
  }

  // ULTRA-FAST PATH: Common OS, Chrome, website, search, volume, media, math & time commands execute in <5ms!
  const instant = tryInstantCommand(payload.message, payload.bridgeConnected);
  if (instant) {
    streamHandlers?.onDelta(instant.reply);
    return instant;
  }

  const intent = analyzeIntent(payload.message);
  const toolLogs: ToolExecutionLog[] = [];
  const documentsCreated: SavedDocument[] = [];
  const autoWindowsActions: WindowsActionPayload[] = [];
  let pendingConfirmation: PendingConfirmation | undefined;
  let searchFallbackNotice: string | undefined;
  const sourcesMap = new Map<string, SourceCitation>();

  const collectSources = (steps: unknown) => {
    for (const c of extractCitations(steps)) {
      if (!sourcesMap.has(c.url)) sourcesMap.set(c.url, c);
    }
  };

  const contextualSystem = `${JARVIS_SYSTEM_INSTRUCTION}\n\nСтатус локального Windows-моста: ${
    payload.bridgeConnected
      ? 'ПОДКЛЮЧЁН (ты можешь выполнять действия, кликать по экрану, нажимать клавиши и писать в Telegram).'
      : 'НЕ ПОДКЛЮЧЁН (если нужно действие на ПК, спокойно скажи запустить JARVIS из трея).'
  }\nКадр экрана пользователя: ${
    payload.screenFrame
      ? 'ПРИКРЕПЛЁН (ты реально видишь экран прямо сейчас. Если просят нажать или открыть элемент на экране — сразу вызывай click_screen с координатами 0..1000!).'
      : 'не прикреплён.'
  }`;

  const inputText = buildCompactInput(payload.message, payload.historyFallback);
  const modelInput: unknown = payload.screenFrame
    ? [
        {
          type: 'image',
          mime_type: payload.screenFrame.mimeType,
          data: payload.screenFrame.data,
        },
        {
          type: 'text',
          text: inputText,
        },
      ]
    : inputText;

  // FAST PATH: Greetings & plain Q&A without tools -> true SSE token streaming in ~0.5s!
  if (intent.isGreetingOnly || (!intent.needsWebSearch && !intent.needsUrlContext && !intent.needsFunctionTools)) {
    if (streamHandlers) {
      let fullText = '';
      let interactionId = '';

      const stream = await retryTransient(() =>
        withTimeout(
          ai.interactions.create({
            model: FAST_CHAT_MODEL,
            input: modelInput,
            system_instruction: contextualSystem,
            generation_config: { thinking_level: 'minimal' },
            stream: true,
            store: false,
          } as Parameters<typeof ai.interactions.create>[0]) as Promise<AsyncIterable<Record<string, unknown>>>,
          18_000,
          'ответ ИИ'
        )
      );

      for await (const event of stream) {
        const evType = event.event_type;
        if ((evType === 'interaction.created' || evType === 'interaction.completed') && event.interaction) {
          const id = (event.interaction as { id?: string }).id;
          if (id) interactionId = id;
        } else if (evType === 'step.delta') {
          const delta = event.delta as { type?: string; text?: string } | undefined;
          if (delta?.type === 'text' && delta.text) {
            fullText += delta.text;
            streamHandlers.onDelta(delta.text);
          }
        }
      }

      return {
        reply: fullText.trim() || 'На связи.',
        interactionId,
        sources: [],
        toolLogs: [],
        documentsCreated: [],
        autoWindowsActions: [],
      };
    }

    const res = (await retryTransient(() =>
      withTimeout(
        ai.interactions.create({
          model: FAST_CHAT_MODEL,
          input: modelInput,
          system_instruction: contextualSystem,
          generation_config: { thinking_level: 'minimal' },
          stream: false,
          store: false,
        } as Parameters<typeof ai.interactions.create>[0]),
        18_000,
        'ответ ИИ'
      )
    )) as UnaryInteraction;

    return {
      reply: extractAllModelText(res) || 'На связи.',
      interactionId: res.id,
      sources: [],
      toolLogs: [],
      documentsCreated: [],
      autoWindowsActions: [],
    };
  }

  // TOOL PATH: Build minimal required toolset (avoid burning google_search quota unnecessarily!)
  const activeTools: Array<Record<string, unknown>> = [];
  if (intent.needsUrlContext) {
    activeTools.push({ type: 'url_context' });
  }
  if (intent.needsFunctionTools) {
    activeTools.push(...FUNCTION_TOOLS);
  }

  let currentInteraction: UnaryInteraction | null = null;

  // Attempt live google_search ONLY when user explicitly asked for live internet info
  if (intent.needsWebSearch) {
    streamHandlers?.onStatus?.('Ищу актуальную информацию в сети…');
    try {
      currentInteraction = (await withTimeout(
        ai.interactions.create({
          model: FAST_CHAT_MODEL,
          input: inputText,
          system_instruction: contextualSystem,
          tools: [{ type: 'google_search' }, ...activeTools],
          generation_config: { thinking_level: 'minimal' },
          store: true,
          stream: false,
        } as Parameters<typeof ai.interactions.create>[0]),
        5_500,
        'поиск Google'
      )) as UnaryInteraction;
    } catch (err) {
      // Honest fallback when Google Search grounding hits free-tier quota or timeout
      if (isRateLimitError(err)) {
        searchFallbackNotice =
          'Лимит живого поиска Google на текущем API-ключе исчерпан — отвечаю кратко на основе встроенных знаний.';
      } else {
        searchFallbackNotice =
          'Живой поиск Google временно недоступен — отвечаю на основе встроенных знаний.';
      }
      streamHandlers?.onStatus?.('Формирую ответ без живого поиска…');
    }
  }

  // Run fast tool-enabled interaction if not already answered via search
  if (!currentInteraction) {
    streamHandlers?.onStatus?.('Планирую и выполняю задачу…');
    currentInteraction = (await retryTransient(() =>
      withTimeout(
        ai.interactions.create({
          model: FAST_CHAT_MODEL,
          input: modelInput,
          system_instruction: searchFallbackNotice
            ? `${contextualSystem}\n\nПримечание: живой поиск Google сейчас недоступен (${searchFallbackNotice}). Не выдумывай свежие ссылки.`
            : contextualSystem,
          tools: activeTools.length > 0 ? activeTools : undefined,
          generation_config: { thinking_level: 'minimal' },
          store: true,
          stream: false,
        } as Parameters<typeof ai.interactions.create>[0]),
        18_000,
        'выполнение задачи ИИ-агентом'
      )
    )) as UnaryInteraction;
  }

  collectSources(currentInteraction.steps);

  // Function-calling continuation loop (max 3 rounds, NO google_search re-attached!)
  for (let round = 0; round < 3; round++) {
    const steps = (currentInteraction.steps ?? []) as Array<Record<string, unknown>>;
    const functionCalls = steps.filter((s) => s.type === 'function_call');
    if (functionCalls.length === 0) break;

    const resultSteps: Array<{
      type: 'function_result';
      call_id: string;
      name: string;
      result: string;
    }> = [];

    for (const call of functionCalls) {
      const callId = String(call.id ?? crypto.randomUUID());
      const callName = String(call.name ?? '');
      const rawArgs = (call.arguments && typeof call.arguments === 'object'
        ? call.arguments
        : {}) as Record<string, unknown>;

      let toolOutput: Record<string, unknown>;

      if (callName === 'calculate') {
        const expr = String(rawArgs.expression ?? '');
        try {
          const calc = safeCalculate(expr);
          toolOutput = { status: 'ok', expression: calc.expression, result: calc.result, formatted: calc.formatted };
          toolLogs.push({
            id: callId,
            name: callName,
            label: ACTION_LABELS[callName],
            status: 'completed',
            detail: `${calc.expression} = ${calc.formatted}`,
            args: rawArgs,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Ошибка вычисления.';
          toolOutput = { status: 'error', error: msg };
          toolLogs.push({
            id: callId,
            name: callName,
            label: ACTION_LABELS[callName],
            status: 'failed',
            detail: msg,
            args: rawArgs,
          });
        }
      } else if (callName === 'create_document') {
        const title = String(rawArgs.title ?? 'Документ JARVIS').slice(0, 120);
        const content = String(rawArgs.content ?? '');
        const fmtRaw = String(rawArgs.format ?? 'md');
        const format: 'md' | 'txt' | 'html' = fmtRaw === 'txt' || fmtRaw === 'html' ? fmtRaw : 'md';
        const now = new Date().toISOString();
        const doc: SavedDocument = {
          id: crypto.randomUUID(),
          title,
          kind: 'document',
          format,
          content,
          createdAt: now,
          updatedAt: now,
        };
        documentsCreated.push(doc);
        toolOutput = {
          status: 'ok',
          documentId: doc.id,
          title: doc.title,
          format: doc.format,
          savedIn: 'Библиотека документов JARVIS (вкладка «Документы»)',
        };
        toolLogs.push({
          id: callId,
          name: callName,
          label: ACTION_LABELS[callName],
          status: 'completed',
          detail: `${doc.title}.${doc.format}`,
          args: { title: doc.title, format: doc.format },
        });
      } else if (callName === 'draft_message') {
        const channel = rawArgs.channel === 'telegram' ? 'telegram' : 'email';
        const recipient = rawArgs.recipient ? String(rawArgs.recipient).slice(0, 120) : undefined;
        const subject = String(rawArgs.subject ?? 'Новое сообщение').slice(0, 160);
        const body = String(rawArgs.body ?? '');
        const now = new Date().toISOString();
        const draft: SavedDocument = {
          id: crypto.randomUUID(),
          title: subject,
          kind: channel === 'telegram' ? 'telegram_draft' : 'email_draft',
          format: 'txt',
          content: body,
          recipient,
          createdAt: now,
          updatedAt: now,
        };
        documentsCreated.push(draft);
        pendingConfirmation = {
          id: crypto.randomUUID(),
          actionType: 'send_message',
          title: channel === 'telegram' ? 'Черновик Telegram готов' : 'Черновик письма готов',
          description: recipient
            ? `Получатель: ${recipient}. JARVIS не отправляет сообщения автоматически — подтвердите копирование в буфер обмена.`
            : 'JARVIS сохранил черновик. Подтвердите копирование для отправки вручную.',
          riskLevel: 'medium',
          draftDocument: draft,
          status: 'pending',
        };
        toolOutput = {
          status: 'draft_saved_awaiting_confirmation',
          channel,
          recipient,
          subject,
        };
        toolLogs.push({
          id: callId,
          name: callName,
          label: ACTION_LABELS[callName],
          status: 'pending_confirmation',
          detail: `${channel === 'telegram' ? 'Telegram' : 'Email'}: ${subject}`,
          args: { channel, recipient, subject },
        });
      } else if (callName === 'build_project') {
        const rawName = String(rawArgs.projectName ?? 'JarvisProject').trim();
        const safeFolder =
          rawName
            .replace(/[^a-zA-Zа-яА-ЯёЁ0-9_-]/g, '_')
            .replace(/_+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 48) || 'JarvisProject';
        const projSummary = String(rawArgs.summary ?? `Проект ${safeFolder}`).trim();
        const rawFiles = Array.isArray(rawArgs.files) ? rawArgs.files : [];
        const cleanFiles: Array<{ path: string; content: string }> = [];

        for (const f of rawFiles.slice(0, 12)) {
          if (!f || typeof f !== 'object') continue;
          const obj = f as Record<string, unknown>;
          const rawRel = String(obj.path ?? '').replace(/\\/g, '/').trim();
          if (!rawRel || rawRel.startsWith('/') || rawRel.includes('..') || /^[a-zA-Z]:/.test(rawRel)) continue;
          const safeRel = rawRel
            .split('/')
            .map((seg) => seg.replace(/[<>:"|?*]/g, '_').trim())
            .filter((seg) => seg && seg !== '.' && seg !== '..')
            .join('/');
          if (!safeRel) continue;
          cleanFiles.push({ path: safeRel, content: String(obj.content ?? '') });
        }

        if (cleanFiles.length === 0) {
          toolOutput = { status: 'error', error: 'Не передано ни одного корректного файла для проекта.' };
          toolLogs.push({
            id: callId,
            name: callName,
            label: ACTION_LABELS[callName],
            status: 'failed',
            detail: 'Пустой список файлов',
          });
        } else {
          // Always save a complete downloadable copy inside JARVIS Documents library
          const now = new Date().toISOString();
          const bundleMd = [
            `# ${safeFolder}`,
            '',
            projSummary,
            '',
            ...cleanFiles.flatMap((f) => [
              `## \`${f.path}\``,
              '',
              '```' + (f.path.split('.').pop() || ''),
              f.content,
              '```',
              '',
            ]),
          ].join('\n');
          documentsCreated.push({
            id: crypto.randomUUID(),
            title: `Проект_${safeFolder}`,
            kind: 'document',
            format: 'md',
            content: bundleMd,
            createdAt: now,
            updatedAt: now,
          });

          const basePath = `Desktop/${safeFolder}`;
          if (payload.bridgeConnected) {
            autoWindowsActions.push({ action: 'create_folder', path: basePath });
            for (const f of cleanFiles) {
              autoWindowsActions.push({
                action: 'create_file',
                path: `${basePath}/${f.path}`,
                content: f.content,
              });
            }
            const openEntryRaw = typeof rawArgs.openEntry === 'string' ? rawArgs.openEntry.replace(/\\/g, '/').trim() : '';
            const matchingEntry =
              cleanFiles.find((f) => f.path.toLowerCase() === openEntryRaw.toLowerCase()) ||
              cleanFiles.find((f) => f.path.toLowerCase().endsWith('index.html'));
            if (matchingEntry) {
              autoWindowsActions.push({
                action: 'open_document',
                path: `${basePath}/${matchingEntry.path}`,
              });
            }
            if (rawArgs.openInVscode === true || (!matchingEntry && cleanFiles.length > 0)) {
              autoWindowsActions.push({ action: 'launch_app', target: 'vscode' });
            }
            toolOutput = {
              status: 'project_built_and_dispatched',
              folder: basePath,
              fileCount: cleanFiles.length,
              summary: projSummary,
              opened: matchingEntry?.path || (rawArgs.openInVscode ? 'vscode' : undefined),
            };
            toolLogs.push({
              id: callId,
              name: callName,
              label: ACTION_LABELS[callName],
              status: 'completed',
              detail: `${safeFolder}: ${cleanFiles.length} файлов (${cleanFiles.map((f) => f.path).join(', ')})`,
              args: { projectName: safeFolder, fileCount: cleanFiles.length },
            });
          } else {
            toolOutput = {
              status: 'project_saved_library_only',
              folder: basePath,
              fileCount: cleanFiles.length,
              summary: projSummary,
            };
            toolLogs.push({
              id: callId,
              name: callName,
              label: ACTION_LABELS[callName],
              status: 'bridge_required',
              detail: `${safeFolder} (${cleanFiles.length} файлов сохранено в «Документы» — мост Windows отключён)`,
            });
          }
        }
      } else if (callName === 'windows_action') {
        const action = String(rawArgs.action ?? 'launch_app') as WindowsActionPayload['action'];
        const summary = String(rawArgs.summary ?? action);
        const winPayload: WindowsActionPayload = {
          action,
          target: typeof rawArgs.target === 'string' ? rawArgs.target : undefined,
          query: typeof rawArgs.query === 'string' ? rawArgs.query : undefined,
          path:
            typeof rawArgs.path === 'string' && rawArgs.path.trim()
              ? rawArgs.path.trim()
              : action === 'create_folder' && typeof rawArgs.target === 'string' && rawArgs.target.trim()
              ? rawArgs.target.trim()
              : action === 'create_folder' && typeof rawArgs.content === 'string' && rawArgs.content.trim()
              ? rawArgs.content.trim()
              : undefined,
          newName: typeof rawArgs.newName === 'string' ? rawArgs.newName : undefined,
          content: action === 'create_folder' ? undefined : typeof rawArgs.content === 'string' ? rawArgs.content : undefined,
          text: typeof rawArgs.text === 'string' ? rawArgs.text : undefined,
          steps: typeof rawArgs.steps === 'number' ? rawArgs.steps : undefined,
          volumeAction:
            rawArgs.volumeAction === 'up' || rawArgs.volumeAction === 'down' || rawArgs.volumeAction === 'mute'
              ? rawArgs.volumeAction
              : undefined,
          mediaAction:
            rawArgs.mediaAction === 'play_pause' || rawArgs.mediaAction === 'next' || rawArgs.mediaAction === 'prev'
              ? rawArgs.mediaAction
              : undefined,
          windowAction:
            rawArgs.windowAction === 'minimize' ||
            rawArgs.windowAction === 'maximize' ||
            rawArgs.windowAction === 'restore' ||
            rawArgs.windowAction === 'close' ||
            rawArgs.windowAction === 'focus' ||
            rawArgs.windowAction === 'back'
              ? rawArgs.windowAction
              : undefined,
          reuseExisting: rawArgs.reuseExisting === true ? true : undefined,
          x: typeof rawArgs.x === 'number' ? rawArgs.x : undefined,
          y: typeof rawArgs.y === 'number' ? rawArgs.y : undefined,
          button: rawArgs.button === 'right' ? 'right' : rawArgs.button === 'left' ? 'left' : undefined,
          doubleClick: rawArgs.doubleClick === true ? true : undefined,
          direction: rawArgs.direction === 'up' || rawArgs.direction === 'down' ? rawArgs.direction : undefined,
          amount: typeof rawArgs.amount === 'number' ? rawArgs.amount : undefined,
          hotkey: typeof rawArgs.hotkey === 'string' ? rawArgs.hotkey : undefined,
          contact: typeof rawArgs.contact === 'string' ? rawArgs.contact : undefined,
          sendNow: typeof rawArgs.sendNow === 'boolean' ? rawArgs.sendNow : undefined,
        };

        if (!payload.bridgeConnected) {
          toolOutput = {
            status: 'bridge_offline',
            requestedAction: winPayload,
            message:
              'Локальный мост Windows (127.0.0.1:47821) не подключён. Действие НЕ выполнялось.',
          };
          toolLogs.push({
            id: callId,
            name: callName,
            label: ACTION_LABELS[callName],
            status: 'bridge_required',
            detail: `${summary} (мост не подключён)`,
            args: rawArgs,
          });
        } else if (SENSITIVE_WINDOWS_ACTIONS.has(action)) {
          pendingConfirmation = {
            id: crypto.randomUUID(),
            actionType: action === 'delete_file' ? 'delete_file' : 'windows_action',
            title: `Подтверждение: ${summary}`,
            description: `Это действие изменит состояние вашего компьютера (${action}). Подтвердите выполнение.`,
            riskLevel: action === 'delete_file' ? 'high' : 'medium',
            windowsCommand: winPayload,
            status: 'pending',
          };
          toolOutput = { status: 'awaiting_user_confirmation' };
          toolLogs.push({
            id: callId,
            name: callName,
            label: ACTION_LABELS[callName],
            status: 'pending_confirmation',
            detail: summary,
            args: rawArgs,
          });
        } else {
          autoWindowsActions.push(winPayload);
          toolOutput = {
            status: 'dispatched_to_local_bridge',
            action: winPayload,
            note: 'Команда передана в локальный мост Windows. Не утверждай, что действие уже выполнено — скажи коротко «Передаю команду в Windows» (фактический результат появится сразу ниже).',
          };
          toolLogs.push({
            id: callId,
            name: callName,
            label: ACTION_LABELS[callName],
            status: 'completed',
            detail: summary,
            args: rawArgs,
          });
        }
      } else {
        toolOutput = { status: 'error', error: `Неизвестный инструмент: ${callName}` };
      }

      resultSteps.push({
        type: 'function_result',
        call_id: callId,
        name: callName,
        result: JSON.stringify(toolOutput),
      });
    }

    // FAST EXIT: If all tool calls were dispatched Windows actions, built projects, or confirmations, skip the slow 2nd LLM round-trip!
    const onlyInstantTools = resultSteps.every((step) => {
      try {
        const parsed = JSON.parse(step.result) as { status?: string };
        return (
          parsed.status === 'dispatched_to_local_bridge' ||
          parsed.status === 'project_built_and_dispatched' ||
          parsed.status === 'project_saved_library_only' ||
          parsed.status === 'awaiting_user_confirmation' ||
          parsed.status === 'draft_saved_awaiting_confirmation' ||
          parsed.status === 'bridge_offline'
        );
      } catch {
        return false;
      }
    });

    if (onlyInstantTools && round === 0) {
      let fastReply = '';
      const builtProj = resultSteps
        .map((s) => {
          try {
            return JSON.parse(s.result) as { status?: string; folder?: string; fileCount?: number; summary?: string; opened?: string };
          } catch {
            return {};
          }
        })
        .find((p) => p.status === 'project_built_and_dispatched' || p.status === 'project_saved_library_only');

      if (builtProj) {
        const folderName = String(builtProj.folder || 'Desktop').split('/').pop() || 'проект';
        if (builtProj.status === 'project_built_and_dispatched') {
          fastReply = `Готово! Проект ${folderName} из ${builtProj.fileCount} файлов создан на рабочем столе${builtProj.opened ? ' и открыт' : ''}. Копия сохранена в разделе «Документы».`;
        } else {
          fastReply = `Готово! Собрал проект ${folderName} из ${builtProj.fileCount} файлов и сохранил в «Документы». Подключите мост Windows, чтобы сразу записать его на рабочий стол.`;
        }
      } else if (autoWindowsActions.length > 0) {
        const summaries = toolLogs
          .filter((l) => l.name === 'windows_action' && l.status === 'completed' && l.detail)
          .map((l) => l.detail!);
        fastReply = summaries.length > 0 ? `Выполняю: ${summaries.join(', ')}.` : 'Выполняю команду на Windows.';
      } else if (pendingConfirmation) {
        fastReply = `${pendingConfirmation.title}. Нажмите подтверждение на экране.`;
      } else {
        fastReply = 'Мост Windows сейчас не подключён. Запустите JARVIS на компьютере.';
      }
      streamHandlers?.onDelta(fastReply);
      return {
        reply: fastReply,
        interactionId: currentInteraction.id,
        sources: Array.from(sourcesMap.values()),
        toolLogs,
        documentsCreated,
        pendingConfirmation,
        autoWindowsActions,
        searchFallbackNotice,
      };
    }

    currentInteraction = (await retryTransient(() =>
      withTimeout(
        ai.interactions.create({
          model: FAST_CHAT_MODEL,
          previous_interaction_id: currentInteraction!.id,
          input: resultSteps,
          system_instruction: contextualSystem,
          tools: FUNCTION_TOOLS,
          generation_config: { thinking_level: 'minimal' },
          store: true,
          stream: false,
        } as Parameters<typeof ai.interactions.create>[0]),
        14_000,
        'обработка результата инструмента'
      )
    )) as UnaryInteraction;

    collectSources(currentInteraction.steps);
  }

  let reply = extractAllModelText(currentInteraction) || 'Готово.';
  if (searchFallbackNotice && !reply.includes('лимит')) {
    reply = `${reply}\n\n_${searchFallbackNotice}_`;
  }

  streamHandlers?.onDelta(reply);

  return {
    reply,
    interactionId: currentInteraction.id,
    sources: Array.from(sourcesMap.values()),
    toolLogs,
    documentsCreated,
    pendingConfirmation,
    autoWindowsActions,
    searchFallbackNotice,
  };
}

export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' (блок кода) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[#*_>~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900);
}

export async function synthesizeRussianSpeech(
  text: string,
  voice: MaleVoiceId = 'Charon'
): Promise<{ audioBase64: string; mimeType: string; cached: boolean; engine: string }> {
  const cleanText = cleanTextForSpeech(text);
  if (!cleanText) {
    throw new Error('Нет текста для озвучивания.');
  }

  // Prefer ElevenLabs Flash v2.5 when configured (cached to save credits!)
  if (isElevenLabsReady()) {
    const elKey = `elevenlabs:${voice}:${cleanText}`;
    const elCached = ttsCache.get(elKey);
    if (elCached) {
      return { ...elCached, cached: true, engine: 'elevenlabs-cache' };
    }
    try {
      const mp3Buf = await synthesizeElevenLabsMp3(cleanText, voice);
      const result = {
        audioBase64: mp3Buf.toString('base64'),
        mimeType: 'audio/mpeg',
      };
      cacheTtsResult(elKey, result);
      return { ...result, cached: false, engine: 'elevenlabs-multilingual-v2' };
    } catch (err) {
      console.warn('[TTS] ElevenLabs unavailable, falling back to Edge Neural:', err instanceof Error ? err.message : 'error');
    }
  }

  const cacheKey = `edge:${voice}:${cleanText}`;
  const cached = ttsCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true, engine: 'edge-neural-cache' };
  }

  // Single consistent free neural male voice (no API key, no 10/day quota, no timbre switching!)
  const mp3Buf = await synthesizeEdgeNeuralMp3(cleanText, voice);
  const result = {
    audioBase64: mp3Buf.toString('base64'),
    mimeType: 'audio/mpeg',
  };
  cacheTtsResult(cacheKey, result);
  return { ...result, cached: false, engine: 'edge-neural-brian' };
}

export async function streamRussianSpeechPCM(
  text: string,
  voice: MaleVoiceId = 'Charon',
  onChunk: (chunk: Buffer, mimeType: string, engine: string) => void
): Promise<string> {
  const cleanText = cleanTextForSpeech(text);
  if (!cleanText) {
    throw new Error('Нет текста для озвучивания.');
  }

  // Prefer ElevenLabs Multilingual v2 with real-time chunk streaming (cached to save credits!)
  if (isElevenLabsReady()) {
    const elKey = `elevenlabs-stream:${voice}:${cleanText}`;
    const elCached = ttsCache.get(elKey);
    if (elCached && elCached.audioBase64) {
      onChunk(Buffer.from(elCached.audioBase64, 'base64'), elCached.mimeType, 'elevenlabs-cache');
      return 'elevenlabs-cache';
    }
    try {
      let emitted = false;
      const streamed = await streamElevenLabsAudio(cleanText, voice, (chunk, mimeType) => {
        emitted = true;
        onChunk(chunk, mimeType, 'elevenlabs-multilingual-v2');
      });
      if (streamed.buffer.byteLength < 1_500_000) {
        cacheTtsResult(elKey, {
          audioBase64: streamed.buffer.toString('base64'),
          mimeType: streamed.mimeType,
        });
      }
      if (emitted) return 'elevenlabs-multilingual-v2';
    } catch (err) {
      console.warn('[TTS stream] ElevenLabs unavailable, falling back to Edge Neural:', err instanceof Error ? err.message : 'error');
    }
  }

  const cacheKey = `edge:${voice}:${cleanText}`;
  const cachedMp3 = ttsCache.get(cacheKey);
  if (cachedMp3 && cachedMp3.audioBase64) {
    onChunk(Buffer.from(cachedMp3.audioBase64, 'base64'), cachedMp3.mimeType, 'edge-neural-cache');
    return 'edge-neural-cache';
  }

  // Consistent single neural male voice (zero API key, zero quota exhaustion, persistent socket!)
  const mp3Buf = await synthesizeEdgeNeuralMp3(cleanText, voice);
  cacheTtsResult(cacheKey, { audioBase64: mp3Buf.toString('base64'), mimeType: 'audio/mpeg' });
  onChunk(mp3Buf, 'audio/mpeg', 'edge-neural-brian');
  return 'edge-neural-brian';
}

export async function transcribeRussianAudio(
  audioBase64: string,
  mimeType: string
): Promise<string> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Не настроен ключ GEMINI_API_KEY на сервере.');
  }

  const interaction = (await retryTransient(
    () =>
      withTimeout(
        audioAi.interactions.create({
          model: TRANSCRIBE_MODEL,
          input: [
            {
              type: 'audio',
              data: audioBase64,
              mime_type: mimeType || 'audio/webm',
            },
            {
              type: 'text',
              text: 'Точно расшифруй речь на русском языке. Верни только произнесённый текст без пояснений и кавычек.',
            },
          ],
          store: false,
          stream: false,
        } as Parameters<typeof audioAi.interactions.create>[0]),
        15_000,
        'распознавание речи'
      ),
    1,
    350
  )) as UnaryInteraction;

  return (interaction.output_text || '').trim();
}

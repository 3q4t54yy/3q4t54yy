import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { safeCalculate } from './mathParser.ts';
import type {
  MaleVoiceId,
  PendingConfirmation,
  SavedDocument,
  SourceCitation,
  ToolExecutionLog,
  WindowsActionPayload,
} from '../src/types/jarvis.ts';

const apiKey = process.env.GEMINI_API_KEY;

// Fast conversational & tool model (benchmarked: ~500ms first token vs ~92s on helium)
const FAST_CHAT_MODEL = 'gemini-3.5-flash-lite';
const TTS_MODEL = 'gemini-3.8-flash-lite-tts';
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

const JARVIS_SYSTEM_INSTRUCTION = `Ты — JARVIS, персональный интеллектуальный десктоп-ассистент с естественным, спокойным, уверенным и интеллигентным мужским характером.

Правила:
1. Отвечай ИСКЛЮЧИТЕЛЬНО на русском языке. Лаконично, естественно, по делу — чтобы ответ хорошо звучал вслух (1–3 коротких предложения на обычные вопросы, структура в Markdown для сложных).
2. Помни контекст текущего разговора.
3. Для вычислений используй calculate.
4. Для создания отчётов, конспектов и текстовых файлов используй create_document.
5. Для писем и сообщений Telegram используй draft_message (никогда не отправляй автоматически).
6. Для реальных действий на Windows (открыть Chrome, YouTube, калькулятор, VS Code, папки, файлы, окна) используй windows_action.
   - Никогда не выдумывай успешное выполнение на Windows! Если мост Windows не подключён (bridge_offline), честно скажи об этом в 1 короткой фразе.
   - Для опасных действий (delete_file, close_app, type_text) система сама запросит подтверждение.
7. Если живой поиск в интернете недоступен из-за квоты, честно отметь это и ответь кратко на основе своих знаний.`;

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
            'system_info',
            'delete_file',
          ],
        },
        target: { type: 'string', description: 'Имя приложения (chrome, calculator, vscode, notepad, explorer, telegram) или URL.' },
        query: { type: 'string', description: 'Поисковый запрос или имя файла для поиска.' },
        path: { type: 'string', description: 'Путь к папке или файлу, например Desktop/Projects (обязательно для create_folder, create_file, rename_file, delete_file, open_document).' },
        newName: { type: 'string', description: 'Новое имя файла для rename_file.' },
        content: { type: 'string', description: 'ТОЛЬКО текстовое содержимое файла для create_file (не для папок).' },
        text: { type: 'string', description: 'Текст для ввода в активное окно (type_text).' },
        windowAction: { type: 'string', enum: ['minimize', 'maximize', 'restore', 'close', 'focus'] },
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
  windows_action: 'Команда Windows',
};

const SENSITIVE_WINDOWS_ACTIONS = new Set(['delete_file', 'close_app', 'type_text']);

// In-memory LRU cache for TTS WAV audio to save quota and give 0ms replay
const TTS_CACHE_MAX = 40;
const ttsCache = new Map<string, { audioBase64: string; mimeType: string }>();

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
    /(посчита|вычисл|умнож|раздел|плюс|минус|корень|процент|\d+\s*[+\-*/^×÷]\s*\d+|документ|сохрани|отч[её]т|заметк|конспект|письм|email|почт|телеграм|telegram|черновик|открой|запусти|закрой|сверни|папк|файл|переименуй|напечатай|введи\s+текст|chrome|хром|youtube|ютуб|калькулятор|блокнот|проводник|vscode|vs\s*code|редактор\s+кода|компьютер|windows|нагрузк|памят|процессор)/i.test(
      lower
    );

  return {
    isGreetingOnly: false,
    needsWebSearch,
    needsUrlContext: hasUrl,
    needsFunctionTools: needsFunctionTools || needsWebSearch,
  };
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
      ? 'ПОДКЛЮЧЁН (локальные действия Windows выполняются на ПК).'
      : 'НЕ ПОДКЛЮЧЁН (локальные команды ПК не выполняются; скажи кратко, что нужно запустить JARVIS Desktop из вкладки «Скачать»).'
  }`;

  const inputText = buildCompactInput(payload.message, payload.historyFallback);

  // FAST PATH: Greetings & plain Q&A without tools -> true SSE token streaming in ~0.5s!
  if (intent.isGreetingOnly || (!intent.needsWebSearch && !intent.needsUrlContext && !intent.needsFunctionTools)) {
    if (streamHandlers) {
      let fullText = '';
      let interactionId = '';

      const stream = await retryTransient(() =>
        withTimeout(
          ai.interactions.create({
            model: FAST_CHAT_MODEL,
            input: inputText,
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
        reply: fullText.trim() || 'К вашим услугам.',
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
          input: inputText,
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
      reply: extractAllModelText(res) || 'К вашим услугам.',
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
    currentInteraction = (await retryTransient(() =>
      withTimeout(
        ai.interactions.create({
          model: FAST_CHAT_MODEL,
          input: inputText,
          system_instruction: searchFallbackNotice
            ? `${contextualSystem}\n\nПримечание: живой поиск Google сейчас недоступен (${searchFallbackNotice}). Не выдумывай свежие ссылки.`
            : contextualSystem,
          tools: activeTools.length > 0 ? activeTools : undefined,
          generation_config: { thinking_level: 'minimal' },
          store: true,
          stream: false,
        } as Parameters<typeof ai.interactions.create>[0]),
        20_000,
        'выполнение команды'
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
          windowAction:
            rawArgs.windowAction === 'minimize' ||
            rawArgs.windowAction === 'maximize' ||
            rawArgs.windowAction === 'restore' ||
            rawArgs.windowAction === 'close' ||
            rawArgs.windowAction === 'focus'
              ? rawArgs.windowAction
              : undefined,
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
        18_000,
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
): Promise<{ audioBase64: string; mimeType: string; cached: boolean }> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Не настроен ключ GEMINI_API_KEY на сервере.');
  }

  const cleanText = cleanTextForSpeech(text);
  if (!cleanText) {
    throw new Error('Нет текста для озвучивания.');
  }

  const cacheKey = `${voice}:${cleanText}`;
  const cached = ttsCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const interaction = (await retryTransient(
    () =>
      withTimeout(
        audioAi.interactions.create({
          model: TTS_MODEL,
          input: [
            {
              type: 'text',
              text: cleanText,
              annotations: [
                {
                  type: 'speech_metadata',
                  style:
                    'Спокойный, уверенный, интеллигентный мужской голос персонального ассистента на русском языке',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ language: 'ru-RU', voice }],
          },
          store: false,
          stream: false,
        } as Parameters<typeof audioAi.interactions.create>[0]),
        15_000,
        'синтез речи'
      ),
    1,
    350
  )) as UnaryInteraction;

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('Сервис синтеза речи не вернул аудиопоток.');
  }

  const result = {
    audioBase64: audio.data,
    mimeType: audio.mime_type || 'audio/wav',
  };

  if (ttsCache.size >= TTS_CACHE_MAX) {
    const oldestKey = ttsCache.keys().next().value;
    if (oldestKey) ttsCache.delete(oldestKey);
  }
  ttsCache.set(cacheKey, result);

  return { ...result, cached: false };
}

export async function streamRussianSpeechPCM(
  text: string,
  voice: MaleVoiceId = 'Charon',
  onChunk: (pcmBuffer: Buffer) => void
): Promise<void> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('Не настроен ключ GEMINI_API_KEY на сервере.');
  }

  const cleanText = cleanTextForSpeech(text);
  if (!cleanText) {
    throw new Error('Нет текста для озвучивания.');
  }

  const stream = await withTimeout(
    audioAi.interactions.create({
      model: TTS_MODEL,
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style:
                'Спокойный, уверенный, интеллигентный мужской голос персонального ассистента на русском языке',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: 'ru-RU', voice }],
      },
      stream: true,
      store: false,
    } as Parameters<typeof audioAi.interactions.create>[0]) as Promise<AsyncIterable<Record<string, unknown>>>,
    15_000,
    'потоковый синтез речи'
  );

  for await (const event of stream) {
    if (event.event_type === 'step.delta') {
      const delta = event.delta as { type?: string; data?: string } | undefined;
      if (delta?.type === 'audio' && delta.data) {
        onChunk(Buffer.from(delta.data, 'base64'));
      }
    }
  }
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

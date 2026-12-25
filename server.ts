import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { z } from 'zod';
import {
  isRateLimitError,
  prewarmEdgeTts,
  runJarvisChat,
  streamRussianSpeechPCM,
  synthesizeRussianSpeech,
  transcribeRussianAudio,
} from './server/gemini.ts';
import { isElevenLabsConfigured } from './server/elevenlabs.ts';
import { buildWindowsPackage, PACKAGE_FILENAME } from './server/windowsPackage.ts';
import { fetchLatestWindowsRelease } from './server/githubRelease.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const chatSchema = z.object({
  message: z.string().min(1).max(8000),
  previousInteractionId: z.string().max(200).optional(),
  historyFallback: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().max(4000),
      })
    )
    .max(12)
    .optional(),
  bridgeConnected: z.boolean().default(false),
  screenFrame: z
    .object({
      mimeType: z.enum(['image/jpeg', 'image/png']),
      data: z.string().min(100).max(4_000_000),
    })
    .optional(),
});

const ttsSchema = z.object({
  text: z.string().min(1).max(2500),
  voice: z.enum(['Charon', 'Fenrir', 'Puck']).default('Charon'),
});

const transcribeSchema = z.object({
  audioBase64: z.string().min(16).max(12_000_000),
  mimeType: z
    .enum(['audio/webm', 'audio/wav', 'audio/mp3', 'audio/mpeg', 'audio/ogg', 'audio/mp4'])
    .default('audio/webm'),
});

function formatApiError(err: unknown): { status: number; error: string } {
  const raw = err instanceof Error ? err.message : 'Внутренняя ошибка сервера.';
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 502,
      error: 'Проверьте ключ GEMINI_API_KEY в панели Settings → Secrets.',
    };
  }
  if (isRateLimitError(err)) {
    return {
      status: 429,
      error: 'Достигнута квота запросов вашего API-ключа Gemini. Подождите 10–20 секунд или проверьте тариф в Google AI Studio.',
    };
  }
  return { status: 500, error: raw };
}

// Guard against accidental duplicate parallel requests for the exact same message
const inFlightChatKeys = new Map<string, number>();

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'jarvis-server',
      aiConfigured: Boolean(process.env.GEMINI_API_KEY),
      fastModel: 'gemini-3.5-flash-lite',
      elevenlabsConfigured: isElevenLabsConfigured(),
      ttsModel: isElevenLabsConfigured() ? 'elevenlabs-multilingual-v2' : 'edge-neural-brian-ru',
      windowsExeBuildSupported: false,
      windowsBuildReason:
        'Сервер работает на Linux без компилятора Windows PE (Inno Setup / NSIS).',
    });
  });

  // Fast streaming chat endpoint (SSE)
  app.post('/api/chat/stream', async (req, res) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Некорректные параметры запроса.' });
      return;
    }

    const dedupeKey = parsed.data.message.trim().toLowerCase();
    const now = Date.now();
    const prevTs = inFlightChatKeys.get(dedupeKey);
    if (prevTs && now - prevTs < 1500) {
      res.status(429).json({ error: 'Запрос уже обрабатывается. Подождите секунду.' });
      return;
    }
    inFlightChatKeys.set(dedupeKey, now);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 3000);

    try {
      const result = await runJarvisChat(parsed.data, {
        onDelta: (chunk) => writeEvent('delta', { text: chunk }),
        onStatus: (statusText) => writeEvent('status', { text: statusText }),
      });
      writeEvent('meta', result);
      writeEvent('done', { ok: true });
    } catch (err) {
      console.error('[/api/chat/stream]', err);
      const formatted = formatApiError(err);
      writeEvent('error', { status: formatted.status, error: formatted.error });
    } finally {
      clearInterval(heartbeat);
      inFlightChatKeys.delete(dedupeKey);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Unary chat endpoint (kept for direct callers)
  app.post('/api/chat', async (req, res) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Некорректные параметры запроса.' });
      return;
    }

    try {
      const result = await runJarvisChat(parsed.data);
      res.json(result);
    } catch (err) {
      console.error('[/api/chat]', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.error });
    }
  });

  // Progressive streaming PCM TTS (24kHz mono 16-bit LE — first chunk in ~480ms!)
  app.post('/api/tts/stream', async (req, res) => {
    const parsed = ttsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Некорректные параметры синтеза речи.' });
      return;
    }

    let sentAny = false;
    try {
      await streamRussianSpeechPCM(parsed.data.text, parsed.data.voice, (chunk, mimeType, engine) => {
        if (res.writableEnded || chunk.byteLength === 0) return;
        if (!sentAny) {
          res.setHeader('Content-Type', mimeType);
          res.setHeader('X-TTS-Engine', engine);
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('X-Accel-Buffering', 'no');
          res.flushHeaders?.();
          sentAny = true;
        }
        res.write(chunk);
      });
      if (!sentAny && !res.headersSent) {
        res.status(502).json({ error: 'Синтезатор речи вернул пустой аудиопоток.' });
        return;
      }
      if (!res.writableEnded) res.end();
    } catch (err) {
      console.error('[/api/tts/stream]', err);
      if (!sentAny && !res.headersSent) {
        const formatted = formatApiError(err);
        res.status(formatted.status).json({ error: formatted.error });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Cached unary WAV TTS fallback
  app.post('/api/tts', async (req, res) => {
    const parsed = ttsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Некорректные параметры синтеза речи.' });
      return;
    }

    try {
      const audio = await synthesizeRussianSpeech(parsed.data.text, parsed.data.voice);
      res.json(audio);
    } catch (err) {
      console.error('[/api/tts]', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.error });
    }
  });

  app.post('/api/transcribe', async (req, res) => {
    const parsed = transcribeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Некорректные аудиоданные.' });
      return;
    }

    try {
      const text = await transcribeRussianAudio(parsed.data.audioBase64, parsed.data.mimeType);
      res.json({ text });
    } catch (err) {
      console.error('[/api/transcribe]', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.error });
    }
  });

  app.get('/api/release/latest', async (_req, res) => {
    try {
      const release = await fetchLatestWindowsRelease();
      res.json(release);
    } catch (err) {
      console.error('[/api/release/latest]', err);
      res.status(500).json({
        available: false,
        repoConfigured: Boolean(process.env.GITHUB_RELEASE_REPO),
        reason: 'Не удалось получить информацию о последнем релизе.',
      });
    }
  });

  app.get('/api/package-info', async (_req, res) => {
    try {
      const { info } = await buildWindowsPackage();
      res.json(info);
    } catch (err) {
      console.error('[/api/package-info]', err);
      res.status(500).json({ error: 'Не удалось сформировать описание пакета.' });
    }
  });

  app.get('/api/download/jarvis-windows.zip', async (_req, res) => {
    try {
      const { buffer, info } = await buildWindowsPackage();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${PACKAGE_FILENAME}"`);
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.setHeader('X-Checksum-SHA256', info.sha256);
      res.send(buffer);
    } catch (err) {
      console.error('[/api/download/jarvis-windows.zip]', err);
      res.status(500).json({ error: 'Не удалось собрать архив JARVIS Windows Desktop.' });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const srcAssets = path.resolve(__dirname, 'src/assets');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
    }
    if (fs.existsSync(srcAssets)) {
      app.use('/src/assets', express.static(srcAssets));
    }
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JARVIS server running on http://0.0.0.0:${PORT}`);
    prewarmEdgeTts();
  });
}

startServer().catch((err) => {
  console.error('Failed to start JARVIS server:', err);
  process.exit(1);
});

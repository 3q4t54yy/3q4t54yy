import type { MaleVoiceId } from '../src/types/jarvis.ts';

// eleven_multilingual_v2 delivers dramatically cleaner, warmer, native Russian pronunciation
// than flash; we fall back automatically to eleven_flash_v2_5 if a plan restricts it.
const ELEVENLABS_PRIMARY_MODEL = 'eleven_multilingual_v2';
const ELEVENLABS_FALLBACK_MODEL = 'eleven_flash_v2_5';
const ELEVENLABS_PCM_FORMAT = 'pcm_24000';
const ELEVENLABS_MP3_FORMAT = 'mp3_44100_128';
const ELEVENLABS_MP3_FALLBACK_FORMAT = 'mp3_44100_64';
const SAFE_VOICE_ID_RE = /^[a-zA-Z0-9]{10,40}$/;

// Distinct, studio-grade multilingual male voices (fluent, natural Russian without robotic artifacts)
const DEFAULT_VOICE_IDS: Record<MaleVoiceId, string> = {
  Charon: 'onwK4e9ZLuTAKqWW03F9', // Daniel — calm, crisp, authoritative baritone (best default)
  Fenrir: 'nPczCjzI2devNBz1zQrb', // Brian — warm, deep, resonant male
  Puck: 'pNInz6obpgDQGcFmaJgB', // Adam — clear, confident modern male
};

let cooldownUntil = 0;

export function isElevenLabsConfigured(): boolean {
  return Boolean(process.env.ELEVENLABS_API_KEY?.trim());
}

export function isElevenLabsReady(): boolean {
  if (!isElevenLabsConfigured()) return false;
  return Date.now() >= cooldownUntil;
}

export function getElevenLabsVoiceId(voice: MaleVoiceId): string {
  // Always let Charon/Fenrir/Puck switch between distinct voices so the user's choice actually works!
  const chosen = DEFAULT_VOICE_IDS[voice];
  if (chosen && SAFE_VOICE_ID_RE.test(chosen)) {
    return chosen;
  }
  const custom = process.env.ELEVENLABS_VOICE_ID?.trim();
  if (custom && SAFE_VOICE_ID_RE.test(custom)) {
    return custom;
  }
  return DEFAULT_VOICE_IDS.Charon;
}

function getVoiceSettings(voice: MaleVoiceId) {
  // Balanced, crisp, human studio pacing (no rushed/garbled speech!)
  if (voice === 'Fenrir') {
    return { stability: 0.62, similarity_boost: 0.82, style: 0.06, use_speaker_boost: true, speed: 1.0 };
  }
  if (voice === 'Puck') {
    return { stability: 0.56, similarity_boost: 0.80, style: 0.08, use_speaker_boost: true, speed: 1.03 };
  }
  return { stability: 0.60, similarity_boost: 0.84, style: 0.05, use_speaker_boost: true, speed: 1.0 };
}

function markCooldown(status: number, bodyText: string): void {
  if (status === 401 || status === 403) {
    cooldownUntil = Date.now() + 5 * 60_000;
  } else if (status === 402 || (status === 429 && bodyText.toLowerCase().includes('quota'))) {
    cooldownUntil = Date.now() + 10 * 60_000;
  } else if (status === 429) {
    cooldownUntil = Date.now() + 25_000;
  }
}

async function fetchElevenLabsStream(
  text: string,
  voice: MaleVoiceId,
  modelId: string,
  outputFormat: string,
  timeoutMs: number
): Promise<Response> {
  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('ELEVENLABS_API_KEY is not configured');
  }

  const voiceId = getElevenLabsVoiceId(voice);
  if (!SAFE_VOICE_ID_RE.test(voiceId)) {
    throw new Error('Invalid ElevenLabs voice ID format');
  }

  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=${encodeURIComponent(outputFormat)}&optimize_streaming_latency=2`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const payload: Record<string, unknown> = {
    text,
    model_id: modelId,
    voice_settings: getVoiceSettings(voice),
  };
  // language_code is supported by turbo/flash v2.5 models (multilingual_v2 auto-detects Cyrillic natively)
  if (modelId !== ELEVENLABS_PRIMARY_MODEL) {
    payload.language_code = 'ru';
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: outputFormat.startsWith('pcm') ? 'application/octet-stream' : 'audio/mpeg',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const low = errBody.toLowerCase();
      // Do NOT cooldown for recoverable format/model mismatches
      if (!low.includes('output_format') && !low.includes('model_id') && !low.includes('language_code')) {
        markCooldown(res.status, errBody);
      }
      throw new Error(`ElevenLabs HTTP ${res.status}`);
    }

    return res;
  } finally {
    clearTimeout(timer);
  }
}

// Progressive real-time streaming: tries studio-grade multilingual v2 first, then fast fallbacks
export async function streamElevenLabsAudio(
  text: string,
  voice: MaleVoiceId,
  onChunk: (chunk: Buffer, mimeType: string) => void
): Promise<{ buffer: Buffer; mimeType: string }> {
  const attempts: Array<{ model: string; format: string; mimeType: string; timeoutMs: number }> = [
    { model: ELEVENLABS_PRIMARY_MODEL, format: ELEVENLABS_PCM_FORMAT, mimeType: 'audio/l16; rate=24000; channels=1', timeoutMs: 9_500 },
    { model: ELEVENLABS_PRIMARY_MODEL, format: ELEVENLABS_MP3_FORMAT, mimeType: 'audio/mpeg', timeoutMs: 9_500 },
    { model: ELEVENLABS_FALLBACK_MODEL, format: ELEVENLABS_PCM_FORMAT, mimeType: 'audio/l16; rate=24000; channels=1', timeoutMs: 7_500 },
    { model: ELEVENLABS_FALLBACK_MODEL, format: ELEVENLABS_MP3_FALLBACK_FORMAT, mimeType: 'audio/mpeg', timeoutMs: 7_500 },
  ];

  let res: Response | null = null;
  let mimeType = 'audio/l16; rate=24000; channels=1';
  let lastErr: unknown;

  for (const a of attempts) {
    try {
      res = await fetchElevenLabsStream(text, voice, a.model, a.format, a.timeoutMs);
      mimeType = a.mimeType;
      break;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('HTTP 401') || msg.includes('HTTP 402')) {
        throw err;
      }
    }
  }

  if (!res || !res.body) {
    throw lastErr instanceof Error ? lastErr : new Error('ElevenLabs returned empty stream');
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      const buf = Buffer.from(value);
      chunks.push(buf);
      totalBytes += buf.byteLength;
      onChunk(buf, mimeType);
    }
  }

  if (totalBytes < 200) {
    throw new Error('ElevenLabs returned empty audio');
  }

  return { buffer: Buffer.concat(chunks), mimeType };
}

export async function synthesizeElevenLabsMp3(
  text: string,
  voice: MaleVoiceId,
  timeoutMs = 9_500
): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetchElevenLabsStream(text, voice, ELEVENLABS_PRIMARY_MODEL, ELEVENLABS_MP3_FORMAT, timeoutMs);
  } catch {
    res = await fetchElevenLabsStream(text, voice, ELEVENLABS_FALLBACK_MODEL, ELEVENLABS_MP3_FALLBACK_FORMAT, timeoutMs);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength < 200) {
    throw new Error('ElevenLabs returned empty audio');
  }
  return buf;
}

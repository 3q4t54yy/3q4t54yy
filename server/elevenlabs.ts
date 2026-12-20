import type { MaleVoiceId } from '../src/types/jarvis.ts';

const ELEVENLABS_MODEL = 'eleven_flash_v2_5';
const ELEVENLABS_PCM_FORMAT = 'pcm_24000';
const ELEVENLABS_MP3_FORMAT = 'mp3_44100_64';
const SAFE_VOICE_ID_RE = /^[a-zA-Z0-9]{10,40}$/;

// Verified ElevenLabs premade male voices (multilingual — fluent Russian with eleven_flash_v2_5)
const DEFAULT_VOICE_IDS: Record<MaleVoiceId, string> = {
  Charon: 'JBFqnCBsd6RMkjVDRZzb', // George — warm, calm baritone (classic JARVIS)
  Fenrir: 'onwK4e9ZLuTAKqWW03F9', // Daniel — authoritative, steady broadcaster
  Puck: 'nPczCjzI2devNBz1zQrb', // Brian — deep, resonant modern male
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
  const custom = process.env.ELEVENLABS_VOICE_ID?.trim();
  if (custom && SAFE_VOICE_ID_RE.test(custom)) {
    return custom;
  }
  return DEFAULT_VOICE_IDS[voice] || DEFAULT_VOICE_IDS.Charon;
}

function getVoiceSettings(voice: MaleVoiceId) {
  // Snappy, natural JARVIS pacing (~1.12–1.16x so responses never feel sluggish!)
  if (voice === 'Fenrir') {
    return { stability: 0.5, similarity_boost: 0.78, style: 0.14, use_speaker_boost: true, speed: 1.14 };
  }
  if (voice === 'Puck') {
    return { stability: 0.42, similarity_boost: 0.75, style: 0.22, use_speaker_boost: true, speed: 1.16 };
  }
  return { stability: 0.46, similarity_boost: 0.8, style: 0.16, use_speaker_boost: true, speed: 1.12 };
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

  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=${encodeURIComponent(outputFormat)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: outputFormat.startsWith('pcm') ? 'application/octet-stream' : 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: ELEVENLABS_MODEL,
        language_code: 'ru',
        voice_settings: getVoiceSettings(voice),
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      // Do NOT cooldown for format mismatch (e.g., pcm_24000 unavailable on free tier)
      if (!errBody.toLowerCase().includes('output_format')) {
        markCooldown(res.status, errBody);
      }
      throw new Error(`ElevenLabs HTTP ${res.status}`);
    }

    return res;
  } finally {
    clearTimeout(timer);
  }
}

// Progressive real-time streaming: emits audio chunks immediately as ElevenLabs produces them!
export async function streamElevenLabsAudio(
  text: string,
  voice: MaleVoiceId,
  onChunk: (chunk: Buffer, mimeType: string) => void
): Promise<{ buffer: Buffer; mimeType: string }> {
  let res: Response;
  let mimeType = 'audio/l16; rate=24000; channels=1';

  try {
    res = await fetchElevenLabsStream(text, voice, ELEVENLABS_PCM_FORMAT, 7_500);
  } catch (err) {
    // Some plans only allow MP3 formats — seamlessly fall back to mp3_44100_64
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('HTTP 403') || msg.includes('HTTP 400') || msg.includes('HTTP 422')) {
      res = await fetchElevenLabsStream(text, voice, ELEVENLABS_MP3_FORMAT, 7_500);
      mimeType = 'audio/mpeg';
    } else {
      throw err;
    }
  }

  if (!res.body) {
    throw new Error('ElevenLabs returned empty stream');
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
  timeoutMs = 7_500
): Promise<Buffer> {
  const res = await fetchElevenLabsStream(text, voice, ELEVENLABS_MP3_FORMAT, timeoutMs);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength < 200) {
    throw new Error('ElevenLabs returned empty audio');
  }
  return buf;
}

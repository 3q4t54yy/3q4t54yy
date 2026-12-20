import { useCallback, useEffect, useRef, useState } from 'react';
import type { MaleVoiceId } from '../types/jarvis';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function stripMarkdownForSpeech(text: string): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[#*_>~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= 360) return cleaned;
  const slice = cleaned.slice(0, 360);
  const lastDot = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  return lastDot > 120 ? slice.slice(0, lastDot + 1) : slice;
}


export type TtsEngineLabel = 'elevenlabs' | 'neural-stream' | 'neural-mp3' | null;

interface UseJarvisVoiceOptions {
  voice: MaleVoiceId;
  volume: number;
  speakerMuted: boolean;
  micPrivacyLocked: boolean;
  continuous24x7: boolean;
  onTranscriptReady: (text: string) => void;
  onInterimStopCheck?: (text: string) => boolean;
  onVoiceError: (message: string) => void;
}

export function useJarvisVoice({
  voice,
  volume,
  speakerMuted,
  micPrivacyLocked,
  continuous24x7,
  onTranscriptReady,
  onInterimStopCheck,
  onVoiceError,
}: UseJarvisVoiceOptions) {
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [activeTtsEngine, setActiveTtsEngine] = useState<TtsEngineLabel>(null);
  const [recognitionEngine, setRecognitionEngine] = useState<'web-speech' | 'gemini-transcribe'>(
    () => (typeof window !== 'undefined' && getSpeechRecognitionCtor() ? 'web-speech' : 'gemini-transcribe')
  );

  // Real-time amplitude [0..1] read by JarvisOrb canvas
  const levelRef = useRef<number>(0);

  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mutedRef = useRef(speakerMuted);
  mutedRef.current = speakerMuted;
  const continuous24x7Ref = useRef(continuous24x7);
  continuous24x7Ref.current = continuous24x7;
  const micLockedRef = useRef(micPrivacyLocked);
  micLockedRef.current = micPrivacyLocked;
  const onTranscriptRef = useRef(onTranscriptReady);
  onTranscriptRef.current = onTranscriptReady;
  const onInterimStopRef = useRef(onInterimStopCheck);
  onInterimStopRef.current = onInterimStopCheck;
  const onErrorRef = useRef(onVoiceError);
  onErrorRef.current = onVoiceError;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const meterSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const meterAnalyserRef = useRef<AnalyserNode | null>(null);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const synthAbortRef = useRef<AbortController | null>(null);
  const playbackEpochRef = useRef<number>(0);

  const rafRef = useRef<number | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const utteranceDebounceTimerRef = useRef<number | null>(null);
  const transientErrorRef = useRef<string | null>(null);
  const isSpeakingRef = useRef<boolean>(false);
  const isSynthesizingRef = useRef<boolean>(false);
  const finalBufferRef = useRef<string>('');
  const latestCombinedRef = useRef<string>('');
  const cancelledRef = useRef<boolean>(false);
  const submittedTranscriptRef = useRef<boolean>(false);
  const speakingPulseTimerRef = useRef<number | null>(null);
  const startListeningRef = useRef<() => Promise<void>>(async () => {});

  // Update active volume immediately without interrupting playback (boosted cleanly via compressor)
  useEffect(() => {
    const effective = speakerMuted ? 0 : Math.max(0, Math.min(1, volume));
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = effective * 1.45;
    }
    if (audioElRef.current) {
      audioElRef.current.volume = effective;
    }
  }, [volume, speakerMuted]);

  // No browser speechSynthesis preload — JARVIS uses a single consistent neural male voice

  const ensureAudioContext = useCallback((): AudioContext | null => {
    try {
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioContext();
        gainNodeRef.current = null;
        compressorRef.current = null;
      }
      if (!gainNodeRef.current || gainNodeRef.current.context !== audioCtxRef.current) {
        const ctx = audioCtxRef.current;
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        comp.attack.value = 0.005;
        comp.release.value = 0.15;

        const gain = ctx.createGain();
        const effective = mutedRef.current ? 0 : Math.max(0, Math.min(1, volumeRef.current));
        gain.gain.value = effective * 1.45;

        gain.connect(comp);
        comp.connect(ctx.destination);
        compressorRef.current = comp;
        gainNodeRef.current = gain;
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  // Call synchronously inside any click/key handler to satisfy browser autoplay policy
  const unlockAudio = useCallback(() => {
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }, [ensureAudioContext]);

  const stopMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (speakingPulseTimerRef.current !== null) {
      window.clearInterval(speakingPulseTimerRef.current);
      speakingPulseTimerRef.current = null;
    }
    if (meterSourceRef.current) {
      try {
        meterSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      meterSourceRef.current = null;
    }
    if (meterAnalyserRef.current) {
      try {
        meterAnalyserRef.current.disconnect();
      } catch {
        // ignore
      }
      meterAnalyserRef.current = null;
    }
    levelRef.current = 0;
  }, []);

  const startSpeakingPulse = useCallback(() => {
    stopMeter();
    let tick = 0;
    speakingPulseTimerRef.current = window.setInterval(() => {
      tick += 0.35;
      levelRef.current = 0.25 + Math.abs(Math.sin(tick) * 0.45) + Math.random() * 0.15;
    }, 60);
  }, [stopMeter]);

  const releaseMicStream = useCallback(() => {
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
  }, []);

  const startStreamMeter = useCallback(
    (stream: MediaStream) => {
      try {
        const ctx = ensureAudioContext();
        if (!ctx) return;
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        stopMeter();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
        meterSourceRef.current = source;
        meterAnalyserRef.current = analyser;
        const data = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) sum += data[i];
          levelRef.current = Math.min(1, (sum / data.length / 255) * 2.2);
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch {
        // ignore metering errors
      }
    },
    [ensureAudioContext, stopMeter]
  );

  const interruptSpeech = useCallback(() => {
    playbackEpochRef.current += 1;

    if (synthAbortRef.current) {
      synthAbortRef.current.abort();
      synthAbortRef.current = null;
    }

    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current = [];

    if (audioElRef.current) {
      audioElRef.current.onended = null;
      audioElRef.current.onerror = null;
      audioElRef.current.pause();
      audioElRef.current.src = '';
      audioElRef.current = null;
    }

    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    isSpeakingRef.current = false;
    isSynthesizingRef.current = false;
    setIsSpeaking(false);
    setIsSynthesizing(false);
    setActiveTtsEngine(null);
    stopMeter();
  }, [stopMeter]);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (utteranceDebounceTimerRef.current !== null) {
      window.clearTimeout(utteranceDebounceTimerRef.current);
      utteranceDebounceTimerRef.current = null;
    }
  }, []);

  const stopListening = useCallback(() => {
    cancelledRef.current = true;
    clearRestartTimer();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    releaseMicStream();
    stopMeter();
    setIsListening(false);
    setInterimText('');
  }, [clearRestartTimer, releaseMicStream, stopMeter]);

  const finishRecordingAndTranscribe = useCallback(async (blob: Blob) => {
    try {
      setInterimText('Распознаю речь…');
      const arrayBuf = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);
      const mimeType = blob.type.includes('wav')
        ? 'audio/wav'
        : blob.type.includes('ogg')
        ? 'audio/ogg'
        : 'audio/webm';

      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ audioBase64: base64, mimeType }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось распознать речь.');
      }
      setInterimText('');
      if (data.text && String(data.text).trim()) {
        onTranscriptRef.current(String(data.text).trim());
      } else {
        onErrorRef.current('Речь не распознана. Попробуйте повторить ближе к микрофону.');
      }
    } catch (err) {
      setInterimText('');
      onErrorRef.current(err instanceof Error ? err.message : 'Ошибка распознавания речи.');
    }
  }, []);

  const startListening = useCallback(async () => {
    unlockAudio();
    clearRestartTimer();
    if (micLockedRef.current) {
      onErrorRef.current('Микрофон заблокирован переключателем приватности в настройках.');
      return;
    }

    // Avoid starting duplicate listeners if already actively listening
    if (recognitionRef.current) return;

    interruptSpeech();
    cancelledRef.current = false;
    submittedTranscriptRef.current = false;
    transientErrorRef.current = null;
    finalBufferRef.current = '';
    latestCombinedRef.current = '';
    setInterimText('');

    const Ctor = getSpeechRecognitionCtor();

    // Reuse active mic stream across 24/7 restarts so Chrome never flickers the mic icon
    let stream: MediaStream | null = mediaStreamRef.current;
    const hasLiveTrack = Boolean(stream && stream.getAudioTracks().some((t) => t.readyState === 'live'));
    if (!hasLiveTrack) {
      try {
        if (navigator.mediaDevices?.getUserMedia) {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          mediaStreamRef.current = stream;
        }
      } catch {
        stream = null;
        if (!Ctor) {
          onErrorRef.current('Не удалось получить доступ к микрофону. Разрешите доступ в браузере.');
          return;
        }
      }
    }
    if (stream) {
      startStreamMeter(stream);
    }

    if (Ctor) {
      setRecognitionEngine('web-speech');
      const rec = new Ctor();
      rec.lang = 'ru-RU';
      // Stay open continuously so natural mid-sentence pauses NEVER cut the user off!
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      recognitionRef.current = rec;
      setIsListening(true);

      const submitCompleteUtterance = (raw: string) => {
        const cleaned = raw.trim();
        if (!cleaned || cancelledRef.current || submittedTranscriptRef.current) return;
        submittedTranscriptRef.current = true;
        if (utteranceDebounceTimerRef.current !== null) {
          window.clearTimeout(utteranceDebounceTimerRef.current);
          utteranceDebounceTimerRef.current = null;
        }
        finalBufferRef.current = '';
        try {
          rec.stop();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
        stopMeter();
        setIsListening(false);
        setInterimText('');
        onTranscriptRef.current(cleaned);
      };

      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const transcript = res[0]?.transcript || '';
          if (res.isFinal) {
            finalBufferRef.current += `${transcript} `;
          } else {
            interim += transcript;
          }
        }
        const combined = (finalBufferRef.current + interim).trim();
        latestCombinedRef.current = combined;
        setInterimText(combined);

        // Instant 0ms voice stop detection on interim OR final transcript (never wait!)
        if (
          combined &&
          !cancelledRef.current &&
          !submittedTranscriptRef.current &&
          onInterimStopRef.current?.(combined)
        ) {
          submittedTranscriptRef.current = true;
          cancelledRef.current = true;
          if (utteranceDebounceTimerRef.current !== null) {
            window.clearTimeout(utteranceDebounceTimerRef.current);
            utteranceDebounceTimerRef.current = null;
          }
          finalBufferRef.current = '';
          latestCombinedRef.current = '';
          try {
            rec.abort();
          } catch {
            // ignore
          }
          recognitionRef.current = null;
          stopMeter();
          setIsListening(false);
          setInterimText('');
          return;
        }

        // Wait until user actually finishes the entire sentence (1.8s silence after last spoken word)
        if (combined && !cancelledRef.current && !submittedTranscriptRef.current) {
          if (utteranceDebounceTimerRef.current !== null) {
            window.clearTimeout(utteranceDebounceTimerRef.current);
          }
          utteranceDebounceTimerRef.current = window.setTimeout(() => {
            utteranceDebounceTimerRef.current = null;
            submitCompleteUtterance(latestCombinedRef.current || finalBufferRef.current || combined);
          }, 1800);
        }
      };

      rec.onerror = (event) => {
        if (event.error === 'no-speech' || event.error === 'aborted') return;
        transientErrorRef.current = event.error;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          cancelledRef.current = true;
          onErrorRef.current('Доступ к микрофону запрещён браузером.');
        } else if (event.error === 'audio-capture') {
          cancelledRef.current = true;
          onErrorRef.current('Микрофон не найден. Проверьте подключение гарнитуры.');
        } else if (event.error !== 'network') {
          onErrorRef.current(`Ошибка микрофона: ${event.error}`);
        }
      };

      rec.onend = () => {
        const finalText = finalBufferRef.current.trim();
        const errCode = transientErrorRef.current;
        transientErrorRef.current = null;
        if (utteranceDebounceTimerRef.current !== null) {
          window.clearTimeout(utteranceDebounceTimerRef.current);
          utteranceDebounceTimerRef.current = null;
        }
        recognitionRef.current = null;
        stopMeter();
        setInterimText('');

        if (!cancelledRef.current && !submittedTranscriptRef.current && (finalText || latestCombinedRef.current.trim())) {
          const toSend = (latestCombinedRef.current.trim() || finalText);
          submittedTranscriptRef.current = true;
          finalBufferRef.current = '';
          latestCombinedRef.current = '';
          setIsListening(false);
          onTranscriptRef.current(toSend);
          return;
        }

        // 24/7 hands-free loop: NEVER die on silence (no-speech) or transient network blip!
        if (
          !cancelledRef.current &&
          continuous24x7Ref.current &&
          !micLockedRef.current &&
          !isSpeakingRef.current &&
          !isSynthesizingRef.current
        ) {
          const delayMs = errCode === 'network' ? 1200 : 200;
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            if (
              !cancelledRef.current &&
              continuous24x7Ref.current &&
              !micLockedRef.current &&
              !isSpeakingRef.current &&
              !isSynthesizingRef.current
            ) {
              void startListeningRef.current();
            }
          }, delayMs);
          return;
        }

        releaseMicStream();
        setIsListening(false);
      };

      try {
        rec.start();
        return;
      } catch {
        recognitionRef.current = null;
        if (continuous24x7Ref.current && !cancelledRef.current && !micLockedRef.current) {
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            void startListeningRef.current();
          }, 500);
          return;
        }
        releaseMicStream();
        stopMeter();
        setIsListening(false);
      }
    }

    if (stream && typeof MediaRecorder !== 'undefined') {
      setRecognitionEngine('gemini-transcribe');
      recordedChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      setIsListening(true);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        mediaRecorderRef.current = null;
        releaseMicStream();
        stopMeter();
        setIsListening(false);
        if (!cancelledRef.current && chunks.length > 0) {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          void finishRecordingAndTranscribe(blob);
        }
      };

      recorder.start();
    } else {
      releaseMicStream();
      stopMeter();
      onErrorRef.current('Ваш браузер не поддерживает запись аудио.');
    }
  }, [clearRestartTimer, finishRecordingAndTranscribe, interruptSpeech, releaseMicStream, startStreamMeter, stopMeter, unlockAudio]);

  startListeningRef.current = startListening;

  const stopRecordingForSubmit = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      cancelledRef.current = false;
      mediaRecorderRef.current.stop();
      return;
    }
    if (recognitionRef.current) {
      cancelledRef.current = false;
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
    }
  }, []);

  // Fallback #1: Direct plain <audio> WAV/MP3 neural playback (never routed through suspended AudioContext!)
  const speakWithUnaryWav = useCallback(
    async (cleanText: string, epoch: number, signal: AbortSignal, onDone?: () => void): Promise<boolean> => {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText, voice }),
        signal,
      });
      if (!res.ok) return false;
      const data = await res.json();
      if (!data.audioBase64 || epoch !== playbackEpochRef.current) return false;

      const byteChars = atob(data.audioBase64);
      const bytes = new Uint8Array(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) {
        bytes[i] = byteChars.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;

      const audio = new Audio(url);
      audio.volume = mutedRef.current ? 0 : Math.max(0, Math.min(1, volumeRef.current));
      audioElRef.current = audio;

      audio.onended = () => {
        if (epoch !== playbackEpochRef.current) return;
        isSpeakingRef.current = false;
        setIsSpeaking(false);
        setActiveTtsEngine(null);
        stopMeter();
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
          audioUrlRef.current = null;
        }
        audioElRef.current = null;
        onDone?.();
      };

      audio.onerror = () => {
        if (epoch !== playbackEpochRef.current) return;
        isSpeakingRef.current = false;
        isSynthesizingRef.current = false;
        setIsSpeaking(false);
        setIsSynthesizing(false);
        setActiveTtsEngine(null);
        stopMeter();
        if (audioUrlRef.current) {
          URL.revokeObjectURL(audioUrlRef.current);
          audioUrlRef.current = null;
        }
        audioElRef.current = null;
        onDone?.();
      };

      isSynthesizingRef.current = false;
      isSpeakingRef.current = true;
      setIsSynthesizing(false);
      setIsSpeaking(true);
      const unaryEngine = String(data.engine || '');
      setActiveTtsEngine(unaryEngine.includes('elevenlabs') ? 'elevenlabs' : 'neural-mp3');
      startSpeakingPulse();
      await audio.play();
      return true;
    },
    [startSpeakingPulse, stopMeter, voice]
  );

  // Primary: Ultra-fast streaming 24kHz PCM TTS (first sound in ~480ms!)
  const speak = useCallback(
    async (text: string, onDone?: () => void) => {
      interruptSpeech();
      if (mutedRef.current) {
        onDone?.();
        return;
      }

      const cleanText = stripMarkdownForSpeech(text);
      if (!cleanText) {
        onDone?.();
        return;
      }

      const epoch = playbackEpochRef.current;
      const controller = new AbortController();
      synthAbortRef.current = controller;
      isSynthesizingRef.current = true;
      setIsSynthesizing(true);
      clearRestartTimer();
      // Pause recognition while JARVIS speaks so it never echoes its own voice
      if (recognitionRef.current) {
        cancelledRef.current = true;
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
        setIsListening(false);
      }

      // Ensure AudioContext is unlocked for streaming PCM
      const ctx = ensureAudioContext();
      if (ctx && ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          // Will fall back to WAV / browser voice
        }
      }

      // Attempt fast neural stream (handles both 24kHz PCM from Gemini AND neural MP3 from Edge fallback!)
      if (ctx && gainNodeRef.current && ctx.state === 'running') {
        const streamTimeout = window.setTimeout(() => {
          if (!isSpeakingRef.current && epoch === playbackEpochRef.current) {
            controller.abort();
          }
        }, 7000);
        try {
          const res = await fetch('/api/tts/stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: cleanText, voice }),
            signal: controller.signal,
          });

          const contentType = (res.headers.get('content-type') || '').toLowerCase();
          const streamEngine = (res.headers.get('x-tts-engine') || '').toLowerCase();

          if (res.ok && res.body && contentType.includes('audio/mpeg')) {
            const arr = await res.arrayBuffer();
            window.clearTimeout(streamTimeout);
            if (epoch !== playbackEpochRef.current) return;
            const decoded = await ctx.decodeAudioData(arr.slice(0));
            const src = ctx.createBufferSource();
            src.buffer = decoded;
            src.connect(gainNodeRef.current);
            activeSourcesRef.current.push(src);
            isSynthesizingRef.current = false;
            isSpeakingRef.current = true;
            setIsSynthesizing(false);
            setIsSpeaking(true);
            setActiveTtsEngine(streamEngine.includes('elevenlabs') ? 'elevenlabs' : 'neural-stream');
            startSpeakingPulse();
            src.onended = () => {
              if (epoch !== playbackEpochRef.current) return;
              activeSourcesRef.current = [];
              isSpeakingRef.current = false;
              setIsSpeaking(false);
              setActiveTtsEngine(null);
              stopMeter();
              onDone?.();
            };
            src.start(0);
            return;
          }

          if (res.ok && res.body) {
            const reader = res.body.getReader();
            let leftover = new Uint8Array(0);
            let nextStartTime = ctx.currentTime + 0.04;
            let playedAny = false;
            const sampleRate = 24000;

            while (true) {
              const { value, done } = await reader.read();
              if (done || epoch !== playbackEpochRef.current) break;
              if (!value || value.byteLength === 0) continue;

              const combined = new Uint8Array(leftover.byteLength + value.byteLength);
              combined.set(leftover, 0);
              combined.set(value, leftover.byteLength);

              const evenLength = combined.byteLength - (combined.byteLength % 2);
              leftover = combined.slice(evenLength);
              if (evenLength === 0) continue;

              const sampleCount = evenLength / 2;
              const pcmBuffer = ctx.createBuffer(1, sampleCount, sampleRate);
              const channel = pcmBuffer.getChannelData(0);
              const view = new DataView(combined.buffer, combined.byteOffset, evenLength);

              let sumAbs = 0;
              for (let i = 0; i < sampleCount; i++) {
                const s = view.getInt16(i * 2, true) / 32768;
                channel[i] = s;
                sumAbs += Math.abs(s);
              }
              levelRef.current = Math.min(1, (sumAbs / sampleCount) * 4.5);

              const src = ctx.createBufferSource();
              src.buffer = pcmBuffer;
              src.connect(gainNodeRef.current);

              const startAt = Math.max(nextStartTime, ctx.currentTime + 0.01);
              src.start(startAt);
              nextStartTime = startAt + pcmBuffer.duration;
              activeSourcesRef.current.push(src);

              if (!playedAny) {
                playedAny = true;
                window.clearTimeout(streamTimeout);
                isSynthesizingRef.current = false;
                isSpeakingRef.current = true;
                setIsSynthesizing(false);
                setIsSpeaking(true);
                setActiveTtsEngine(streamEngine.includes('elevenlabs') ? 'elevenlabs' : 'neural-stream');
              }
            }

            window.clearTimeout(streamTimeout);
            if (playedAny && epoch === playbackEpochRef.current) {
              const remainingMs = Math.max(0, (nextStartTime - ctx.currentTime) * 1000);
              window.setTimeout(() => {
                if (epoch !== playbackEpochRef.current) return;
                activeSourcesRef.current = [];
                isSpeakingRef.current = false;
                setIsSpeaking(false);
                setActiveTtsEngine(null);
                stopMeter();
                onDone?.();
              }, remainingMs + 40);
              return;
            }
          }
          window.clearTimeout(streamTimeout);
        } catch {
          window.clearTimeout(streamTimeout);
          if (epoch !== playbackEpochRef.current) return;
        }
      }

      if (epoch !== playbackEpochRef.current) return;

      // Single consistent neural fallback (/api/tts uses Gemini + Edge Neural Dmitry — NEVER robotic browser SAPI!)
      const wavController = new AbortController();
      const wavTimer = window.setTimeout(() => wavController.abort(), 7500);
      try {
        const wavOk = await speakWithUnaryWav(cleanText, epoch, wavController.signal, onDone);
        window.clearTimeout(wavTimer);
        if (wavOk) return;
      } catch {
        window.clearTimeout(wavTimer);
        if (epoch !== playbackEpochRef.current) return;
      }

      // If all neural TTS engines are momentarily offline, stay silent instead of switching to cheap robotic voice
      // and keep the 24/7 loop alive!
      isSynthesizingRef.current = false;
      isSpeakingRef.current = false;
      setIsSynthesizing(false);
      setIsSpeaking(false);
      setActiveTtsEngine(null);
      stopMeter();
      onErrorRef.current('Нейроголос временно недоступен. Попробуйте ещё раз через секунду.');
      onDone?.();
    },
    [clearRestartTimer, ensureAudioContext, interruptSpeech, speakWithUnaryWav, startSpeakingPulse, stopMeter, voice]
  );

  const testVoice = useCallback(() => {
    unlockAudio();
    void speak('Связь установлена. Я Джарвис, готов к работе.');
  }, [speak, unlockAudio]);

  // Only tear down AudioContext on real component unmount (fixes premature AudioContext close bug!)
  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
      playbackEpochRef.current += 1;
      if (synthAbortRef.current) synthAbortRef.current.abort();
      for (const src of activeSourcesRef.current) {
        try {
          src.stop();
        } catch {
          // ignore
        }
      }
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (mediaStreamRef.current) {
        for (const t of mediaStreamRef.current.getTracks()) t.stop();
      }
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (speakingPulseTimerRef.current !== null) {
        window.clearInterval(speakingPulseTimerRef.current);
      }
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  return {
    isListening,
    isSpeaking,
    isSynthesizing,
    interimText,
    activeTtsEngine,
    recognitionEngine,
    levelRef,
    unlockAudio,
    startListening,
    stopListening,
    stopRecordingForSubmit,
    speak,
    testVoice,
    interruptSpeech,
  };
}

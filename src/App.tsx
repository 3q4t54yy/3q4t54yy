import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic, MicOff, Power, Square } from 'lucide-react';
import type {
  AppTab,
  AssistantMode,
  BridgeHealth,
  ChatMessage,
  JarvisSettings,
  PendingConfirmation,
  SavedDocument,
  SidePanelTab,
  WindowsActionPayload,
} from './types/jarvis';
import { useJarvisVoice } from './hooks/useJarvisVoice';
import { useScreenVision } from './hooks/useScreenVision';
import {
  dispatchWindowsAction,
  fetchWindowsScreenFrame,
  probeWindowsBridge,
  stopWindowsBridge,
} from './lib/bridgeClient';
import { playActivateChime, playAlertChime, playCompleteChime, playStopChime } from './lib/starkSfx';
import { AssistantView } from './components/AssistantView';
import { DocumentsView } from './components/DocumentsView';
import { FeaturesView } from './components/FeaturesView';
import { DownloadView } from './components/DownloadView';

const STORAGE_MESSAGES_KEY = 'jarvis_messages_v1';
const STORAGE_DOCS_KEY = 'jarvis_documents_v1';
const STORAGE_SETTINGS_KEY = 'jarvis_settings_v1';
const STORAGE_PREV_ID_KEY = 'jarvis_interaction_id_v1';
const STORAGE_CONTINUOUS_MIGRATED_KEY = 'jarvis_continuous_migrated_v2';
const STORAGE_VOICE_FIX_KEY = 'jarvis_voice_fix_v3';

const DEFAULT_SETTINGS: JarvisSettings = {
  voice: 'Charon',
  volume: 0.9,
  speakerMuted: false,
  autoSpeak: true,
  continuousMode: true,
  backgroundMode: true,
  micPrivacyLocked: false,
  shortcut: 'Alt+J',
  bridgeUrl: 'http://127.0.0.1:47821',
  bridgeToken: '',
};

const STOP_VOICE_PATTERN =
  /^(?:эй\s+|ну\s+|да\s+|а\s+)?(?:(?:джарвис|jarvis|джарвиз|джервис)[,.:!\s]+)?(?:(?:стоп|stop|остановись|останови|астанавись|астанави|замолчи|тихо|молчи|хватит|пауза|тохта|тўхта|to'?xta)(?:\s+(?:стоп|stop|уже|пожалуйста|хватит|замолчи|говорить|слушать|всё|все))?|перестань\s+слушать|выключи\s+микрофон|отключи\s+микрофон)(?:[,.:!\s]+(?:джарвис|jarvis|джарвиз|джервис|пожалуйста|уже))*[.!?]*$/i;

function isStopVoiceCommand(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned || cleaned.length > 64) return false;
  return STOP_VOICE_PATTERN.test(cleaned);
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('assistant');
  const [sideTab, setSideTab] = useState<SidePanelTab>('settings');
  const [exited, setExited] = useState(false);
  const [voiceSessionActive, setVoiceSessionActive] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    readStorage<ChatMessage[]>(STORAGE_MESSAGES_KEY, [])
  );
  const [documents, setDocuments] = useState<SavedDocument[]>(() =>
    readStorage<SavedDocument[]>(STORAGE_DOCS_KEY, [])
  );
  const [settings, setSettings] = useState<JarvisSettings>(() => {
    const saved = readStorage<Partial<JarvisSettings>>(STORAGE_SETTINGS_KEY, {});
    let shouldMigrateContinuous = false;
    let shouldMigrateVoice = false;
    try {
      if (!window.localStorage.getItem(STORAGE_CONTINUOUS_MIGRATED_KEY)) {
        window.localStorage.setItem(STORAGE_CONTINUOUS_MIGRATED_KEY, '1');
        shouldMigrateContinuous = true;
      }
      if (!window.localStorage.getItem(STORAGE_VOICE_FIX_KEY)) {
        window.localStorage.setItem(STORAGE_VOICE_FIX_KEY, '1');
        shouldMigrateVoice = true;
      }
    } catch {
      // ignore storage errors
    }
    const merged: JarvisSettings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      ...(shouldMigrateContinuous ? { continuousMode: true } : {}),
    };
    if (shouldMigrateVoice) {
      merged.autoSpeak = true;
      merged.speakerMuted = false;
      merged.continuousMode = true;
      merged.volume = Math.max(merged.volume ?? 0.9, 0.9);
    }
    return merged;
  });
  const [previousInteractionId, setPreviousInteractionId] = useState<string | undefined>(() => {
    try {
      return window.localStorage.getItem(STORAGE_PREV_ID_KEY) || undefined;
    } catch {
      return undefined;
    }
  });

  const [isThinking, setIsThinking] = useState(false);
  const [thinkingStatus, setThinkingStatus] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealth>({
    connected: false,
    checking: false,
  });

  const inFlightRef = useRef(false);
  const chatAbortRef = useRef<AbortController | null>(null);
  const voicePausedRef = useRef(true);
  const voiceSessionRef = useRef(false);
  const continuousRef = useRef(settings.continuousMode);
  continuousRef.current = settings.continuousMode;
  const autoSpeakRef = useRef(settings.autoSpeak);
  autoSpeakRef.current = settings.autoSpeak;
  const speakerMutedRef = useRef(settings.speakerMuted);
  speakerMutedRef.current = settings.speakerMuted;
  const bridgeHealthRef = useRef(bridgeHealth);
  bridgeHealthRef.current = bridgeHealth;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const prevIdRef = useRef(previousInteractionId);
  prevIdRef.current = previousInteractionId;

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_MESSAGES_KEY, JSON.stringify(messages.slice(-60)));
    } catch {
      // ignore quota errors
    }
  }, [messages]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_DOCS_KEY, JSON.stringify(documents));
    } catch {
      // ignore quota errors
    }
  }, [documents]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore quota errors
    }
  }, [settings]);

  useEffect(() => {
    try {
      if (previousInteractionId) {
        window.localStorage.setItem(STORAGE_PREV_ID_KEY, previousInteractionId);
      } else {
        window.localStorage.removeItem(STORAGE_PREV_ID_KEY);
      }
    } catch {
      // ignore
    }
  }, [previousInteractionId]);

  const handleCheckBridge = useCallback(async () => {
    const { bridgeUrl, bridgeToken } = settingsRef.current;
    setBridgeHealth((prev) => ({ ...prev, checking: true, error: undefined }));
    const health = await probeWindowsBridge(bridgeUrl, bridgeToken);
    setBridgeHealth(health);
  }, []);

  useEffect(() => {
    // Auto-pair seamlessly when launched from JARVIS Desktop (#bridgeToken=...)
    let tokenFromHash = '';
    try {
      const hash = window.location.hash || '';
      if (hash.includes('bridgeToken=')) {
        const params = new URLSearchParams(hash.replace(/^#/, ''));
        tokenFromHash = (params.get('bridgeToken') || '').trim();
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {
      // ignore hash parse issues
    }

    if (tokenFromHash) {
      setSettings((prev) => ({
        ...prev,
        bridgeUrl: 'http://127.0.0.1:47821',
        bridgeToken: tokenFromHash,
      }));
      void probeWindowsBridge('http://127.0.0.1:47821', tokenFromHash).then((health) => {
        setBridgeHealth(health);
      });
    } else if (settingsRef.current.bridgeToken.trim()) {
      void handleCheckBridge();
    }

    // Keep real Windows telemetry (CPU/RAM) fresh every 15s while paired
    const timer = window.setInterval(() => {
      if (settingsRef.current.bridgeToken.trim()) {
        void handleCheckBridge();
      }
    }, 15000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendMessageRef = useRef<(text: string) => void>(() => {});
  const stopVoiceRef = useRef<(spokenText?: string) => void>(() => {});

  const handleVoiceError = useCallback((msg: string) => {
    setErrorNotice(msg);
  }, []);

  const voice = useJarvisVoice({
    voice: settings.voice,
    volume: settings.volume,
    speakerMuted: settings.speakerMuted,
    micPrivacyLocked: settings.micPrivacyLocked,
    continuous24x7: settings.continuousMode && voiceSessionActive,
    onTranscriptReady: (text) => sendMessageRef.current(text),
    onInterimStopCheck: (interim) => {
      if (isStopVoiceCommand(interim)) {
        stopVoiceRef.current(interim);
        return true;
      }
      return false;
    },
    onVoiceError: handleVoiceError,
  });

  const screenVision = useScreenVision();
  const screenVisionRef = useRef(screenVision);
  screenVisionRef.current = screenVision;

  useEffect(() => {
    if (screenVision.error) {
      setErrorNotice(screenVision.error);
      screenVision.clearError();
    }
  }, [screenVision]);

  const executeStopVoice = useCallback(
    (spokenText?: string) => {
      voicePausedRef.current = true;
      voiceSessionRef.current = false;
      setVoiceSessionActive(false);
      if (chatAbortRef.current) {
        chatAbortRef.current.abort();
        chatAbortRef.current = null;
      }
      inFlightRef.current = false;
      voice.stopListening();
      voice.interruptSpeech();
      playStopChime(speakerMutedRef.current, settingsRef.current.volume);
      setIsThinking(false);
      setThinkingStatus(null);
      setErrorNotice(null);
      const userEntry = spokenText
        ? [
            {
              id: crypto.randomUUID(),
              role: 'user' as const,
              text: spokenText,
              timestamp: new Date().toISOString(),
            },
          ]
        : [];
      setMessages((prev) => [
        ...prev,
        ...userEntry,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: 'Остановился. Нажмите на сферу, чтобы снова включить голос.',
          timestamp: new Date().toISOString(),
        },
      ]);
    },
    [voice]
  );

  stopVoiceRef.current = executeStopVoice;

  const handleSendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text) return;

      // Instant voice stop command ALWAYS works — even while thinking or speaking!
      if (isStopVoiceCommand(text)) {
        executeStopVoice(text);
        return;
      }

      if (inFlightRef.current) return;

      // Unlock audio synchronously inside user gesture path so TTS is never silenced
      voice.unlockAudio();
      voice.interruptSpeech();
      setErrorNotice(null);
      setExited(false);

      if (voiceSessionRef.current) {
        voicePausedRef.current = false;
      }
      inFlightRef.current = true;
      const controller = new AbortController();
      chatAbortRef.current = controller;

      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'user',
        text,
        timestamp: new Date().toISOString(),
      };
      const assistantMsgId = crypto.randomUUID();

      setMessages((prev) => [
        ...prev,
        userMsg,
        {
          id: assistantMsgId,
          role: 'assistant',
          text: '',
          timestamp: new Date().toISOString(),
        },
      ]);
      setIsThinking(true);
      setThinkingStatus('Обрабатываю запрос…');

      const updateAssistant = (updater: (msg: ChatMessage) => ChatMessage) => {
        setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? updater(m) : m)));
      };

      try {
        const historyFallback = messagesRef.current
          .filter((m) => !m.error && m.text.trim().length > 0)
          .slice(-6)
          .map((m) => ({ role: m.role, text: m.text }));

        const bridgePaired =
          bridgeHealthRef.current.connected || Boolean(settingsRef.current.bridgeToken.trim());

        let screenFrame = screenVisionRef.current.captureFrame();
        if (
          !screenFrame &&
          bridgePaired &&
          /(экран|видишь|посмотри|глянь|тут|здесь|что\s+это|что\s+открыто|что\s+за\s+видео|куда\s+нажать|нажми|кликни|сюда|туда|вот\s+эт|открой\s+эт|ошибк|прочитай|ekran|korsang|ko'?r|bos)/i.test(
            text
          )
        ) {
          screenFrame = await fetchWindowsScreenFrame(
            settingsRef.current.bridgeUrl,
            settingsRef.current.bridgeToken
          );
        }

        const fetchChatStream = () =>
          fetch('/api/chat/stream', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: text,
              previousInteractionId: prevIdRef.current,
              historyFallback,
              bridgeConnected: bridgePaired,
              screenFrame: screenFrame || undefined,
            }),
            signal: controller.signal,
          });

        let res: Response;
        try {
          res = await fetchChatStream();
        } catch (firstErr) {
          if ((firstErr as { name?: string })?.name === 'AbortError') throw firstErr;
          setThinkingStatus('Переподключаюсь к серверу…');
          await new Promise((r) => window.setTimeout(r, 450));
          res = await fetchChatStream();
        }

        if (!res.ok || !res.body) {
          let errText = 'Не удалось получить ответ от сервера JARVIS.';
          try {
            const errData = await res.json();
            if (errData?.error) errText = errData.error;
          } catch {
            // ignore
          }
          throw new Error(errText);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let streamedText = '';
        let metaPayload: Record<string, unknown> | null = null;
        let streamError: string | null = null;

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIdx = buffer.indexOf('\n\n');
          while (sepIdx !== -1) {
            const rawBlock = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            sepIdx = buffer.indexOf('\n\n');

            let eventName = 'message';
            let dataStr = '';
            for (const line of rawBlock.split('\n')) {
              if (line.startsWith(':')) continue;
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (!dataStr) continue;

            try {
              const parsed = JSON.parse(dataStr);
              if (eventName === 'delta' && typeof parsed.text === 'string') {
                streamedText += parsed.text;
                updateAssistant((m) => ({ ...m, text: streamedText }));
              } else if (eventName === 'status' && typeof parsed.text === 'string') {
                setThinkingStatus(parsed.text);
              } else if (eventName === 'meta') {
                metaPayload = parsed;
              } else if (eventName === 'error') {
                streamError = parsed.error || 'Ошибка ответа ИИ.';
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }

        if (streamError) {
          throw new Error(streamError);
        }

        if (metaPayload?.interactionId && typeof metaPayload.interactionId === 'string') {
          setPreviousInteractionId(metaPayload.interactionId);
        }

        let finalReply = String(metaPayload?.reply || streamedText || 'Готово.');
        const createdDocs: SavedDocument[] = Array.isArray(metaPayload?.documentsCreated)
          ? (metaPayload.documentsCreated as SavedDocument[])
          : [];
        if (createdDocs.length > 0) {
          setDocuments((prev) => [...createdDocs, ...prev]);
        }

        const autoActions: WindowsActionPayload[] = Array.isArray(metaPayload?.autoWindowsActions)
          ? (metaPayload.autoWindowsActions as WindowsActionPayload[])
          : [];
        let bridgeFailures = 0;
        if (autoActions.length > 0 && (bridgeHealthRef.current.connected || settingsRef.current.bridgeToken.trim())) {
          const bridgeResults: string[] = [];
          const bridgeErrors: string[] = [];
          if (autoActions.length > 1) {
            setThinkingStatus(`Выполняю шаги на Windows (${autoActions.length})…`);
          }
          for (let i = 0; i < autoActions.length; i++) {
            const action = autoActions[i];
            if (i > 0) {
              await new Promise((r) => window.setTimeout(r, 120));
            }
            try {
              const exec = await dispatchWindowsAction(
                settingsRef.current.bridgeUrl,
                settingsRef.current.bridgeToken,
                action,
                true
              );
              if (exec.ok) {
                bridgeResults.push(exec.message);
              } else {
                bridgeFailures += 1;
                bridgeErrors.push(exec.message || 'Не удалось выполнить действие на Windows.');
              }
              if (!bridgeHealthRef.current.connected) {
                setBridgeHealth((prev) => ({ ...prev, connected: true, checking: false }));
              }
            } catch {
              bridgeFailures += 1;
              bridgeErrors.push('Нет связи с локальным агентом Windows. Проверь, запущен ли JARVIS в трее.');
            }
          }
          if (bridgeFailures > 0) {
            finalReply =
              bridgeErrors[0] ||
              'Не удалось выполнить команду на компьютере. Проверь, запущен ли JARVIS в трее.';
          } else if (autoActions.length === 1 && bridgeResults.length > 0) {
            // Single action: speak crisp exact completion message
            finalReply = bridgeResults[0];
          }
          // Multi-step project builds keep the crisp AI agent summary ("Готово! Проект ... создан и открыт.")
        }

        updateAssistant((m) => ({
          ...m,
          text: finalReply,
          sources: Array.isArray(metaPayload?.sources)
            ? (metaPayload.sources as ChatMessage['sources'])
            : [],
          toolLogs: Array.isArray(metaPayload?.toolLogs)
            ? (metaPayload.toolLogs as ChatMessage['toolLogs'])
            : [],
          documentsCreated: createdDocs,
          pendingConfirmation: metaPayload?.pendingConfirmation as PendingConfirmation | undefined,
        }));

        setIsThinking(false);
        setThinkingStatus(null);
        inFlightRef.current = false;

        if (metaPayload?.pendingConfirmation || bridgeFailures > 0) {
          playAlertChime(speakerMutedRef.current, settingsRef.current.volume);
        } else if (autoActions.length > 0 || createdDocs.length > 0) {
          playCompleteChime(speakerMutedRef.current, settingsRef.current.volume);
        }

        if (autoSpeakRef.current && !speakerMutedRef.current && finalReply) {
          await voice.speak(finalReply, () => {
            if (
              continuousRef.current &&
              voiceSessionRef.current &&
              !voicePausedRef.current &&
              !settingsRef.current.micPrivacyLocked
            ) {
              void voice.startListening();
            }
          });
        } else if (
          continuousRef.current &&
          voiceSessionRef.current &&
          !voicePausedRef.current &&
          !settingsRef.current.micPrivacyLocked
        ) {
          void voice.startListening();
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          chatAbortRef.current = null;
          return;
        }
        chatAbortRef.current = null;
        const rawMessage = err instanceof Error ? err.message : '';
        const message =
          !rawMessage || rawMessage.toLowerCase().includes('failed to fetch') || rawMessage.toLowerCase().includes('networkerror')
            ? 'Потеряна связь с сервером на секунду. Повторите команду — я на связи.'
            : rawMessage;
        setIsThinking(false);
        setThinkingStatus(null);
        inFlightRef.current = false;
        setErrorNotice(message);
        updateAssistant((m) => ({ ...m, text: message, error: true }));
        // Never kill the 24/7 listening loop because of a transient request error
        if (
          continuousRef.current &&
          voiceSessionRef.current &&
          !voicePausedRef.current &&
          !settingsRef.current.micPrivacyLocked
        ) {
          window.setTimeout(() => {
            if (
              continuousRef.current &&
              voiceSessionRef.current &&
              !voicePausedRef.current &&
              !settingsRef.current.micPrivacyLocked &&
              !inFlightRef.current
            ) {
              void voice.startListening();
            }
          }, 1000);
        }
      }
    },
    [executeStopVoice, voice]
  );

  sendMessageRef.current = handleSendMessage;

  const handleOrbClick = useCallback(() => {
    voice.unlockAudio();
    setErrorNotice(null);
    if (settings.micPrivacyLocked) {
      setErrorNotice('Микрофон заблокирован в настройках приватности.');
      return;
    }
    if (voice.isSpeaking || voice.isSynthesizing) {
      voice.interruptSpeech();
      if (settings.continuousMode && voiceSessionRef.current && !voicePausedRef.current) {
        void voice.startListening();
      }
      return;
    }
    if (voice.isListening || voiceSessionRef.current) {
      voicePausedRef.current = true;
      voiceSessionRef.current = false;
      setVoiceSessionActive(false);
      voice.stopListening();
      playStopChime(speakerMutedRef.current, settingsRef.current.volume);
      return;
    }
    if (!inFlightRef.current) {
      voicePausedRef.current = false;
      voiceSessionRef.current = true;
      setVoiceSessionActive(true);
      playActivateChime(speakerMutedRef.current, settingsRef.current.volume);
      void voice.startListening();
    }
  }, [settings.continuousMode, settings.micPrivacyLocked, voice]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (voice.isSpeaking || voice.isSynthesizing || inFlightRef.current) {
          e.preventDefault();
          if (chatAbortRef.current) {
            chatAbortRef.current.abort();
            chatAbortRef.current = null;
          }
          inFlightRef.current = false;
          setIsThinking(false);
          setThinkingStatus(null);
          voice.interruptSpeech();
          if (continuousRef.current && voiceSessionRef.current && !voicePausedRef.current && !settings.micPrivacyLocked) {
            void voice.startListening();
          }
          return;
        }
      }

      const matchesAltJ = e.altKey && !e.ctrlKey && e.key.toLowerCase() === 'j';
      const matchesCtrlSpace = e.ctrlKey && !e.altKey && e.code === 'Space';
      const matchesCtrlShiftJ = e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'j';

      const triggered =
        (settings.shortcut === 'Alt+J' && matchesAltJ) ||
        (settings.shortcut === 'Ctrl+Space' && matchesCtrlSpace) ||
        (settings.shortcut === 'Ctrl+Shift+J' && matchesCtrlShiftJ);

      if (!triggered) return;
      if (isTyping && settings.shortcut === 'Ctrl+Space') return;

      e.preventDefault();
      if (exited) setExited(false);
      handleOrbClick();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exited, handleOrbClick, settings.micPrivacyLocked, settings.shortcut, voice]);

  const handleApproveConfirmation = useCallback(
    async (messageId: string, confirmation: PendingConfirmation) => {
      let note = 'Подтверждено.';

      if (confirmation.actionType === 'send_message' && confirmation.draftDocument) {
        try {
          await navigator.clipboard.writeText(confirmation.draftDocument.content);
          note = 'Текст черновика скопирован в буфер обмена. Отправьте его вручную в нужном приложении.';
        } catch {
          note = 'Черновик доступен во вкладке «Документы» для копирования.';
        }
      } else if (confirmation.windowsCommand) {
        try {
          const exec = await dispatchWindowsAction(
            settingsRef.current.bridgeUrl,
            settingsRef.current.bridgeToken,
            confirmation.windowsCommand,
            true
          );
          note = exec.message;
        } catch {
          note = 'Не удалось выполнить команду: локальный мост Windows недоступен.';
        }
      }

      setMessages((prev) => [
        ...prev.map((m) =>
          m.id === messageId && m.pendingConfirmation
            ? { ...m, pendingConfirmation: { ...m.pendingConfirmation, status: 'approved' as const } }
            : m
        ),
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: note,
          timestamp: new Date().toISOString(),
        },
      ]);
    },
    []
  );

  const handleCancelConfirmation = useCallback((messageId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.pendingConfirmation
          ? { ...m, pendingConfirmation: { ...m.pendingConfirmation, status: 'cancelled' as const } }
          : m
      )
    );
  }, []);

  const handleUpdateSettings = useCallback(
    (patch: Partial<JarvisSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (patch.micPrivacyLocked === true) {
          voicePausedRef.current = true;
          voiceSessionRef.current = false;
          setVoiceSessionActive(false);
          voice.stopListening();
          voice.interruptSpeech();
        }
        if (patch.speakerMuted === true) {
          voice.interruptSpeech();
        }
        return next;
      });
    },
    [voice]
  );

  const handleClearConversation = useCallback(() => {
    voice.interruptSpeech();
    setMessages([]);
    setPreviousInteractionId(undefined);
    setErrorNotice(null);
  }, [voice]);

  const handleExitAssistant = useCallback(async () => {
    voicePausedRef.current = true;
    voiceSessionRef.current = false;
    setVoiceSessionActive(false);
    voice.stopListening();
    voice.interruptSpeech();
    if (bridgeHealthRef.current.connected) {
      await stopWindowsBridge(settingsRef.current.bridgeUrl, settingsRef.current.bridgeToken);
      setBridgeHealth({ connected: false, checking: false });
    }
    setExited(true);
  }, [voice]);

  const assistantMode: AssistantMode = useMemo(() => {
    if (settings.micPrivacyLocked) return 'muted';
    if (voice.isListening) return 'listening';
    if (isThinking || voice.isSynthesizing) return 'thinking';
    if (voice.isSpeaking) return 'speaking';
    if (errorNotice) return 'error';
    return 'idle';
  }, [errorNotice, isThinking, settings.micPrivacyLocked, voice.isListening, voice.isSpeaking, voice.isSynthesizing]);

  const statusLabel = useMemo(() => {
    switch (assistantMode) {
      case 'muted':
        return 'Микрофон закрыт';
      case 'listening':
        return settings.continuousMode ? 'Слушаю тебя' : 'Слушаю…';
      case 'thinking':
        return voice.isSynthesizing ? 'Озвучиваю…' : thinkingStatus || 'Выполняю…';
      case 'speaking':
        return 'JARVIS отвечает';
      case 'error':
        return 'Требуется внимание';
      default:
        return voiceSessionActive ? 'Готов к работе' : 'Активировать JARVIS';
    }
  }, [assistantMode, settings.continuousMode, thinkingStatus, voice.isSynthesizing, voiceSessionActive]);

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'assistant', label: 'Ассистент' },
    { id: 'documents', label: 'Документы' },
    { id: 'features', label: 'Возможности' },
    { id: 'download', label: 'Скачать' },
  ];

  return (
      <div className="flex min-h-screen flex-col text-[#E6EDF5]">
      <header className="sticky top-0 z-30 border-b border-sky-400/12 bg-[#05080D]/88 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-5 lg:px-8">
          <button
            type="button"
            onClick={() => {
              setExited(false);
              setActiveTab('assistant');
            }}
            className="font-display text-lg font-semibold tracking-[0.26em] text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            JARVIS
          </button>

          <nav className="hidden items-center gap-7 text-sm text-slate-400 md:flex">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setExited(false);
                  setActiveTab(item.id);
                }}
                className={`relative py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === item.id ? 'text-slate-100' : 'hover:text-slate-200'
                }`}
              >
                {item.label}
                {activeTab === item.id && (
                  <span className="absolute right-0 -bottom-[21px] left-0 h-[2px] bg-sky-400" />
                )}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => {
              setExited(false);
              if (activeTab !== 'assistant') setActiveTab('assistant');
              handleOrbClick();
            }}
            disabled={settings.micPrivacyLocked}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-4 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
              voice.isListening || voice.isSpeaking
                ? 'bg-sky-400 text-[#07090D] hover:bg-sky-300'
                : 'bg-[#132234] text-sky-200 ring-1 ring-sky-400/35 hover:bg-[#19304A]'
            }`}
          >
            {settings.micPrivacyLocked ? (
              <MicOff className="h-3.5 w-3.5" />
            ) : voice.isListening || voice.isSpeaking ? (
              <Square className="h-3 w-3 fill-current" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
            <span>
              {voice.isListening
                ? 'Остановить'
                : voice.isSpeaking
                ? 'Прервать'
                : 'Запустить голос'}
            </span>
          </button>
        </div>

        <nav className="flex items-center justify-around border-t border-slate-800/60 px-2 py-2 text-xs text-slate-400 md:hidden">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setExited(false);
                setActiveTab(item.id);
              }}
              className={`px-2 py-1 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === item.id ? 'font-medium text-sky-300' : 'text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {errorNotice && !exited && (
        <div className="mx-auto mt-3 flex w-full max-w-[1440px] items-center justify-between gap-4 px-5 lg:px-8">
          <div className="flex w-full items-center justify-between rounded-xl border border-red-500/30 bg-red-950/20 px-4 py-2.5 text-xs text-red-200">
            <span>{errorNotice}</span>
            <button
              type="button"
              onClick={() => setErrorNotice(null)}
              className="ml-4 font-medium text-red-100 underline shrink-0 cursor-pointer"
            >
              Закрыть
            </button>
          </div>
        </div>
      )}

      <main className="flex flex-1 flex-col">
        {exited ? (
          <section className="mx-auto flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
            <Power className="h-8 w-8 text-slate-500" />
            <h1 className="mt-4 text-xl font-semibold text-slate-100">
              Работа JARVIS остановлена
            </h1>
            <p className="mt-2 max-w-md text-sm text-slate-400">
              Микрофон отключён, озвучивание остановлено, а фоновая сессия завершена. Вы можете снова запустить ассистент в любой момент.
            </p>
            <button
              type="button"
              onClick={() => setExited(false)}
              className="mt-6 inline-flex h-10 items-center rounded-lg bg-sky-400 px-5 text-sm font-medium text-[#07090D] hover:bg-sky-300 cursor-pointer"
            >
              Снова запустить JARVIS
            </button>
          </section>
        ) : activeTab === 'assistant' ? (
          <AssistantView
            mode={assistantMode}
            statusLabel={statusLabel}
            levelRef={voice.levelRef}
            interimText={voice.interimText}
            recognitionEngine={voice.recognitionEngine}
            activeTtsEngine={voice.activeTtsEngine}
            messages={messages}
            settings={settings}
            bridgeHealth={bridgeHealth}
            sideTab={sideTab}
            onSideTabChange={setSideTab}
            onOrbClick={handleOrbClick}
            onInterrupt={voice.interruptSpeech}
            onSendMessage={handleSendMessage}
            onSpeakMessage={(text) => {
              voice.unlockAudio();
              void voice.speak(text);
            }}
            onTestVoice={voice.testVoice}
            onUpdateSettings={handleUpdateSettings}
            onCheckBridge={() => void handleCheckBridge()}
            onApproveConfirmation={(id, conf) => void handleApproveConfirmation(id, conf)}
            onCancelConfirmation={handleCancelConfirmation}
            onClearConversation={handleClearConversation}
            onExitAssistant={() => void handleExitAssistant()}
            onNavigateToDownload={() => setActiveTab('download')}
            onNavigateToDocuments={() => setActiveTab('documents')}
            isScreenSharing={screenVision.isSharing}
            onToggleScreenSharing={() => {
              if (screenVision.isSharing) {
                screenVision.stopSharing();
              } else {
                void screenVision.startSharing();
              }
            }}
            onAttachScreenVideo={screenVision.attachPreviewElement}
          />
        ) : activeTab === 'documents' ? (
          <DocumentsView
            documents={documents}
            onDeleteDocument={(id) => setDocuments((prev) => prev.filter((d) => d.id !== id))}
            onAskJarvisForDoc={() => {
              setActiveTab('assistant');
              setSideTab('chat');
            }}
          />
        ) : activeTab === 'features' ? (
          <FeaturesView
            onOpenAssistant={() => setActiveTab('assistant')}
            onOpenDownload={() => setActiveTab('download')}
          />
        ) : (
          <DownloadView />
        )}
      </main>

      {settings.backgroundMode && !exited && activeTab !== 'assistant' && (
        <div className="fixed right-5 bottom-5 z-40 flex items-center gap-3 rounded-xl border border-slate-700/80 bg-[#0D1117]/95 px-4 py-2.5 shadow-2xl backdrop-blur-md">
          <button
            type="button"
            onClick={handleOrbClick}
            disabled={settings.micPrivacyLocked}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#132234] text-sky-300 ring-1 ring-sky-400/35 hover:bg-[#19304A] disabled:opacity-40 cursor-pointer"
            aria-label="Голосовая команда JARVIS"
          >
            {voice.isListening || voice.isSpeaking ? (
              <Square className="h-3 w-3 fill-current" />
            ) : (
              <Mic className="h-3.5 w-3.5" />
            )}
          </button>
          <div className="text-xs">
            <p className="font-medium text-slate-100">{statusLabel}</p>
            <p className="font-mono text-[11px] text-slate-500">{settings.shortcut}</p>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('assistant')}
            className="ml-2 text-xs font-medium text-sky-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Открыть
          </button>
        </div>
      )}

      <footer className="border-t border-slate-800/60 bg-[#07090D]">
        <div className="mx-auto flex max-w-[1440px] flex-col items-start justify-between gap-3 px-5 py-6 text-xs text-slate-500 sm:flex-row sm:items-center lg:px-8">
          <p>JARVIS · Персональный ассистент Windows (x64) · Версия 1.6.0</p>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveTab('features')}
              className="hover:text-slate-300 cursor-pointer"
            >
              Архитектура
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('download')}
              className="hover:text-slate-300 cursor-pointer"
            >
              Загрузка
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('assistant');
                setSideTab('bridge');
              }}
              className="hover:text-slate-300 cursor-pointer"
            >
              Мост Windows
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Laptop,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  Power,
  RefreshCw,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { TtsEngineLabel } from '../hooks/useJarvisVoice';
import type {
  AssistantMode,
  BridgeHealth,
  ChatMessage,
  JarvisSettings,
  MaleVoiceId,
  PendingConfirmation,
  SavedDocument,
  SidePanelTab,
} from '../types/jarvis';
import { JarvisOrb } from './JarvisOrb';
import { downloadDocumentFile, formatRuDateTime } from '../lib/documentFiles';

interface AssistantViewProps {
  mode: AssistantMode;
  statusLabel: string;
  levelRef: MutableRefObject<number>;
  interimText: string;
  recognitionEngine: 'web-speech' | 'gemini-transcribe';
  activeTtsEngine: TtsEngineLabel;
  messages: ChatMessage[];
  settings: JarvisSettings;
  bridgeHealth: BridgeHealth;
  sideTab: SidePanelTab;
  onSideTabChange: (tab: SidePanelTab) => void;
  onOrbClick: () => void;
  onInterrupt: () => void;
  onSendMessage: (text: string) => void;
  onSpeakMessage: (text: string) => void;
  onTestVoice: () => void;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onCheckBridge: () => void;
  onApproveConfirmation: (messageId: string, confirmation: PendingConfirmation) => void;
  onCancelConfirmation: (messageId: string) => void;
  onClearConversation: () => void;
  onExitAssistant: () => void;
  onNavigateToDownload: () => void;
  onNavigateToDocuments: () => void;
  isScreenSharing: boolean;
  onToggleScreenSharing: () => void;
  onAttachScreenVideo: (el: HTMLVideoElement | null) => void;
}

const VOICE_OPTIONS: Array<{ id: MaleVoiceId; title: string; detail: string }> = [
  { id: 'Charon', title: 'Charon (Daniel)', detail: 'Глубокий, чёткий, спокойный баритон' },
  { id: 'Fenrir', title: 'Fenrir (Brian)', detail: 'Тёплый, уверенный, бархатный голос' },
  { id: 'Puck', title: 'Puck (Adam)', detail: 'Чистый, собранный, современный тембр' },
];

const QUICK_HUD_ACTIONS: Array<{ label: string; command: string }> = [
  { label: 'Статус ПК', command: 'Проверь состояние компьютера' },
  { label: 'Что на экране', command: 'Посмотри, что у меня сейчас на экране и коротко скажи' },
  { label: 'Назад в YouTube', command: 'Зайди в YouTube обратно' },
  { label: 'Создать сайт', command: 'Сделай красивый современный веб-проект таймера и заметок в папке StarkTimer на рабочем столе и открой его' },
];

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

export function AssistantView({
  mode,
  statusLabel,
  levelRef,
  interimText,
  recognitionEngine,
  activeTtsEngine,
  messages,
  settings,
  bridgeHealth,
  sideTab,
  onSideTabChange,
  onOrbClick,
  onInterrupt,
  onSendMessage,
  onSpeakMessage,
  onTestVoice,
  onUpdateSettings,
  onCheckBridge,
  onApproveConfirmation,
  onCancelConfirmation,
  onClearConversation,
  onExitAssistant,
  onNavigateToDownload,
  onNavigateToDocuments,
  isScreenSharing,
  onToggleScreenSharing,
  onAttachScreenVideo,
}: AssistantViewProps) {
  const [input, setInput] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (sideTab === 'chat') {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, sideTab]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    setInput('');
    onSideTabChange('chat');
    onSendMessage(trimmed);
  };

  const handleCopyDoc = async (doc: SavedDocument) => {
    try {
      await navigator.clipboard.writeText(doc.content);
      setCopiedId(doc.id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard may be unavailable
    }
  };

  const latestAssistantMsg = [...messages].reverse().find((m) => m.role === 'assistant');
  const latestPending = [...messages]
    .reverse()
    .find((m) => m.pendingConfirmation && m.pendingConfirmation.status === 'pending');

  const isAmberStage = mode === 'thinking' || Boolean(latestPending?.pendingConfirmation);

  return (
    <section className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-5 py-6 lg:flex-row lg:items-stretch lg:gap-7 lg:px-8 lg:py-7">
      {/* Left focal stage: Stark Holographic Arc Reactor Console */}
      <div
        className={`hud-stage flex flex-1 flex-col items-center justify-between rounded-2xl px-6 py-7 transition-colors duration-300 lg:min-h-[700px] ${
          isAmberStage ? 'hud-stage-amber' : ''
        }`}
      >
        <span aria-hidden="true" className="hud-reticle hud-reticle-tl" />
        <span aria-hidden="true" className="hud-reticle hud-reticle-tr" />
        <span aria-hidden="true" className="hud-reticle hud-reticle-bl" />
        <span aria-hidden="true" className="hud-reticle hud-reticle-br" />

        {/* Real live HUD strip (only genuine telemetry, unboxed metadata) */}
        <div className="flex w-full flex-wrap items-center justify-between gap-3 border-b border-sky-400/10 pb-3.5 text-xs text-slate-400">
          <div className="flex items-center gap-2 font-mono tabular-nums">
            <span className="text-sky-200">{clockText}</span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span>{settings.voice}</span>
            <span aria-hidden="true" className="text-slate-700">·</span>
            <span>{settings.continuousMode ? '24/7' : 'По нажатию'}</span>
          </div>
          <div className="flex items-center gap-2 font-mono tabular-nums">
            {bridgeHealth.connected && typeof bridgeHealth.cpuPercent === 'number' && (
              <>
                <span className="text-slate-300">CPU {bridgeHealth.cpuPercent}%</span>
                <span aria-hidden="true" className="text-slate-700">·</span>
                <span className="text-slate-300">ОЗУ {bridgeHealth.ramPercent ?? 0}%</span>
                <span aria-hidden="true" className="text-slate-700">·</span>
              </>
            )}
            <span className={bridgeHealth.connected ? 'text-sky-300' : 'text-slate-500'}>
              {bridgeHealth.connected ? 'Мост Windows активен' : 'Мост не подключён'}
            </span>
          </div>
        </div>

        <div className="my-4 flex flex-col items-center">
          <JarvisOrb mode={mode} levelRef={levelRef} onClick={onOrbClick} size={360} />

          <div className="mt-4 max-w-xl text-center">
            <h1
              className={`font-display text-3xl font-semibold tracking-wide text-balance ${
                isAmberStage ? 'text-amber-300' : 'text-slate-100'
              }`}
            >
              {statusLabel}
            </h1>
            <p className="mt-2.5 min-h-[28px] text-sm leading-relaxed text-slate-300">
              {interimText
                ? `«${interimText}»`
                : settings.micPrivacyLocked
                ? 'Микрофон закрыт. Разблокируй его в «Настройках».'
                : mode === 'listening'
                ? 'Говори свободно — остановлюсь по команде «Джарвис, стоп».'
                : mode === 'speaking' && latestAssistantMsg?.text
                ? latestAssistantMsg.text.replace(/[*#`_~>]/g, '').slice(0, 190)
                : latestAssistantMsg?.text && !latestAssistantMsg.error
                ? latestAssistantMsg.text.replace(/[*#`_~>]/g, '').slice(0, 190)
                : 'Нажми на реактор для режима 24/7. Включи «Экран», чтобы я видел всё и мог нажимать прямо по нему.'}
            </p>
          </div>

          {/* Inline confirmation for sensitive Windows commands without opening chat */}
          {latestPending?.pendingConfirmation && (
            <div className="mt-5 w-full max-w-md rounded-xl border border-amber-500/40 bg-amber-950/20 p-3.5 text-left">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-amber-100">
                    {latestPending.pendingConfirmation.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-amber-100/75">
                    {latestPending.pendingConfirmation.description}
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onApproveConfirmation(
                          latestPending.id,
                          latestPending.pendingConfirmation!
                        )
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-400 px-3 text-xs font-medium text-[#07090D] hover:bg-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>
                        {latestPending.pendingConfirmation.actionType === 'send_message'
                          ? 'Скопировать для отправки'
                          : 'Подтвердить'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onCancelConfirmation(latestPending.id)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Отмена</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOrbClick}
              disabled={settings.micPrivacyLocked || mode === 'thinking'}
              className={`inline-flex h-11 items-center gap-2 rounded-lg px-6 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
                mode === 'listening'
                  ? 'bg-sky-400 text-[#07090D] hover:bg-sky-300'
                  : 'bg-[#132234] text-sky-200 ring-1 ring-sky-400/35 hover:bg-[#19304A]'
              }`}
            >
              {settings.micPrivacyLocked ? (
                <MicOff className="h-4 w-4" />
              ) : mode === 'listening' ? (
                <Square className="h-3.5 w-3.5 fill-current" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
              <span>
                {settings.micPrivacyLocked
                  ? 'Микрофон закрыт'
                  : mode === 'listening'
                  ? 'Остановить'
                  : mode === 'thinking'
                  ? 'Обрабатываю…'
                  : 'Включить голос'}
              </span>
            </button>

            {mode === 'speaking' && (
              <button
                type="button"
                onClick={onInterrupt}
                className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-700/80 bg-[#0D1117] px-4 text-sm font-medium text-slate-200 transition-colors hover:border-slate-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Стоп</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleScreenSharing}
              title={isScreenSharing ? 'Остановить показ экрана' : 'Показать экран в реальном времени'}
              aria-label={isScreenSharing ? 'Остановить показ экрана' : 'Показать экран в реальном времени'}
              className={`inline-flex h-11 items-center gap-2 rounded-lg border px-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isScreenSharing
                  ? 'border-sky-400/60 bg-sky-400/15 text-sky-200 hover:bg-sky-400/25'
                  : 'border-slate-800 bg-[#0D1117] text-slate-300 hover:border-sky-400/40 hover:text-sky-200'
              }`}
            >
              {isScreenSharing ? (
                <MonitorOff className="h-4 w-4 text-sky-300" />
              ) : (
                <Monitor className="h-4 w-4" />
              )}
              <span>{isScreenSharing ? 'Вижу экран' : 'Экран'}</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateSettings({ speakerMuted: !settings.speakerMuted })}
              title={settings.speakerMuted ? 'Включить звук' : 'Выключить звук'}
              aria-label={settings.speakerMuted ? 'Включить звук' : 'Выключить звук'}
              className={`inline-flex h-11 w-11 items-center justify-center rounded-lg border transition-colors shrink-0 cursor-pointer ${
                settings.speakerMuted
                  ? 'border-red-500/40 bg-red-950/25 text-red-200 hover:bg-red-950/40'
                  : 'border-slate-800 bg-[#0D1117] text-slate-300 hover:border-slate-600 hover:text-slate-100'
              }`}
            >
              {settings.speakerMuted ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
          </div>

          {isScreenSharing && (
            <div className="mt-4 w-full max-w-[260px] overflow-hidden rounded-lg border border-sky-400/35 bg-[#05080D]">
              <div className="flex items-center justify-between border-b border-sky-400/15 px-2.5 py-1 text-[10px] font-mono text-sky-200">
                <span>LIVE · ЭКРАН</span>
                <button
                  type="button"
                  onClick={onToggleScreenSharing}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  Скрыть
                </button>
              </div>
              <video
                ref={onAttachScreenVideo}
                muted
                playsInline
                autoPlay
                className="block h-[132px] w-full object-cover"
              />
            </div>
          )}
        </div>

        {/* One-tap real command strip + concise voice hint footer */}
        <div className="w-full max-w-2xl space-y-3 border-t border-sky-400/10 pt-4">
          <div className="flex flex-wrap items-center justify-center gap-2">
            {QUICK_HUD_ACTIONS.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onSendMessage(item.command)}
                disabled={mode === 'thinking'}
                className="h-8 rounded-md border border-sky-400/15 bg-[#0C1420] px-3 text-xs font-medium text-slate-300 transition-colors hover:border-sky-400/45 hover:text-sky-200 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Стоп голосом: <span className="text-slate-300">«Джарвис, стоп»</span> · «хватит» · «замолчи»
            </span>
            <span>
              {recognitionEngine === 'web-speech'
                ? 'Микрофон: браузер (ru-RU)'
                : 'Микрофон: Gemini Transcribe'}
            </span>
          </div>
        </div>
      </div>

      {/* Right panel: Voices & 24/7 Controls / Windows Bridge / optional Log */}
      <aside className="flex w-full flex-col rounded-2xl border border-sky-400/14 bg-[#0A1019]/92 lg:w-[410px] lg:shrink-0">
        {/* Segmented control tabs */}
        <div className="flex items-center justify-between border-b border-slate-800/70 px-4 py-3">
          <div className="flex items-center gap-1 rounded-lg bg-[#07090D] p-1">
            {(
              [
                { id: 'settings', label: 'Настройки' },
                { id: 'bridge', label: 'Мост Windows' },
                { id: 'chat', label: 'Журнал' },
              ] as Array<{ id: SidePanelTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSideTabChange(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sideTab === tab.id
                    ? 'bg-[#162130] text-sky-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {sideTab === 'chat' && messages.length > 0 && (
            <button
              type="button"
              onClick={onClearConversation}
              title="Очистить историю"
              className="rounded-md p-1.5 text-slate-500 transition-colors hover:bg-slate-800/60 hover:text-slate-200 cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Panel Body */}
        {sideTab === 'chat' && (
          <div className="flex min-h-[420px] flex-1 flex-col lg:max-h-[612px]">
            <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
              {messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center py-12 text-center">
                  <p className="text-sm font-medium text-slate-200">История диалога пуста</p>
                  <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-slate-500">
                    Скажите или напишите задачу на русском. JARVIS помнит контекст, ищет в интернете, считает, готовит документы и черновики сообщений.
                  </p>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div className="mb-1 flex items-center gap-2 text-[11px] text-slate-500">
                      <span>{msg.role === 'user' ? 'Вы' : 'JARVIS'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatTime(msg.timestamp)}</span>
                    </div>

                    <div
                      className={`max-w-[94%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        msg.role === 'user'
                          ? 'bg-[#162334] text-slate-100'
                          : msg.error
                          ? 'border border-red-500/30 bg-red-950/20 text-red-200'
                          : 'bg-[#090D13] text-slate-200 ring-1 ring-slate-800/80'
                      }`}
                    >
                      {msg.role === 'assistant' ? (
                        <div className="space-y-2 [&_a]:text-sky-300 [&_a]:underline [&_code]:rounded [&_code]:bg-slate-800/80 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_li]:ml-4 [&_li]:list-disc [&_ol]:ml-4 [&_ol]:list-decimal [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[#07090D] [&_pre]:p-2.5 [&_strong]:font-semibold [&_strong]:text-slate-100">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.text}</ReactMarkdown>
                        </div>
                      ) : (
                        <p className="whitespace-pre-wrap">{msg.text}</p>
                      )}
                    </div>

                    {/* Tool execution trace */}
                    {msg.toolLogs && msg.toolLogs.length > 0 && (
                      <div className="mt-2 w-full max-w-[94%] space-y-1">
                        {msg.toolLogs.map((log) => (
                          <div
                            key={log.id}
                            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400"
                          >
                            <span
                              className={
                                log.status === 'completed'
                                  ? 'text-sky-300'
                                  : log.status === 'pending_confirmation'
                                  ? 'text-amber-300'
                                  : log.status === 'bridge_required'
                                  ? 'text-slate-300'
                                  : 'text-red-300'
                              }
                            >
                              {log.label}
                            </span>
                            {log.detail && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate">{log.detail}</span>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Created real documents */}
                    {msg.documentsCreated && msg.documentsCreated.length > 0 && (
                      <div className="mt-2.5 w-full max-w-[94%] space-y-2">
                        {msg.documentsCreated.map((doc) => (
                          <div
                            key={doc.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-[#090D13] px-3 py-2"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-slate-100">
                                {doc.title}.{doc.format}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {doc.kind === 'document'
                                  ? 'Сохранено в библиотеке'
                                  : doc.kind === 'telegram_draft'
                                  ? 'Черновик Telegram'
                                  : 'Черновик письма'}
                                <span className="mx-1.5">·</span>
                                {formatRuDateTime(doc.createdAt)}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleCopyDoc(doc)}
                                title="Копировать текст"
                                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
                              >
                                {copiedId === doc.id ? (
                                  <Check className="h-3.5 w-3.5 text-sky-300" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => downloadDocumentFile(doc)}
                                title="Скачать файл"
                                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={onNavigateToDocuments}
                          className="text-[11px] text-sky-300 hover:underline cursor-pointer"
                        >
                          Открыть все документы
                        </button>
                      </div>
                    )}

                    {/* Confirmation gate for sensitive actions / message drafts */}
                    {msg.pendingConfirmation && msg.pendingConfirmation.status === 'pending' && (
                      <div className="mt-2.5 w-full max-w-[94%] rounded-xl border border-amber-500/35 bg-amber-950/15 p-3">
                        <div className="flex items-start gap-2">
                          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-amber-100">
                              {msg.pendingConfirmation.title}
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-amber-100/75">
                              {msg.pendingConfirmation.description}
                            </p>
                            <div className="mt-3 flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  onApproveConfirmation(msg.id, msg.pendingConfirmation!)
                                }
                                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-sky-400 px-3 text-xs font-medium text-[#07090D] hover:bg-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>
                                  {msg.pendingConfirmation.actionType === 'send_message'
                                    ? 'Скопировать для отправки'
                                    : 'Подтвердить'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onCancelConfirmation(msg.id)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-700 px-3 text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>Отмена</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {msg.pendingConfirmation && msg.pendingConfirmation.status !== 'pending' && (
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        {msg.pendingConfirmation.status === 'approved'
                          ? 'Действие подтверждено пользователем.'
                          : 'Действие отменено пользователем.'}
                      </p>
                    )}

                    {/* Grounded web citations */}
                    {msg.sources && msg.sources.length > 0 && (
                      <div className="mt-2 flex max-w-[94%] flex-wrap gap-x-3 gap-y-1 text-[11px]">
                        {msg.sources.slice(0, 4).map((src) => {
                          let label = src.title;
                          if (!label) {
                            try {
                              label = new URL(src.url).hostname.replace(/^www\./, '');
                            } catch {
                              label = 'Источник';
                            }
                          }
                          return (
                            <a
                              key={src.url}
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-400 hover:text-sky-300"
                            >
                              <span className="max-w-[160px] truncate">{label}</span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          );
                        })}
                      </div>
                    )}

                    {/* Manual voice replay for assistant responses */}
                    {msg.role === 'assistant' && !msg.error && (
                      <button
                        type="button"
                        onClick={() => onSpeakMessage(msg.text)}
                        className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-sky-300 cursor-pointer"
                      >
                        <Volume2 className="h-3 w-3" />
                        <span>Озвучить</span>
                      </button>
                    )}
                  </div>
                ))
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Quiet command input */}
            <form
              onSubmit={handleSubmit}
              className="flex items-center gap-2 border-t border-slate-800/70 p-3"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Напишите команду для JARVIS…"
                className="h-10 flex-1 rounded-lg border border-slate-800 bg-[#07090D] px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!input.trim() || mode === 'thinking'}
                aria-label="Отправить команду"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-400 text-[#07090D] transition-colors hover:bg-sky-300 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        )}

        {sideTab === 'settings' && (
          <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 text-sm">
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Мужской голос (ru-RU)</h2>
              <div className="mt-2.5 space-y-2">
                {VOICE_OPTIONS.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => onUpdateSettings({ voice: v.id })}
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                      settings.voice === v.id
                        ? 'border-sky-400/50 bg-[#122031] text-slate-100'
                        : 'border-slate-800/80 bg-[#090D13] text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold">{v.title}</p>
                      <p className="text-[11px] text-slate-400">{v.detail}</p>
                    </div>
                    {settings.voice === v.id && <Check className="h-4 w-4 text-sky-300" />}
                  </button>
                ))}
              </div>
              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={onTestVoice}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border border-slate-700/80 bg-[#090D13] px-3 text-xs font-medium text-slate-200 hover:border-sky-400/50 cursor-pointer"
                >
                  <Volume2 className="h-3.5 w-3.5 text-sky-300" />
                  <span>Проверить звук</span>
                </button>
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="voice-volume" className="text-slate-300">
                    Громкость голоса
                  </label>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {settings.speakerMuted ? 'Выкл.' : `${Math.round(settings.volume * 100)}%`}
                  </span>
                </div>
                <input
                  id="voice-volume"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.volume}
                  onChange={(e) =>
                    onUpdateSettings({
                      volume: Number(e.target.value),
                      speakerMuted: Number(e.target.value) === 0,
                    })
                  }
                  className="mt-2 h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-sky-400"
                />
                {activeTtsEngine && (
                  <p className="mt-2 text-[11px] text-slate-500">
                    Активный движок речи:{' '}
                    <span className="text-slate-300">
                      {activeTtsEngine === 'elevenlabs'
                        ? 'ElevenLabs Multilingual v2'
                        : activeTtsEngine === 'neural-stream'
                        ? 'Neural Voice (ru-RU)'
                        : 'Neural MP3 (ru-RU)'}
                    </span>
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-4 border-t border-slate-800/70 pt-5">
              <ToggleRow
                label="Автоматическое озвучивание"
                description="Произносить ответы JARVIS мужским голосом."
                checked={settings.autoSpeak}
                onChange={(val) => onUpdateSettings({ autoSpeak: val })}
              />
              <ToggleRow
                label="Непрерывный диалог (24/7)"
                description="Слушать снова после ответа. Скажите «Джарвис, стоп», чтобы остановить до ручного запуска."
                checked={settings.continuousMode}
                onChange={(val) => onUpdateSettings({ continuousMode: val })}
              />
              <ToggleRow
                label="Фоновый режим интерфейса"
                description="Оставлять компактную панель управления при переходе к другим разделам."
                checked={settings.backgroundMode}
                onChange={(val) => onUpdateSettings({ backgroundMode: val })}
              />
              <ToggleRow
                label="Блокировка микрофона (приватность)"
                description="Полностью запрещает активацию записи до снятия блокировки."
                checked={settings.micPrivacyLocked}
                onChange={(val) => onUpdateSettings({ micPrivacyLocked: val })}
              />
            </div>

            <div className="border-t border-slate-800/70 pt-5">
              <label htmlFor="shortcut-select" className="block text-xs font-semibold text-slate-200">
                Клавиша активации
              </label>
              <select
                id="shortcut-select"
                value={settings.shortcut}
                onChange={(e) =>
                  onUpdateSettings({
                    shortcut: e.target.value as JarvisSettings['shortcut'],
                  })
                }
                className="mt-2 h-10 w-full rounded-lg border border-slate-800 bg-[#07090D] px-3 text-xs text-slate-100 focus:border-sky-400/60 focus:outline-none"
              >
                <option value="Alt+J">Alt + J</option>
                <option value="Ctrl+Space">Ctrl + Space</option>
                <option value="Ctrl+Shift+J">Ctrl + Shift + J</option>
              </select>
            </div>

            <div className="border-t border-slate-800/70 pt-5">
              <button
                type="button"
                onClick={onExitAssistant}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-red-500/35 bg-red-950/20 px-4 text-xs font-medium text-red-200 transition-colors hover:bg-red-950/40 cursor-pointer"
              >
                <Power className="h-3.5 w-3.5" />
                <span>Остановить фоновую работу и выйти</span>
              </button>
            </div>
          </div>
        )}

        {sideTab === 'bridge' && (
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 text-sm">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Локальный мост Windows</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">
                  Соединяет этот интерфейс с вашим ПК для реального запуска программ, управления окнами, создания папок и файлов.
                </p>
              </div>
              <Laptop
                className={`h-5 w-5 shrink-0 ${
                  bridgeHealth.connected ? 'text-sky-300' : 'text-slate-500'
                }`}
              />
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-[#090D13] p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Статус подключения</span>
                <span className={bridgeHealth.connected ? 'font-medium text-sky-300' : 'text-slate-400'}>
                  {bridgeHealth.checking
                    ? 'Проверка…'
                    : bridgeHealth.connected
                    ? 'Подключён'
                    : 'Не подключён'}
                </span>
              </div>

              {bridgeHealth.connected ? (
                <div className="mt-3 space-y-1.5 border-t border-slate-800/70 pt-3 text-xs text-slate-300">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Система</span>
                    <span>{bridgeHealth.platform || 'Windows'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Компьютер</span>
                    <span className="font-mono">{bridgeHealth.hostname || '—'}</span>
                  </div>
                  {typeof bridgeHealth.cpuPercent === 'number' && (
                    <div className="flex justify-between">
                      <span className="text-slate-500">CPU / ОЗУ</span>
                      <span className="font-mono tabular-nums">
                        {bridgeHealth.cpuPercent}% · {bridgeHealth.ramPercent ?? 0}%
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-slate-500">Горячая клавиша</span>
                    <span className="font-mono">{bridgeHealth.hotkey || 'ctrl+alt+j'}</span>
                  </div>
                </div>
              ) : (
                bridgeHealth.error && (
                  <p className="mt-2.5 text-xs text-slate-500">{bridgeHealth.error}</p>
                )
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="bridge-url" className="block text-xs font-medium text-slate-300">
                  Локальный адрес агента
                </label>
                <input
                  id="bridge-url"
                  type="text"
                  value={settings.bridgeUrl}
                  onChange={(e) => onUpdateSettings({ bridgeUrl: e.target.value })}
                  className="mt-1.5 h-9 w-full rounded-lg border border-slate-800 bg-[#07090D] px-3 font-mono text-xs text-slate-100 focus:border-sky-400/60 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="bridge-token" className="block text-xs font-medium text-slate-300">
                  Локальный токен сопряжения (из config.json)
                </label>
                <input
                  id="bridge-token"
                  type="password"
                  value={settings.bridgeToken}
                  onChange={(e) => onUpdateSettings({ bridgeToken: e.target.value })}
                  placeholder="Вставьте значение поля token"
                  className="mt-1.5 h-9 w-full rounded-lg border border-slate-800 bg-[#07090D] px-3 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400/60 focus:outline-none"
                />
              </div>

              <button
                type="button"
                onClick={onCheckBridge}
                disabled={bridgeHealth.checking}
                className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#132234] px-4 text-xs font-medium text-sky-200 ring-1 ring-sky-400/35 transition-colors hover:bg-[#19304A] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${bridgeHealth.checking ? 'animate-spin' : ''}`} />
                <span>Проверить подключение</span>
              </button>
            </div>

            <div className="border-t border-slate-800/70 pt-4 text-xs leading-relaxed text-slate-400">
              <p>
                Чтобы команды выполнялись прямо на вашем компьютере Windows, скачайте и запустите локальный пакет JARVIS Desktop.
              </p>
              <button
                type="button"
                onClick={onNavigateToDownload}
                className="mt-2 font-medium text-sky-300 hover:underline cursor-pointer"
              >
                Перейти к загрузке JARVIS для Windows
              </button>
            </div>
          </div>
        )}
      </aside>
    </section>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-xs font-medium text-slate-200">{label}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer ${
          checked ? 'bg-sky-400' : 'bg-slate-800'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[#07090D] transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

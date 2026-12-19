import { useState } from 'react';
import { ArrowRight, Download, Mic } from 'lucide-react';

interface FeaturesViewProps {
  onOpenAssistant: () => void;
  onOpenDownload: () => void;
}

const HERO_IMG = '/src/assets/images/jarvis_hero_workspace_1797659724864.jpg';
const VOICE_IMG = '/src/assets/images/jarvis_voice_engine_1797659725596.jpg';
const CONTROL_IMG = '/src/assets/images/jarvis_windows_control_1797659725888.jpg';
const TRAY_IMG = '/src/assets/images/jarvis_background_tray_1797659726712.jpg';

const ARCHITECTURE_STACK = [
  {
    index: '01',
    layer: 'Интеллектуальное ядро',
    choice: 'Gemini 3.5 Flash-Lite · SSE Streaming',
    rationale:
      'Потоковая генерация ответов с минимальной задержкой (~0.5с до первого слова), умная маршрутизация инструментов без лишнего расхода квоты, чтение веб-страниц и безопасные вызовы функций.',
  },
  {
    index: '02',
    layer: 'Голос и слух (ru-RU)',
    choice: 'Gemini 3.8 Flash-Lite TTS · Web Speech + Gemini 3.5 Transcribe',
    rationale:
      'Естественный мужской русский голос с низкой задержкой (Charon, Fenrir, Puck), мгновенное прерывание речи и точная расшифровка русской речи.',
  },
  {
    index: '03',
    layer: 'Оболочка Windows',
    choice: 'Python 3.10+ · pystray · Edge/Chrome App Mode',
    rationale:
      'Вместо тяжёлого Electron (~250 МБ ОЗУ) интерфейс запускается в системном окне --app=, а фоновый трей-процесс занимает минимум памяти на немощных ПК.',
  },
  {
    index: '04',
    layer: 'Установщик и безопасность',
    choice: 'PyInstaller 6 · Inno Setup 6 (x64) · Bearer Token',
    rationale:
      'Собирается в настоящий JARVIS-Setup-x64.exe с ярлыками, автозапуском и чистым удалением. Локальный мост слушает только 127.0.0.1 и использует белый список команд.',
  },
];

function ShowcaseImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="flex h-full min-h-[260px] w-full items-center justify-center bg-gradient-to-br from-[#0F172A] via-[#0B1220] to-[#07090D] p-8 text-center">
        <p className="text-sm text-slate-400">{alt}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  );
}

export function FeaturesView({ onOpenAssistant, onOpenDownload }: FeaturesViewProps) {
  return (
    <div className="mx-auto w-full max-w-[1440px] flex-1 px-5 py-10 lg:px-8 lg:py-14">
      {/* Hero section */}
      <section className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
        <div className="flex flex-col justify-center lg:col-span-5">
          <p className="text-xs text-slate-400">
            Персональный ассистент Windows
            <span className="mx-2 text-slate-700">·</span>
            Версия 1.0.0
          </p>
          <h1
            className="mt-4 font-semibold tracking-tight text-slate-100 text-balance"
            style={{ fontSize: 'clamp(2.25rem, 3.8vw, 3.5rem)', lineHeight: 1.08 }}
          >
            JARVIS слышит по-русски и управляет компьютером
          </h1>
          <p className="mt-5 max-w-[54ch] text-[15px] leading-relaxed text-slate-400">
            Активируется одной кнопкой или горячей клавишей, отвечает уверенным мужским голосом, ищет информацию в сети, создаёт документы и работает с Windows через лёгкий локальный мост.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onOpenDownload}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-sky-400 px-5 text-sm font-medium text-[#07090D] transition-colors hover:bg-sky-300 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              <span>Скачать для Windows</span>
            </button>
            <button
              type="button"
              onClick={onOpenAssistant}
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-700/80 px-5 text-sm font-medium text-slate-200 transition-colors hover:border-slate-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="h-4 w-4" />
              <span>Открыть ассистент</span>
            </button>
          </div>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-slate-800/70 bg-[#0D1117] lg:col-span-7 aspect-[16/9] lg:aspect-auto lg:min-h-[420px]">
          <ShowcaseImage
            src={HERO_IMG}
            alt="Рабочее место с интерфейсом голосового ассистента JARVIS"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#07090D]/55 via-transparent to-transparent" />
        </div>
      </section>

      {/* Capabilities asymmetric showcase */}
      <section className="mt-20 space-y-12">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-100 text-balance">
            Спроектирован для живого диалога и реальной работы на ПК
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Каждый модуль выполняет реальную операцию — без фиктивных заглушек и скрытых фоновых процессов.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <article className="flex flex-col overflow-hidden rounded-2xl border border-slate-800/70 bg-[#0D1117]">
            <div className="aspect-[16/9] w-full overflow-hidden border-b border-slate-800/70">
              <ShowcaseImage
                src={VOICE_IMG}
                alt="Акустическая система естественного мужского голоса JARVIS"
              />
            </div>
            <div className="flex flex-1 flex-col p-6">
              <p className="text-xs text-slate-500">01. Голосовой контур</p>
              <h3 className="mt-2 text-lg font-semibold text-slate-100">
                Мужской русский голос и прерывание
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Синтез речи на русском с выбором тембра (Charon, Fenrir, Puck), непрерывный режим беседы и моментальное прерывание, если вы решили сказать следующую команду.
              </p>
            </div>
          </article>

          <article className="flex flex-col overflow-hidden rounded-2xl border border-slate-800/70 bg-[#0D1117]">
            <div className="aspect-[16/9] w-full overflow-hidden border-b border-slate-800/70">
              <ShowcaseImage
                src={CONTROL_IMG}
                alt="Безопасный модуль управления приложениями и файлами Windows"
              />
            </div>
            <div className="flex flex-1 flex-col p-6">
              <p className="text-xs text-slate-500">02. Контроль системы</p>
              <h3 className="mt-2 text-lg font-semibold text-slate-100">
                Реальные действия в Windows
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Запуск Chrome, VS Code, калькулятора и проводника, поиск в интернете, создание папок и файлов, переименование и управление окнами через локальный мост с подтверждением опасных шагов.
              </p>
            </div>
          </article>

          <article className="flex flex-col overflow-hidden rounded-2xl border border-slate-800/70 bg-[#0D1117]">
            <div className="aspect-[16/9] w-full overflow-hidden border-b border-slate-800/70">
              <ShowcaseImage
                src={TRAY_IMG}
                alt="Тихая фоновая работа в системном трее Windows"
              />
            </div>
            <div className="flex flex-1 flex-col p-6">
              <p className="text-xs text-slate-500">03. Фоновый режим</p>
              <h3 className="mt-2 text-lg font-semibold text-slate-100">
                Работает при закрытом окне
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                После закрытия окна процесс остаётся в системном трее Windows с настраиваемой горячей клавишей Ctrl+Alt+J, переключателем автозапуска и кнопкой полного выхода.
              </p>
            </div>
          </article>
        </div>
      </section>

      {/* Architecture rationale (answers user's explicit request to justify stack choices) */}
      <section className="mt-20 border-t border-slate-800/70 pt-14">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight text-slate-100">
              Архитектура и обоснование стека
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              Выбрано сочетание высокой скорости отклика, малого расхода ОЗУ и строгой изоляции ключей.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenDownload}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-sky-300 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Смотреть состав пакета</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-8 divide-y divide-slate-800/70 border-y border-slate-800/70">
          {ARCHITECTURE_STACK.map((row) => (
            <div
              key={row.index}
              className="grid grid-cols-1 gap-3 py-5 lg:grid-cols-12 lg:items-start lg:gap-8"
            >
              <div className="flex items-baseline gap-3 lg:col-span-3">
                <span className="font-mono text-xs text-slate-500 tabular-nums">{row.index}</span>
                <span className="text-sm font-medium text-slate-100">{row.layer}</span>
              </div>
              <div className="font-mono text-xs text-sky-300 lg:col-span-4">{row.choice}</div>
              <p className="text-sm leading-relaxed text-slate-400 lg:col-span-5">{row.rationale}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

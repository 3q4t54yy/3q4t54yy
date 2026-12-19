import { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, ShieldCheck } from 'lucide-react';
import type { LatestReleaseInfo, PackageInfo } from '../types/jarvis';
import { formatBytes } from '../lib/documentFiles';

const INSTALL_STEPS = [
  {
    step: '01',
    title: 'Нажмите «Скачать JARVIS для Windows»',
    detail: 'После публикации релиза кнопка напрямую скачивает отдельный файл установщика JARVIS-Setup-x64.exe из GitHub Releases.',
  },
  {
    step: '02',
    title: 'Запустите JARVIS-Setup-x64.exe',
    detail: 'Дважды нажмите на скачанный файл — мастер установки работает на русском языке и не требует ручной установки Python.',
  },
  {
    step: '03',
    title: 'Выберите ярлыки и автозапуск',
    detail: 'Установщик создаст ярлык на рабочем столе, пункт в меню «Пуск», опциональный автозапуск в трее и корректный деинсталлятор.',
  },
  {
    step: '04',
    title: 'Запустите и говорите голосом',
    detail: 'Откройте JARVIS с рабочего стола или нажмите Ctrl+Alt+J, чтобы начать разговор на русском языке.',
  },
];

const SYSTEM_REQUIREMENTS = [
  { label: 'Операционная система', value: 'Windows 10 / Windows 11 (x64)' },
  { label: 'Оперативная память', value: 'От 4 ГБ (фоновый процесс ~90–140 МБ)' },
  { label: 'Формат дистрибутива', value: 'Установщик JARVIS-Setup-x64.exe' },
  { label: 'Источник загрузок', value: 'GitHub Releases (отдельный .exe-ассет)' },
  { label: 'Браузер интерфейса', value: 'Microsoft Edge или Google Chrome (режим --app)' },
  { label: 'Аудиоустройство', value: 'Любой микрофон и динамики / наушники' },
];

function formatReleaseDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: 'long', year: 'numeric' });
}

export function DownloadView() {
  const [release, setRelease] = useState<LatestReleaseInfo | null>(null);
  const [releaseLoading, setReleaseLoading] = useState(true);
  const [info, setInfo] = useState<PackageInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedSha, setCopiedSha] = useState(false);

  useEffect(() => {
    let active = true;

    fetch('/api/release/latest')
      .then(async (res) => {
        const data = (await res.json()) as LatestReleaseInfo;
        if (active) {
          setRelease(data);
          setReleaseLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setRelease({
            available: false,
            repoConfigured: false,
            reason: 'Не удалось проверить статус GitHub Releases.',
          });
          setReleaseLoading(false);
        }
      });

    fetch('/api/package-info')
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Не удалось получить данные о пакете.');
        return data as PackageInfo;
      })
      .then((data) => {
        if (active) {
          setInfo(data);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Ошибка загрузки информации о пакете.');
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const activeSha = release?.available && release.sha256 ? release.sha256 : info?.sha256;
  const activeVersion = release?.available && release.version ? release.version : info?.version ?? '1.0.0';
  const releaseDateFormatted = formatReleaseDate(release?.publishedAt);

  const handleCopySha = async () => {
    if (!activeSha) return;
    try {
      await navigator.clipboard.writeText(activeSha);
      setCopiedSha(true);
      window.setTimeout(() => setCopiedSha(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <section className="mx-auto w-full max-w-[1440px] flex-1 px-5 py-10 lg:px-8 lg:py-14">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Main Download Card */}
        <div className="rounded-2xl border border-slate-800/70 bg-[#0D1117] p-7 lg:col-span-7">
          <p className="text-xs text-slate-400">
            {release?.available ? 'GitHub Release (Windows x64)' : 'Статус публикации установщика'}
            <span className="mx-2 text-slate-700">·</span>
            <span className="tabular-nums">v{activeVersion}</span>
            {releaseDateFormatted && (
              <>
                <span className="mx-2 text-slate-700">·</span>
                <span>{releaseDateFormatted}</span>
              </>
            )}
          </p>

          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-100 text-balance">
            JARVIS для Windows (x64)
          </h1>

          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-400">
            Официальный установщик{' '}
            <span className="font-mono text-slate-200">JARVIS-Setup-x64.exe</span> собирается автоматически в GitHub Actions на Windows и публикуется отдельным <span className="font-mono text-slate-200">.exe</span>-файлом в GitHub Releases.
          </p>

          {releaseLoading ? (
            <div className="mt-6 rounded-xl border border-slate-800 bg-[#090D13] p-4 text-xs text-slate-400">
              Проверяю последний опубликованный релиз на GitHub…
            </div>
          ) : release?.available && release.downloadUrl ? (
            <>
              <div className="mt-7 flex flex-wrap items-center gap-4">
                <a
                  href={release.downloadUrl}
                  rel="noopener noreferrer"
                  className="inline-flex h-12 items-center gap-2.5 rounded-lg bg-sky-400 px-6 text-sm font-semibold text-[#07090D] transition-colors hover:bg-sky-300 whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4" />
                  <span>Скачать JARVIS-Setup-x64.exe</span>
                </a>

                <span className="text-xs text-slate-400 tabular-nums">
                  {release.sizeBytes ? formatBytes(release.sizeBytes) : 'Windows x64'}
                  <span className="mx-2 text-slate-700">·</span>
                  {release.tagName || `v${activeVersion}`}
                </span>

                {release.releaseUrl && (
                  <a
                    href={release.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-sky-300 hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>Страница релиза</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </>
          ) : (
            <div className="mt-5 space-y-5">
              <div className="rounded-xl border border-amber-500/35 bg-amber-950/15 p-4 text-xs leading-relaxed text-amber-100/90">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                  <div className="space-y-1.5">
                    <p className="font-semibold text-amber-100">
                      Готовый файл JARVIS-Setup-x64.exe ещё не опубликован в GitHub Releases.
                    </p>
                    <p className="text-amber-100/75">
                      {release?.reason ||
                        'До завершения успешной Windows-сборки в GitHub Actions установщик не помечается как готовый.'}
                    </p>
                    <p className="text-amber-100/75">
                      Workflow <span className="font-mono">.github/workflows/build-windows.yml</span> настроен для репозитория <span className="font-mono">3q4t54yy/jarvis-desktop</span>: после успешной сборки Windows и публикации <span className="font-mono">JARVIS-Setup-x64.exe</span> эта кнопка автоматически переключится на прямую загрузку <span className="font-mono">.exe</span>.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  disabled
                  className="inline-flex h-12 cursor-not-allowed items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-800/60 px-6 text-sm font-medium text-slate-400 whitespace-nowrap shrink-0"
                >
                  <Download className="h-4 w-4" />
                  <span>JARVIS-Setup-x64.exe (ожидает сборки Windows)</span>
                </button>

                {release?.releaseUrl && (
                  <a
                    href={release.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-sky-300 hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>Открыть GitHub Releases</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                <span>Нужно запустить сборку вручную или локально на Windows?</span>
                <a
                  href="/api/download/jarvis-windows.zip"
                  download
                  className="font-medium text-slate-300 underline hover:text-sky-300"
                >
                  Скачать пакет сборки ({info ? formatBytes(info.totalBytes) : 'ZIP'})
                </a>
              </div>
            </div>
          )}

          {activeSha && (
            <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-slate-800/70 pt-4 text-xs text-slate-500">
              <span>{release?.available ? 'SHA-256 (.exe):' : 'SHA-256 (пакет сборки):'}</span>
              <code className="max-w-full truncate font-mono text-[11px] text-slate-300">
                {activeSha}
              </code>
              <button
                type="button"
                onClick={handleCopySha}
                className="inline-flex items-center gap-1 text-sky-300 hover:underline cursor-pointer"
              >
                {copiedSha ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedSha ? 'Скопировано' : 'Копировать'}</span>
              </button>
            </div>
          )}

          {error && <p className="mt-4 text-xs text-red-300">{error}</p>}
        </div>

        {/* System Requirements */}
        <div className="rounded-2xl border border-slate-800/70 bg-[#0D1117] p-7 lg:col-span-5">
          <h2 className="text-lg font-semibold text-slate-100">Системные требования</h2>
          <dl className="mt-5 divide-y divide-slate-800/70 text-sm">
            {SYSTEM_REQUIREMENTS.map((item) => (
              <div
                key={item.label}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <dt className="text-xs text-slate-500">{item.label}</dt>
                <dd className="text-xs font-medium text-slate-200 sm:text-right">{item.value}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-6 border-t border-slate-800/70 pt-4">
            <h3 className="text-xs font-semibold text-slate-200">Версия {activeVersion}</h3>
            <ul className="mt-2 space-y-1.5 text-xs text-slate-400">
              <li>Автоматическая публикация JARVIS-Setup-x64.exe в GitHub Releases</li>
              <li>Потоковый ответ ИИ и потоковая русская мужская озвучка</li>
              <li>Фоновый режим в системном трее и горячая клавиша Ctrl+Alt+J</li>
              <li>Проверка контрольной суммы SHA-256 для каждого релиза</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Installation guide */}
      <div className="mt-12">
        <h2 className="text-xl font-semibold tracking-tight text-slate-100">
          Как установить JARVIS
        </h2>
        <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {INSTALL_STEPS.map((item) => (
            <div
              key={item.step}
              className="rounded-2xl border border-slate-800/70 bg-[#0D1117] p-5"
            >
              <p className="font-mono text-xs text-sky-300 tabular-nums">{item.step}</p>
              <h3 className="mt-2 text-sm font-semibold text-slate-100">{item.title}</h3>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">{item.detail}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Build workflow transparency */}
      <div className="mt-12 rounded-2xl border border-slate-800/70 bg-[#0D1117] p-7">
        <h2 className="text-lg font-semibold text-slate-100">
          Состав Windows-сборщика (для GitHub Actions)
        </h2>
        <p className="mt-1.5 text-xs text-slate-400">
          Файлы ниже используются Windows-раннером для компиляции отдельного установщика <span className="font-mono text-slate-200">JARVIS-Setup-x64.exe</span>.
        </p>
        {loading ? (
          <p className="mt-4 text-sm text-slate-500">Загружаю состав…</p>
        ) : info ? (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800/70 text-xs text-slate-500">
                  <th className="pb-3 font-medium">Файл</th>
                  <th className="pb-3 font-medium">Назначение</th>
                  <th className="pb-3 text-right font-medium">Размер</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50 text-xs">
                {info.files.map((file) => (
                  <tr key={file.path} className="hover:bg-[#101620]">
                    <td className="py-3 font-mono text-sky-200">{file.path}</td>
                    <td className="py-3 text-slate-400">{file.role}</td>
                    <td className="py-3 text-right font-mono text-slate-400 tabular-nums">
                      {formatBytes(file.bytes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </section>
  );
}

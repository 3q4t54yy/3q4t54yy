import { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy, Download, Search, Trash2 } from 'lucide-react';
import type { SavedDocument } from '../types/jarvis';
import { downloadDocumentFile, formatRuDateTime } from '../lib/documentFiles';

interface DocumentsViewProps {
  documents: SavedDocument[];
  onDeleteDocument: (id: string) => void;
  onAskJarvisForDoc: () => void;
}

type KindFilter = 'all' | 'document' | 'email_draft' | 'telegram_draft';

const KIND_LABELS: Record<SavedDocument['kind'], string> = {
  document: 'Документ',
  email_draft: 'Черновик письма',
  telegram_draft: 'Черновик Telegram',
  note: 'Заметка',
};

export function DocumentsView({
  documents,
  onDeleteDocument,
  onAskJarvisForDoc,
}: DocumentsViewProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<KindFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(documents[0]?.id ?? null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return documents.filter((doc) => {
      if (filter !== 'all' && doc.kind !== filter) return false;
      if (!needle) return true;
      return (
        doc.title.toLowerCase().includes(needle) ||
        doc.content.toLowerCase().includes(needle) ||
        (doc.recipient || '').toLowerCase().includes(needle)
      );
    });
  }, [documents, filter, query]);

  const activeDoc = useMemo(() => {
    if (selectedId) {
      const match = filtered.find((d) => d.id === selectedId);
      if (match) return match;
    }
    return filtered[0] ?? null;
  }, [filtered, selectedId]);

  const handleCopy = async (doc: SavedDocument) => {
    try {
      await navigator.clipboard.writeText(doc.content);
      setCopiedId(doc.id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <section className="mx-auto w-full max-w-[1440px] flex-1 px-5 py-8 lg:px-8">
      <div className="flex flex-col gap-4 border-b border-slate-800/70 pb-6 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Документы и черновики
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Реальные файлы и сообщения, созданные JARVIS. Хранятся локально в браузере и готовы к скачиванию.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по названию или тексту"
              className="h-10 w-64 rounded-lg border border-slate-800 bg-[#0D1117] pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-[#0D1117] p-1">
            {(
              [
                { id: 'all', label: 'Все' },
                { id: 'document', label: 'Документы' },
                { id: 'email_draft', label: 'Письма' },
                { id: 'telegram_draft', label: 'Telegram' },
              ] as Array<{ id: KindFilter; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === item.id
                    ? 'bg-[#162130] text-sky-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/70 bg-[#0D1117] px-6 py-20 text-center mt-8">
          <p className="text-base font-medium text-slate-200">
            {documents.length === 0 ? 'Документов пока нет' : 'По вашему запросу ничего не найдено'}
          </p>
          <p className="mt-2 max-w-md text-sm text-slate-400">
            Попросите JARVIS найти информацию и сохранить отчёт, либо подготовить черновик письма или сообщения для Telegram.
          </p>
          <button
            type="button"
            onClick={onAskJarvisForDoc}
            className="mt-6 inline-flex h-10 items-center rounded-lg bg-sky-400 px-5 text-sm font-medium text-[#07090D] transition-colors hover:bg-sky-300 cursor-pointer"
          >
            Создать документ через JARVIS
          </button>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[360px_1fr]">
          {/* Document List */}
          <div className="divide-y divide-slate-800/70 overflow-hidden rounded-2xl border border-slate-800/70 bg-[#0D1117]">
            {filtered.map((doc) => {
              const isActive = activeDoc?.id === doc.id;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(doc.id);
                    setConfirmDeleteId(null);
                  }}
                  className={`block w-full px-4 py-4 text-left transition-colors cursor-pointer ${
                    isActive ? 'bg-[#121E2D]' : 'hover:bg-[#101620]'
                  }`}
                >
                  <p className="truncate text-sm font-medium text-slate-100">{doc.title}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {KIND_LABELS[doc.kind]}
                    <span className="mx-1.5">·</span>
                    <span className="font-mono uppercase">{doc.format}</span>
                    <span className="mx-1.5">·</span>
                    <span className="tabular-nums">{formatRuDateTime(doc.createdAt)}</span>
                  </p>
                </button>
              );
            })}
          </div>

          {/* Document Preview */}
          {activeDoc && (
            <div className="flex flex-col rounded-2xl border border-slate-800/70 bg-[#0D1117]">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/70 px-6 py-4">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-semibold text-slate-100">{activeDoc.title}</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {KIND_LABELS[activeDoc.kind]}
                    {activeDoc.recipient && (
                      <>
                        <span className="mx-1.5">·</span>
                        <span>Получатель: {activeDoc.recipient}</span>
                      </>
                    )}
                    <span className="mx-1.5">·</span>
                    <span className="tabular-nums">{formatRuDateTime(activeDoc.createdAt)}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopy(activeDoc)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700/80 px-3 text-xs font-medium text-slate-200 hover:border-slate-500 cursor-pointer"
                  >
                    {copiedId === activeDoc.id ? (
                      <Check className="h-3.5 w-3.5 text-sky-300" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>{copiedId === activeDoc.id ? 'Скопировано' : 'Копировать'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadDocumentFile(activeDoc)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-sky-400 px-3.5 text-xs font-medium text-[#07090D] hover:bg-sky-300 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Скачать .{activeDoc.format}</span>
                  </button>
                  {confirmDeleteId === activeDoc.id ? (
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteDocument(activeDoc.id);
                        setConfirmDeleteId(null);
                      }}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-500/20 px-3 text-xs font-medium text-red-200 ring-1 ring-red-500/40 hover:bg-red-500/30 cursor-pointer"
                    >
                      <span>Удалить</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(activeDoc.id)}
                      title="Удалить документ"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 text-slate-400 hover:border-red-500/40 hover:text-red-300 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="max-w-3xl px-6 py-6 text-sm leading-relaxed text-slate-200 space-y-3 [&_a]:text-sky-300 [&_a]:underline [&_code]:rounded [&_code]:bg-slate-800/80 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:text-sm [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_ol]:ml-5 [&_ol]:list-decimal [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[#07090D] [&_pre]:p-4 [&_strong]:font-semibold [&_strong]:text-slate-100">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeDoc.content}</ReactMarkdown>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

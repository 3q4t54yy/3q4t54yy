import type { SavedDocument } from '../types/jarvis';

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 64);
  return cleaned || 'jarvis_document';
}

export function downloadDocumentFile(doc: SavedDocument): void {
  let mime = 'text/plain;charset=utf-8';
  let body = doc.content;

  if (doc.format === 'md') {
    mime = 'text/markdown;charset=utf-8';
    body = `# ${doc.title}\n\n${doc.content}`;
  } else if (doc.format === 'html') {
    mime = 'text/html;charset=utf-8';
    const escapedTitle = doc.title.replace(/[&<>]/g, (c) =>
      c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'
    );
    const escapedBody = doc.content.replace(/[&<>]/g, (c) =>
      c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'
    );
    body = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${escapedTitle}</title><style>body{font-family:system-ui,sans-serif;max-width:760px;margin:48px auto;padding:0 24px;line-height:1.65;color:#111827;}pre{white-space:pre-wrap;font-family:inherit;}</style></head><body><h1>${escapedTitle}</h1><pre>${escapedBody}</pre></body></html>`;
  }

  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFilename(doc.title)}.${doc.format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function formatRuDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

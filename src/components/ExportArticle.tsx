import { useEffect, useRef, useState } from 'react';
import { Code, Download, FileText, Loader2, Share, X } from 'lucide-react';
import type { PapyrusDocument } from '../core/types';
import type { ThemePalette } from '../core/themes';
import { exportArticle, type ExportFormat } from '../platform/articleExport';

interface Props {
  article: PapyrusDocument;
  theme: ThemePalette;
  worker: string;
  partial: boolean;
  close: () => void;
}

export function ExportArticle({ article, theme, worker, partial, close }: Props) {
  const [snapshot] = useState({ article, partial });
  const [preparing, setPreparing] = useState<ExportFormat>();
  const [ready, setReady] = useState<{file: File; missing: number; share: boolean}>();
  const [error, setError] = useState('');
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  const mode = snapshot.article.translationMode || 'original';
  const modeLabel = { original: 'Original', translated: 'English', bilingual: 'Bilingual' }[mode];

  async function prepare(format: ExportFormat) {
    const controller = new AbortController();
    current.current = controller;
    setPreparing(format);
    setError('');
    try {
      const result = await exportArticle(snapshot.article, format, worker, controller.signal);
      if (controller.signal.aborted) return;
      let share = false;
      try { share = !!navigator.share && !!navigator.canShare?.({ files: [result.file] }); }
      catch { /* Use a regular file download. */ }
      setReady({ ...result, share });
    } catch {
      if (!controller.signal.aborted) setError('Could not prepare this file. Try again or choose the other format.');
    } finally {
      setPreparing(undefined);
    }
  }

  // Sharing must begin on a fresh tap, even if creating the PDF took several seconds.
  async function save() {
    if (!ready) return;
    setError('');
    if (ready.share) {
      try { await navigator.share({ files: [ready.file] }); }
      catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setReady({ ...ready, share: false });
        setError('Sharing is unavailable. Download the file instead.');
      }
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(ready.file);
    link.download = ready.file.name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  }

  return (
    <div role="dialog" aria-label="Export article" className="pb-5 overflow-y-auto space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-base">Export article</h3>
        <button type="button" aria-label="Close export" onClick={close} className="grid place-items-center rounded-full w-9 h-9"
          style={{ background: theme.card }}><X size={16} /></button>
      </div>
      <p className="text-[13px] leading-relaxed" style={{ color: theme.muted }}>
        <strong style={{ color: theme.text }}>{modeLabel}</strong> · {snapshot.article.title.split('\n')[0]}
        {snapshot.partial && mode !== 'original' && <span className="block">Untranslated sections will appear in their original language.</span>}
      </p>
      {!ready && !preparing && <div className="grid grid-cols-2 gap-3">
        {(['pdf', 'html'] as const).map(format => <button key={format} type="button" aria-label={'Export ' + format.toUpperCase()}
          onClick={() => prepare(format)} className="rounded-2xl flex flex-col p-4 gap-1 text-left border"
          style={{ color: theme.accent, background: theme.card, borderColor: theme.border }}>
          {format === 'pdf' ? <FileText size={21} /> : <Code size={21} />}
          <span className="text-sm font-semibold mt-1">{format.toUpperCase()}</span>
          <span className="text-xs" style={{ color: theme.muted }}>{format === 'pdf' ? 'Print or read by page' : 'Read in a browser'}</span>
        </button>)}
      </div>}
      {preparing && <p role="status" className="flex gap-2 items-center py-4 text-sm">
        <Loader2 size={16} className="animate-spin" /> Preparing {preparing.toUpperCase()}…
      </p>}
      {ready && <>
        <p className="text-sm break-words" role="status">{ready.file.name} · {Math.ceil(ready.file.size / 1024)} KB</p>
        {!!ready.missing && <p className="text-xs">{ready.missing === 1 ? 'One image was' : ready.missing + ' images were'} unavailable. The text is included.</p>}
        <button type="button" onClick={save} className="w-full flex items-center justify-center gap-2 py-3 rounded-full text-sm font-semibold"
          style={{ background: theme.accent, color: theme.onAccent }}>
          {ready.share ? <><Share size={16} /> Save to Files</> : <><Download size={16} /> Download {ready.file.type === 'application/pdf' ? 'PDF' : 'HTML'}</>}
        </button>
        <p className="text-xs text-center leading-relaxed" style={{ color: theme.muted }}>
          {ready.share ? 'In the share sheet, choose Save to Files and select a folder.' : 'On iPhone, check Downloads in Files. If a preview opens, tap Share and choose Save to Files.'}
        </p>
        <button type="button" className="block mx-auto py-1 text-xs font-semibold" style={{ color: theme.accent }}
          onClick={() => { setReady(undefined); setError(''); }}>Change format</button>
      </>}
      {error && <p role="alert" className="text-[13px]">{error}</p>}
    </div>
  );
}

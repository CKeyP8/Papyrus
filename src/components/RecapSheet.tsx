import React, { useEffect, useRef, useState } from 'react';
import { AlignLeft, History, Loader2, Play, X } from 'lucide-react';
import { generateDocumentSummary, generateRecap, recapKey } from '../core/aiClient';
import { usePapyrusStore } from '../core/store';
import type { ThemePalette } from '../core/themes';
import type { PapyrusDocument } from '../core/types';

interface RecapSheetProps {
  doc: PapyrusDocument;
  theme: ThemePalette;
  /** Where the reader stands, e.g. "page 312". */
  placeLabel: string;
  onClose: () => void;
  onOpenSettings: () => void;
}

/**
 * Books and PDFs: a spoiler-free recap up to the reader's position, cached until they read on.
 * Articles: the cached summary of the whole piece.
 */
export const RecapSheet: React.FC<RecapSheetProps> = ({ doc, theme, placeLabel, onClose, onOpenSettings }) => {
  const { settings, saveRecap, saveSummary } = usePapyrusStore();
  const isArticle = doc.kind === 'article';
  const key = recapKey(doc);
  const cached = isArticle ? doc.summary : doc.recap?.upTo === key ? doc.recap : undefined;
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (cached || started.current) return;
    started.current = true;
    (async () => {
      try {
        if (isArticle) await saveSummary(doc.id, await generateDocumentSummary(doc, settings.ai));
        else await saveRecap(doc.id, await generateRecap(doc, settings.ai));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'AI request failed.');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sheetBg = theme.dark ? '#1C1C1E' : theme.bg;
  const story = isArticle ? doc.summary?.tldr : cached && 'story' in cached ? cached.story : undefined;
  const points = isArticle ? doc.summary?.bullets : cached && 'recent' in cached ? cached.recent : undefined;
  const chapters = doc.kind === 'epub' ? `Chapters 1–${doc.currentChapter + 1}` : doc.kind === 'pdf' ? `Pages 1–${doc.currentPage + 1}` : doc.title;
  const Icon = isArticle ? AlignLeft : History;

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 flex flex-col justify-end font-ui" style={{ background: 'rgba(15,23,42,0.32)' }}>
      <div
        role="dialog"
        aria-label={isArticle ? 'Summary' : 'Recap'}
        onClick={(e) => e.stopPropagation()}
        className="anim-sheet w-full max-w-xl mx-auto rounded-t-[30px] px-5 pt-3 safe-pb max-h-[82vh] overflow-y-auto no-scrollbar"
        style={{ background: sheetBg, boxShadow: '0 -12px 36px rgba(0,0,0,0.22)' }}
      >
        <div className="w-10 h-1 rounded-full mx-auto mb-3" style={{ background: theme.border }} />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[16px] font-semibold flex items-center gap-2" style={{ color: theme.text }}>
              <Icon size={18} style={{ color: theme.accent }} />
              {isArticle ? 'Summary' : 'Recap'}
            </div>
            <div className="text-[11.5px] mt-0.5 truncate" style={{ color: theme.muted }}>
              {isArticle ? chapters : `${chapters} · up to ${placeLabel}`}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isArticle ? 'Close summary' : 'Close recap'}
            className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer shrink-0"
            style={{ color: theme.muted, boxShadow: `inset 0 0 0 1px ${theme.border}` }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="mt-4 font-display text-[16px] leading-[1.65]" style={{ color: theme.text }}>
          {loading && (
            <div className="flex items-center gap-2 text-[13px] font-ui py-6" style={{ color: theme.muted }}>
              <Loader2 size={15} className="animate-spin" />
              {isArticle ? 'Summarising the article…' : 'Recapping what you have read so far…'}
            </div>
          )}
          {!loading && error && (
            <div className="font-ui text-[13px] rounded-2xl p-3" style={{ background: `${theme.accent}12` }}>
              <p>{error}</p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="mt-2 px-3 py-1.5 rounded-full text-xs font-semibold"
                style={{ background: theme.accent, color: '#fff' }}
              >
                AI settings
              </button>
            </div>
          )}
          {!loading && story && <p>{story}</p>}
          {!loading && points && points.length > 0 && (
            <>
              <div className="font-ui text-[10.5px] font-semibold uppercase tracking-[.12em] mt-4 mb-1.5" style={{ color: theme.muted }}>
                {isArticle ? 'Key points' : 'Just before you stopped'}
              </div>
              <ul className="list-disc pl-5 text-[15px] space-y-1">
                {points.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full mt-5 mb-1 py-3.5 rounded-full text-[14px] font-semibold flex items-center justify-center gap-2 cursor-pointer"
          style={{ background: theme.accent, color: '#fff' }}
        >
          <Play size={14} fill="currentColor" />
          {isArticle ? 'Keep reading' : `Continue on ${placeLabel}`}
        </button>
      </div>
    </div>
  );
};

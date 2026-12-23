import React, { useEffect, useMemo, useState } from 'react';
import { AlignLeft, History, Languages, Loader2, MessageCircleQuestion, Play, X } from 'lucide-react';
import { generateDocumentSummary, generateRecap, recapKey, type Citation } from '../core/aiClient';
import { languageOf } from '../core/language';
import { translateSummary, translationError as describeTranslationError } from '../core/translation';
import { AiChatSheet } from './AiChatSheet';
import { usePapyrusStore } from '../core/store';
import type { ThemePalette } from '../core/themes';
import type { PapyrusDocument, SummaryText } from '../core/types';

// Reopening a sheet while a request is pending must not start another paid request.
const pending = new Map<string, Promise<void>>();

interface RecapSheetProps {
  doc: PapyrusDocument;
  theme: ThemePalette;
  /** Where the reader stands, e.g. "page 312". */
  placeLabel: string;
  onClose: () => void;
  onListen: (english:boolean) => void;
  onOpenSettings: () => void;
  onCite: (citation: Citation) => void;
}

/**
 * Books and PDFs: a spoiler-free recap up to the reader's position, cached until they read on.
 * Articles: the cached summary of the whole piece.
 */
export const RecapSheet: React.FC<RecapSheetProps> = ({ doc, theme, placeLabel, onClose, onListen, onOpenSettings, onCite }) => {
  const { settings, saveRecap, saveSummary } = usePapyrusStore();
  const isArticle = doc.kind === 'article';
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [position] = useState(doc);
  const requestKey = doc.id + (isArticle ? ':article' : ':' + recapKey(position));
  const summary = isArticle ? doc.summary : undefined;
  const english = summary?.english && !summary.showOriginal;
  const cached = isArticle ? (english ? summary.english : summary) : doc.recap?.upTo === recapKey(position) ? doc.recap : undefined;
  const language = useMemo(() => summary && languageOf([summary.tldr, ...(summary.bullets || [])].join(' ')), [summary]);
  const [discussion, setDiscussion] = useState<SummaryText>();
  const [translationAttempt, setTranslationAttempt] = useState(0);
  const [translating, setTranslating] = useState(false);
  const [translationError, setTranslationError] = useState('');
  const story = cached && ('story' in cached ? cached.story : cached.tldr);
  const points = cached && ('recent' in cached ? cached.recent : cached.bullets);
  const usable = typeof story === 'string' && !!story.trim() && story !== 'No response received.';

  useEffect(() => {
    if (usable) return;
    let active = true;
    setLoading(true);
    setError('');
    let request = pending.get(requestKey);
    if (!request) {
      request = (async () => {
        if (isArticle) await saveSummary(position.id, await generateDocumentSummary(position, settings.ai));
        else await saveRecap(position.id, await generateRecap(position, settings.ai));
      })().finally(() => pending.delete(requestKey));
      pending.set(requestKey, request);
    }
    request
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'AI request failed.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [requestKey, position, attempt, isArticle, saveSummary, saveRecap, settings.ai]);

  useEffect(() => {
    const key = requestKey + ':english';
    let request = pending.get(key);
    if (!summary || summary.english || (!translationAttempt && !request)) return;
    let active = true;
    setTranslating(true);
    setTranslationError('');
    if (!request) {
      request = (async () => {
        if (!navigator.onLine) throw new Error('Connect to translate this summary.');
        const translated = await translateSummary(summary, settings.ai);
        await saveSummary(doc.id, { ...summary, english: translated, showOriginal: false });
      })().finally(() => pending.delete(key));
      pending.set(key, request);
    }
    request.catch((err) => {
      if (!active) return;
      const message = err instanceof Error ? err.message : '';
      setTranslationError(/^(Connect to|Add your|Set a Custom|The model did not|Translation timed out)/.test(message)
        ? message : describeTranslationError(err));
    }).finally(() => {
      if (active) setTranslating(false);
    });
    return () => { active = false; };
  }, [doc.id, summary, requestKey, translationAttempt, saveSummary, settings.ai]);

  if (discussion) {
    return <AiChatSheet
      doc={doc}
      theme={theme}
      initialChatId={doc.chats?.find((c) => c.summary)?.id ?? null}
      initialSummary={discussion}
      onCite={onCite}
      onClose={() => setDiscussion(undefined)}
      onOpenSettings={onOpenSettings}
    />;
  }

  const sheetBg = theme.dark ? '#1C1C1E' : theme.bg;
  const chapters =
    doc.kind === 'epub'
      ? `Chapters 1–${doc.currentChapter + 1}`
      : doc.kind === 'pdf'
        ? `Pages 1–${doc.currentPage + 1}`
        : doc.title;
  const Icon = isArticle ? AlignLeft : History;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col justify-end font-ui"
      style={{ background: 'rgba(15,23,42,0.32)' }}
    >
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

        {usable && summary && (summary.english || language !== 'English') && (
          <div className="mt-3 text-xs">
            {summary.english ? (
              <div role="group" aria-label="Summary language" className="grid grid-cols-2 gap-1 p-1 rounded-xl"
                style={{ background: theme.surface }}>
                {['Original', 'English'].map((label, index) => {
                  const selected = index === 1 ? english : !english;
                  return <button type="button" key={label} aria-pressed={selected}
                    className="rounded-lg font-semibold py-2.5"
                    style={{ background: selected ? theme.card : 'transparent', color: selected ? theme.accent : theme.muted }}
                    onClick={() => {
                      setTranslationError('');
                      if (!selected) void saveSummary(doc.id, { ...summary, showOriginal: index === 0 })
                        .catch(() => setTranslationError('Could not save the summary language.'));
                    }}>{label}</button>;
                })}
              </div>
            ) : (
              <button type="button" disabled={translating} onClick={() => setTranslationAttempt((n) => n + 1)}
                className="flex items-center gap-1.5 rounded-full font-semibold py-2.5 px-3"
                style={{ color: theme.accent, background: theme.accentSoft }}>
                {translating ? <Loader2 size={15} className="animate-spin" /> : <Languages size={15} />}
                {translating ? 'Translating…' : translationError ? 'Retry translation' : 'Translate summary to English'}
              </button>
            )}
            {translationError && <p role="alert" className="mt-2 leading-relaxed" style={{ color: theme.text }}>
              {translationError}{' '}
              <button type="button" className="font-semibold" onClick={onOpenSettings} style={{ color: theme.accent }}>AI settings</button>
            </p>}
          </div>
        )}
        <div className="mt-4 font-display text-[16px] leading-[1.65]" style={{ color: theme.text }}>
          {loading && (
            <div className="flex items-center gap-2 text-[13px] font-ui py-6" style={{ color: theme.muted }}>
              <Loader2 size={15} className="animate-spin" />
              {isArticle ? 'Summarising the article…' : 'Recapping what you have read so far…'}
            </div>
          )}
          {!loading && error && (
            <div className="font-ui text-[13px] rounded-2xl p-3" style={{ background: `${theme.accent}12` }}>
              <p role="alert">{error}</p>
              <button
                type="button"
                onClick={() => setAttempt((n) => n + 1)}
                className="mt-2 mr-2 px-3 py-1.5 rounded-full text-xs font-semibold"
                style={{ background: theme.accent, color: '#fff' }}
              >
                Try again
              </button>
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
          {!loading && usable && <p>{story}</p>}
          {!loading && usable && Array.isArray(points) && points.length > 0 && (
            <>
              <div
                className="font-ui text-[10.5px] font-semibold uppercase tracking-[.12em] mt-4 mb-1.5"
                style={{ color: theme.muted }}
              >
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

        {usable && isArticle && (
          <div className="mt-3"><button type="button" onClick={()=>onListen(!!english)}
            className="flex justify-center items-center gap-2 py-3 text-sm font-semibold w-full rounded-xl" style={{background:theme.surface,color:theme.accent}}>
            <Play size={15}/> Listen to summary
          </button>
          <button type="button" onClick={() => setDiscussion({ tldr: story, bullets: points ?? [] })}
            className="mt-3 flex items-center gap-2 py-2 text-[13px] font-semibold" style={{ color: theme.accent }}>
            <MessageCircleQuestion size={16} /> Ask a follow-up
          </button>
          </div>
        )}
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

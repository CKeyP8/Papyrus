import { Check, Languages, Loader2, Pause } from 'lucide-react';
import { usePapyrusStore } from '../core/store';
import { AI_PROVIDER_PRESETS } from '../core/aiClient';
import type { ThemePalette } from '../core/themes';
import type { PapyrusDocument, TranslationMode } from '../core/types';

const modes: [TranslationMode, string][] = [
  ['original', 'Original'], ['translated', 'Translated'], ['bilingual', 'Bilingual']
];

interface Props {
  article: PapyrusDocument;
  theme: ThemePalette;
  language?: string;
  total: number;
  expanded?: boolean;
  beforeChange: () => void;
  onSettings: () => void;
  onSelect?: () => void;
}

export function ArticleTranslation({ article, theme, language, total, expanded, beforeChange, onSettings, onSelect }: Props) {
  const { translateArticle, setTranslationMode, translationJobs, settings } = usePapyrusStore();
  const job = translationJobs[article.id];
  const done = article.englishTranslation?.parts.length || 0;
  const complete = done === total;
  const busy = !complete && !!job?.controller;
  const mode = article.translationMode || 'original';
  const provider = AI_PROVIDER_PRESETS[settings.ai.provider].name;
  if (!total || (!expanded && language === 'English' && !done && !busy && !job?.error)) return null;

  return (
    <div
      className="font-ui text-xs break-inside-avoid"
      style={{ marginTop: expanded ? 0 : 14 }}
      onClick={(event) => event.stopPropagation()}
    >
      {!!done && (
        <div role="group" aria-label="Reading language" className="grid grid-cols-3 gap-1 p-1 rounded-xl"
          style={{ background: theme.surface }}>
          {modes.map(([value, label]) => (
            <button type="button" key={value} aria-pressed={mode === value}
              className="rounded-lg py-2 font-semibold cursor-pointer"
              style={{
                color: mode === value ? theme.accent : theme.muted,
                background: mode === value ? theme.card : 'transparent',
                boxShadow: mode === value ? '0 1px 3px #0001' : undefined
              }}
              onClick={() => {
                beforeChange();
                void setTranslationMode(article.id, value);
                onSelect?.();
              }}
            >{label}</button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2" style={{ marginTop: done ? 8 : 0 }}>
        <span className="flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: theme.muted }}>
          <Languages size={15} style={{ color: theme.accent }} />
          {language || 'Article'}{done || busy ? ' → English' : ''}
        </span>
        {complete ? (
          <span role="status" className="flex items-center gap-1 text-[11px]" style={{ color: theme.accent }}>
            <Check size={13} /> Saved offline
          </span>
        ) : busy ? (
          <button type="button" aria-label="Pause translation" onClick={() => job.controller?.abort()}
            className="flex items-center gap-1.5 font-semibold py-2" style={{ color: theme.accent }}>
            <Pause size={13} /> Pause
          </button>
        ) : (
          <button type="button" onClick={() => { beforeChange(); void translateArticle(article.id); }}
            className="rounded-full px-3 py-2 font-semibold cursor-pointer" style={{ color: theme.accent, background: theme.accentSoft }}>
            {job?.error ? 'Try again' : done ? 'Resume translation' : 'Translate to English'}
          </button>
        )}
      </div>
      {busy && (
        <div role="status" className="flex items-center gap-2 py-1" style={{ color: theme.accent }}>
          <Loader2 className="animate-spin" size={13} />
          Translating{done ? ' · ' + Math.floor(done / total * 100) + '%' : '…'}
        </div>
      )}
      {!!done && !complete && !busy && (
        <p className="mt-1 text-[11px]" style={{ color: theme.muted }}>
          {Math.floor(done / total * 100)}% saved. Remaining text appears in the original language.
        </p>
      )}
      {job?.error && (
        <div role="alert" className="mt-2 leading-relaxed" style={{ color: theme.text }}>
          {job.error}{' '}
          <button type="button" className="font-semibold" style={{ color: theme.accent }} onClick={onSettings}>AI settings</button>
        </div>
      )}
      {expanded && !complete && !busy && (
        <p className="mt-3 leading-relaxed" style={{ color: theme.muted }}>
          Translation sends the title, text and captions to {provider} using your selected model. Long articles may use several requests.
        </p>
      )}
    </div>
  );
}

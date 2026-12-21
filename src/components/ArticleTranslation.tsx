import { useState } from 'react';
import { Check, ChevronRight, Languages, Loader2, Pause, RefreshCw } from 'lucide-react';
import { usePapyrusStore } from '../core/store';
import { AI_PROVIDER_PRESETS } from '../core/aiClient';
import { ModelPicker } from './ModelPicker';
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
  onOptions: () => void;
}

export function ArticleTranslation({ article, theme, language, total, expanded, beforeChange, onSettings, onSelect, onOptions }: Props) {
  const { translateArticle, discardTranslationDraft, setTranslationMode, translationJobs, settings } = usePapyrusStore();
  const job = translationJobs[article.id];
  const done = article.englishTranslation?.parts.length || 0;
  const complete = done === total;
  const busy = !!job?.controller;
  const draft = article.translationDraft;
  const progress = complete ? draft?.parts.length ?? 0 : done;
  const mode = article.translationMode || 'original';
  const preset = AI_PROVIDER_PRESETS[settings.ai.provider];
  const [model, setModel] = useState(settings.ai.model.trim() || preset.defaultModel);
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
        {busy ? (
          <button type="button" aria-label="Pause translation" onClick={() => job.controller?.abort()}
            className="flex items-center gap-1.5 font-semibold py-2" style={{ color: theme.accent }}>
            <Pause size={13} /> Pause
          </button>
        ) : complete ? (
          expanded ? (
            <span role="status" className="flex items-center gap-1 text-[11px]" style={{ color: theme.accent }}>
              <Check size={13} /> Saved offline
            </span>
          ) : (
            <button type="button" aria-label="Translation options" onClick={onOptions}
              className="flex items-center gap-1 py-1 text-[11px]" style={{ color: theme.accent }}>
              <Check size={13} /> {draft ? 'Replacement paused' : 'Saved offline'} <ChevronRight size={12} />
            </button>
          )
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
          {complete ? 'Replacing translation' : 'Translating'}{progress ? ' · ' + Math.floor(progress / total * 100) + '%' : '…'}
        </div>
      )}
      {!!done && !complete && !busy && (
        <p className="mt-1 text-[11px]" style={{ color: theme.muted }}>
          {Math.floor(done / total * 100)}% saved. Remaining text appears in the original language.
        </p>
      )}
      {expanded && complete && (
        <div className="mt-4 pt-4 border-t" style={{ borderColor: theme.border }}>
          <div className="text-sm font-semibold" style={{ color: theme.text }}>Translate again</div>
          {article.englishTranslation?.model && (
            <p className="mt-1 break-all" style={{ color: theme.muted }}>Saved with {article.englishTranslation.model}</p>
          )}
          <p className="mt-2 leading-relaxed" style={{ color: theme.muted }}>
            Your saved translation stays available until the new one is complete.
            {draft ? ' ' + Math.floor(progress / total * 100) + '% of the new translation is saved.' : ' You can use a different model just for this article.'}
          </p>
          {!busy && (
            <>
              {!draft && settings.ai.provider === 'openrouter' && <ModelPicker theme={theme} value={model} onChange={setModel} />}
              <label className="block mt-3 font-medium" style={{ color: theme.muted }}>
                {draft ? AI_PROVIDER_PRESETS[draft.provider].name : preset.name} model ID
                <input type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  className="mt-1.5 w-full px-3 py-2.5 rounded-xl border font-normal text-base"
                  style={{ background: theme.card, color: theme.text, borderColor: theme.border }}
                  value={draft?.model ?? model} readOnly={!!draft} onChange={(event) => setModel(event.target.value)} />
              </label>
              <div className="mt-3 flex items-center flex-wrap gap-3">
                <button type="button" disabled={!draft && !model.trim()}
                  onClick={() => { beforeChange(); void translateArticle(article.id, draft?.model ?? model); }}
                  className="flex items-center justify-center gap-1.5 px-4 py-3 rounded-full font-semibold disabled:opacity-50"
                  style={{ background: theme.accent, color: '#fff' }}>
                  <RefreshCw size={14} /> {draft ? 'Resume replacement' : 'Replace translation'}
                </button>
                {draft ? (
                  <button type="button" className="font-semibold py-2" style={{ color: theme.muted }}
                    onClick={() => void discardTranslationDraft(article.id)}>Discard draft</button>
                ) : !job?.error && (
                  <button type="button" className="font-semibold py-2" style={{ color: theme.accent }} onClick={onSettings}>AI settings</button>
                )}
              </div>
              <p className="mt-2 leading-relaxed" style={{ color: theme.muted }}>
                This sends the original article to your AI provider. Charges may apply.
              </p>
            </>
          )}
        </div>
      )}
      {job?.error && (
        <div role="alert" className="mt-2 leading-relaxed" style={{ color: theme.text }}>
          {job.error}{' '}
          <button type="button" className="font-semibold" style={{ color: theme.accent }} onClick={onSettings}>AI settings</button>
        </div>
      )}
      {expanded && !complete && !busy && (
        <p className="mt-3 leading-relaxed" style={{ color: theme.muted }}>
          Translation sends the title, text and captions to {preset.name} using your selected model. Long articles may use several requests.
        </p>
      )}
    </div>
  );
}

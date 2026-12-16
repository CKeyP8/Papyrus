import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, MessageCircleQuestion, Settings, Trash2, X } from 'lucide-react';
import { AI_PROVIDER_PRESETS, askDocumentAi, citationLabel, parseCitations, type Citation } from '../core/aiClient';
import { usePapyrusStore } from '../core/store';
import type { ThemePalette } from '../core/themes';
import type { AiChatMessage, PapyrusDocument } from '../core/types';

interface AiChatSheetProps {
  doc: PapyrusDocument;
  theme: ThemePalette;
  /** Sent as soon as the sheet opens. */
  initialPrompt?: string;
  /** Passage the next question is about (Ask from the selection menu). */
  quote?: string;
  onClose: () => void;
  onOpenSettings: () => void;
  onCite: (citation: Citation) => void;
}

/** Answer text with [Ch. 3]-style markers turned into buttons that open the passage. */
function AnswerText({ doc, text, onCite }: { doc: PapyrusDocument; text: string; onCite: (c: Citation) => void }) {
  const citations = parseCitations(doc, text);
  const parts = text.split(/(\[(?:Ch\.|p\.|¶)\s?\d+\])/g);
  return (
    <>
      {parts.map((part, i) => {
        const m = part.match(/^\[(Ch\.|p\.|¶)\s?(\d+)\]$/);
        const c = m && citations.find((x) => x.label === `${m[1] === '¶' ? '¶' : m[1] + ' '}${m[2]}`);
        if (!c) return <React.Fragment key={i}>{part}</React.Fragment>;
        return (
          <button
            key={i}
            type="button"
            onClick={() => onCite(c)}
            className="cite-chip"
            aria-label={`Open ${c.label}`}
          >
            {c.label}
          </button>
        );
      })}
    </>
  );
}

export const AiChatSheet: React.FC<AiChatSheetProps> = ({
  doc,
  theme,
  initialPrompt,
  quote,
  onClose,
  onOpenSettings,
  onCite
}) => {
  const { settings, appendChatMessages, clearChatHistory } = usePapyrusStore();
  const [input, setInput] = useState('');
  const [about, setAbout] = useState(quote);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const ranInitialRef = useRef(false);

  const preset = AI_PROVIDER_PRESETS[settings.ai.provider];
  const sheetBg = theme.dark ? '#1C1C1E' : theme.bg;
  const cardBg = theme.dark ? '#2C2C2E' : '#FFFFFF';
  const scope =
    doc.kind === 'article'
      ? 'This article'
      : `${doc.title} · up to ${citationLabel(doc, doc.kind === 'pdf' ? doc.currentPage : doc.currentChapter)}`;

  const sendQuestion = async (question: string) => {
    const q = question.trim();
    if (!q || loading) return;
    const asked = about ? `About this passage: "${about.slice(0, 600)}"\n\n${q}` : q;
    setError('');
    setInput('');
    setAbout(undefined);
    setLoading(true);
    const userMsg: AiChatMessage = { id: `u-${Date.now()}`, role: 'user', content: asked, createdAt: Date.now() };
    try {
      const answer = await askDocumentAi(doc, doc.chatHistory || [], asked, settings.ai);
      const aiMsg: AiChatMessage = {
        id: `a-${Date.now() + 1}`,
        role: 'assistant',
        content: answer,
        createdAt: Date.now()
      };
      await appendChatMessages(doc.id, [userMsg, aiMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI request failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialPrompt && !ranInitialRef.current) {
      ranInitialRef.current = true;
      sendQuestion(initialPrompt);
    }
    if (quote) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPrompt]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [doc.chatHistory?.length, loading]);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col justify-end font-ui"
      style={{ background: 'rgba(15,23,42,0.32)' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="anim-sheet w-full max-w-xl mx-auto rounded-t-[30px] px-5 pt-3 safe-pb flex flex-col"
        style={{ background: sheetBg, height: '82vh', boxShadow: '0 -12px 36px rgba(0,0,0,0.22)' }}
      >
        <div className="w-10 h-1 rounded-full mx-auto mb-3 shrink-0" style={{ background: theme.border }} />

        <div className="flex items-start justify-between gap-2 mb-3 shrink-0">
          <div className="min-w-0">
            <div className="text-[16px] font-semibold flex items-center gap-2" style={{ color: theme.text }}>
              <MessageCircleQuestion size={18} style={{ color: theme.accent }} />
              <span>Ask</span>
            </div>
            <div className="text-[11.5px] truncate mt-0.5" style={{ color: theme.muted }}>
              {scope} · {preset.name}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {(doc.chatHistory?.length || 0) > 0 && (
              <button
                type="button"
                onClick={() => clearChatHistory(doc.id)}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
                style={{ background: cardBg, color: theme.muted, boxShadow: `inset 0 0 0 1px ${theme.border}` }}
                title="Clear conversation"
              >
                <Trash2 size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
              style={{ background: cardBg, color: theme.muted, boxShadow: `inset 0 0 0 1px ${theme.border}` }}
              title="AI Provider Settings"
            >
              <Settings size={15} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Ask"
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
              style={{ background: cardBg, color: theme.muted, boxShadow: `inset 0 0 0 1px ${theme.border}` }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {!settings.ai.apiKey && settings.ai.provider !== 'custom' && (
          <div
            className="rounded-2xl p-3 mb-3 flex items-center justify-between gap-3 shrink-0"
            style={{ background: `${theme.accent}14`, border: `1px solid ${theme.accent}40` }}
          >
            <div className="text-xs" style={{ color: theme.text }}>
              Add your <strong>{preset.name}</strong> API key in Settings to ask questions.
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer"
              style={{ background: theme.accent, color: '#fff' }}
            >
              Add key
            </button>
          </div>
        )}

        <div ref={scrollRef} className="flex-1 overflow-y-auto no-scrollbar space-y-3.5 pb-3">
          {(doc.chatHistory || []).length === 0 && !loading && (
            <p className="text-[13px] leading-relaxed pt-2" style={{ color: theme.muted }}>
              Ask anything about {doc.kind === 'article' ? 'this article' : 'what you have read so far'}. Answers point to the{' '}
              {doc.kind === 'article' ? 'paragraph' : doc.kind === 'pdf' ? 'page' : 'chapter'} they come from.
            </p>
          )}
          {(doc.chatHistory || []).map((msg) =>
            msg.role === 'user' ? (
              <div key={msg.id} className="flex justify-end">
                <div
                  className="max-w-[82%] rounded-[18px] rounded-br-[5px] px-3.5 py-2 text-[13.5px] leading-snug whitespace-pre-wrap"
                  style={{ background: theme.accent, color: '#fff' }}
                >
                  {msg.content}
                </div>
              </div>
            ) : (
              <div
                key={msg.id}
                className="font-display text-[15.5px] leading-[1.62] whitespace-pre-wrap"
                style={{ color: theme.text, ['--cite' as string]: theme.accent }}
              >
                <AnswerText doc={doc} text={msg.content} onCite={onCite} />
              </div>
            )
          )}
          {loading && (
            <div className="inline-flex items-center gap-2 text-xs" style={{ color: theme.muted }}>
              <Loader2 size={14} className="animate-spin" />
              <span>Thinking…</span>
            </div>
          )}
          {error && (
            <div className="rounded-xl p-3 text-xs bg-red-500/15 text-red-500 border border-red-500/25">{error}</div>
          )}
        </div>

        {about && (
          <div
            className="flex items-start gap-2 rounded-2xl px-3 py-2 mb-2 text-[12px] shrink-0"
            style={{ background: `${theme.accent}12`, color: theme.text }}
          >
            <span className="flex-1 line-clamp-2 italic font-display">“{about}”</span>
            <button type="button" aria-label="Remove passage" onClick={() => setAbout(undefined)} style={{ color: theme.muted }}>
              <X size={14} />
            </button>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion(input);
          }}
          className="flex items-center gap-2 pt-1 pb-1 shrink-0 rounded-full pl-4 pr-1.5 py-1.5"
          style={{ background: cardBg, boxShadow: `inset 0 0 0 1px ${theme.border}` }}
        >
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={about ? 'Ask about this passage…' : doc.kind === 'article' ? 'Ask about this article…' : 'Ask about this book…'}
            className="flex-1 bg-transparent py-1.5 text-[14px] outline-none"
            style={{ color: theme.text }}
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer disabled:opacity-40 shrink-0"
            style={{ background: theme.accent, color: '#fff' }}
            aria-label="Send question"
          >
            <ArrowUp size={17} />
          </button>
        </form>
      </div>
    </div>
  );
};

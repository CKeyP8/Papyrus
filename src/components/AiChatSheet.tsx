import React, { useEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, MessageCircleQuestion, Settings, History, Plus, Search, X } from 'lucide-react';
import { AI_PROVIDER_PRESETS, askDocumentAi, citationLabel, parseCitations, type Citation } from '../core/aiClient';
import { usePapyrusStore } from '../core/store';
import type { ThemePalette } from '../core/themes';
import type { AiChatMessage, PapyrusDocument, SummaryText } from '../core/types';

import { ChatList } from './ChatList';

interface AiChatSheetProps {
  doc: PapyrusDocument;
  theme: ThemePalette;
  initialChatId?: string | null;
  initialSummary?: SummaryText;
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
          <button key={i} type="button" onClick={() => onCite(c)} className="cite-chip" aria-label={`Open ${c.label}`}>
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
  initialChatId,
  initialSummary,
  quote,
  onClose,
  onOpenSettings,
  onCite
}) => {
  const { settings, saveChat, documents, openDocument, setReaderIntent } = usePapyrusStore();
  const [chatId, setChatId] = useState(initialChatId === undefined && !doc.chats?.length ? null : initialChatId);
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState('');
  const chats = doc.chats ?? [];
  const history = chatId === undefined;
  const chat = chats.find((c) => c.id === chatId);
  const [selectedSummary, setSelectedSummary] = useState(initialSummary);
  const summary = selectedSummary ?? chat?.summary;
  const messages = chat?.messages ?? [];
  const [input, setInput] = useState('');
  const [about, setAbout] = useState(quote);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const preset = AI_PROVIDER_PRESETS[settings.ai.provider];
  const sheetBg = theme.dark ? '#1C1C1E' : theme.bg;
  const cardBg = theme.dark ? '#2C2C2E' : '#FFFFFF';
  const scope =
    doc.kind === 'article'
      ? 'This article'
      : `${doc.title} · up to ${citationLabel(doc, doc.kind === 'pdf' ? doc.currentPage : doc.currentChapter)}`;

  const select = (next?: string | null) => {
    setInput('');
    setSearch('');
    setError('');
    setAbout(undefined);
    setSelectedSummary(undefined);
    setChatId(next);
  };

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
      const answer = await askDocumentAi(doc, messages, asked, settings.ai, summary);
      const aiMsg: AiChatMessage = {
        id: `a-${Date.now() + 1}`,
        role: 'assistant',
        content: answer,
        createdAt: Date.now()
      };
      const latest = usePapyrusStore.getState().documents.find((d) => d.id === doc.id);
      const current = latest?.chats?.find((c) => c.id === chatId || (!chatId && summary && c.summary));
      if (!latest || (chat && !current)) return;
      const id = current?.id ?? crypto.randomUUID();
      await saveChat(doc.id, {
        ...current,
        id,
        title: current?.title ?? (summary ? 'Summary · ' + doc.title.slice(0, 55) : q.slice(0, 65)),
        summary,
        updatedAt: Date.now(),
        messages: [...(current?.messages ?? []), userMsg, aiMsg]
      });
      setChatId(id);
    } catch (err) {
      setInput(q);
      setAbout(about);
      setError(err instanceof Error ? err.message : 'AI request failed.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (quote || initialSummary) inputRef.current?.focus();
  }, [quote, initialSummary]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages.length, chatId, loading]);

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
              <span className="truncate">{history ? 'Chats' : chat?.title || (summary ? 'Ask about the summary' : 'Ask')}</span>
            </div>
            <div className="text-[11.5px] truncate mt-0.5" style={{ color: theme.muted }}>
              {scope} · {preset.name}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!history && (
              <button
                type="button"
                disabled={loading}
                className="p-2"
                aria-label="Chat history"
                onClick={() => select()}
                style={{ color: theme.accent }}
              >
                <History size={17} />
              </button>
            )}
            {(history || chat || summary) && (
              <button
                type="button"
                disabled={loading}
                className="p-2"
                aria-label="New chat"
                onClick={() => select(null)}
                style={{ color: theme.accent }}
              >
                <Plus size={18} />
                {history && <span className="text-xs">New chat</span>}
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

        {history ? (
          <div className="notebook flex-1 overflow-y-auto no-scrollbar">
            <div className="segN">
              <button aria-pressed={!all} onClick={() => setAll(false)}>
                This {doc.kind === 'article' ? 'article' : doc.kind === 'pdf' ? 'PDF' : 'book'}
              </button>
              <button aria-pressed={all} onClick={() => setAll(true)}>
                All items
              </button>
            </div>
            <label className="findN">
              <Search size={16} />
              <input
                type="search"
                placeholder="Search chats and messages"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <ChatList
              documents={all ? documents : [doc]}
              search={search}
              onOpen={(d, c) => {
                if (d.id === doc.id) select(c.id);
                else {
                  setReaderIntent({ chatId: c.id });
                  openDocument(d.id);
                }
              }}
            />
          </div>
        ) : (
          <>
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
              {summary && (
                <div className="rounded-2xl px-4 py-3 text-[14px] leading-relaxed" style={{ background: theme.accentSoft, color: theme.text }}>
                  <div className="text-xs font-semibold mb-1" style={{ color: theme.accent }}>Summary</div>
                  <p>{summary.tldr}</p>
                  {summary.bullets.length > 0 && <ul className="mt-2 list-disc pl-4">
                    {summary.bullets.map((point, i) => <li key={i}>{point}</li>)}
                  </ul>}
                </div>
              )}
              {!summary && messages.length === 0 && !loading && (
                <p className="text-[13px] leading-relaxed pt-2" style={{ color: theme.muted }}>
                  Ask anything about {doc.kind === 'article' ? 'this article' : 'what you have read so far'}. Answers
                  point to the {doc.kind === 'article' ? 'paragraph' : doc.kind === 'pdf' ? 'page' : 'chapter'} they
                  come from.
                </p>
              )}
              {messages.map((msg) =>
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
                <div className="rounded-xl p-3 text-xs bg-red-500/15 text-red-500 border border-red-500/25">
                  {error}
                </div>
              )}
            </div>

            {about && (
              <div
                className="flex items-start gap-2 rounded-2xl px-3 py-2 mb-2 text-[12px] shrink-0"
                style={{ background: `${theme.accent}12`, color: theme.text }}
              >
                <span className="flex-1 line-clamp-2 italic font-display">“{about}”</span>
                <button
                  type="button"
                  aria-label="Remove passage"
                  onClick={() => setAbout(undefined)}
                  style={{ color: theme.muted }}
                >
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
                disabled={loading}
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  about
                    ? 'Ask about this passage…'
                    : summary
                      ? 'Ask about this summary…'
                      : doc.kind === 'article'
                        ? 'Ask about this article…'
                        : 'Ask about this book…'
                }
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
          </>
        )}
      </div>
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Send, Settings, Sparkles, Trash2, X } from 'lucide-react';
import { AI_PROVIDER_PRESETS, askDocumentAi } from '../core/aiClient';
import { usePapyrusStore } from '../core/store';
import type { ThemePalette } from '../core/themes';
import type { AiChatMessage, PapyrusDocument } from '../core/types';

interface AiChatSheetProps {
  doc: PapyrusDocument;
  theme: ThemePalette;
  initialPrompt?: string;
  onClose: () => void;
  onOpenSettings: () => void;
}

export const AiChatSheet: React.FC<AiChatSheetProps> = ({
  doc,
  theme,
  initialPrompt,
  onClose,
  onOpenSettings
}) => {
  const { settings, appendChatMessages, clearChatHistory, updateAiSettings } = usePapyrusStore();
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const ranInitialRef = useRef(false);

  const preset = AI_PROVIDER_PRESETS[settings.ai.provider];
  const sheetBg = theme.dark ? '#1C1C1E' : '#F2F2F7';
  const cardBg = theme.dark ? '#2C2C2E' : '#FFFFFF';

  const sendQuestion = async (question: string) => {
    const q = question.trim();
    if (!q || loading) return;
    setError('');
    setInput('');
    setLoading(true);

    const userMsg: AiChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: q,
      createdAt: Date.now()
    };

    try {
      const answer = await askDocumentAi(doc, doc.chatHistory || [], q, settings.ai);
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
  }, [initialPrompt]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [doc.chatHistory?.length, loading]);

  const quickPrompts =
    doc.comments && doc.comments.length > 0
      ? ['Summarize key takeaways', 'What is the consensus in the comments?', 'Best counterarguments?']
      : ['Give me 3 key takeaways', 'Explain this simply', 'What should I remember from this?'];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col justify-end"
      style={{ background: 'rgba(0,0,0,0.42)', backdropFilter: 'blur(3px)' }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="anim-sheet w-full max-w-xl mx-auto rounded-t-[28px] px-4 pt-3 safe-pb flex flex-col"
        style={{ background: sheetBg, height: '82vh', boxShadow: '0 -12px 36px rgba(0,0,0,0.3)' }}
      >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-3 shrink-0"
          style={{ background: theme.dark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)' }}
        />

        {/* Header */}
        <div className="flex items-center justify-between gap-2 mb-2.5 shrink-0">
          <div className="min-w-0">
            <div className="text-[15px] font-semibold flex items-center gap-1.5" style={{ color: theme.text }}>
              <Sparkles size={16} style={{ color: theme.accent }} />
              <span>Ask Papyrus AI</span>
            </div>
            <div className="text-[11px] truncate" style={{ color: theme.muted }}>
              {doc.title}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {(doc.chatHistory?.length || 0) > 0 && (
              <button
                type="button"
                onClick={() => clearChatHistory(doc.id)}
                className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
                style={{ background: cardBg, color: theme.muted }}
                title="Clear conversation"
              >
                <Trash2 size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
              style={{ background: cardBg, color: theme.muted }}
              title="AI Provider Settings"
            >
              <Settings size={15} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer"
              style={{ background: cardBg, color: theme.muted }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Provider Quick Switcher */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2 mb-2 shrink-0">
          {(['openrouter', 'gemini', 'groq', 'openai', 'anthropic'] as const).map((pid) => {
            const p = AI_PROVIDER_PRESETS[pid];
            const active = settings.ai.provider === pid;
            return (
              <button
                key={pid}
                type="button"
                onClick={() => updateAiSettings({ provider: pid, model: p.defaultModel })}
                className="px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 cursor-pointer transition"
                style={{
                  background: active ? theme.accent : cardBg,
                  color: active ? '#fff' : theme.muted,
                  border: `1px solid ${theme.border}`
                }}
              >
                {p.name}
              </button>
            );
          })}
        </div>

        {/* Missing Key Callout */}
        {!settings.ai.apiKey && settings.ai.provider !== 'custom' && (
          <div
            className="rounded-2xl p-3 mb-3 flex items-center justify-between gap-3 shrink-0"
            style={{ background: `${theme.accent}14`, border: `1px solid ${theme.accent}40` }}
          >
            <div className="text-xs" style={{ color: theme.text }}>
              Add your <strong>{preset.name}</strong> API key in Settings to start chatting.
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer"
              style={{ background: theme.accent, color: '#fff' }}
            >
              Setup Key
            </button>
          </div>
        )}

        {/* Messages */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto no-scrollbar space-y-2.5 pb-3">
          <div
            className="rounded-2xl p-3.5 text-xs leading-relaxed"
            style={{ background: cardBg, color: theme.text, border: `1px solid ${theme.border}` }}
          >
            <div className="text-[10.5px] font-semibold mb-1" style={{ color: theme.accent }}>
              {preset.name} · {settings.ai.model || preset.defaultModel}
            </div>
            Ask me anything about <strong>{doc.title}</strong> — summaries, takeaways, clarifying concepts
            {doc.comments?.length ? ', or synthesizing the community comments' : ''}.
          </div>

          {(doc.chatHistory || []).map((msg) => (
            <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap ${
                  msg.role === 'user' ? 'max-w-[85%] rounded-br-md' : 'max-w-[95%] rounded-bl-md'
                }`}
                style={
                  msg.role === 'user'
                    ? { background: theme.accent, color: '#fff' }
                    : { background: cardBg, color: theme.text, border: `1px solid ${theme.border}` }
                }
              >
                {msg.content}
              </div>
            </div>
          ))}

          {loading && (
            <div
              className="inline-flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-xs"
              style={{ background: cardBg, color: theme.muted, border: `1px solid ${theme.border}` }}
            >
              <Loader2 size={14} className="animate-spin" />
              <span>Thinking with {preset.name}…</span>
            </div>
          )}

          {error && (
            <div className="rounded-xl p-3 text-xs bg-red-500/15 text-red-500 border border-red-500/25">
              {error}
            </div>
          )}
        </div>

        {/* Quick Prompt Chips */}
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar py-2 shrink-0">
          {quickPrompts.map((qp) => (
            <button
              key={qp}
              type="button"
              onClick={() => sendQuestion(qp)}
              className="px-3 py-1.5 rounded-full text-[11px] font-medium shrink-0 cursor-pointer"
              style={{ background: cardBg, color: theme.text, border: `1px solid ${theme.border}` }}
            >
              {qp}
            </button>
          ))}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion(input);
          }}
          className="flex items-center gap-2 pt-1 shrink-0"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a question about this piece…"
            className="flex-1 rounded-2xl px-3.5 py-2.5 text-sm outline-none"
            style={{ background: cardBg, color: theme.text, border: `1px solid ${theme.border}` }}
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="w-10 h-10 rounded-2xl flex items-center justify-center cursor-pointer disabled:opacity-45 shrink-0"
            style={{ background: theme.accent, color: '#fff' }}
            aria-label="Send question"
          >
            <Send size={16} />
          </button>
        </form>
      </div>
    </div>
  );
};

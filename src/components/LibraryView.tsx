import { effectiveReadMode } from '../core/readingPosition';
import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Copy,
  Download,
  FileText,
  Key,
  Library,
  Link2,
  NotebookPen,
  Plus,
  Search,
  Settings,
  Trash2,
  Volume2,
  X
} from 'lucide-react';
import { AI_PROVIDER_PRESETS } from '../core/aiClient';
import { usePapyrusStore } from '../core/store';
import { READING_THEMES } from '../core/themes';
import type { AiProviderId, PlatformSource } from '../core/types';
import { speechEngine } from '../platform/speech';
import { PLATFORM_META, PlatformGlyph, SmartBookCover } from './PlatformLogo';

import { useShelves } from '../core/shelves';
import { ShelfFilters, ShelfItem } from './Collections';

interface LibraryViewProps {
  onOpenAdd: () => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({ onOpenAdd }) => {
  const {
    documents,
    highlights,
    settings,
    libraryTab,
    libraryFilter,
    setLibraryTab,
    setLibraryFilter,
    openDocument,
    deleteHighlight,
    updateSettings,
    updateAiSettings,
    showToast
  } = usePapyrusStore();

  const [searchTerm, setSearchTerm] = useState('');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    const loadVoices = () => setVoices(speechEngine.getAvailableVoices());
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }, []);

  const dark = settings.theme === 'quiet' || settings.theme === 'oled';
  const bg = dark ? '#000000' : '#F2F2F7';
  const card = dark ? '#1C1C1E' : '#FFFFFF';
  const fg = dark ? '#FFFFFF' : '#1C1C1E';
  const muted = dark ? '#8E8E93' : '#6E6E73';
  const border = dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)';
  const accent = dark ? '#0A84FF' : '#007AFF';

  const { selection, select, collections, favourites } = useShelves();
  const inScope = useMemo(() => {
    const subset = selection === 'hearts' ? favourites : collections.find((c) => c.id === selection)?.items;
    if (!subset) return documents;
    const ids = new Set(subset);
    return documents.filter((d) => ids.has(d.id));
  }, [documents, selection, collections, favourites]);
  const availablePlatforms = useMemo(() => {
    const order: PlatformSource[] = ['x', 'reddit', 'medium', 'hn', 'substack', 'web', 'epub', 'pdf'];
    const present = new Set(inScope.map((d) => d.platform));
    return order.filter((p) => present.has(p));
  }, [inScope]);

  const filteredDocs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return inScope.filter((d) => {
      if (libraryFilter !== 'all' && d.platform !== libraryFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.author.toLowerCase().includes(q) ||
        d.platform.toLowerCase().includes(q)
      );
    });
  }, [inScope, libraryFilter, searchTerm]);

  const recentDoc = documents[0];
  useEffect(() => {
    setSearchTerm('');
    setLibraryFilter('all');
  }, [selection, setLibraryFilter]);
  useEffect(() => {
    if (libraryFilter !== 'all' && !availablePlatforms.includes(libraryFilter)) setLibraryFilter('all');
  }, [libraryFilter, availablePlatforms, setLibraryFilter]);

  const exportHighlightsMarkdown = () => {
    if (highlights.length === 0) return;
    const md = highlights
      .map((hl) => {
        const doc = documents.find((d) => d.id === hl.docId);
        return `### ${doc ? doc.title : 'Saved Highlight'}\n> ${hl.text}${hl.note ? `\n\n**Note:** ${hl.note}` : ''}\n`;
      })
      .join('\n---\n\n');
    navigator.clipboard?.writeText(md).then(
      () => showToast('Copied highlights as Markdown'),
      () => showToast('Could not access clipboard')
    );
  };

  const shortcutUrlTemplate =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?add=`
      : 'https://YOUR-USERNAME.github.io/papyrus/?add=';

  return (
    <div className="h-full flex flex-col relative" style={{ background: bg, color: fg }}>
      <div className="flex-1 overflow-y-auto no-scrollbar safe-pt pb-28">
        <div className="max-w-2xl mx-auto px-4 pt-2">
          {/* =============================================================== */}
          {/* TAB 1: UNIFIED LIBRARY                                          */}
          {/* =============================================================== */}
          {libraryTab === 'library' && (
            <div className="space-y-4">
              {/* Top Bar */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <img src="./icons/icon-192.png" alt="Papyrus" className="w-8 h-8 rounded-[9px] shadow-sm" />
                  <h1 className="text-[28px] font-bold tracking-tight leading-none" style={{ color: fg }}>
                    Papyrus
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={onOpenAdd}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer active:scale-95 transition shadow-sm"
                  style={{ background: accent, color: '#fff' }}
                >
                  <Plus size={15} />
                  <span>Add</span>
                </button>
              </div>

              {/* Search Bar (only shown once you have items) */}
              {documents.length > 0 && (
                <div
                  className="flex items-center gap-2 rounded-2xl px-3.5 py-2.5"
                  style={{ background: card, border: `1px solid ${border}` }}
                >
                  <Search size={15} style={{ color: muted }} />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search your books, PDFs & articles…"
                    className="flex-1 bg-transparent outline-none text-sm"
                    style={{ color: fg }}
                  />
                  {searchTerm && (
                    <button
                      type="button"
                      onClick={() => setSearchTerm('')}
                      className="cursor-pointer"
                      style={{ color: muted }}
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              )}

              {/* Dynamic Platform Filter Chips — hidden by default until items exist! */}
              {availablePlatforms.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  <button
                    type="button"
                    onClick={() => setLibraryFilter('all')}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer transition"
                    style={{
                      background: libraryFilter === 'all' ? fg : card,
                      color: libraryFilter === 'all' ? bg : muted,
                      border: `1px solid ${border}`
                    }}
                  >
                    All ({inScope.length})
                  </button>
                  {availablePlatforms.map((plat) => {
                    const active = libraryFilter === plat;
                    const meta = PLATFORM_META[plat];
                    const count = inScope.filter((d) => d.platform === plat).length;
                    const iconColor = active
                      ? bg
                      : dark && (plat === 'x' || plat === 'medium')
                        ? '#FFFFFF'
                        : meta.badgeBg;
                    return (
                      <button
                        key={plat}
                        type="button"
                        onClick={() => setLibraryFilter(plat)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer transition"
                        style={{
                          background: active ? fg : card,
                          color: active ? bg : muted,
                          border: `1px solid ${border}`
                        }}
                      >
                        {meta.svgPath && <PlatformGlyph platform={plat} size={12} color={iconColor} />}
                        <span>
                          {meta.label} ({count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {documents.length === 0 && <ShelfFilters />}
              {/* Empty Welcome State */}
              {documents.length === 0 ? (
                <div
                  className="rounded-[26px] p-6 text-center space-y-4 mt-4"
                  style={{ background: card, border: `1px solid ${border}` }}
                >
                  <img
                    src="./icons/icon-192.png"
                    alt="Papyrus"
                    className="w-16 h-16 rounded-[18px] mx-auto shadow-md"
                  />
                  <div className="space-y-1.5">
                    <h2 className="text-lg font-bold" style={{ color: fg }}>
                      Your Personal Reading Library
                    </h2>
                    <p className="text-xs leading-relaxed max-w-xs mx-auto" style={{ color: muted }}>
                      Upload <strong>.epub</strong> books and <strong>.pdf</strong> documents straight from
                      your iPhone Files app, or adapt links from{' '}
                      <strong>X, Reddit, Medium, and Hacker News</strong> into clean offline articles.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={onOpenAdd}
                      className="py-3 px-4 rounded-2xl text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                      style={{ background: accent, color: '#fff' }}
                    >
                      <Link2 size={15} />
                      <span>Save Link (X, Reddit, HN…)</span>
                    </button>
                    <button
                      type="button"
                      onClick={onOpenAdd}
                      className="py-3 px-4 rounded-2xl text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                      style={{ background: bg, color: fg, border: `1px solid ${border}` }}
                    >
                      <FileText size={15} />
                      <span>Upload EPUB / PDF from Files</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Continue Reading Hero (when viewing All without search) */}
                  {recentDoc && !selection && libraryFilter === 'all' && !searchTerm && (
                    <button
                      type="button"
                      onClick={() => openDocument(recentDoc.id)}
                      className="w-full text-left rounded-[22px] p-3.5 cursor-pointer transition active:scale-[0.985]"
                      style={{
                        background: card,
                        border: `1px solid ${border}`,
                        boxShadow: `0 8px 24px rgba(0,0,0,${dark ? '0.32' : '0.06'})`
                      }}
                    >
                      <div className="flex gap-3.5 items-center">
                        <div className="w-[82px] shrink-0">
                          <SmartBookCover key={recentDoc.id} doc={recentDoc} compact />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div
                            className="text-[10.5px] font-bold uppercase tracking-wider"
                            style={{ color: accent }}
                          >
                            Continue Reading
                          </div>
                          <div
                            className="font-ios-serif font-bold text-[16px] leading-snug mt-0.5 line-clamp-2"
                            style={{ color: fg }}
                          >
                            {recentDoc.title}
                          </div>
                          <div className="text-xs truncate mt-0.5" style={{ color: muted }}>
                            {recentDoc.author}
                          </div>
                          <div className="mt-3">
                            <div
                              className="flex items-center justify-between text-[11px] mb-1"
                              style={{ color: muted }}
                            >
                              <span className="truncate">
                                {recentDoc.kind === 'pdf'
                                  ? `Page ${recentDoc.currentPage + 1} of ${recentDoc.totalPages}`
                                  : recentDoc.kind === 'article'
                                    ? 'Article'
                                    : recentDoc.chapters[recentDoc.currentChapter]?.title || 'Reading'}
                                {recentDoc.kind !== 'pdf' &&
                                  effectiveReadMode(recentDoc) === 'paged' &&
                                  recentDoc.position &&
                                  ` · Page ${recentDoc.currentPage + 1}`}
                                {recentDoc.kind !== 'pdf' &&
                                  effectiveReadMode(recentDoc) === 'scroll' &&
                                  ' · Long scroll'}
                              </span>
                              <span className="font-semibold tabular-nums" style={{ color: fg }}>
                                {recentDoc.progressPct}%
                              </span>
                            </div>
                            <div
                              className="w-full h-1.5 rounded-full overflow-hidden"
                              style={{
                                background: dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'
                              }}
                            >
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${recentDoc.progressPct}%`, background: accent }}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </button>
                  )}

                  <ShelfFilters />
                  {filteredDocs.length ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-1">
                      {filteredDocs.map((doc) => (
                        <ShelfItem key={doc.id} doc={doc} />
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-2xl text-sm p-5 text-center" style={{ background: card }}>
                      <p>
                        {selection === 'hearts' && !favourites.length
                          ? 'Tap the heart on a cover to keep it here.'
                          : selection && !searchTerm && libraryFilter === 'all'
                            ? 'Tap the three dots on a cover to add it to this collection.'
                            : 'No items match your filters.'}
                      </p>
                      <button
                        className="mt-3 font-semibold"
                        style={{ color: accent }}
                        onClick={() => {
                          setSearchTerm('');
                          setLibraryFilter('all');
                          select(null);
                        }}
                      >
                        Show all items
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 2: UNIFIED NOTEBOOK (HIGHLIGHTS & NOTES)                    */}
          {/* =============================================================== */}
          {libraryTab === 'notebook' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h1 className="text-[28px] font-bold tracking-tight" style={{ color: fg }}>
                  Notebook
                </h1>
                {highlights.length > 0 && (
                  <button
                    type="button"
                    onClick={exportHighlightsMarkdown}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                    style={{ background: card, color: accent, border: `1px solid ${border}` }}
                  >
                    <Download size={13} />
                    <span>Copy Markdown</span>
                  </button>
                )}
              </div>

              {highlights.length === 0 ? (
                <div
                  className="rounded-2xl p-6 text-center text-xs leading-relaxed"
                  style={{ background: card, color: muted, border: `1px solid ${border}` }}
                >
                  No highlights yet. Tap any paragraph inside an EPUB, PDF, or saved article to highlight it
                  or jot down a note.
                </div>
              ) : (
                <div className="space-y-3">
                  {highlights.map((hl) => {
                    const doc = documents.find((d) => d.id === hl.docId);
                    const meta = doc ? PLATFORM_META[doc.platform] : PLATFORM_META.web;
                    const dotColor = {
                      yellow: '#FFD60A',
                      green: '#34C759',
                      blue: '#0A84FF',
                      pink: '#FF375F'
                    }[hl.color];

                    return (
                      <div
                        key={hl.id}
                        onClick={() => doc && openDocument(doc.id)}
                        className="rounded-2xl p-4 cursor-pointer transition active:scale-[0.99]"
                        style={{ background: card, border: `1px solid ${border}` }}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ background: dotColor }}
                            />
                            <span
                              className="w-4 h-4 rounded-full inline-flex items-center justify-center shrink-0"
                              style={{ background: meta.badgeBg }}
                            >
                              <PlatformGlyph platform={meta.id} size={9} color="#fff" />
                            </span>
                            <span className="text-xs font-semibold truncate" style={{ color: fg }}>
                              {doc ? doc.title : 'Removed item'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteHighlight(hl.id);
                            }}
                            className="text-[11px] px-1.5 py-0.5 rounded cursor-pointer"
                            style={{ color: '#FF3B30' }}
                          >
                            Delete
                          </button>
                        </div>
                        <p className="font-ios-serif text-[13.5px] leading-relaxed" style={{ color: fg }}>
                          “{hl.text}”
                        </p>
                        {hl.note && (
                          <div
                            className="mt-2.5 pt-2 text-xs"
                            style={{ borderTop: `1px solid ${border}`, color: accent }}
                          >
                            Note: {hl.note}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* =============================================================== */}
          {/* TAB 3: SETTINGS (MULTI-PROVIDER AI, VOICES, WORKER & SHORTCUT)  */}
          {/* =============================================================== */}
          {libraryTab === 'settings' && (
            <div className="space-y-4">
              <h1 className="text-[28px] font-bold tracking-tight" style={{ color: fg }}>
                Settings
              </h1>

              {/* Appearance quick toggle */}
              <div
                className="rounded-2xl p-4 space-y-2.5"
                style={{ background: card, border: `1px solid ${border}` }}
              >
                <div className="text-xs font-semibold" style={{ color: fg }}>
                  Default Reading Theme
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {Object.values(READING_THEMES).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => updateSettings({ theme: t.id })}
                      className="rounded-xl py-2.5 flex flex-col items-center gap-1 cursor-pointer"
                      style={{
                        background: t.swatchBg,
                        color: t.swatchText,
                        border: `2px solid ${settings.theme === t.id ? accent : border}`
                      }}
                    >
                      <span className="font-ios-serif text-sm font-bold">Aa</span>
                      <span className="text-[10px] font-medium">{t.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Multi-Provider AI Config */}
              <div
                className="rounded-2xl p-4 space-y-3"
                style={{ background: card, border: `1px solid ${border}` }}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: fg }}>
                    <Key size={15} style={{ color: accent }} />
                    <span>AI Provider (BYOK · Switch Anytime)</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {(Object.keys(AI_PROVIDER_PRESETS) as AiProviderId[]).map((pid) => {
                    const p = AI_PROVIDER_PRESETS[pid];
                    const active = settings.ai.provider === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => updateAiSettings({ provider: pid, model: p.defaultModel })}
                        className="p-2.5 rounded-xl text-left cursor-pointer transition"
                        style={{
                          background: active ? `${accent}18` : bg,
                          border: `1.5px solid ${active ? accent : border}`
                        }}
                      >
                        <div className="text-xs font-semibold" style={{ color: fg }}>
                          {p.name}
                        </div>
                        <div className="text-[10px] truncate mt-0.5" style={{ color: muted }}>
                          {p.badge}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2 pt-1">
                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: muted }}>
                      {AI_PROVIDER_PRESETS[settings.ai.provider].name} API Key (stored locally on this device
                      only)
                    </label>
                    <input
                      type="password"
                      value={settings.ai.apiKey}
                      onChange={(e) => updateAiSettings({ apiKey: e.target.value })}
                      placeholder={AI_PROVIDER_PRESETS[settings.ai.provider].keyHint}
                      className="w-full rounded-xl px-3 py-2 text-xs outline-none font-mono"
                      style={{ background: bg, color: fg, border: `1px solid ${border}` }}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium mb-1" style={{ color: muted }}>
                      Model ID
                    </label>
                    <input
                      type="text"
                      value={settings.ai.model}
                      onChange={(e) => updateAiSettings({ model: e.target.value })}
                      placeholder={AI_PROVIDER_PRESETS[settings.ai.provider].defaultModel}
                      className="w-full rounded-xl px-3 py-2 text-xs outline-none font-mono"
                      style={{ background: bg, color: fg, border: `1px solid ${border}` }}
                    />
                    {AI_PROVIDER_PRESETS[settings.ai.provider].suggestedModels.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {AI_PROVIDER_PRESETS[settings.ai.provider].suggestedModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => updateAiSettings({ model: m })}
                            className="px-2 py-0.5 rounded-full text-[10px] cursor-pointer"
                            style={{ background: bg, color: muted, border: `1px solid ${border}` }}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {settings.ai.provider === 'custom' && (
                    <div>
                      <label className="block text-[11px] font-medium mb-1" style={{ color: muted }}>
                        Custom Chat Completions URL
                      </label>
                      <input
                        type="url"
                        value={settings.ai.customBaseUrl}
                        onChange={(e) => updateAiSettings({ customBaseUrl: e.target.value })}
                        placeholder="https://api.example.com/v1/chat/completions"
                        className="w-full rounded-xl px-3 py-2 text-xs outline-none font-mono"
                        style={{ background: bg, color: fg, border: `1px solid ${border}` }}
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Audio Voices */}
              <div
                className="rounded-2xl p-4 space-y-2.5"
                style={{ background: card, border: `1px solid ${border}` }}
              >
                <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: fg }}>
                  <Volume2 size={15} style={{ color: accent }} />
                  <span>Audio Read-Aloud (iOS Native Voices)</span>
                </div>
                <select
                  value={settings.preferredVoiceURI}
                  onChange={(e) => updateSettings({ preferredVoiceURI: e.target.value })}
                  className="w-full rounded-xl px-3 py-2 text-xs outline-none"
                  style={{ background: bg, color: fg, border: `1px solid ${border}` }}
                >
                  <option value="">Auto (Best Available Enhanced/Premium Voice)</option>
                  {voices.slice(0, 40).map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] leading-relaxed" style={{ color: muted }}>
                  <strong style={{ color: fg }}>Free iPhone 13 Voice Upgrade:</strong> Open iPhone{' '}
                  <em>Settings → Accessibility → Read &amp; Speak → Voices → English</em> and download{' '}
                  <strong>Ava</strong> or <strong>Zoe (Enhanced/Premium)</strong> for free.
                </p>
              </div>

              {/* Optional $0 Cloudflare Worker + iPhone Share Shortcut */}
              <div
                className="rounded-2xl p-4 space-y-3"
                style={{ background: card, border: `1px solid ${border}` }}
              >
                <div className="text-sm font-semibold" style={{ color: fg }}>
                  iPhone Share Sheet Shortcut &amp; Link Extractor
                </div>

                <div>
                  <label className="block text-[11px] font-medium mb-1" style={{ color: muted }}>
                    Optional Cloudflare Worker URL ($0 free tier — makes Reddit &amp; Medium 100% CORS-free)
                  </label>
                  <input
                    type="url"
                    value={settings.workerUrl}
                    onChange={(e) => updateSettings({ workerUrl: e.target.value })}
                    placeholder="https://papyrus-extractor.yourname.workers.dev"
                    className="w-full rounded-xl px-3 py-2 text-xs outline-none font-mono"
                    style={{ background: bg, color: fg, border: `1px solid ${border}` }}
                  />
                </div>

                <div
                  className="rounded-xl p-3 space-y-1.5 text-[11px] leading-relaxed"
                  style={{ background: bg, color: muted }}
                >
                  <div className="font-semibold" style={{ color: fg }}>
                    2-Step iPhone “Share → Save to Papyrus” Shortcut:
                  </div>
                  <div>
                    1. Open Apple <strong>Shortcuts</strong> → tap <strong>+</strong> → enable{' '}
                    <em>Show in Share Sheet</em> (URLs).
                  </div>
                  <div>
                    2. Add <strong>URL Encode</strong> (Shortcut Input), then <strong>Open URLs</strong> with:
                  </div>
                  <div className="flex items-center gap-1.5 pt-1">
                    <code
                      className="flex-1 truncate px-2 py-1 rounded text-[10px]"
                      style={{ background: card, color: accent }}
                    >
                      {shortcutUrlTemplate}[URL Encoded Text]
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(shortcutUrlTemplate);
                        showToast('Copied Papyrus Shortcut URL prefix');
                      }}
                      className="px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                      style={{ background: accent, color: '#fff' }}
                    >
                      <Copy size={11} /> Copy
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Floating Frosted iOS Tab Bar */}
      <div
        className={`fixed left-4 right-4 max-w-md mx-auto rounded-[28px] px-3 py-2 flex items-center justify-around z-30 ${
          dark ? 'ios-glass-oled' : 'ios-glass-light'
        }`}
        style={{
          bottom: 'max(env(safe-area-inset-bottom), 14px)',
          border: `1px solid ${border}`,
          boxShadow: `0 10px 28px rgba(0,0,0,${dark ? '0.5' : '0.12'})`
        }}
      >
        {[
          { id: 'library' as const, label: 'Library', icon: <Library size={20} /> },
          { id: 'notebook' as const, label: 'Notebook', icon: <NotebookPen size={20} /> },
          { id: 'settings' as const, label: 'Settings', icon: <Settings size={20} /> }
        ].map((t) => {
          const active = libraryTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setLibraryTab(t.id)}
              className="flex flex-col items-center gap-0.5 px-5 py-1 rounded-2xl cursor-pointer transition"
              style={{ color: active ? accent : muted }}
            >
              {t.icon}
              <span className="text-[10.5px] font-medium">{t.label}</span>
            </button>
          );
        })}
        {recentDoc && (
          <button
            type="button"
            onClick={() => openDocument(recentDoc.id)}
            className="flex flex-col items-center gap-0.5 px-4 py-1 rounded-2xl cursor-pointer transition"
            style={{ color: muted }}
            title="Resume last read"
          >
            <BookOpen size={20} />
            <span className="text-[10.5px] font-medium">Read</span>
          </button>
        )}
      </div>
    </div>
  );
};

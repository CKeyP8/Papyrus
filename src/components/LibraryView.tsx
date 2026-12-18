import { effectiveReadMode } from '../core/readingPosition';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlignLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Folder,
  Heart,
  History,
  Key,
  Link2,
  Pencil,
  Play,
  Plus,
  Search,
  Settings,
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
import { ShelfItem } from './Collections';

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

  const theme = READING_THEMES[settings.theme];
  const dark = theme.dark;
  const bg = theme.libraryBg;
  const card = theme.card;
  const fg = theme.text;
  const muted = theme.muted;
  const border = theme.border;
  const accent = theme.accent;
  const onAccent = theme.onAccent;
  const accentSoft = theme.accentSoft;
  const accentShadow = dark ? '0 6px 16px -6px rgba(0,0,0,.6)' : `0 6px 16px -6px ${accent}99`;
  const elevatedCardShadow = dark
    ? `inset 0 0 0 1px ${border}, 0 14px 30px -18px rgba(0,0,0,.65)`
    : `0 1px 0 ${border}, 0 14px 30px -18px rgba(0,0,0,.35)`;
  const setReaderIntent = usePapyrusStore((s) => s.setReaderIntent);
  const [prevTab, setPrevTab] = useState<'library' | 'collections' | 'notebook'>('library');
  const openSettings = () => {
    if (libraryTab !== 'settings') setPrevTab(libraryTab);
    setLibraryTab('settings');
  };

  const { collections, favourites, open: openShelfSheet, error: shelfError } = useShelves();
  const [openCollectionId, setOpenCollectionId] = useState<string | null>(null);
  const LATEST_ARTICLES_LIMIT = 6;

  const byLatestOpened = useMemo(
    () =>
      [...documents].sort(
        (a, b) => Math.max(b.lastOpenedAt || 0, b.addedAt || 0) - Math.max(a.lastOpenedAt || 0, a.addedAt || 0)
      ),
    [documents]
  );

  const availablePlatforms = useMemo(() => {
    const order: PlatformSource[] = ['epub', 'pdf', 'x', 'reddit', 'medium', 'hn', 'substack', 'web'];
    const present = new Set(byLatestOpened.map((d) => d.platform));
    return order.filter((p) => present.has(p));
  }, [byLatestOpened]);

  const allArticles = useMemo(() => byLatestOpened.filter((d) => d.kind === 'article'), [byLatestOpened]);
  const latestArticles = useMemo(() => allArticles.slice(0, LATEST_ARTICLES_LIMIT), [allArticles]);

  const filteredDocs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return byLatestOpened.filter((d) => {
      if (libraryFilter === 'articles') {
        if (d.kind !== 'article') return false;
      } else if (libraryFilter !== 'all' && d.platform !== libraryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.author.toLowerCase().includes(q) ||
        d.platform.toLowerCase().includes(q)
      );
    });
  }, [byLatestOpened, libraryFilter, searchTerm]);

  const recentDoc = byLatestOpened[0];
  const favouriteDocs = useMemo(() => {
    const ids = new Set(favourites);
    return byLatestOpened.filter((d) => ids.has(d.id));
  }, [byLatestOpened, favourites]);

  const activeCollection = useMemo(
    () => (openCollectionId && openCollectionId !== 'hearts' ? collections.find((c) => c.id === openCollectionId) ?? null : null),
    [collections, openCollectionId]
  );

  useEffect(() => {
    if (openCollectionId && openCollectionId !== 'hearts' && !collections.some((c) => c.id === openCollectionId)) {
      setOpenCollectionId(null);
    }
  }, [collections, openCollectionId]);

  useEffect(() => {
    if (libraryFilter === 'articles' && allArticles.length === 0) {
      setLibraryFilter('all');
    } else if (libraryFilter !== 'all' && libraryFilter !== 'articles' && !availablePlatforms.includes(libraryFilter)) {
      setLibraryFilter('all');
    }
  }, [libraryFilter, availablePlatforms, allArticles.length, setLibraryFilter]);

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
              <div className="flex items-end justify-between gap-3 pt-2">
                <div>
                  <div className="text-[12px] font-medium" style={{ color: muted }}>
                    {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
                  </div>
                  <h1 className="font-display text-[34px] font-semibold tracking-tight leading-none mt-1" style={{ color: fg }}>
                    Library
                  </h1>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={openSettings}
                    aria-label="Settings"
                    title="Settings"
                    className="w-10 h-10 rounded-full grid place-items-center cursor-pointer active:scale-95 transition shrink-0"
                    style={{ background: card, color: fg, boxShadow: `inset 0 0 0 1px ${border}` }}
                  >
                    <Settings size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={onOpenAdd}
                    aria-label="Add"
                    className="w-10 h-10 rounded-full grid place-items-center cursor-pointer active:scale-95 transition shrink-0"
                    style={{ background: accent, color: onAccent, boxShadow: accentShadow }}
                  >
                    <Plus size={20} />
                  </button>
                </div>
              </div>

              {documents.length > 0 && (
                <div
                  className="flex items-center gap-2 rounded-full px-4 py-2.5"
                  style={{ background: card, boxShadow: `inset 0 0 0 1px ${border}` }}
                >
                  <Search size={15} style={{ color: muted }} />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search books, PDFs and articles"
                    className="flex-1 bg-transparent outline-none text-sm"
                    style={{ color: fg }}
                  />
                  {searchTerm && (
                    <button type="button" onClick={() => setSearchTerm('')} className="cursor-pointer" style={{ color: muted }} aria-label="Clear search">
                      <X size={15} />
                    </button>
                  )}
                </div>
              )}

              {availablePlatforms.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-4 px-4">
                  {[
                    { id: 'all' as const, label: `All (${byLatestOpened.length})`, count: byLatestOpened.length },
                    ...(libraryFilter === 'articles'
                      ? [{ id: 'articles' as const, label: `Articles (${allArticles.length})`, count: allArticles.length }]
                      : []),
                    ...availablePlatforms.map((plat) => {
                      const count = byLatestOpened.filter((d) => d.platform === plat).length;
                      return {
                        id: plat,
                        count,
                        label: `${PLATFORM_META[plat].label} (${count})`
                      };
                    })
                  ].map((chip) => {
                    const active = libraryFilter === chip.id;
                    const meta = chip.id === 'all' || chip.id === 'articles' ? null : PLATFORM_META[chip.id];
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setLibraryFilter(chip.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium shrink-0 cursor-pointer transition"
                        style={
                          active
                            ? { background: accent, color: onAccent }
                            : { color: fg, boxShadow: `inset 0 0 0 1px ${border}` }
                        }
                      >
                        {chip.id === 'epub' && (
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: active ? onAccent : accent }} />
                        )}
                        {chip.id === 'pdf' && (
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: active ? onAccent : '#FF3B30' }} />
                        )}
                        {meta?.svgPath && (
                          <PlatformGlyph platform={chip.id as PlatformSource} size={11} color={active ? onAccent : meta.badgeBg === '#000000' || meta.badgeBg === '#12100E' ? fg : meta.badgeBg} />
                        )}
                        {chip.id === 'x' ? (
                          <>
                            <span className="sr-only">X</span>
                            <span>({chip.count})</span>
                          </>
                        ) : (
                          <span>{chip.label}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {documents.length === 0 ? (
                <div className="rounded-[26px] p-6 text-center space-y-4 mt-4" style={{ background: card, boxShadow: `inset 0 0 0 1px ${border}` }}>
                  <img src="./icons/icon-192.png" alt="Papyrus" className="w-16 h-16 rounded-[18px] mx-auto shadow-md" />
                  <div className="space-y-1.5">
                    <h2 className="font-display text-xl font-semibold" style={{ color: fg }}>
                      Your reading library
                    </h2>
                    <p className="text-xs leading-relaxed max-w-xs mx-auto" style={{ color: muted }}>
                      Add <strong>.epub</strong> books and <strong>.pdf</strong> documents from the Files app, or save links from{' '}
                      <strong>X, Reddit, Medium and Hacker News</strong> as clean offline articles.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button type="button" onClick={onOpenAdd} className="py-3 px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer" style={{ background: accent, color: onAccent }}>
                      <Link2 size={15} />
                      <span>Save a link</span>
                    </button>
                    <button type="button" onClick={onOpenAdd} className="py-3 px-4 rounded-full text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer" style={{ color: fg, boxShadow: `inset 0 0 0 1px ${border}` }}>
                      <FileText size={15} />
                      <span>Add EPUB or PDF from Files</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {recentDoc && libraryFilter === 'all' && !searchTerm && (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => openDocument(recentDoc.id)}
                      onKeyDown={(e) => e.key === 'Enter' && openDocument(recentDoc.id)}
                      className="w-full text-left rounded-[24px] p-4 cursor-pointer transition active:scale-[0.99] flex gap-4 items-center"
                      style={{ background: card, boxShadow: elevatedCardShadow }}
                    >
                      <div className="w-[80px] shrink-0">
                        <SmartBookCover key={recentDoc.id} doc={recentDoc} compact />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[10.5px] font-semibold uppercase tracking-[.12em]" style={{ color: accent }}>
                          Continue Reading
                        </div>
                        <div className="font-display font-semibold text-[18px] leading-snug mt-0.5 line-clamp-2" style={{ color: fg }}>
                          {recentDoc.title}
                        </div>
                        <div className="text-xs truncate mt-0.5" style={{ color: muted }}>
                          {recentDoc.author}
                        </div>
                        <div className="flex items-center gap-2.5 mt-2.5">
                          <svg width="34" height="34" viewBox="0 0 36 36" className="-rotate-90 shrink-0" aria-hidden="true">
                            <circle cx="18" cy="18" r="15" fill="none" stroke={border} strokeWidth="3.2" />
                            <circle
                              cx="18"
                              cy="18"
                              r="15"
                              fill="none"
                              stroke={accent}
                              strokeWidth="3.2"
                              strokeLinecap="round"
                              strokeDasharray={2 * Math.PI * 15}
                              strokeDashoffset={2 * Math.PI * 15 * (1 - recentDoc.progressPct / 100)}
                            />
                          </svg>
                          <div className="text-[11.5px] leading-tight min-w-0" style={{ color: fg }}>
                            <strong className="tabular-nums">{recentDoc.progressPct}%</strong>
                            <span className="block truncate" style={{ color: muted }}>
                              {recentDoc.kind === 'pdf'
                                ? `Page ${recentDoc.currentPage + 1} of ${recentDoc.totalPages}`
                                : recentDoc.kind === 'article'
                                  ? `Article${effectiveReadMode(recentDoc) === 'scroll' ? ' · Long scroll' : ''}`
                                  : (recentDoc.chapters[recentDoc.currentChapter]?.title || 'Reading') +
                                    (effectiveReadMode(recentDoc) === 'paged' && recentDoc.position ? ` · Page ${recentDoc.currentPage + 1}` : ' · Long scroll')}
                            </span>
                          </div>
                        </div>
                        <div className="flex gap-1.5 mt-3">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDocument(recentDoc.id);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                            style={{ background: accent, color: onAccent }}
                          >
                            <Play size={12} fill="currentColor" /> Resume
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setReaderIntent('recap');
                              openDocument(recentDoc.id);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                            style={{ background: accentSoft, color: accent }}
                          >
                            {recentDoc.kind === 'article' ? <AlignLeft size={13} /> : <History size={13} />}
                            {recentDoc.kind === 'article' ? 'Summary' : 'Recap'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {libraryFilter === 'all' && !searchTerm ? (
                    <div className="space-y-6 pt-2">
                      {latestArticles.length > 0 && (
                        <section>
                          <div className="flex items-baseline justify-between mb-2.5">
                            <h3 className="text-[17px] font-semibold tracking-tight" style={{ color: fg }}>
                              Latest articles
                            </h3>
                            <span className="text-[12px]" style={{ color: muted }}>
                              {allArticles.length > LATEST_ARTICLES_LIMIT
                                ? `${latestArticles.length} of ${allArticles.length}`
                                : latestArticles.length}
                              {' · '}
                              <button
                                type="button"
                                className="font-semibold cursor-pointer"
                                style={{ color: accent }}
                                onClick={() => setLibraryFilter('articles')}
                              >
                                See all
                              </button>
                            </span>
                          </div>
                          <div className="shelf-row-scroll">
                            {latestArticles.map((doc) => (
                              <div key={doc.id} style={{ width: 232 }}>
                                <ShelfItem doc={doc} wide />
                              </div>
                            ))}
                          </div>
                        </section>
                      )}

                      <section>
                        <div className="flex items-baseline justify-between mb-2.5">
                          <h3 className="text-[17px] font-semibold tracking-tight" style={{ color: fg }}>
                            All items
                          </h3>
                          <span className="text-[12px]" style={{ color: muted }}>
                            {byLatestOpened.length} · Latest opened
                          </span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-5">
                          {byLatestOpened.map((doc) => (
                            <ShelfItem key={doc.id} doc={doc} />
                          ))}
                        </div>
                      </section>
                    </div>
                  ) : filteredDocs.length ? (
                    <div className="space-y-3 pt-1">
                      {libraryFilter === 'articles' && !searchTerm && (
                        <div className="flex items-baseline justify-between">
                          <h3 className="text-[16px] font-semibold tracking-tight" style={{ color: fg }}>
                            All articles{' '}
                            <span className="font-normal text-[13px]" style={{ color: muted }}>
                              ({filteredDocs.length})
                            </span>
                          </h3>
                          <button
                            type="button"
                            className="text-[12px] font-semibold cursor-pointer"
                            style={{ color: accent }}
                            onClick={() => setLibraryFilter('all')}
                          >
                            Show all
                          </button>
                        </div>
                      )}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-5">
                        {filteredDocs.map((doc) => (
                          <ShelfItem key={doc.id} doc={doc} />
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-2xl text-sm p-5 text-center" style={{ background: card }}>
                      <p>No items match your filters.</p>
                      <button
                        type="button"
                        className="mt-3 font-semibold cursor-pointer"
                        style={{ color: accent }}
                        onClick={() => {
                          setSearchTerm('');
                          setLibraryFilter('all');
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
          {/* TAB 2: COLLECTIONS & FAVOURITES                                 */}
          {/* =============================================================== */}
          {libraryTab === 'collections' && (() => {
            const isFavourites = openCollectionId === 'hearts';
            const viewingCollection = isFavourites ? null : activeCollection;
            const collectionDocs = isFavourites
              ? favouriteDocs
              : viewingCollection
                ? byLatestOpened.filter((d) => viewingCollection.items.includes(d.id))
                : [];

            if (isFavourites || viewingCollection) {
              return (
                <div className="space-y-4">
                  <div className="flex items-end justify-between gap-3 pt-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setOpenCollectionId(null)}
                        className="inline-flex items-center gap-0.5 text-[12.5px] font-semibold cursor-pointer mb-1.5"
                        style={{ color: accent }}
                      >
                        <ChevronLeft size={15} />
                        <span>Collections</span>
                      </button>
                      <h1 className="font-display text-[30px] font-semibold tracking-tight leading-none truncate" style={{ color: fg }}>
                        {isFavourites ? 'Favourites' : viewingCollection!.name}
                      </h1>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0 pb-0.5">
                      <span className="text-[12px]" style={{ color: muted }}>
                        {collectionDocs.length} {collectionDocs.length === 1 ? 'item' : 'items'}
                      </span>
                      {viewingCollection && (
                        <button
                          type="button"
                          onClick={() => openShelfSheet({ edit: viewingCollection.id })}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                          style={{ background: card, color: accent, boxShadow: `inset 0 0 0 1px ${border}` }}
                        >
                          <Pencil size={12} />
                          <span>Edit</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {collectionDocs.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-5 pt-1">
                      {collectionDocs.map((doc) => (
                        <ShelfItem key={doc.id} doc={doc} />
                      ))}
                    </div>
                  ) : (
                    <div
                      className="rounded-2xl p-6 text-center text-xs leading-relaxed"
                      style={{ background: card, color: muted, boxShadow: `inset 0 0 0 1px ${border}` }}
                    >
                      {isFavourites
                        ? 'Tap the heart on any cover to keep it here.'
                        : 'Tap the three dots on any cover to add it to this collection.'}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div className="space-y-4">
                <div className="flex items-end justify-between gap-3 pt-2">
                  <div>
                    <div className="text-[12px] font-medium" style={{ color: muted }}>
                      {collections.length + 1} {collections.length === 0 ? 'shelf' : 'shelves'}
                    </div>
                    <h1 className="font-display text-[34px] font-semibold tracking-tight leading-none mt-1" style={{ color: fg }}>
                      Collections
                    </h1>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={openSettings}
                      aria-label="Settings"
                      title="Settings"
                      className="w-10 h-10 rounded-full grid place-items-center cursor-pointer active:scale-95 transition shrink-0"
                      style={{ background: card, color: fg, boxShadow: `inset 0 0 0 1px ${border}` }}
                    >
                      <Settings size={18} />
                    </button>
                    <button
                      type="button"
                      onClick={() => openShelfSheet('new')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-full text-xs font-semibold cursor-pointer active:scale-95 transition shrink-0"
                      style={{ background: accent, color: onAccent, boxShadow: accentShadow }}
                    >
                      <Plus size={14} />
                      <span>New</span>
                    </button>
                  </div>
                </div>

                {shelfError && (
                  <p role="alert" className="text-red-500 text-xs">
                    {shelfError}
                  </p>
                )}

                {/* Pinned Favourites default collection */}
                <button
                  type="button"
                  onClick={() => setOpenCollectionId('hearts')}
                  className="w-full rounded-[22px] p-4 flex items-center gap-3.5 text-left cursor-pointer transition active:scale-[0.99]"
                  style={{ background: card, boxShadow: elevatedCardShadow }}
                >
                  <span
                    className="w-12 h-12 rounded-[15px] grid place-items-center shrink-0"
                    style={{ background: 'rgba(255,55,95,0.11)' }}
                  >
                    <Heart size={22} color="#ff375f" fill="#ff375f" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-display text-[18px] font-semibold leading-tight" style={{ color: fg }}>
                      Favourites
                    </div>
                    <div className="text-[12px] mt-0.5" style={{ color: muted }}>
                      {favouriteDocs.length} saved {favouriteDocs.length === 1 ? 'item' : 'items'}
                    </div>
                  </div>
                  {favouriteDocs.length > 0 && (
                    <span className="flex ml-auto pr-1 shrink-0">
                      {favouriteDocs.slice(0, 3).map((d, i) => (
                        <span key={d.id} className={`w-[26px] ${i > 0 ? '-ml-2' : ''}`} style={{ zIndex: 3 - i }}>
                          <SmartBookCover doc={d} compact />
                        </span>
                      ))}
                    </span>
                  )}
                  <ChevronRight size={16} className={favouriteDocs.length > 0 ? 'shrink-0' : 'ml-auto shrink-0'} style={{ color: muted }} />
                </button>

                <div className="pt-1">
                  <div className="flex items-baseline justify-between mb-2.5">
                    <h3 className="text-[17px] font-semibold tracking-tight" style={{ color: fg }}>
                      Your shelves
                    </h3>
                    <span className="text-[12px]" style={{ color: muted }}>
                      {collections.length}
                    </span>
                  </div>

                  {collections.length === 0 ? (
                    <div
                      className="rounded-2xl p-6 text-center text-xs leading-relaxed space-y-3"
                      style={{ background: card, color: muted, boxShadow: `inset 0 0 0 1px ${border}` }}
                    >
                      <p>Create a collection to group books, PDFs and articles together.</p>
                      <button
                        type="button"
                        onClick={() => openShelfSheet('new')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer"
                        style={{ background: accentSoft, color: accent }}
                      >
                        <Plus size={13} />
                        <span>New collection</span>
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {collections.map((c) => {
                        const covers = c.items
                          .map((id) => documents.find((d) => d.id === id))
                          .filter((d): d is NonNullable<typeof d> => !!d)
                          .slice(0, 3);
                        return (
                          <div key={c.id} className="relative">
                            <button
                              type="button"
                              onClick={() => setOpenCollectionId(c.id)}
                              className="w-full rounded-[20px] p-3.5 text-left cursor-pointer transition active:scale-[0.98] flex flex-col"
                              style={{ background: card, boxShadow: `inset 0 0 0 1px ${border}` }}
                            >
                              <span className="flex items-end mb-3 h-[56px]">
                                {covers.length > 0 ? (
                                  covers.map((d, i) => (
                                    <span
                                      key={d.id}
                                      className="w-[38px] -mr-3"
                                      style={{ zIndex: 3 - i, transform: `rotate(${i * 4}deg)` }}
                                    >
                                      <SmartBookCover doc={d} compact />
                                    </span>
                                  ))
                                ) : (
                                  <span
                                    className="w-11 h-11 rounded-xl grid place-items-center"
                                    style={{ background: accentSoft, color: accent }}
                                  >
                                    <Folder size={20} />
                                  </span>
                                )}
                              </span>
                              <span className="block text-[14px] font-semibold truncate pr-5" style={{ color: fg }}>
                                {c.name}
                              </span>
                              <span className="block text-[11.5px] mt-0.5" style={{ color: muted }}>
                                {c.items.length} {c.items.length === 1 ? 'item' : 'items'}
                              </span>
                            </button>
                            <button
                              type="button"
                              aria-label={`Edit ${c.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openShelfSheet({ edit: c.id });
                              }}
                              className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full grid place-items-center cursor-pointer"
                              style={{ color: muted }}
                            >
                              <Pencil size={13} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* =============================================================== */}
          {/* TAB 3: UNIFIED NOTEBOOK (HIGHLIGHTS & NOTES)                    */}
          {/* =============================================================== */}
          {libraryTab === 'notebook' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pt-2">
                <h1 className="font-display text-[34px] font-semibold tracking-tight leading-none" style={{ color: fg }}>
                  Notebook
                </h1>
                <div className="flex items-center gap-2 shrink-0">
                  {highlights.length > 0 && (
                    <button
                      type="button"
                      onClick={exportHighlightsMarkdown}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full text-xs font-semibold cursor-pointer"
                      style={{ background: card, color: accent, border: `1px solid ${border}` }}
                    >
                      <Download size={13} />
                      <span>Copy Markdown</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openSettings}
                    aria-label="Settings"
                    title="Settings"
                    className="w-10 h-10 rounded-full grid place-items-center cursor-pointer active:scale-95 transition shrink-0"
                    style={{ background: card, color: fg, boxShadow: `inset 0 0 0 1px ${border}` }}
                  >
                    <Settings size={18} />
                  </button>
                </div>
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
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setLibraryTab(prevTab)}
                  className="inline-flex items-center gap-0.5 text-[12.5px] font-semibold cursor-pointer mb-1.5"
                  style={{ color: accent }}
                >
                  <ChevronLeft size={15} />
                  <span>Back</span>
                </button>
                <h1 className="font-display text-[32px] font-semibold tracking-tight leading-none" style={{ color: fg }}>
                  Settings
                </h1>
              </div>

              {/* Appearance quick toggle */}
              <div
                className="rounded-2xl p-4 space-y-2.5"
                style={{ background: card, border: `1px solid ${border}` }}
              >
                <div>
                  <div className="text-xs font-semibold" style={{ color: fg }}>
                    Appearance
                  </div>
                  <div className="text-[11px] mt-0.5" style={{ color: muted }}>
                    Applies to both the library and reader.
                  </div>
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
                      style={{ background: accent, color: onAccent }}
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

      {/* Floating pill tab bar (Library · Read · Notebook | Collections) */}
      <div
        className={`fixed left-1/2 -translate-x-1/2 rounded-full p-1.5 flex items-center gap-0.5 z-30 ${theme.glassClass}`}
        style={{
          bottom: 'max(env(safe-area-inset-bottom), 16px)',
          boxShadow: dark
            ? `0 12px 32px -10px rgba(0,0,0,.75), inset 0 0 0 1px ${border}`
            : `0 10px 30px -10px rgba(0,0,0,.32), inset 0 0 0 1px ${border}`
        }}
      >
        <button
          type="button"
          onClick={() => setLibraryTab('library')}
          aria-current={libraryTab === 'library' ? 'page' : undefined}
          className="px-3.5 sm:px-4 py-2 rounded-full text-[12.5px] font-semibold cursor-pointer transition whitespace-nowrap"
          style={libraryTab === 'library' ? { background: accent, color: onAccent } : { color: muted }}
        >
          Library
        </button>
        <button
          type="button"
          disabled={!recentDoc}
          onClick={() => recentDoc && openDocument(recentDoc.id)}
          title={recentDoc ? `Resume ${recentDoc.title}` : 'No items to read yet'}
          className="px-3.5 sm:px-4 py-2 rounded-full text-[12.5px] font-semibold transition whitespace-nowrap disabled:opacity-40 disabled:cursor-default cursor-pointer"
          style={{ color: recentDoc ? fg : muted }}
        >
          Read
        </button>
        <button
          type="button"
          onClick={() => setLibraryTab('notebook')}
          aria-current={libraryTab === 'notebook' ? 'page' : undefined}
          className="px-3.5 sm:px-4 py-2 rounded-full text-[12.5px] font-semibold cursor-pointer transition whitespace-nowrap"
          style={libraryTab === 'notebook' ? { background: accent, color: onAccent } : { color: muted }}
        >
          Notebook
        </button>
        <span className="w-px h-[18px] mx-0.5 shrink-0" style={{ background: border }} aria-hidden="true" />
        <button
          type="button"
          aria-label="Collections"
          title="Collections & Favourites"
          aria-current={libraryTab === 'collections' ? 'page' : undefined}
          onClick={() => {
            setOpenCollectionId(null);
            setLibraryTab('collections');
          }}
          className="w-9 h-9 rounded-full grid place-items-center cursor-pointer transition shrink-0"
          style={libraryTab === 'collections' ? { background: accent, color: onAccent } : { color: muted }}
        >
          <Folder size={17} />
        </button>
      </div>
    </div>
  );
};

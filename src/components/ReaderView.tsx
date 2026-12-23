import { ReaderShelfActions } from './Collections';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  BookOpen,
  ArrowDown,
  Copy,
  History,
  Lightbulb,
  MessageCircleQuestion,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Crop,
  Pencil,
  ExternalLink,
  Headphones,
  Languages,
  List,
  Loader2,
  Search,
  Share,
  SlidersHorizontal,
  Sun,
  X
} from 'lucide-react';
import { explainPassage, type Citation } from '../core/aiClient';
import { chapterStart } from '../core/readingPosition';
import { RecapSheet } from './RecapSheet';
import { ArticleTranslation } from './ArticleTranslation';
import { ExportArticle } from './ExportArticle';
import { planArticle, translatedView } from '../core/translation';
import { usePapyrusStore } from '../core/store';
import {
  FONT_MAP,
  LINE_HEIGHT_MAP,
  MARGIN_MAP,
  PDF_FILTERS,
  READING_THEMES
} from '../core/themes';
import type {
  FontFamilyId,
  HighlightColor,
  LineHeightId,
  MarginId,
  PapyrusDocument,
  PdfFilterId,
  ReadingThemeId,
  TextPosition,
  TextParagraph
} from '../core/types';
import { effectiveReadMode, legacyPosition, swipeDirection } from '../core/readingPosition';
import { useTextReader } from './useTextReader';
import { speechEngine } from '../platform/speech';
import { AiChatSheet } from './AiChatSheet';
import { AudioMiniPlayer } from './AudioMiniPlayer';
import { Narration } from './Narration';
import type { Language, Reading, Source } from '../core/narration';
import type { Cue } from '../platform/audioStorage';
import { PdfCanvasView } from './PdfCanvasView';
import { PLATFORM_META, PlatformGlyph, useResilientImage } from './PlatformLogo';
import { coverImageCandidates } from '../platform/cover';

interface ReaderViewProps {
  doc: PapyrusDocument;
}

type ReaderSheet = null | 'listen' | 'appearance' | 'toc' | 'search' | 'ai-chat' | 'note' | 'recap' | 'translation' | 'export';

/**
 * A picture inside the article. Publishers commonly block hotlinking, so the image
 * falls back through the default referrer, the Worker proxy and the public resizer,
 * the same way covers do, instead of showing a broken frame.
 */
const ArticleImage: React.FC<{ src: string; alt: string; paged: boolean }> = ({ src, alt, paged }) => {
  const workerUrl = usePapyrusStore((s) => s.settings.workerUrl);
  const candidates = useMemo(() => coverImageCandidates(src, workerUrl), [src, workerUrl]);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const active = candidates[attempt];
  useEffect(() => {
    setAttempt(0);
    setFailed(false);
  }, [src, workerUrl]);
  if (failed) return null;
  return (
    <img
      src={active?.src || src}
      key={`${src}|${attempt}`}
      alt={alt}
      referrerPolicy={active?.referrerPolicy || 'no-referrer'}
      className="w-full rounded-xl object-contain max-h-[420px] mx-auto"
      loading={paged ? 'eager' : 'lazy'}
      onError={() => {
        if (attempt + 1 < candidates.length) setAttempt(attempt + 1);
        else setFailed(true);
      }}
    />
  );
};

export const ReaderView: React.FC<ReaderViewProps> = ({ doc: source }) => {
  const { title, chapters, kind, englishTranslation, translationMode } = source;
  const plan = useMemo(() => kind === 'article' ? planArticle(title, chapters) : null, [kind, title, chapters]);
  const view = useMemo(() => {
    if (!plan || !englishTranslation || !translationMode || translationMode === 'original') return null;
    return translatedView(title, chapters, plan, englishTranslation.parts, translationMode);
  }, [title, chapters, plan, englishTranslation, translationMode]);
  const doc = view ? { ...source, ...view } : source;
  const bilingual = translationMode === 'bilingual';
  const toolbarTitle = bilingual ? source.title : doc.title;
  const renderText = (text: string, original: string) => {
    if (!bilingual || !text.startsWith(original + '\n\n')) return text;
    return (
      <>
        <span dir="auto" className="block opacity-75">{original + '\n\n'}</span>
        <span lang="en" dir="ltr" className="block mt-1.5">{text.slice(original.length + 2)}</span>
      </>
    );
  };
  const {
    settings,
    highlights,
    bookmarks,
    goToLibrary,
    setLibraryTab,
    updateProgress,
    setDocumentReadMode,
    upsertHighlight,
    deleteHighlight,
    toggleBookmark,
    deleteBookmark,
    updateSettings,
    saveChat,
    showToast
  } = usePapyrusStore();
  const readerIntent = usePapyrusStore((s) => s.readerIntent);
  const setReaderIntent = usePapyrusStore((s) => s.setReaderIntent);

  const isPdf = doc.kind === 'pdf';
  const isArticle = doc.kind === 'article';
  const heroCover = useResilientImage(isArticle && doc.hasOriginalCover ? doc.coverImage : undefined, isArticle ? doc : undefined);
  const theme = READING_THEMES[settings.theme];
  const pdfPalette = PDF_FILTERS[settings.pdfFilter];
  const chromeTheme = isPdf
    ? {
        ...theme,
        bg: pdfPalette.backdrop,
        card: pdfPalette.dark
          ? settings.pdfFilter === 'oled'
            ? '#1C1C1E'
            : '#2C2C2E'
          : settings.pdfFilter === 'sepia'
            ? '#FBF6EC'
            : '#FFFFFF',
        text: pdfPalette.text,
        muted: pdfPalette.muted,
        border: pdfPalette.border,
        accent: pdfPalette.accent,
        glassClass: pdfPalette.glassClass,
        surface: pdfPalette.surface,
        dark: pdfPalette.dark
      }
    : theme;
  const isSepiaTone = isPdf ? settings.pdfFilter === 'sepia' : settings.theme === 'sepia';
  const isOledTone = isPdf ? settings.pdfFilter === 'oled' : settings.theme === 'oled';
  const sheetBg = isOledTone ? '#121214' : chromeTheme.dark ? '#1C1C1E' : isSepiaTone ? '#EFE5D1' : '#F2F2F7';
  const sheetCard = isOledTone ? '#1C1C1E' : chromeTheme.dark ? '#2C2C2E' : isSepiaTone ? '#FBF6EC' : '#FFFFFF';

  const [chromeVisible, setChromeVisible] = useState(true);
  const [activeSheet, setActiveSheet] = useState<ReaderSheet>(null);
  const [tocTab, setTocTab] = useState<'contents' | 'bookmarks' | 'notes'>('contents');
  const [articleTab, setArticleTab] = useState<'article' | 'comments'>('article');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPara, setSelectedPara] = useState<{
    chapterIdx: number;
    paraId: string;
    text: string;
  } | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [chatId, setChatId] = useState<string | null>();
  const [askQuote, setAskQuote] = useState<string | undefined>(undefined);
  const [explain, setExplain] = useState<{ passage: string; text?: string; error?: string } | null>(null);
  const [jumpReturn, setJumpReturn] = useState<{
    chapterIdx: number;
    pageIdx: number;
    position?: TextPosition;
    label: string;
  } | null>(null);

  // Audio state
  const [audioOpen, setAudioOpen] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [speakingIdx, setSpeakingIdx] = useState(0);
  const [speechCount,setSpeechCount] = useState(0);
  const [spot,setSpot] = useState<Cue>();
  const [listen,setListen] = useState(false);
  const [requested,setRequested] = useState<Source>();
  const [activeVoiceLabel,setActiveVoiceLabel] = useState('System voice');

  const {
    viewport,
    measurer,
    renderChapter,
    measureChapter,
    chapterIdx,
    paged: textPaged,
    pageCount,
    currentPage: textCurrentPage,
    starts,
    fraction,
    navigate,
    turn,
    seekRatio,
    capture
  } = useTextReader(doc, settings, articleTab === 'comments');
  const pdfMode = effectiveReadMode(doc, settings.pdfLayout === 'scroll' ? 'scroll' : 'paged');
  const paged = isPdf ? pdfMode === 'paged' : textPaged;
  const chapter = doc.chapters[chapterIdx] || doc.chapters[0];
  const bookPage = Math.max(0, Math.min(pageCount - 1, textCurrentPage));
  const sliderIndex = isPdf ? doc.currentPage : Math.round(10000 * fraction);
  const sliderCount = isPdf ? doc.totalPages : 10001;
  const sliderFill = `${(100 * sliderIndex) / Math.max(1, sliderCount - 1)}%`;
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const longPress = useRef<{
    x: number;
    y: number;
    pointerId: number;
    el: HTMLElement;
    timer: number;
    tintTimer: number;
  } | null>(null);
  const longPressFired = useRef(false);
  const suppressClickUntil = useRef(0);

  const cancelLongPress = (recordRelease = false) => {
    const lp = longPress.current;
    if (lp) {
      window.clearTimeout(lp.timer);
      window.clearTimeout(lp.tintTimer);
      delete lp.el.dataset.holding;
      longPress.current = null;
    }
    if (recordRelease && longPressFired.current) {
      longPressFired.current = false;
      suppressClickUntil.current = performance.now() + 380;
    }
  };

  const startLongPress = (
    e: React.PointerEvent<HTMLParagraphElement>,
    chapterIndex: number,
    paraId: string,
    text: string
  ) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) {
      cancelLongPress();
      return;
    }
    cancelLongPress();
    longPressFired.current = false;
    const el = e.currentTarget;
    const tintTimer = window.setTimeout(() => {
      if (longPress.current?.el === el) el.dataset.holding = 'true';
    }, 120);
    const timer = window.setTimeout(() => {
      if (longPress.current?.el !== el) return;
      delete el.dataset.holding;
      longPress.current = null;
      longPressFired.current = true;
      suppressClickUntil.current = performance.now() + 380;
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try { navigator.vibrate(10); } catch { /* ignore */ }
      }
      setExplain(null);
      setSelectedPara({ chapterIdx: chapterIndex, paraId, text });
    }, 500);
    longPress.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId, el, timer, tintTimer };
  };

  const chooseFormat = (mode: 'paged' | 'scroll') => {
    if (!isPdf) capture();
    setSelectedPara(null);
    setArticleTab('article');
    setActiveSheet(null);
    setChromeVisible(true);
    void setDocumentReadMode(doc.id, mode);
  };


  // Stop speech and pending long-press timers when leaving reader
  useEffect(() => {
    return () => {
      speechEngine.stop();
      cancelLongPress();
    };
  }, [doc.id]);

  // Keyboard arrows for desktop testing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (activeSheet) {
        if (e.key === 'Escape') setActiveSheet(null);
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (paged && ['PageDown', 'PageUp', ' '].includes(e.key) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        handleTurnPage(e.key === 'PageUp' || e.shiftKey ? -1 : 1);
        return;
      }
      if (e.key === 'ArrowRight') handleTurnPage(1);
      if (e.key === 'ArrowLeft') handleTurnPage(-1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const docBookmarks = bookmarks.filter((b) => b.docId === doc.id);
  const docHighlights = useMemo(() => highlights.filter((h) => h.docId === doc.id), [highlights, doc.id]);
  const highlightsByParagraph = useMemo(
    () => new Map(docHighlights.map((h) => [h.paraId, h])),
    [docHighlights]
  );

  const currentBookmark = docBookmarks.find((b) => {
    if (isPdf) return b.pageIdx === doc.currentPage;
    if (b.chapterIdx !== chapterIdx) return false;
    if (!b.position || !doc.position) return b.pageIdx === bookPage;
    return b.position.paragraph === doc.position.paragraph && b.position.offset === doc.position.offset;
  });
  const isBookmarked = Boolean(currentBookmark);

  const saveReturnPoint = () => {
    if (jumpReturn) return;
    setJumpReturn({
      chapterIdx,
      pageIdx: doc.currentPage,
      position: doc.position,
      label: isPdf ? `Page ${doc.currentPage + 1}` : chapter?.number || 'previous location'
    });
  };

  const showPdfPage = (page: number, total = doc.totalPages, pageOffset = 0) => {
    const currentPage = Math.max(0, Math.min(total - 1, page));
    void updateProgress(doc.id, {
      currentChapter: 0,
      currentPage,
      pageOffset,
      totalPages: total,
      progressPct: Math.max(1, Math.round((100 * (currentPage + 1)) / Math.max(1, total)))
    });
  };

  const jumpTo = (ch: number, page: number, position?: TextPosition) => {
    setSelectedPara(null);
    setArticleTab('article');
    if (isPdf) showPdfPage(page);
    else navigate(ch, position ?? legacyPosition(page, settings));
  };

  const wheelLatch = useRef(0);
  const handleTurnPage = (delta: number) => {
    setSelectedPara(null);
    if (isPdf) {
      showPdfPage(doc.currentPage + delta);
      return;
    }
    if (turn(delta) && paged) {
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        viewport.current?.animate(
          [
            { transform: `translateX(${delta * 26}px)`, opacity: 0.72 },
            { transform: 'translateX(0)', opacity: 1 }
          ],
          { duration: 170, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
      }
    }
  };

  const handleToggleBookmark = async () => {
    if (currentBookmark) {
      await deleteBookmark(currentBookmark.id);
      showToast('Bookmark removed');
      return;
    }
    const label = isPdf
      ? `Page ${doc.currentPage + 1}`
      : `${chapter?.number || 'Section'} · ${paged ? 'P.' + (bookPage + 1) : doc.progressPct + '%'}`;
    const at = doc.position;
    const snippet = isPdf
      ? doc.chapters[doc.currentPage]?.paragraphs[0]?.text
      : chapter?.paragraphs[at?.paragraph ?? 0]?.text.slice(at?.offset ?? 0);
    const added = await toggleBookmark(
      doc.id,
      isPdf ? 0 : chapterIdx,
      doc.currentPage,
      label,
      (snippet || chapter?.title || doc.title).slice(0, 90),
      at
    );
    showToast(added ? `Bookmarked · ${label}` : 'Bookmark removed');
  };

  // Consume once, after the text reader has measured its viewport.
  useEffect(() => {
    if (!readerIntent) return;
    setReaderIntent(null);
    if (readerIntent === 'recap') setActiveSheet('recap');
    else if ('chatId' in readerIntent) {
      setChatId(readerIntent.chatId);
      setActiveSheet('ai-chat');
    } else {
      const h = readerIntent.highlight;
      const paragraph = doc.chapters[h.chapterIdx]?.paragraphs.findIndex(p => p.id === h.paraId);
      jumpTo(h.chapterIdx, h.pageIdx, paragraph != null && paragraph >= 0 ? { paragraph, offset: 0, inset: 72 } : undefined);
    }
  }, [readerIntent, setReaderIntent]);

  const handleExplain = async (passage: string) => {
    setSelectedPara(null);
    setExplain({ passage });
    try {
      const text = await explainPassage(doc, passage, settings.ai);
      setExplain((e) => (e && e.passage === passage ? { ...e, text } : e));
    } catch (err) {
      const error = err instanceof Error ? err.message : 'AI request failed.';
      setExplain((e) => (e && e.passage === passage ? { ...e, error } : e));
    }
  };

  const openCitation = (c: Citation) => {
    setArticleTab('article');
    setAskQuote(undefined);
    setActiveSheet(null);
    saveReturnPoint();
    if (isPdf) return showPdfPage(c.page ?? 0);
    if (c.paragraph === undefined) return navigate(c.chapter, chapterStart);
    // Article paragraphs are numbered across the whole piece.
    let rest = c.paragraph;
    for (let ch = 0; ch < doc.chapters.length; ch++) {
      const n = doc.chapters[ch].paragraphs.length;
      if (rest < n) return navigate(ch, { paragraph: rest, offset: 0, inset: 72 });
      rest -= n;
    }
  };

  const placeLabel = isPdf
    ? `page ${doc.currentPage + 1}`
    : paged
      ? `page ${bookPage + 1}`
      : `${doc.progressPct}%`;

  const followAudio = (cue?:Cue) => {
    setSpot(cue);
    if (!cue || cue.chapter < 0) return;
    if (isPdf) {
      if (doc.currentPage !== cue.chapter) showPdfPage(cue.chapter);
    } else navigate(cue.chapter, { paragraph:cue.paragraph, offset:0 });
  };
  const handleToggleAudio = () => {
    if (audioOpen) {
      speechEngine.stop();
      setAudioOpen(false);
      setSpot(undefined);
    }
    setRequested(undefined);
    setListen(true);
    setActiveSheet('listen');
  };
  const startSystem = (read:Reading, language:Language) => {
    if (!window.speechSynthesis) return showToast('System speech is unavailable here.');
    setListen(false);
    setActiveSheet(null);
    setAudioOpen(true);
    setSpeechCount(read.passages.length);
    const idx = read.passages.findIndex(p=>p.chapter===chapterIdx && p.paragraph===(doc.position?.paragraph ?? 0));
    setActiveVoiceLabel(speechEngine.pickBestVoice(language,settings.preferredVoiceURI)?.name || 'System voice');
    speechEngine.start(read.passages.map(p=>p.text),isPdf ? 0 : Math.max(0,idx),settings.speechRate,settings.preferredVoiceURI,{
      onParagraphChange: index => {
        setSpeakingIdx(index);
        followAudio({...read.passages[index],start:0});
      },
      onStateChange: playing => { setAudioPlaying(playing); if (!playing) setSpot(undefined); },
      onFinish: () => { setAudioOpen(false); showToast('Finished reading section aloud'); }
    },language);
  };

  const handleApplyHighlight = async (color: HighlightColor) => {
    if (!selectedPara) return;
    await upsertHighlight(
      doc.id,
      selectedPara.chapterIdx,
      bookPage,
      selectedPara.paraId,
      selectedPara.text,
      color
    );
    setSelectedPara(null);
    showToast('Highlight saved');
  };

  const handleSaveNote = async () => {
    if (!selectedPara) return;
    const existing = docHighlights.find((h) => h.paraId === selectedPara.paraId);
    await upsertHighlight(
      doc.id,
      selectedPara.chapterIdx,
      bookPage,
      selectedPara.paraId,
      selectedPara.text,
      existing?.color || 'yellow',
      noteDraft.trim()
    );
    setActiveSheet(null);
    setSelectedPara(null);
    showToast('Note saved to Notebook');
  };

  // Search results across all chapters/pages
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    const results: {
      chapterIdx: number;
      pageIdx: number;
      position: TextPosition;
      label: string;
      paraId: string;
      text: string;
    }[] = [];
    doc.chapters.forEach((ch, cIdx) => {
      ch.paragraphs.forEach((p, paragraph) => {
        if (p.text.toLowerCase().includes(q)) {
          results.push({
            chapterIdx: isPdf ? 0 : cIdx,
            pageIdx: isPdf ? cIdx : 0,
            position: { paragraph, offset: p.text.toLowerCase().indexOf(q) },
            label: isPdf ? `Page ${cIdx + 1}` : `${ch.number} · ${ch.title}`,
            paraId: p.id,
            text: p.text
          });
        }
      });
    });
    return results.slice(0, 50);
  }, [doc.chapters, searchQuery, isPdf]);


  const dimOpacity = (100 - settings.brightness) / 145;
  const meta = PLATFORM_META[doc.platform];
  const fontCls = FONT_MAP[settings.fontFamily].className;
  const padX = MARGIN_MAP[settings.margins];
  const lineH = LINE_HEIGHT_MAP[settings.lineHeight];

  const renderParagraphBlock = (p: TextParagraph, idx: number, chIdx: number) => {
    const original = source.chapters[chIdx].paragraphs[idx];
    // Older imports kept the title as paragraph zero. Leave its index intact for saved notes.
    if (!isArticle && idx === 0 && p.isHeading && p.text === doc.chapters[chIdx].title) return null;
    const hl = highlightsByParagraph.get(p.id);
    const isSelected = selectedPara?.paraId === p.id;
    const isSpeaking = spot?.chapter === chIdx && spot.paragraph === idx;

    if (p.imageUrl) {
      return (
        <figure key={p.id} data-paragraph={idx} className="my-5 break-inside-avoid">
          <ArticleImage src={p.imageUrl} alt={p.imageCaption || ''} paged={paged} />
          {p.imageCaption && (
            <figcaption className="text-xs text-center mt-1.5 font-ui" style={{ color: theme.muted }}>
              {renderText(p.imageCaption, original.imageCaption || original.text)}
            </figcaption>
          )}
        </figure>
      );
    }

    return (
      <div key={p.id} data-paragraph={idx} className="relative mb-4">
        <p
          onPointerDown={(e) => startLongPress(e, chIdx, p.id, p.text)}
          onContextMenu={(e) => e.preventDefault()}
          className={`reader-para cursor-pointer transition rounded-md ${isSpeaking ? 'audio-speaking-block' : ''} ${
            p.isHeading ? 'font-bold mt-6 mb-2' : ''
          } ${p.isQuote ? 'pl-3.5 italic opacity-90' : ''}`}
          style={{
            fontSize: p.isHeading ? Math.round(settings.fontSize * 1.24) : settings.fontSize,
            lineHeight: lineH,
            color: theme.text,
            borderLeft: p.isQuote ? `3px solid ${theme.accent}` : undefined,
            outline: isSelected ? `2px solid ${theme.accent}` : undefined,
            outlineOffset: isSelected ? 3 : undefined
          }}
        >
          <span data-text dir={isArticle ? 'auto' : undefined} className={hl ? `hl-${hl.color}` : ''}>
            {renderText(p.text, original.text)}
          </span>
          {hl?.note && (
            <span
              className="inline-flex items-center align-middle ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-ui font-semibold"
              style={{ background: theme.accent, color: '#fff' }}
            >
              Note
            </span>
          )}
        </p>

        {/* Selection menu: highlight, note, explain, ask, copy */}
        {isSelected && (
          <div
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className={`fixed left-1/2 -translate-x-1/2 z-40 rounded-2xl p-1 flex items-center gap-0.5 whitespace-nowrap font-ui transition-all duration-150 ${
              chromeVisible
                ? 'top-[calc(max(env(safe-area-inset-top),10px)+58px)]'
                : 'top-[calc(max(env(safe-area-inset-top),10px)+10px)]'
            }`}
            style={{ background: '#1B2130', color: '#E9ECF2', boxShadow: '0 16px 34px -10px rgba(0,0,0,.6)' }}
          >
            <span className="flex items-center gap-1.5 px-1.5">
              {(['yellow', 'green', 'blue', 'pink'] as HighlightColor[]).map((c) => {
                const hex = { yellow: '#FFD60A', green: '#34C759', blue: '#5AC8FA', pink: '#FF6482' }[c];
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => handleApplyHighlight(c)}
                    className="w-[18px] h-[18px] rounded-full cursor-pointer transition hover:scale-110"
                    style={{
                      background: hex,
                      boxShadow: hl?.color === c ? '0 0 0 2px #1B2130, 0 0 0 3.5px #fff' : undefined
                    }}
                    title={`Highlight ${c}`}
                  />
                );
              })}
            </span>
            <span className="w-px h-6 mx-0.5 bg-white/15" />
            {[
              {
                label: hl?.note ? 'Edit note' : 'Note',
                icon: <Pencil size={15} />,
                run: () => {
                  setNoteDraft(hl?.note || '');
                  setActiveSheet('note');
                }
              },
              { label: 'Explain', icon: <Lightbulb size={15} />, run: () => handleExplain(selectedPara.text) },
              {
                label: 'Ask',
                icon: <MessageCircleQuestion size={15} />,
                run: () => {
                  setAskQuote(selectedPara.text);
                  setChatId(null);
                  setSelectedPara(null);
                  setActiveSheet('ai-chat');
                }
              },
              {
                label: 'Copy',
                icon: <Copy size={15} />,
                run: () => {
                  navigator.clipboard?.writeText(selectedPara.text).then(
                    () => showToast('Copied'),
                    () => showToast('Could not access clipboard')
                  );
                  setSelectedPara(null);
                }
              },
              ...(hl
                ? [
                    {
                      label: 'Clear',
                      icon: <X size={15} />,
                      run: () => {
                        deleteHighlight(hl.id);
                        setSelectedPara(null);
                        showToast('Highlight removed');
                      }
                    }
                  ]
                : [])
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={item.run}
                className="flex flex-col items-center gap-0.5 px-2 py-1 rounded-xl text-[9.5px] font-semibold hover:bg-white/10 cursor-pointer"
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderSection = (i: number) => {
    const section = doc.chapters[i];
    if (!section) return null;
    return (
      <section key={section.id} data-chapter={i}>
        {!isArticle && (
          <header data-paragraph="-1" className="mb-6 pt-1 break-inside-avoid">
            <div
              className="text-[11px] uppercase tracking-[0.14em] font-ui font-semibold"
              style={{ color: theme.muted }}
            >
              {doc.title} · {section.readTime}
            </div>
            <h2
              className="font-bold mt-1 leading-tight"
              style={{ fontSize: Math.round(settings.fontSize * 1.45), color: theme.text }}
            >
              {section.title}
            </h2>
            <div className="w-10 h-[2px] mt-3 rounded-full" style={{ background: theme.accent, opacity: 0.65 }} />
          </header>
        )}
        {section.paragraphs.map((p, j) => renderParagraphBlock(p, j, i))}
      </section>
    );
  };

  // Pages lays out one chapter at a time; Long scroll shows them all.
  // Reuse the rendered chapters while the progress bar moves.
  const flowDeps = [
    doc.chapters,
    isPdf,
    isArticle,
    settings,
    highlightsByParagraph,
    selectedPara,
    chromeVisible,
    audioOpen,
    audioPlaying,
    speakingIdx,
    spot,
    paged,
    audioPlaying ? chapterIdx : null
  ];
  const chapterFlow = useMemo(
    () =>
      isPdf
        ? null
        : renderChapter === null
          ? doc.chapters.map((_, i) => renderSection(i))
          : renderSection(renderChapter),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [...flowDeps, renderChapter]
  );
  // Hidden copy that measures other chapters so whole-book page numbers become exact.
  const measuredFlow = useMemo(
    () => (measureChapter === null ? null : renderSection(measureChapter)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc.chapters, isArticle, settings, measureChapter]
  );
  const showHero = isArticle && (renderChapter === null || renderChapter === 0);
  const translationControls = (expanded = false) => plan && (
    <ArticleTranslation
      article={source}
      theme={theme}
      language={plan.language}
      total={plan.parts.length}
      expanded={expanded}
      beforeChange={() => {
        capture();
        setSelectedPara(null);
        if (audioOpen) {
          speechEngine.stop();
          setAudioOpen(false);
        }
      }}
      onSelect={expanded ? () => setActiveSheet(null) : undefined}
        onOptions={() => setActiveSheet('translation')}
      onSettings={() => {
        capture();
        setLibraryTab('settings');
        goToLibrary();
      }}
    />
  );
  const toolButton = (icon: React.ReactNode, title: string, onClick: () => void, active = false) => (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className="w-10 h-9 rounded-full grid place-items-center cursor-pointer transition"
      style={{ color: active ? chromeTheme.accent : chromeTheme.text, background: active ? `${chromeTheme.accent}18` : 'transparent' }}
    >
      {icon}
    </button>
  );

  return (
    <div
      className="h-full flex flex-col relative overflow-hidden"
      style={{ background: isPdf ? pdfPalette.backdrop : theme.bg, color: chromeTheme.text }}
    >
      {/* Brightness Dim Layer */}
      <div
        className="fixed inset-0 bg-black pointer-events-none z-50 transition-opacity"
        style={{ opacity: dimOpacity }}
      />

      {/* Animated Bookmark Ribbon */}
      <button
        type="button"
        onClick={handleToggleBookmark}
        className="fixed right-6 z-20 cursor-pointer transition-all duration-300"
        style={{
          top: 'max(env(safe-area-inset-top), 4px)',
          transform: `translateY(${isBookmarked ? '0px' : '-48px'})`,
          opacity: isBookmarked ? 1 : 0,
          pointerEvents: isBookmarked ? 'auto' : 'none'
        }}
        title="Bookmarked"
      >
        <svg width="22" height="36" viewBox="0 0 22 36" fill="#FF3B30">
          <path d="M0 0h22v36l-11-8-11 8V0z" />
        </svg>
      </button>

      {/* Top bar: back, title, search, bookmark */}
      <div
        inert={!chromeVisible}
        className={`reader-controls fixed left-3 right-3 max-w-2xl mx-auto rounded-full pl-1 pr-1.5 py-1 flex items-center gap-1 z-30 transition-all duration-200 font-ui ${chromeTheme.glassClass}`}
        style={{
          top: 'max(env(safe-area-inset-top), 10px)',
          boxShadow: `0 8px 24px rgba(0,0,0,${chromeTheme.dark ? '0.42' : '0.08'}), inset 0 0 0 1px ${chromeTheme.border}`,
          opacity: chromeVisible ? 1 : 0,
          transform: `translateY(${chromeVisible ? '0' : '-6px'})`,
          pointerEvents: chromeVisible ? 'auto' : 'none'
        }}
      >
        <button
          type="button"
          onClick={() => {
            speechEngine.stop();
            capture();
            goToLibrary();
          }}
          className="flex items-center gap-0.5 pl-1.5 pr-2.5 h-9 rounded-full text-[13px] font-semibold cursor-pointer hover:opacity-75 shrink-0"
          style={{ color: chromeTheme.text }}
        >
          <ChevronLeft size={18} />
          <span>Library</span>
        </button>
        <div className="flex-1 min-w-0 text-center text-[12px] font-medium truncate" style={{ color: chromeTheme.muted }}>
          {toolbarTitle}
        </div>
        {isArticle && (
          <button type="button" aria-label="Export article" onClick={() => setActiveSheet('export')}
            className="w-9 h-9 rounded-full grid place-items-center shrink-0 cursor-pointer" style={{ color: chromeTheme.text }}>
            <Share size={17} />
          </button>
        )}
        {plan && plan.parts.length > 0 && (
          <button type="button" aria-label="Article translation" onClick={() => setActiveSheet('translation')}
            className="w-9 h-9 rounded-full grid place-items-center shrink-0 cursor-pointer"
            style={{ color: view ? theme.accent : theme.text }}>
            <Languages size={18} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveSheet('search')}
          className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer shrink-0"
          style={{ color: chromeTheme.text }}
          title="Search inside document"
        >
          <Search size={17} />
        </button>
        <button
          type="button"
          onClick={handleToggleBookmark}
          className="w-9 h-9 rounded-full flex items-center justify-center cursor-pointer shrink-0"
          style={{ color: isBookmarked ? chromeTheme.accent : chromeTheme.text }}
          title="Bookmark page"
        >
          <Bookmark size={17} fill={isBookmarked ? chromeTheme.accent : 'none'} />
        </button>
      </div>

      {/* Active PDF Crop / Zoom Quick Pills */}
      {isPdf && (settings.pdfCropMargins || settings.pdfZoom > 1) && chromeVisible && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5"
          style={{ top: 'calc(max(env(safe-area-inset-top), 10px) + 54px)' }}
        >
          {settings.pdfCropMargins && (
            <button
              type="button"
              onClick={() => updateSettings({ pdfCropMargins: false })}
              className="px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold shadow cursor-pointer"
              style={{ background: pdfPalette.accent, color: '#fff' }}
            >
              Margins Cropped ✕
            </button>
          )}
          {settings.pdfZoom > 1 && (
            <button
              type="button"
              onClick={() => updateSettings({ pdfZoom: 1 })}
              className="px-2.5 py-0.5 rounded-full text-[10.5px] font-semibold shadow cursor-pointer"
              style={{ background: '#1C1C1E', color: '#fff' }}
            >
              {Math.round(settings.pdfZoom * 100)}% · Reset
            </button>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* MAIN CANVAS: PDF VIEWER OR REFLOWABLE EPUB / ARTICLE READER       */}
      {/* ================================================================= */}
      {isPdf ? (
        <PdfCanvasView
          docId={doc.id}
          currentPage={doc.currentPage}
          pdfFilter={settings.pdfFilter}
          pdfLayout={pdfMode === 'scroll' ? 'scroll' : 'single'}
          pageOffset={doc.pageOffset ?? 0}
          pdfZoom={settings.pdfZoom}
          pdfCropMargins={settings.pdfCropMargins}
          audioOpen={audioOpen}
          onTotalPagesLoaded={(total) => {
            if (total !== doc.totalPages) {
              showPdfPage(doc.currentPage, total, doc.pageOffset ?? 0);
            }
          }}
          onPageTurn={handleTurnPage}
          onVisiblePageChange={(pageIdx, offset) => showPdfPage(pageIdx, doc.totalPages, offset)}
          onToggleChrome={() => setChromeVisible((v) => !v)}
          onCycleZoom={() => {
            const next = settings.pdfZoom === 1 ? 1.25 : settings.pdfZoom === 1.25 ? 1.5 : 1;
            updateSettings({ pdfZoom: next });
            showToast(`PDF Zoom · ${Math.round(next * 100)}%`);
          }}
        />
      ) : (
        <div
          className={`reader-body relative flex-1 min-h-0 mx-auto w-full max-w-2xl ${paged ? 'is-paged-body' : 'is-scroll'} ${!chromeVisible ? 'chrome-hidden' : ''} ${audioOpen ? 'has-audio' : ''}`}
          style={{ paddingInline: padX, ['--page-bg' as string]: theme.bg }}
          onWheel={(e) => {
            if (!paged || e.ctrlKey || activeSheet) return;
            const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            if (Math.abs(d) < 2) return;
            const now = performance.now();
            if (now > wheelLatch.current) handleTurnPage(Math.sign(d));
            wheelLatch.current = now + 160;
          }}
          onPointerMove={(e) => {
            const lp = longPress.current;
            if (!lp || lp.pointerId !== e.pointerId) return;
            if (Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 10) {
              cancelLongPress();
            }
          }}
          onPointerUp={() => cancelLongPress(true)}
          onPointerCancel={() => cancelLongPress(true)}
          onTouchStart={(e) => {
            if (e.touches.length > 1) cancelLongPress();
            const touch = e.touches[0];
            swipe.current =
              paged &&
              e.touches.length === 1 &&
              !(e.target as Element).closest('input, textarea, button, a') &&
              !window.getSelection()?.toString()
                ? { x: touch.clientX, y: touch.clientY }
                : null;
          }}
          onTouchMove={(e) => {
            const start = swipe.current;
            if (!start || !paged || e.touches.length !== 1) return;
            const dx = e.touches[0].clientX - start.x;
            const dy = e.touches[0].clientY - start.y;
            if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
              cancelLongPress();
              const flow = viewport.current;
              if (flow) {
                flow.style.transition = 'none';
                flow.style.transform = `translate3d(${Math.max(-90, Math.min(90, dx * 0.42))}px, 0, 0)`;
              }
            }
          }}
          onTouchCancel={() => {
            cancelLongPress(true);
            swipe.current = null;
            const flow = viewport.current;
            if (flow) {
              flow.style.removeProperty('transform');
              flow.style.removeProperty('transition');
            }
          }}
          onTouchEnd={(e) => {
            cancelLongPress(true);
            const start = swipe.current;
            swipe.current = null;
            const flow = viewport.current;
            if (flow) {
              flow.style.removeProperty('transform');
              flow.style.removeProperty('transition');
            }
            if (!start || e.touches.length || !paged || window.getSelection()?.toString()) return;
            const end = e.changedTouches[0];
            const delta = swipeDirection(end.clientX - start.x, end.clientY - start.y);
            if (delta) handleTurnPage(delta);
          }}
          onClick={() => {
            if (performance.now() < suppressClickUntil.current) {
              suppressClickUntil.current = 0;
              return;
            }
            if (explain) setExplain(null);
            else if (selectedPara) setSelectedPara(null);
            else setChromeVisible((v) => !v);
          }}
        >
          {/* Optional Margin Tap Zones in Paged Mode */}
          {paged && (
            <>
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  handleTurnPage(-1);
                }}
                className="fixed inset-y-20 left-0 w-9 z-10 cursor-pointer"
              />
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  handleTurnPage(1);
                }}
                className="fixed inset-y-20 right-0 w-9 z-10 cursor-pointer"
              />
            </>
          )}

          <div
            ref={viewport}
            onScroll={() => cancelLongPress()}
            className={`text-viewport no-scrollbar h-full ${paged ? 'is-paged' : 'overflow-y-auto'}`}
          >
            <div className={`text-flow ${fontCls}`}>
              {/* Article Hero Cover & Metadata */}
              {showHero && (() => {
                const isIconWordmark = doc.platform === 'x';
                const heroContain = Boolean(
                  heroCover.loaded && heroCover.loaded.width / heroCover.loaded.height < 1.15
                );
                const heroBlur = Boolean(heroContain && heroCover.loaded && !doc.coverEdges && !doc.coverTone);
                return (
                <div data-hero data-paragraph="-1" className="mb-5 font-ui">
                  {heroCover.active ? (
                    <div
                      className="w-full aspect-video rounded-2xl overflow-hidden mb-4 relative shadow-md break-inside-avoid"
                      style={{ background: doc.coverEdges || doc.coverTone || theme.surface }}
                    >
                      {heroBlur && (
                        <img
                          src={heroCover.active.src}
                          alt=""
                          aria-hidden="true"
                          referrerPolicy={heroCover.active.referrerPolicy}
                          className="absolute inset-0 w-full h-full object-cover blur-xl scale-125 brightness-[0.45] pointer-events-none"
                        />
                      )}
                      <img
                        ref={heroCover.imgRef}
                        key={`${heroCover.active.src}|${heroCover.active.referrerPolicy}`}
                        src={heroCover.active.src}
                        alt={doc.title}
                        referrerPolicy={heroCover.active.referrerPolicy}
                        onLoad={heroCover.onLoad}
                        onError={heroCover.onError}
                        className={`absolute inset-0 w-full h-full ${heroContain ? 'object-contain' : 'object-cover'}`}
                      />
                      <span
                        className={`absolute top-3 left-3 inline-flex items-center justify-center gap-1.5 rounded-full text-[10.5px] font-semibold shadow ${
                          isIconWordmark ? 'w-7 h-7 p-0' : 'px-2.5 py-1'
                        }`}
                        style={{ background: meta.badgeBg, color: meta.badgeFg }}
                        title={meta.label}
                      >
                        <PlatformGlyph platform={doc.platform} size={11} color={meta.badgeFg} />
                        {isIconWordmark ? <span className="sr-only">{meta.label}</span> : <span>{meta.label}</span>}
                      </span>
                    </div>
                  ) : (
                    <div
                      className={`inline-flex items-center justify-center gap-1.5 rounded-full text-[11px] font-semibold mb-3 ${
                        isIconWordmark ? 'w-7 h-7 p-0' : 'px-2.5 py-1'
                      }`}
                      style={{ background: meta.badgeBg, color: meta.badgeFg }}
                      title={meta.label}
                    >
                      <PlatformGlyph platform={doc.platform} size={11} color={meta.badgeFg} />
                      {isIconWordmark ? <span className="sr-only">{meta.label}</span> : <span>{meta.label}</span>}
                    </div>
                  )}

                  <h1
                    className="font-display font-bold text-[25px] leading-[1.2]"
                    dir="auto"
                    style={{ color: theme.text }}
                  >
                    {renderText(doc.title, source.title)}
                  </h1>
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 mt-1.5 text-xs"
                    style={{ color: theme.muted }}
                  >
                    <span>
                      {doc.author}
                      {doc.subtitle ? ` · ${doc.subtitle}` : ''}
                    </span>
                    {doc.sourceUrl && (
                      <a
                        href={doc.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 font-medium"
                        style={{ color: theme.accent }}
                      >
                        <span>Original</span>
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>

                  {articleTab === 'article' && (
                    <div aria-hidden={activeSheet === 'translation' || undefined}>{translationControls()}</div>
                  )}

                  {/* Quick AI Summary / Ask AI / Listen Action Strip */}
                  <div
                    className="flex items-center gap-2 mt-4 flex-wrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveSheet('recap')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                      style={{ background: theme.accent, color: '#fff' }}
                    >
                      <AlignLeft size={13} /> Summary
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setChatId(undefined);
                        setAskQuote(undefined);
                        setActiveSheet('ai-chat');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                      style={{ color: theme.text, boxShadow: `inset 0 0 0 1px ${theme.border}` }}
                    >
                      <MessageCircleQuestion size={13} />
                      Ask
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleAudio}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer"
                      style={{
                        background: audioOpen ? theme.accent : 'transparent',
                        color: audioOpen ? '#fff' : theme.text,
                        boxShadow: audioOpen ? undefined : `inset 0 0 0 1px ${theme.border}`
                      }}
                    >
                      <Headphones size={13} />
                      <span>Listen</span>
                    </button>
                  </div>

                  {/* Article <-> Top Comments Switcher (Reddit & Hacker News) */}
                  {doc.comments && doc.comments.length > 0 && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="rounded-xl p-1 grid grid-cols-2 gap-1 mt-4"
                      style={{ background: theme.surface }}
                    >
                      <button
                        type="button"
                        onClick={() => setArticleTab('article')}
                        className="py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                        style={{
                          background: articleTab === 'article' ? theme.card : 'transparent',
                          color: articleTab === 'article' ? theme.text : theme.muted
                        }}
                      >
                        Article
                      </button>
                      <button
                        type="button"
                        onClick={() => setArticleTab('comments')}
                        className="py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                        style={{
                          background: articleTab === 'comments' ? theme.card : 'transparent',
                          color: articleTab === 'comments' ? theme.text : theme.muted
                        }}
                      >
                        Top Comments ({doc.comments.length})
                      </button>
                    </div>
                  )}
                </div>
                );
              })()}

              {/* Body: Comments OR Paragraphs */}
              {isArticle && articleTab === 'comments' && doc.comments ? (
                <div className="space-y-3 font-ui">
                  {doc.comments.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-2xl p-3.5"
                      style={{
                        background: theme.surface,
                        border: `1px solid ${theme.border}`,
                        marginLeft: c.depth ? 14 : 0
                      }}
                    >
                      <div className="flex items-center justify-between text-[11px] mb-1.5">
                        <span className="font-semibold" style={{ color: theme.accent }}>
                          {c.author}
                        </span>
                        {c.points && <span style={{ color: theme.muted }}>{c.points}</span>}
                      </div>
                      <p className="text-[13px] leading-relaxed" style={{ color: theme.text }}>
                        {c.text}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                chapterFlow
              )}
            </div>
          </div>
          {paged && (
            <div
              ref={measurer}
              aria-hidden
              inert
              className={`text-flow text-measure ${fontCls}`}
              style={{ position: 'fixed', left: -20000, top: 0, visibility: 'hidden', pointerEvents: 'none' }}
            >
              {measuredFlow}
            </div>
          )}
        </div>
      )}

      {/* Bottom Audio Mini-Player OR Frosted Scrubber */}
      {audioOpen ? (
        <AudioMiniPlayer
          theme={chromeTheme}
          playing={audioPlaying}
          rate={settings.speechRate}
          currentParagraph={speakingIdx}
          totalParagraphs={speechCount}
          voiceLabel={activeVoiceLabel}
          onTogglePlay={() => speechEngine.togglePause()}
          onStep={(d) => speechEngine.jumpTo(speakingIdx + d)}
          onCycleSpeed={() => {
            const speeds = [0.85, 1.0, 1.25, 1.5, 1.75, 2.0];
            const idx = speeds.findIndex((s) => Math.abs(s - settings.speechRate) < 0.05);
            const next = speeds[(idx + 1) % speeds.length];
            updateSettings({ speechRate: next });
            speechEngine.setRate(next);
          }}
          onClose={() => {
            speechEngine.stop();
            setAudioOpen(false);
            setAudioPlaying(false);
          }}
        />
      ) : (
        <div
          inert={!chromeVisible}
          className="reader-controls fixed left-3 right-3 max-w-xl mx-auto z-30 font-ui flex flex-col gap-2 transition-all duration-200"
          style={{
            bottom: 'max(env(safe-area-inset-bottom), 12px)',
            opacity: chromeVisible ? 1 : 0,
            transform: `translateY(${chromeVisible ? '0' : '6px'})`,
            pointerEvents: chromeVisible ? 'auto' : 'none'
          }}
        >
          <div
            className={`rounded-[22px] px-3 pt-2 pb-0.5 ${chromeTheme.glassClass}`}
            style={{ boxShadow: `0 10px 26px rgba(0,0,0,${chromeTheme.dark ? '0.45' : '0.09'}), inset 0 0 0 1px ${chromeTheme.border}` }}
          >
          <div className="flex items-center justify-between text-[11px] gap-2 px-1">
            {jumpReturn ? (
              <button
                type="button"
                className="font-semibold truncate cursor-pointer"
                style={{ color: chromeTheme.accent }}
                onClick={() => {
                  jumpTo(jumpReturn.chapterIdx, jumpReturn.pageIdx, jumpReturn.position);
                  setJumpReturn(null);
                }}
              >
                ↩ Back
              </button>
            ) : (
              <button
                type="button"
                className="font-medium truncate text-left cursor-pointer"
                title="Open contents"
                style={{ color: chromeTheme.text }}
                onClick={() => {
                  setTocTab('contents');
                  setActiveSheet('toc');
                }}
              >
                {isPdf || isArticle ? toolbarTitle : chapter?.title}
              </button>
            )}
            <span className="tabular-nums shrink-0" style={{ color: chromeTheme.muted }} data-level>
              {isPdf
                ? `Page ${doc.currentPage + 1}/${doc.totalPages} · `
                : paged
                  ? `Page ${bookPage + 1}/${pageCount} · `
                  : ''}
              {doc.progressPct}%
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={isPdf || paged ? 'Previous page' : 'Scroll up'}
              onClick={() => handleTurnPage(-1)}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer shrink-0"
              style={{ color: chromeTheme.text }}
            >
              <ChevronLeft size={15} />
            </button>
            <input
              type="range"
              aria-label={isPdf || paged ? 'Page' : 'Reading progress'}
              aria-valuetext={
                isPdf
                  ? 'Page ' + (doc.currentPage + 1) + ' of ' + doc.totalPages
                  : paged
                    ? 'Page ' + (bookPage + 1) + ' of ' + pageCount
                    : doc.progressPct + ' percent'
              }
              data-page={isPdf ? doc.currentPage + 1 : bookPage + 1}
              data-pages={isPdf ? doc.totalPages : pageCount}
              onKeyDown={(e) => {
                if (isPdf) return;
                const keys = ['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'];
                if (keys.includes(e.key)) {
                  e.preventDefault();
                  handleTurnPage(['ArrowLeft', 'ArrowDown'].includes(e.key) ? -1 : 1);
                }
              }}
              min={1}
              max={Math.max(1, sliderCount)}
              value={sliderIndex + 1}
              onChange={(e) => {
                saveReturnPoint();
                const val = Number(e.target.value) - 1;
                if (isPdf) {
                  showPdfPage(val);
                } else {
                  seekRatio(val / 10000);
                }
              }}
              className="ios-slider reading-progress flex-1 min-w-0"
              style={{
                background: `linear-gradient(to right, ${chromeTheme.accent} ${sliderFill}, ${chromeTheme.border} ${sliderFill}) center / 100% 4px no-repeat`
              }}
            />
            <button
              type="button"
              aria-label={isPdf || paged ? 'Next page' : 'Scroll down'}
              onClick={() => handleTurnPage(1)}
              className="w-8 h-8 rounded-full flex items-center justify-center cursor-pointer shrink-0"
              style={{ color: chromeTheme.text }}
            >
              <ChevronRight size={15} />
            </button>
          </div>
          </div>
          <div
            className={`self-center rounded-full p-1 flex items-center gap-0.5 ${chromeTheme.glassClass}`}
            style={{ boxShadow: `0 10px 26px rgba(0,0,0,${chromeTheme.dark ? '0.45' : '0.1'}), inset 0 0 0 1px ${chromeTheme.border}` }}
          >
            {toolButton(<List size={18} />, 'Contents, Bookmarks & Notes', () => {
              setTocTab('contents');
              setActiveSheet('toc');
            })}
            {toolButton(
              isPdf ? <SlidersHorizontal size={17} /> : <span className="font-display font-semibold text-[15px]">Aa</span>,
              isPdf ? 'PDF Display, Crop & Zoom' : 'Themes & Typography',
              () => setActiveSheet('appearance')
            )}
            {toolButton(isArticle ? <AlignLeft size={18} /> : <History size={18} />, isArticle ? 'Summary' : 'Recap', () =>
              setActiveSheet('recap')
            )}
            {toolButton(<MessageCircleQuestion size={18} />, 'Ask', () => {
              setChatId(undefined);
              setAskQuote(undefined);
              setActiveSheet('ai-chat');
            })}
            {toolButton(<Headphones size={18} />, 'Listen options', handleToggleAudio, audioOpen)}
            <span className="w-px h-5 mx-1" style={{ background: chromeTheme.border }} />
            <button
              type="button"
              aria-label={paged ? 'Switch to long scroll' : 'Switch to pages'}
              onClick={() => chooseFormat(paged ? 'scroll' : 'paged')}
              className="h-9 px-3.5 rounded-full text-[12px] font-semibold cursor-pointer flex items-center gap-1.5"
              style={{ background: chromeTheme.accent, color: '#fff' }}
            >
              {paged ? <BookOpen size={14} /> : <ArrowDown size={14} />}
              {paged ? 'Pages' : 'Scroll'}
            </button>
          </div>
        </div>
      )}

      {/* Explain: a short answer over the page */}
      {explain && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed left-3 right-3 max-w-xl mx-auto z-40 rounded-[20px] px-4 py-3.5 font-ui anim-sheet"
          style={{
            bottom: chromeVisible
              ? 'calc(max(env(safe-area-inset-bottom), 12px) + 118px)'
              : 'max(env(safe-area-inset-bottom), 18px)',
            background: sheetCard,
            color: chromeTheme.text,
            boxShadow: `0 20px 44px -16px rgba(0,0,0,.45), inset 0 0 0 1px ${chromeTheme.border}`
          }}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: chromeTheme.accent }}>
              <Lightbulb size={15} /> Explain
            </span>
            <button type="button" aria-label="Close explanation" onClick={() => setExplain(null)} style={{ color: chromeTheme.muted }}>
              <X size={16} />
            </button>
          </div>
          {!explain.text && !explain.error && (
            <div className="flex items-center gap-2 text-[12.5px] py-1" style={{ color: chromeTheme.muted }}>
              <Loader2 size={14} className="animate-spin" /> Explaining…
            </div>
          )}
          {explain.error && (
            <div className="text-[12.5px] leading-relaxed">
              {explain.error}{' '}
              <button
                type="button"
                className="font-semibold"
                style={{ color: chromeTheme.accent }}
                onClick={() => {
                  setExplain(null);
                  speechEngine.stop();
                  setLibraryTab('settings');
                  goToLibrary();
                }}
              >
                AI settings
              </button>
            </div>
          )}
          {explain.text && (
            <>
              <p className="font-display text-[15px] leading-[1.55] max-h-[32vh] overflow-y-auto no-scrollbar">{explain.text}</p>
              <button
                type="button"
                className="mt-2 inline-flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer"
                style={{ color: chromeTheme.accent }}
                onClick={async () => {
                  const now = Date.now();
                  const id = crypto.randomUUID();
                  try {
                    await saveChat(doc.id, {
                      id, title: explain.passage.slice(0, 65), updatedAt: now,
                      messages: [
                        { id: `u-${now}`, role: 'user', content: `Explain this passage: "${explain.passage.slice(0, 600)}"`, createdAt: now },
                        { id: `a-${now + 1}`, role: 'assistant', content: explain.text!, createdAt: now + 1 }
                      ]
                    });
                  } catch {
                    showToast('Could not save the conversation');
                    return;
                  }
                  setExplain(null);
                  setAskQuote(undefined);
                  setChatId(id);
                  setActiveSheet('ai-chat');
                }}
              >
                <MessageCircleQuestion size={14} /> Ask a follow-up
              </button>
            </>
          )}
        </div>
      )}

      {listen && <Narration key={source.id} doc={source} theme={chromeTheme} chapter={isPdf ? doc.currentPage : chapterIdx}
        translated={!!plan && !!englishTranslation && englishTranslation.parts.length === plan.parts.length}
        open={activeSheet === 'listen'} show={visible=>{setRequested(undefined);setActiveSheet(visible?'listen':null);}}
        follow={followAudio} startSystem={startSystem} requested={requested} />}
      {activeSheet === 'recap' && (
        <RecapSheet
          onListen={english=>{handleToggleAudio();setRequested(english?'summary-en':'summary');}}
          doc={source}
          theme={chromeTheme}
          onCite={openCitation}
          placeLabel={placeLabel}
          onClose={() => setActiveSheet(null)}
          onOpenSettings={() => {
            setActiveSheet(null);
            speechEngine.stop();
            setLibraryTab('settings');
            goToLibrary();
          }}
        />
      )}

      {/* ================================================================= */}
      {/* READER BOTTOM SHEETS                                              */}
      {/* ================================================================= */}
      {activeSheet === 'ai-chat' && (
        <AiChatSheet
          doc={source}
          theme={chromeTheme}
          initialChatId={chatId}
          quote={askQuote}
          onCite={openCitation}
          onClose={() => {
            setActiveSheet(null);
            setAskQuote(undefined);
          }}
          onOpenSettings={() => {
            setActiveSheet(null);
            speechEngine.stop();
            setLibraryTab('settings');
            goToLibrary();
          }}
        />
      )}

      {activeSheet && activeSheet !== 'ai-chat' && activeSheet !== 'recap' && activeSheet !== 'listen' && (
        <div
          onClick={() => setActiveSheet(null)}
          className="fixed inset-0 z-50 flex flex-col justify-end"
          style={{ background: 'rgba(0,0,0,0.38)', backdropFilter: 'blur(3px)' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="anim-sheet w-full max-w-xl mx-auto rounded-t-[28px] px-4 pt-3 safe-pb flex flex-col"
            style={{
              background: sheetBg,
              maxHeight: '78vh',
              boxShadow: '0 -12px 36px rgba(0,0,0,0.28)'
            }}
          >
            <div
              className="w-10 h-1 rounded-full mx-auto mb-3 shrink-0"
              style={{ background: chromeTheme.dark ? 'rgba(255,255,255,0.24)' : 'rgba(0,0,0,0.18)' }}
            />

            {activeSheet === 'export' && isArticle && (
              <ExportArticle article={doc} theme={chromeTheme} worker={settings.workerUrl} close={() => setActiveSheet(null)}
                partial={!!plan && (englishTranslation?.parts.length ?? 0) < plan.parts.length} />
            )}
            {activeSheet === 'translation' && (
              <div role="dialog" aria-label="Article translation" className="pb-5 overflow-y-auto no-scrollbar">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-base">Article translation</h3>
                  <button type="button" aria-label="Close translation" className="w-8 h-8 grid place-items-center rounded-full"
                    style={{ background: sheetCard }} onClick={() => setActiveSheet(null)}>
                    <X size={16} />
                  </button>
                </div>
                {translationControls(true)}
              </div>
            )}

            {/* APPEARANCE SHEET (PDF vs EPUB/Article) */}
            {activeSheet === 'appearance' && (
              <div className="space-y-3 overflow-y-auto no-scrollbar pb-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-semibold" style={{ color: chromeTheme.text }}>
                    {isPdf ? 'PDF Display & Zoom' : 'Themes & Typography'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveSheet(null)}
                    className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer"
                    style={{ background: sheetCard, color: chromeTheme.muted }}
                  >
                    <X size={15} />
                  </button>
                </div>

                {/* Brightness */}
                <div
                  className="rounded-2xl px-3.5 py-2.5 flex items-center gap-3"
                  style={{ background: sheetCard }}
                >
                  <Sun size={15} style={{ color: chromeTheme.muted }} />
                  <input
                    type="range"
                    min={55}
                    max={100}
                    value={settings.brightness}
                    onChange={(e) => updateSettings({ brightness: Number(e.target.value) })}
                    className="ios-slider flex-1"
                    style={{ background: chromeTheme.dark ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.12)' }}
                  />
                  <span className="text-xs tabular-nums w-9 text-right" style={{ color: chromeTheme.muted }}>
                    {settings.brightness}%
                  </span>
                </div>

                {isPdf ? (
                  <>
                    {/* PDF Layout */}
                    <div
                      className="rounded-2xl p-1 grid grid-cols-2 gap-1"
                      style={{ background: sheetCard }}
                    >
                      {(['single', 'scroll'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => chooseFormat(m === 'single' ? 'paged' : 'scroll')}
                          className="py-2 rounded-xl text-xs font-semibold cursor-pointer"
                          style={{
                            background: (pdfMode === 'paged') === (m === 'single') ? chromeTheme.accent : 'transparent',
                            color: (pdfMode === 'paged') === (m === 'single') ? '#fff' : chromeTheme.text
                          }}
                        >
                          {m === 'single' ? 'Pages' : 'Long scroll'}
                        </button>
                      ))}
                    </div>

                    {/* PDF Color Filters */}
                    <div className="grid grid-cols-4 gap-2">
                      {(Object.keys(PDF_FILTERS) as PdfFilterId[]).map((fid) => {
                        const f = PDF_FILTERS[fid];
                        const active = settings.pdfFilter === fid;
                        return (
                          <button
                            key={fid}
                            type="button"
                            onClick={() => updateSettings({ pdfFilter: fid })}
                            className="rounded-2xl py-2.5 flex flex-col items-center gap-1 cursor-pointer"
                            style={{
                              background: f.swatchBg,
                              color: f.swatchText,
                              border: `2px solid ${active ? chromeTheme.accent : chromeTheme.border}`
                            }}
                          >
                            <span className="text-xs font-bold">PDF</span>
                            <span className="text-[10px] font-medium">{f.name}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Auto-Crop Margins Toggle */}
                    <button
                      type="button"
                      onClick={() => updateSettings({ pdfCropMargins: !settings.pdfCropMargins })}
                      className="w-full rounded-2xl px-3.5 py-3 flex items-center justify-between cursor-pointer text-left"
                      style={{ background: sheetCard }}
                    >
                      <div className="flex items-center gap-2.5">
                        <Crop size={16} style={{ color: chromeTheme.accent }} />
                        <div>
                          <div className="text-xs font-semibold" style={{ color: chromeTheme.text }}>
                            Auto-Crop Margins
                          </div>
                          <div className="text-[11px]" style={{ color: chromeTheme.muted }}>
                            Trim blank PDF borders to enlarge text
                          </div>
                        </div>
                      </div>
                      <span
                        className="px-2.5 py-1 rounded-full text-[11px] font-semibold"
                        style={{
                          background: settings.pdfCropMargins ? '#34C759' : chromeTheme.surface,
                          color: settings.pdfCropMargins ? '#fff' : chromeTheme.muted
                        }}
                      >
                        {settings.pdfCropMargins ? 'On' : 'Off'}
                      </span>
                    </button>

                    {/* PDF Zoom */}
                    <div
                      className="rounded-2xl p-3"
                      style={{ background: sheetCard }}
                    >
                      <div className="text-[11px] font-medium mb-2" style={{ color: chromeTheme.muted }}>
                        Page Zoom
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {[1, 1.15, 1.35, 1.6].map((z) => (
                          <button
                            key={z}
                            type="button"
                            onClick={() => updateSettings({ pdfZoom: z })}
                            className="py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                            style={{
                              background: settings.pdfZoom === z ? chromeTheme.accent : chromeTheme.surface,
                              color: settings.pdfZoom === z ? '#fff' : chromeTheme.text
                            }}
                          >
                            {z === 1 ? 'Fit' : `${Math.round(z * 100)}%`}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    {/* EPUB / Article Mode (EPUB defaults to Swipe Pages, Articles default to Long Read; switchable anytime) */}
                    {(() => {
                      const activeMode = effectiveReadMode(doc);
                      return (
                        <>
                          <div className="flex justify-between text-xs px-1">
                            <strong>Reading format</strong>
                            <span style={{ color: chromeTheme.muted }}>
                              {isArticle ? 'This article' : 'This book'}
                            </span>
                          </div>
                          <div
                            className="rounded-2xl p-1 grid grid-cols-2 gap-1"
                            style={{ background: sheetCard }}
                          >
                            {(['paged', 'scroll'] as const).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => chooseFormat(m)}
                                className="py-2 rounded-xl text-xs font-semibold cursor-pointer"
                                style={{
                                  background: activeMode === m ? chromeTheme.accent : 'transparent',
                                  color: activeMode === m ? '#fff' : chromeTheme.text
                                }}
                              >
                                {m === 'scroll' ? 'Long scroll' : 'Pages'}
                              </button>
                            ))}
                          </div>

                          <p className="px-1 text-xs" style={{ color: chromeTheme.muted }}>
                            {activeMode === 'paged'
                              ? 'Swipe left to turn a page or right to go back. You can also tap either edge.'
                              : 'Scroll through the entire text. Switch back to Pages without losing your place.'}
                          </p>
                        </>
                      );
                    })()}

                    {/* Themes */}
                    <div className="grid grid-cols-4 gap-2">
                      {(Object.keys(READING_THEMES) as ReadingThemeId[]).map((tid) => {
                        const t = READING_THEMES[tid];
                        const active = settings.theme === tid;
                        return (
                          <button
                            key={tid}
                            type="button"
                            onClick={() => updateSettings({ theme: tid })}
                            className="rounded-2xl py-2.5 flex flex-col items-center gap-1 cursor-pointer"
                            style={{
                              background: t.swatchBg,
                              color: t.swatchText,
                              border: `2px solid ${active ? chromeTheme.accent : chromeTheme.border}`
                            }}
                          >
                            <span className="font-ios-serif text-sm font-bold">Aa</span>
                            <span className="text-[10px] font-medium">{t.name}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Font Size */}
                    <div
                      className="rounded-2xl p-2 grid grid-cols-2 gap-2"
                      style={{ background: sheetCard }}
                    >
                      <button
                        type="button"
                        onClick={() => updateSettings({ fontSize: Math.max(13, settings.fontSize - 1) })}
                        className="py-2 rounded-xl text-sm font-semibold cursor-pointer"
                        style={{ background: chromeTheme.surface, color: chromeTheme.text }}
                      >
                        A−
                      </button>
                      <button
                        type="button"
                        onClick={() => updateSettings({ fontSize: Math.min(24, settings.fontSize + 1) })}
                        className="py-2 rounded-xl text-lg font-semibold cursor-pointer"
                        style={{ background: chromeTheme.surface, color: chromeTheme.text }}
                      >
                        A+
                      </button>
                    </div>

                    {/* Typeface */}
                    <div
                      className="rounded-2xl p-2.5"
                      style={{ background: sheetCard }}
                    >
                      <div className="grid grid-cols-2 gap-1.5">
                        {(Object.keys(FONT_MAP) as FontFamilyId[]).map((fid) => (
                          <button
                            key={fid}
                            type="button"
                            onClick={() => updateSettings({ fontFamily: fid })}
                            className={`${FONT_MAP[fid].className} py-2 px-3 rounded-xl text-xs font-medium text-left cursor-pointer`}
                            style={{
                              background:
                                settings.fontFamily === fid ? chromeTheme.accent : chromeTheme.surface,
                              color: settings.fontFamily === fid ? '#fff' : chromeTheme.text
                            }}
                          >
                            {FONT_MAP[fid].label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Spacing & Margins */}
                    <div className="grid grid-cols-2 gap-2">
                      <div
                        className="rounded-2xl p-2.5"
                        style={{ background: sheetCard }}
                      >
                        <div className="text-[11px] font-medium mb-1.5" style={{ color: chromeTheme.muted }}>
                          Spacing
                        </div>
                        <div className="flex gap-1">
                          {(['compact', 'balanced', 'relaxed'] as LineHeightId[]).map((lh, i) => (
                            <button
                              key={lh}
                              type="button"
                              onClick={() => updateSettings({ lineHeight: lh })}
                              className="flex-1 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                              style={{
                                background:
                                  settings.lineHeight === lh ? chromeTheme.accent : chromeTheme.surface,
                                color: settings.lineHeight === lh ? '#fff' : chromeTheme.text
                              }}
                            >
                              {['S', 'M', 'L'][i]}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div
                        className="rounded-2xl p-2.5"
                        style={{ background: sheetCard }}
                      >
                        <div className="text-[11px] font-medium mb-1.5" style={{ color: chromeTheme.muted }}>
                          Margins
                        </div>
                        <div className="flex gap-1">
                          {(['narrow', 'medium', 'wide'] as MarginId[]).map((m, i) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => updateSettings({ margins: m })}
                              className="flex-1 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                              style={{
                                background: settings.margins === m ? chromeTheme.accent : chromeTheme.surface,
                                color: settings.margins === m ? '#fff' : chromeTheme.text
                              }}
                            >
                              {['S', 'M', 'L'][i]}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TOC / PDF PAGES / BOOKMARKS / NOTES SHEET */}
            {activeSheet === 'toc' && (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="flex items-center justify-between mb-3 shrink-0">
                  <div className="flex-1 min-w-0">
                    <h3 className="text-[15px] font-semibold truncate" style={{ color: chromeTheme.text }}>
                      {doc.title}
                    </h3>
                    <div className="text-xs truncate" style={{ color: chromeTheme.muted }}>
                      {doc.author}
                    </div>
                  </div>
                  <ReaderShelfActions doc={doc} />
                  <button
                    aria-label="Close contents"
                    type="button"
                    onClick={() => setActiveSheet(null)}
                    className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer"
                    style={{ background: sheetCard, color: chromeTheme.muted }}
                  >
                    <X size={15} />
                  </button>
                </div>

                <div
                  className="rounded-xl p-1 grid grid-cols-3 gap-1 mb-3 shrink-0"
                  style={{ background: chromeTheme.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }}
                >
                  {[
                    { id: 'contents' as const, label: isPdf ? 'Pages' : 'Contents' },
                    { id: 'bookmarks' as const, label: `Saved (${docBookmarks.length})` },
                    { id: 'notes' as const, label: `Notes (${docHighlights.length})` }
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTocTab(t.id)}
                      className="py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
                      style={{
                        background: tocTab === t.id ? (sheetCard) : 'transparent',
                        color: tocTab === t.id ? chromeTheme.text : chromeTheme.muted
                      }}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="flex-1 overflow-y-auto no-scrollbar space-y-2 pb-2">
                  {tocTab === 'contents' &&
                    (isPdf ? (
                      <div className="grid grid-cols-3 gap-2">
                        {Array.from({ length: doc.totalPages }, (_, idx) => {
                          const active = doc.currentPage === idx;
                          const outlineEntry = doc.pdfOutline?.find((o) => o.pageIdx === idx);
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => {
                                saveReturnPoint();
                                showPdfPage(idx);
                                setActiveSheet(null);
                              }}
                              className="rounded-xl p-3 text-left cursor-pointer"
                              style={{
                                background: sheetCard,
                                border: `1.5px solid ${active ? chromeTheme.accent : chromeTheme.border}`
                              }}
                            >
                              <div
                                className="text-xs font-bold"
                                style={{ color: active ? chromeTheme.accent : chromeTheme.text }}
                              >
                                Page {idx + 1}
                              </div>
                              <div className="text-[10px] truncate mt-1" style={{ color: chromeTheme.muted }}>
                                {outlineEntry?.title ||
                                  doc.chapters[idx]?.paragraphs[0]?.text?.slice(0, 32) ||
                                  'PDF Sheet'}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      doc.chapters.map((ch, idx) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => {
                            saveReturnPoint();
                            jumpTo(idx, 0);
                            setActiveSheet(null);
                          }}
                          className="w-full text-left px-3.5 py-3 rounded-2xl flex items-center justify-between gap-2 cursor-pointer"
                          style={{
                            paddingLeft: 14 + Math.min(ch.depth ?? 0, 4) * 12,
                            background: sheetCard,
                            border: `1px solid ${doc.currentChapter === idx ? chromeTheme.accent : chromeTheme.border}`
                          }}
                        >
                          <div className="min-w-0">
                            <div
                              className="text-[10.5px] font-semibold uppercase"
                              style={{
                                color: doc.currentChapter === idx ? chromeTheme.accent : chromeTheme.muted
                              }}
                            >
                              {ch.number}
                            </div>
                            <div
                              className="text-xs font-semibold truncate mt-0.5"
                              style={{ color: chromeTheme.text }}
                            >
                              {ch.title}
                            </div>
                          </div>
                          <span className="text-[11px] shrink-0" style={{ color: chromeTheme.muted }}>
                            {starts[idx] == null
                              ? ch.readTime
                              : paged
                                ? 'Page ' + starts[idx]
                                : starts[idx] + '%'}
                          </span>
                        </button>
                      ))
                    ))}

                  {tocTab === 'bookmarks' &&
                    (docBookmarks.length === 0 ? (
                      <div
                        className="rounded-2xl p-6 text-center text-xs"
                        style={{
                          background: sheetCard,
                          color: chromeTheme.muted
                        }}
                      >
                        No bookmarks in this document yet.
                      </div>
                    ) : (
                      docBookmarks.map((bm) => (
                        <div
                          key={bm.id}
                          onClick={() => {
                            saveReturnPoint();
                            jumpTo(bm.chapterIdx, bm.pageIdx, bm.position);
                            setActiveSheet(null);
                          }}
                          className="rounded-2xl p-3.5 flex items-start justify-between gap-2 cursor-pointer"
                          style={{ background: sheetCard }}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold" style={{ color: chromeTheme.text }}>
                              ● {bm.label}
                            </div>
                            <p className="text-xs mt-1 line-clamp-2" style={{ color: chromeTheme.muted }}>
                              “{bm.snippet}”
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteBookmark(bm.id);
                            }}
                            className="text-xs text-[#FF3B30] cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      ))
                    ))}

                  {tocTab === 'notes' &&
                    (docHighlights.length === 0 ? (
                      <div
                        className="rounded-2xl p-6 text-center text-xs"
                        style={{
                          background: sheetCard,
                          color: chromeTheme.muted
                        }}
                      >
                        Tap any paragraph to highlight or attach a personal note.
                      </div>
                    ) : (
                      docHighlights.map((hl) => (
                        <div
                          key={hl.id}
                          onClick={() => {
                            saveReturnPoint();
                            const paragraph = doc.chapters[hl.chapterIdx]?.paragraphs.findIndex(
                              (p) => p.id === hl.paraId
                            );
                            jumpTo(
                              hl.chapterIdx,
                              hl.pageIdx,
                              paragraph >= 0 ? { paragraph, offset: 0 } : undefined
                            );
                            setActiveSheet(null);
                          }}
                          className="rounded-2xl p-3.5 cursor-pointer"
                          style={{ background: sheetCard }}
                        >
                          <p
                            className="font-ios-serif text-xs leading-relaxed"
                            style={{ color: chromeTheme.text }}
                          >
                            “{hl.text}”
                          </p>
                          {hl.note && (
                            <div
                              className="mt-2 pt-2 text-xs"
                              style={{
                                borderTop: `1px solid ${chromeTheme.border}`,
                                color: chromeTheme.accent
                              }}
                            >
                              Note: {hl.note}
                            </div>
                          )}
                        </div>
                      ))
                    ))}
                </div>
              </div>
            )}

            {/* IN-DOCUMENT SEARCH SHEET */}
            {activeSheet === 'search' && (
              <div className="flex flex-col flex-1 min-h-0">
                <div className="flex items-center justify-between mb-3 shrink-0">
                  <h3 className="text-[15px] font-semibold" style={{ color: chromeTheme.text }}>
                    Search in {isPdf ? 'PDF' : isArticle ? 'Article' : 'Book'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveSheet(null)}
                    className="w-7 h-7 rounded-full flex items-center justify-center cursor-pointer"
                    style={{ background: sheetCard, color: chromeTheme.muted }}
                  >
                    <X size={15} />
                  </button>
                </div>

                <div
                  className="flex items-center gap-2 rounded-xl px-3 py-2 mb-3 shrink-0"
                  style={{
                    background: sheetCard,
                    border: `1px solid ${chromeTheme.border}`
                  }}
                >
                  <Search size={15} style={{ color: chromeTheme.muted }} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Type at least 2 characters…"
                    className="flex-1 bg-transparent outline-none text-sm"
                    style={{ color: chromeTheme.text }}
                    autoFocus
                  />
                </div>

                <div className="flex-1 overflow-y-auto no-scrollbar space-y-2 pb-2">
                  {searchQuery.trim().length < 2 ? (
                    <div className="text-center text-xs py-6" style={{ color: chromeTheme.muted }}>
                      Search across all extracted text in this document.
                    </div>
                  ) : searchMatches.length === 0 ? (
                    <div className="text-center text-xs py-6" style={{ color: chromeTheme.muted }}>
                      No matches found for “{searchQuery}”.
                    </div>
                  ) : (
                    searchMatches.map((m, i) => (
                      <button
                        key={`${m.paraId}-${i}`}
                        type="button"
                        onClick={() => {
                          saveReturnPoint();
                          jumpTo(m.chapterIdx, m.pageIdx, m.position);
                          setActiveSheet(null);
                        }}
                        className="w-full text-left rounded-2xl p-3 cursor-pointer"
                        style={{ background: sheetCard }}
                      >
                        <div className="text-[11px] font-semibold mb-1" style={{ color: chromeTheme.accent }}>
                          {m.label}
                        </div>
                        <p
                          className="font-ios-serif text-xs line-clamp-3"
                          style={{ color: chromeTheme.text }}
                        >
                          {m.text}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* NOTE EDITOR SHEET */}
            {activeSheet === 'note' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-semibold" style={{ color: chromeTheme.text }}>
                    Passage Note
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveSheet(null)}
                    className="text-xs font-medium cursor-pointer"
                    style={{ color: chromeTheme.muted }}
                  >
                    Cancel
                  </button>
                </div>
                {selectedPara && (
                  <div
                    className="rounded-xl p-2.5 font-ios-serif text-xs line-clamp-3"
                    style={{
                      background: sheetCard,
                      color: chromeTheme.muted,
                      borderLeft: `3px solid ${chromeTheme.accent}`
                    }}
                  >
                    “{selectedPara.text}”
                  </div>
                )}
                <textarea
                  rows={4}
                  value={noteDraft}
                  onChange={(e) => setNoteDraft(e.target.value)}
                  placeholder="Write your reflection or note…"
                  className="w-full rounded-xl p-3 text-sm outline-none resize-none"
                  style={{
                    background: sheetCard,
                    color: chromeTheme.text,
                    border: `1px solid ${chromeTheme.border}`
                  }}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={handleSaveNote}
                  className="w-full py-2.5 rounded-xl text-sm font-semibold cursor-pointer"
                  style={{ background: chromeTheme.accent, color: '#fff' }}
                >
                  Save Note
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

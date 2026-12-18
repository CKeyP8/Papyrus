import { restoreShelves, useShelves } from './shelves';
import { prepareCover } from '../platform/cover';
import { create } from 'zustand';
import { storageAdapter } from '../platform/storage';
import { AI_PROVIDER_PRESETS } from './aiClient';
import type {
  AiChatMessage,
  AiRecap,
  AiSummary,
  BookmarkItem,
  HighlightColor,
  HighlightItem,
  PapyrusDocument,
  PlatformSource,
  ReaderSettings,
  ReadingProgress,
  TextPosition
} from './types';

export const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'paper',
  fontFamily: 'newsreader',
  fontSize: 17,
  lineHeight: 'balanced',
  margins: 'medium',
  brightness: 100,
  readMode: 'paged',
  pdfFilter: 'original',
  pdfLayout: 'single',
  pdfZoom: 1,
  pdfCropMargins: false,
  speechRate: 1.0,
  preferredVoiceURI: '',
  workerUrl: '',
  ai: {
    provider: 'openrouter',
    apiKey: '',
    model: AI_PROVIDER_PRESETS.openrouter.defaultModel,
    customBaseUrl: ''
  }
};

interface PapyrusState {
  hydrated: boolean;
  view: 'library' | 'reader';
  libraryTab: 'library' | 'collections' | 'notebook' | 'settings';
  libraryFilter: 'all' | 'articles' | PlatformSource;
  documents: PapyrusDocument[];
  activeDocId: string | null;
  highlights: HighlightItem[];
  bookmarks: BookmarkItem[];
  settings: ReaderSettings;
  toast: { message: string; id: number } | null;

  hydrate: () => Promise<void>;
  showToast: (message: string) => void;
  openDocument: (id: string) => void;
  goToLibrary: () => void;
  setLibraryTab: (tab: 'library' | 'collections' | 'notebook' | 'settings') => void;
  setLibraryFilter: (filter: 'all' | 'articles' | PlatformSource) => void;

  addDocument: (doc: PapyrusDocument, binaryBlob?: { buffer: ArrayBuffer; mimeType: string }) => Promise<void>;
  deleteDocument: (id: string) => Promise<void>;
  updateProgress: (id: string, progress: Omit<ReadingProgress, 'lastOpenedAt'>) => Promise<void>;
  setDocumentReadMode: (id: string, readMode: 'paged' | 'scroll') => Promise<void>;
  saveSummary: (id: string, summary: AiSummary) => Promise<void>;
  saveRecap: (id: string, recap: AiRecap) => Promise<void>;
  /** Something to show as soon as the reader opens, such as the recap. */
  readerIntent: 'recap' | null;
  setReaderIntent: (intent: 'recap' | null) => void;
  appendChatMessages: (id: string, messages: AiChatMessage[]) => Promise<void>;
  clearChatHistory: (id: string) => Promise<void>;

  upsertHighlight: (
    docId: string,
    chapterIdx: number,
    pageIdx: number,
    paraId: string,
    text: string,
    color: HighlightColor,
    note?: string
  ) => Promise<void>;
  deleteHighlight: (id: string) => Promise<void>;

  toggleBookmark: (
    docId: string,
    chapterIdx: number,
    pageIdx: number,
    label: string,
    snippet: string,
    position?: TextPosition
  ) => Promise<boolean>;
  deleteBookmark: (id: string) => Promise<void>;

  updateSettings: (patch: Partial<ReaderSettings>) => Promise<void>;
  updateAiSettings: (patch: Partial<ReaderSettings['ai']>) => Promise<void>;
}

let toastTimer: number | null = null;

export const usePapyrusStore = create<PapyrusState>((set, get) => ({
  hydrated: false,
  view: 'library',
  libraryTab: 'library',
  libraryFilter: 'all',
  documents: [],
  activeDocId: null,
  highlights: [],
  bookmarks: [],
  settings: DEFAULT_SETTINGS,
  toast: null,

  hydrate: async () => {
    if (get().hydrated) return;
    const [documents, highlights, bookmarks, savedSettings, shelves] = await Promise.all([
      storageAdapter.loadAllDocuments(),
      storageAdapter.loadHighlights(),
      storageAdapter.loadBookmarks(),
      storageAdapter.loadSettings(),
      storageAdapter.loadShelves()
    ]);
    restoreShelves(shelves, new Set(documents.map(doc => doc.id)));

    const mergedSettings: ReaderSettings = {
      ...DEFAULT_SETTINGS,
      ...(savedSettings || {}),
      ai: {
        ...DEFAULT_SETTINGS.ai,
        ...(savedSettings?.ai || {})
      }
    };

    set({
      hydrated: true,
      documents,
      highlights,
      bookmarks,
      settings: mergedSettings
    });
  },

  showToast: (message) => {
    const id = Date.now();
    set({ toast: { message, id } });
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 2400);
  },

  openDocument: (id) => {
    const docs = get().documents.map((d) =>
      d.id === id ? { ...d, lastOpenedAt: Date.now() } : d
    );
    const found = docs.find((d) => d.id === id);
    if (!found) return;
    const { currentChapter, currentPage, totalPages, progressPct, position, readMode, pageOffset, lastOpenedAt } = found;
    storageAdapter.saveProgress(id, { currentChapter, currentPage, totalPages, progressPct, position, readMode, pageOffset, lastOpenedAt })
      .catch(() => get().showToast('Could not save reading progress'));
    set({
      documents: docs.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt),
      activeDocId: id,
      view: 'reader'
    });
  },

  goToLibrary: () => set({ view: 'library' }),
  setLibraryTab: (libraryTab) => set({ libraryTab }),
  setLibraryFilter: (libraryFilter) => set({ libraryFilter }),

  addDocument: async (doc, binaryBlob) => {
    await prepareCover(doc, get().settings.workerUrl);
    if (binaryBlob) {
      await storageAdapter.saveBinaryBlob(doc.id, binaryBlob.buffer, binaryBlob.mimeType);
    }
    await storageAdapter.saveDocument(doc);
    set((s) => ({
      documents: [doc, ...s.documents.filter((d) => d.id !== doc.id)]
    }));
  },

  deleteDocument: async (id) => {
    await storageAdapter.deleteDocument(id);
    useShelves.getState().forget(id);
    const { highlights, bookmarks, documents, activeDocId, libraryFilter } = get();
    const remainingDocs = documents.filter((d) => d.id !== id);
    const remHl = highlights.filter((h) => h.docId !== id);
    const remBm = bookmarks.filter((b) => b.docId !== id);

    // Clean orphan highlights/bookmarks from DB
    await Promise.all([
      ...highlights.filter((h) => h.docId === id).map((h) => storageAdapter.deleteHighlight(h.id)),
      ...bookmarks.filter((b) => b.docId === id).map((b) => storageAdapter.deleteBookmark(b.id))
    ]);

    // If the active platform filter no longer has any items, automatically reset to 'all'
    const filterStillValid =
      libraryFilter === 'all' ||
      (libraryFilter === 'articles'
        ? remainingDocs.some((d) => d.kind === 'article')
        : remainingDocs.some((d) => d.platform === libraryFilter));

    set({
      documents: remainingDocs,
      highlights: remHl,
      bookmarks: remBm,
      activeDocId: activeDocId === id ? null : activeDocId,
      view: activeDocId === id ? 'library' : get().view,
      libraryFilter: filterStillValid ? libraryFilter : 'all'
    });
  },

  updateProgress: async (id, progress) => {
    const docs = get().documents;
    const target = docs.find((d) => d.id === id);
    if (!target) return;

    const data = { readMode: target.readMode, ...progress, lastOpenedAt: Date.now() };
    set({ documents: docs.map((d) => (d.id === id ? { ...d, ...data } : d)) });
    try {
      await storageAdapter.saveProgress(id, data);
    } catch {
      get().showToast('Could not save reading progress to the library');
    }
  },

  setDocumentReadMode: async (id, readMode) => {
    const docs = get().documents;
    const target = docs.find((d) => d.id === id);
    if (!target) return;
    const data: ReadingProgress = {
      currentChapter: target.currentChapter,
      currentPage: target.currentPage,
      totalPages: target.totalPages,
      progressPct: target.progressPct,
      position: target.position,
      pageOffset: target.pageOffset,
      readMode,
      lastOpenedAt: Math.max(Date.now(), (target.lastOpenedAt || 0) + 1)
    };
    set({ documents: docs.map((d) => (d.id === id ? { ...d, ...data } : d)) });
    try {
      await storageAdapter.saveProgress(id, data);
    } catch {
      get().showToast('Could not save reading mode');
    }
  },

  readerIntent: null,
  setReaderIntent: (readerIntent) => set({ readerIntent }),

  saveRecap: async (id, recap) => {
    const docs = get().documents;
    const target = docs.find((d) => d.id === id);
    if (!target) return;
    const updated: PapyrusDocument = { ...target, recap };
    set({ documents: docs.map((d) => (d.id === id ? updated : d)) });
    await storageAdapter.saveDocument(updated);
  },

  saveSummary: async (id, summary) => {
    const docs = get().documents;
    const target = docs.find((d) => d.id === id);
    if (!target) return;
    const updated: PapyrusDocument = { ...target, summary };
    set({ documents: docs.map((d) => (d.id === id ? updated : d)) });
    await storageAdapter.saveDocument(updated);
  },

  appendChatMessages: async (id, messages) => {
    const docs = get().documents;
    const target = docs.find((d) => d.id === id);
    if (!target) return;
    const updated: PapyrusDocument = {
      ...target,
      chatHistory: [...(target.chatHistory || []), ...messages]
    };
    set({ documents: docs.map((d) => (d.id === id ? updated : d)) });
    await storageAdapter.saveDocument(updated);
  },

  clearChatHistory: async (id) => {
    const docs = get().documents;
    const target = docs.find((d) => d.id === id);
    if (!target) return;
    const updated: PapyrusDocument = { ...target, chatHistory: [] };
    set({ documents: docs.map((d) => (d.id === id ? updated : d)) });
    await storageAdapter.saveDocument(updated);
  },

  upsertHighlight: async (docId, chapterIdx, pageIdx, paraId, text, color, note) => {
    const existing = get().highlights.find((h) => h.docId === docId && h.paraId === paraId);
    const hl: HighlightItem = existing
      ? { ...existing, color, note: note !== undefined ? note : existing.note }
      : {
          id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          docId,
          chapterIdx,
          pageIdx,
          paraId,
          color,
          text,
          note: note || '',
          createdAt: Date.now()
        };

    await storageAdapter.saveHighlight(hl);
    set((s) => ({
      highlights: existing
        ? s.highlights.map((x) => (x.id === hl.id ? hl : x))
        : [hl, ...s.highlights]
    }));
  },

  deleteHighlight: async (id) => {
    await storageAdapter.deleteHighlight(id);
    set((s) => ({ highlights: s.highlights.filter((h) => h.id !== id) }));
  },

  toggleBookmark: async (docId, chapterIdx, pageIdx, label, snippet, position) => {
    const existing = get().bookmarks.find(
      (b) => b.docId === docId && b.chapterIdx === chapterIdx &&
        (b.position && position
          ? b.position.paragraph === position.paragraph && b.position.offset === position.offset
          : b.pageIdx === pageIdx)
    );
    if (existing) {
      await storageAdapter.deleteBookmark(existing.id);
      set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.id !== existing.id) }));
      return false;
    }
    const bm: BookmarkItem = {
      id: `bm-${Date.now()}`,
      docId,
      chapterIdx,
      pageIdx,
      position,
      label,
      snippet,
      createdAt: Date.now()
    };
    await storageAdapter.saveBookmark(bm);
    set((s) => ({ bookmarks: [bm, ...s.bookmarks] }));
    return true;
  },

  deleteBookmark: async (id) => {
    await storageAdapter.deleteBookmark(id);
    set((s) => ({ bookmarks: s.bookmarks.filter((b) => b.id !== id) }));
  },

  updateSettings: async (patch) => {
    const next: ReaderSettings = { ...get().settings, ...patch };
    set({ settings: next });
    await storageAdapter.saveSettings(next);
  },

  updateAiSettings: async (patch) => {
    const next: ReaderSettings = {
      ...get().settings,
      ai: { ...get().settings.ai, ...patch }
    };
    set({ settings: next });
    await storageAdapter.saveSettings(next);
  }
}));

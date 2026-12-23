import { restoreShelves, useShelves } from './shelves';
import { coverFields, prepareCover } from '../platform/cover';
import { create } from 'zustand';
import { storageAdapter } from '../platform/storage';
import { removeRecordings } from '../platform/audioStorage';
import { AI_PROVIDER_PRESETS } from './aiClient';
import { planArticle, translateBatch, translationError } from './translation';
import type {
  ChatThread,
  PersonalNote,
  AiRecap,
  AiSummary,
  BookmarkItem,
  HighlightColor,
  HighlightItem,
  PapyrusDocument,
  PlatformSource,
  ReaderSettings,
  ReadingProgress,
  TextPosition,
  TranslationMode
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

type ReaderIntent = 'recap' | { chatId: string | null } | { highlight: HighlightItem } | null;

interface PapyrusState {
  hydrated: boolean;
  view: 'library' | 'reader';
  libraryTab: 'library' | 'collections' | 'notebook' | 'settings';
  libraryFilter: 'all' | 'articles' | PlatformSource;
  documents: PapyrusDocument[];
  activeDocId: string | null;
  notebookTab: 'Notes' | 'Highlights' | 'Chats';
  setNotebookTab: (tab: PapyrusState['notebookTab']) => void;
  notes: PersonalNote[];
  saveNotes: (notes: PersonalNote[]) => Promise<void>;
  updateHighlight: (highlight: HighlightItem) => Promise<void>;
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
  translationJobs: Record<string, { controller?: AbortController; error?: string }>;
  translateArticle: (id: string, replacementModel?: string) => Promise<void>;
  discardTranslationDraft: (id: string) => Promise<void>;
  setTranslationMode: (id: string, mode: TranslationMode) => Promise<void>;
  saveRecap: (id: string, recap: AiRecap) => Promise<void>;
  /** Something to show as soon as the reader opens, such as the recap. */
  readerIntent: ReaderIntent;
  setReaderIntent: (intent: ReaderIntent) => void;
  saveChat: (docId: string, chat: ChatThread) => Promise<void>;
  deleteChat: (docId: string, chatId: string) => Promise<void>;
  updateCover: (
    docId: string,
    cover: Partial<
      Pick<PapyrusDocument, 'coverImage' | 'coverTone' | 'hasOriginalCover' | 'coverCandidates' | 'coverLead' | 'coverAspect' | 'coverEdges' | 'coverFocus'>
    >
  ) => Promise<void>;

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

async function persistDocument(doc: PapyrusDocument) {
  const store = usePapyrusStore;
  const previous = store.getState().documents.find((d) => d.id === doc.id);
  if (!previous) return;
  const changed = (Object.keys(doc) as (keyof PapyrusDocument)[]).filter((k) => doc[k] !== previous[k]);
  store.setState((s) => ({ documents: s.documents.map((d) => (d.id === doc.id ? doc : d)) }));
  try {
    const fields = Object.fromEntries(changed.map((k) => [k, doc[k]]));
    // Persist the legacy chat conversion without writing stale artwork or progress.
    if (doc.chats && !doc.chatHistory) {
      fields.chats = doc.chats;
      fields.chatHistory = undefined;
    }
    await storageAdapter.updateDocument(doc.id, fields);
  } catch (error) {
    // Keep progress and other fields that changed while the write was pending.
    store.setState((s) => ({
      documents: s.documents.map((d) => {
        if (d.id !== doc.id) return d;
        const rollback = changed.filter((k) => d[k] === doc[k]);
        return { ...d, ...Object.fromEntries(rollback.map((k) => [k, previous[k]])) };
      })
    }));
    throw error;
  }
}

let toastTimer: number | null = null;

export const usePapyrusStore = create<PapyrusState>((set, get) => ({
  hydrated: false,
  view: 'library',
  libraryTab: 'library',
  libraryFilter: 'all',
  documents: [],
  activeDocId: null,
  notebookTab: 'Notes',
  setNotebookTab: (notebookTab) => set({ notebookTab }),
  notes: [],
  highlights: [],
  bookmarks: [],
  settings: DEFAULT_SETTINGS,
  toast: null,

  hydrate: async () => {
    if (get().hydrated) return;
    const [documents, highlights, bookmarks, savedSettings, shelves, notes] = await Promise.all([
      storageAdapter.loadAllDocuments(),
      storageAdapter.loadHighlights(),
      storageAdapter.loadBookmarks(),
      storageAdapter.loadSettings(),
      storageAdapter.loadShelves(),
      storageAdapter.loadNotes()
    ]);
    // Convert in memory first. The next document save persists the same messages.
    for (const doc of documents) {
      const messages = doc.chatHistory;
      if (!doc.chats && messages?.length) {
        doc.chats = [
          {
            id: 'legacy-' + doc.id,
            title: messages.find((m) => m.role === 'user')?.content.slice(0, 65) || 'Earlier conversation',
            messages,
            updatedAt: messages[messages.length - 1].createdAt || doc.addedAt
          }
        ];
        delete doc.chatHistory;
      }
    }
    restoreShelves(shelves, new Set(documents.map((doc) => doc.id)));

    const mergedSettings: ReaderSettings = {
      ...DEFAULT_SETTINGS,
      ...(savedSettings || {}),
      ai: {
        ...DEFAULT_SETTINGS.ai,
        ...(savedSettings?.ai || {})
      }
    };
    // Replace only the retired free default. Keep explicitly selected models.
    if (mergedSettings.ai.provider === 'openrouter' && mergedSettings.ai.model === 'google/gemini-2.0-flash-exp:free') {
      mergedSettings.ai.model = AI_PROVIDER_PRESETS.openrouter.defaultModel;
    }

    set({
      hydrated: true,
      notes,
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
    const docs = get().documents.map((d) => (d.id === id ? { ...d, lastOpenedAt: Date.now() } : d));
    const found = docs.find((d) => d.id === id);
    if (!found) return;
    const { currentChapter, currentPage, totalPages, progressPct, position, readMode, pageOffset, lastOpenedAt } =
      found;
    storageAdapter
      .saveProgress(id, {
        currentChapter,
        currentPage,
        totalPages,
        progressPct,
        position,
        readMode,
        pageOffset,
        lastOpenedAt
      })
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
    const { workerUrl } = get().settings;
    let pendingCover: Promise<PapyrusDocument | undefined> | undefined;
    if (doc.kind === 'article') {
      // Open the article while slow covers finish. Keep the original URLs
      // for a later repair if iOS suspends this background task.
      const copy = { ...doc };
      const work = prepareCover(copy, workerUrl).then(() => copy).catch(() => undefined);
      const ready = await Promise.race([work, new Promise<undefined>((resolve) => setTimeout(resolve, 1200))]);
      if (ready) doc = ready;
      else {
        const candidates = new Set(doc.coverCandidates);
        if (doc.coverImage) candidates.add(doc.coverImage);
        doc = { ...doc, hasOriginalCover: false, coverImage: undefined, coverCandidates: [...candidates] };
        pendingCover = work;
      }
    } else {
      await prepareCover(doc, workerUrl);
    }
    if (binaryBlob) {
      await storageAdapter.saveBinaryBlob(doc.id, binaryBlob.buffer, binaryBlob.mimeType);
    }
    await storageAdapter.saveDocument(doc);
    set((s) => ({
      documents: [doc, ...s.documents.filter((d) => d.id !== doc.id)]
    }));
    if (pendingCover) {
      void pendingCover.then(async (copy) => {
        const current = get().documents.find((item) => item.id === doc.id);
        if (copy?.hasOriginalCover && current && !current.hasOriginalCover) {
          await get().updateCover(doc.id, coverFields(copy));
        }
      }).catch(() => { /* The saved URLs can be retried on reconnect. */ });
    }
  },

  deleteDocument: async (id) => {
    get().translationJobs[id]?.controller?.abort();
    await storageAdapter.deleteDocument(id);
    await removeRecordings(id).catch(() => get().showToast('Remove saved audio in Settings.'));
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

  translationJobs: {},

  setTranslationMode: async (id, mode) => {
    const doc = get().documents.find((d) => d.id === id);
    if (!doc?.englishTranslation || doc.translationMode === mode) return;
    try {
      await persistDocument({ ...doc, translationMode: mode });
    } catch {
      get().showToast('Could not save the reading language.');
    }
  },

  discardTranslationDraft: async (id) => {
    const doc = get().documents.find((d) => d.id === id);
    if (!doc?.translationDraft || get().translationJobs[id]?.controller) return;
    try {
      await persistDocument({ ...doc, translationDraft: undefined });
      set((s) => ({ translationJobs: { ...s.translationJobs, [id]: {} } }));
    } catch {
      get().showToast('Could not discard the unfinished translation.');
    }
  },

  translateArticle: async (id, replacementModel) => {
    const doc = get().documents.find((d) => d.id === id);
    if (doc?.kind !== 'article' || get().translationJobs[id]?.controller) return;
    const { parts } = planArticle(doc.title, doc.chapters);
    const draft = doc.translationDraft;
    const replacing = replacementModel !== undefined || !!draft;
    let english = (replacing ? draft : doc.englishTranslation)?.parts || [];
    if (english.length >= parts.length) return;
    const { ai } = get().settings;
    const model = draft?.model || replacementModel?.trim() || ai.model.trim() || AI_PROVIDER_PRESETS[ai.provider].defaultModel;
    const config = { ...ai, model };
    const controller = new AbortController();
    const setJob = (job: PapyrusState['translationJobs'][string]) =>
      set((s) => ({ translationJobs: { ...s.translationJobs, [id]: job } }));
    if (draft && draft.provider !== config.provider) {
      setJob({ error: 'Switch back to ' + AI_PROVIDER_PRESETS[draft.provider].name + ' to resume, or discard this draft.' });
      return;
    }
    if (config.provider === 'custom' ? !config.customBaseUrl.trim() : !config.apiKey.trim()) {
      setJob({ error: config.provider === 'custom' ? 'Set your custom endpoint in AI settings.'
        : 'Add your ' + AI_PROVIDER_PRESETS[config.provider].name + ' API key in AI settings.' });
      return;
    }
    setJob({ controller });
    let timedOut = false;
    try {
      while (english.length < parts.length && !controller.signal.aborted) {
        if (!navigator.onLine) throw new Error('Offline');
        const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, 90000);
        const batch = await translateBatch(parts, english.length, config, controller.signal, replacing)
          .finally(() => window.clearTimeout(timer));
        if (controller.signal.aborted) break;
        // Each completed batch is independently readable and resumable after an iOS suspension.
        const first = english.length === 0;
        english = [...english, ...batch];
        const translated = { version: 1 as const, parts: english, provider: config.provider, model };
        // Never mix an unfinished replacement with the version being read.
        // The last transaction swaps the complete text and removes the draft together.
        const patch: Partial<PapyrusDocument> = replacing && english.length < parts.length
          ? { translationDraft: translated }
          : { englishTranslation: translated, translationDraft: undefined };
        if (first && !replacing) patch.translationMode = 'translated';
        // Show "Saved offline" only after the IndexedDB transaction commits.
        if (!await storageAdapter.updateDocument(id, patch)) break;
        set((s) => ({ documents: s.documents.map((d) => d.id === id ? { ...d, ...patch } : d) }));
        if (replacing && english.length === parts.length && get().activeDocId === id) {
          get().showToast('Translation replaced');
        }
      }
      setJob({});
    } catch (error) {
      if (timedOut) setJob({ error: 'Translation timed out. Try again to continue.' });
      else setJob(controller.signal.aborted ? {} : { error: translationError(error) });
    }
  },

  saveRecap: async (id, recap) => {
    const docs = get().documents;
    const target = docs.find((d) => d.id === id);
    if (!target) return;
    await persistDocument({ ...target, recap });
  },

  saveSummary: async (id, summary) => {
    if (await storageAdapter.updateDocument(id, { summary })) {
      set((s) => ({ documents: s.documents.map((d) => d.id === id ? { ...d, summary } : d) }));
    }
  },

  saveChat: async (docId, chat) => {
    const doc = get().documents.find((d) => d.id === docId);
    if (!doc) return;
    const chats = [chat, ...(doc.chats ?? []).filter((c) => c.id !== chat.id)];
    await persistDocument({ ...doc, chats });
  },

  deleteChat: async (docId, chatId) => {
    const doc = get().documents.find((d) => d.id === docId);
    if (doc) await persistDocument({ ...doc, chats: doc.chats?.filter((c) => c.id !== chatId) });
  },

  updateCover: async (docId, cover) => {
    // A repaired image must survive going offline and reloading as soon as it appears.
    if (await storageAdapter.updateDocument(docId, cover)) {
      set((s) => ({
        documents: s.documents.map((d) => d.id === docId ? { ...d, ...cover } : d)
      }));
    }
  },

  saveNotes: async (notes) => {
    await storageAdapter.saveNotes(notes);
    set({ notes });
  },

  updateHighlight: async (highlight) => {
    await storageAdapter.saveHighlight(highlight);
    set((s) => ({ highlights: s.highlights.map((h) => (h.id === highlight.id ? highlight : h)) }));
  },

  upsertHighlight: async (docId, chapterIdx, pageIdx, paraId, text, color, note) => {
    const existing = get().highlights.find((h) => h.docId === docId && h.paraId === paraId);
    const hl: HighlightItem = existing
      ? { ...existing, color, note: note ?? existing.note, updatedAt: Date.now() }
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
      highlights: existing ? s.highlights.map((x) => (x.id === hl.id ? hl : x)) : [hl, ...s.highlights]
    }));
  },

  deleteHighlight: async (id) => {
    await storageAdapter.deleteHighlight(id);
    set((s) => ({ highlights: s.highlights.filter((h) => h.id !== id) }));
  },

  toggleBookmark: async (docId, chapterIdx, pageIdx, label, snippet, position) => {
    const existing = get().bookmarks.find(
      (b) =>
        b.docId === docId &&
        b.chapterIdx === chapterIdx &&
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

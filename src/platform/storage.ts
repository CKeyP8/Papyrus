import type { Shelves } from '../core/shelves';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BookmarkItem, HighlightItem, PersonalNote, PapyrusDocument, ReaderSettings, ReadingProgress } from '../core/types';

interface PapyrusDB extends DBSchema {
  documents: {
    key: string;
    value: PapyrusDocument;
  };
  blobs: {
    key: string;
    value: { id: string; buffer: ArrayBuffer; mimeType: string };
  };
  highlights: {
    key: string;
    value: HighlightItem;
  };
  bookmarks: {
    key: string;
    value: BookmarkItem;
  };
  meta: {
    key: string;
    value: { key: string; data: unknown };
  };
}

let dbPromise: Promise<IDBPDatabase<PapyrusDB>> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<PapyrusDB>('papyrus-reader-db', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('documents')) {
          db.createObjectStore('documents', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('highlights')) {
          db.createObjectStore('highlights', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('bookmarks')) {
          db.createObjectStore('bookmarks', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      }
    });
  }
  return dbPromise;
}

const progressKey = (id: string) => `papyrus:progress:${id}`;

// WebKit can suspend the app before an IndexedDB transaction commits. Keep just
// the pending position synchronously until that write finishes.
function pendingPosition(key: string): ReadingProgress | null {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function clearPending(key: string, value?: string) {
  try {
    if (!value || localStorage.getItem(key) === value) localStorage.removeItem(key);
  } catch {
    // Local storage can be disabled independently of IndexedDB.
  }
}

export const storageAdapter = {
  async loadAllDocuments(): Promise<PapyrusDocument[]> {
    const db = await getDb();
    const docs = await db.getAll('documents');
    const merged = await Promise.all(docs.map(async doc => {
      const key = progressKey(doc.id);
      const saved = (await db.get('meta', key))?.data as ReadingProgress | undefined;
      const pending = pendingPosition(key);
      const latest = pending && (!saved || pending.lastOpenedAt >= saved.lastOpenedAt) ? pending : saved;
      return latest && latest.lastOpenedAt >= doc.lastOpenedAt ? { ...doc, ...latest } : doc;
    }));
    return merged.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  },

  async saveProgress(id: string, data: ReadingProgress): Promise<void> {
    const key = progressKey(id);
    const value = JSON.stringify(data);
    try { localStorage.setItem(key, value); } catch { /* IndexedDB is the primary store. */ }
    const db = await getDb();
    await db.put('meta', { key, data });
    clearPending(key, value);
  },

  async saveDocument(doc: PapyrusDocument): Promise<void> {
    const db = await getDb();
    await db.put('documents', doc);
  },

  /** Merge with the stored row inside one transaction so that cover repairs
   * and edits to a saved article cannot overwrite one another or undo deletion. */
  async updateDocument(id: string, fields: Partial<Omit<PapyrusDocument, 'id'>>): Promise<boolean> {
    const db = await getDb();
    const tx = db.transaction('documents', 'readwrite');
    const doc = await tx.store.get(id);
    if (doc) await tx.store.put({ ...doc, ...fields });
    await tx.done;
    return Boolean(doc);
  },

  async deleteDocument(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('documents', id);
    await db.delete('blobs', id);
    await db.delete('meta', progressKey(id));
    clearPending(progressKey(id));
  },

  async saveBinaryBlob(id: string, buffer: ArrayBuffer, mimeType: string): Promise<void> {
    const db = await getDb();
    await db.put('blobs', { id, buffer, mimeType });
  },

  async loadBinaryBlob(id: string): Promise<ArrayBuffer | null> {
    const db = await getDb();
    const entry = await db.get('blobs', id);
    return entry ? entry.buffer : null;
  },

  async loadHighlights(): Promise<HighlightItem[]> {
    const db = await getDb();
    const list = await db.getAll('highlights');
    return list.sort((a, b) => b.createdAt - a.createdAt);
  },

  async saveHighlight(hl: HighlightItem): Promise<void> {
    const db = await getDb();
    await db.put('highlights', hl);
  },

  async deleteHighlight(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('highlights', id);
  },

  async loadBookmarks(): Promise<BookmarkItem[]> {
    const db = await getDb();
    const list = await db.getAll('bookmarks');
    return list.sort((a, b) => b.createdAt - a.createdAt);
  },

  async saveBookmark(bm: BookmarkItem): Promise<void> {
    const db = await getDb();
    await db.put('bookmarks', bm);
  },

  async deleteBookmark(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('bookmarks', id);
  },

  async loadShelves(): Promise<Shelves | undefined> {
    const db = await getDb();
    return (await db.get('meta', 'shelves'))?.data as Shelves | undefined;
  },

  async saveShelves(data: Shelves): Promise<void> {
    const db = await getDb();
    await db.put('meta', { key: 'shelves', data });
  },

  async loadNotes(): Promise<PersonalNote[]> {
    const db = await getDb();
    return (await db.get('meta', 'personalNotes'))?.data as PersonalNote[] ?? [];
  },

  async saveNotes(notes: PersonalNote[]) {
    const db = await getDb();
    await db.put('meta', { key: 'personalNotes', data: notes });
  },

  async loadSettings(): Promise<Partial<ReaderSettings> | null> {
    const db = await getDb();
    const row = await db.get('meta', 'settings');
    return row ? (row.data as Partial<ReaderSettings>) : null;
  },

  async saveSettings(settings: ReaderSettings): Promise<void> {
    const db = await getDb();
    await db.put('meta', { key: 'settings', data: settings });
  }
};

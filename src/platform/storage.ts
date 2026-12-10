import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BookmarkItem, HighlightItem, PapyrusDocument, ReaderSettings } from '../core/types';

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

/**
 * Platform Storage Adapter (IndexedDB for PWA; swap cleanly to expo-sqlite + expo-file-system for native Expo).
 */
export const storageAdapter = {
  async loadAllDocuments(): Promise<PapyrusDocument[]> {
    const db = await getDb();
    const docs = await db.getAll('documents');
    return docs.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  },

  async saveDocument(doc: PapyrusDocument): Promise<void> {
    const db = await getDb();
    await db.put('documents', doc);
  },

  async deleteDocument(id: string): Promise<void> {
    const db = await getDb();
    await db.delete('documents', id);
    await db.delete('blobs', id);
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

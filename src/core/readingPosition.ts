import type { PapyrusDocument, ReaderSettings, TextPosition } from './types';

export const chapterStart: TextPosition = { paragraph: -1, offset: 0 };

/** EPUBs default to horizontal swipe Pages; articles default to Long Read scroll. */
export function effectiveReadMode(doc: Pick<PapyrusDocument, 'kind' | 'readMode'>): 'paged' | 'scroll' {
  return doc.readMode ?? (doc.kind === 'article' ? 'scroll' : 'paged');
}

// The previous reader stored only the index of a fixed-size group of paragraphs.
export function legacyPosition(page: number, settings: ReaderSettings): TextPosition {
  if (!page) return chapterStart;
  const size = settings.fontSize >= 20 || settings.lineHeight === 'relaxed' ? 3
    : settings.fontSize <= 15 && settings.lineHeight === 'compact' ? 6 : 4;
  return { paragraph: page * size, offset: 0 };
}

export function swipeDirection(x: number, y: number) {
  if (Math.abs(x) < 36 || Math.abs(x) < Math.abs(y) * 1.15) return 0;
  return x < 0 ? 1 : -1;
}

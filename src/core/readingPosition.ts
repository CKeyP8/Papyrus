import type { ChapterContent, PapyrusDocument, ReaderSettings, TextPosition } from './types';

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

// A one-page preface shouldn't count as much as an entire long chapter.
export function measureBook(chapters: ChapterContent[]) {
  let length = 0;
  const starts = chapters.map(chapter => {
    const start = length;
    const paragraphs = chapter.paragraphs.map(p => {
      const index = length;
      length += Math.max(1, p.text.length);
      return index;
    });
    return { start, paragraphs };
  });
  return (chapter: number, position: TextPosition, atEnd: boolean) => {
    if (atEnd && chapter === chapters.length - 1) return 100;
    const section = starts[chapter];
    if (!section || !length) return 0;
    const index = section.paragraphs[position.paragraph];
    const read = index === undefined ? section.start : index + position.offset;
    return Math.min(99, Math.floor(100 * read / length));
  };
}

export function swipeDirection(x: number, y: number) {
  if (Math.abs(x) < 45 || Math.abs(x) < Math.abs(y) * 1.5) return 0;
  return x < 0 ? 1 : -1;
}

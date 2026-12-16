import type { PapyrusDocument, ReaderSettings, TextPosition } from './types';

export const chapterStart: TextPosition = { paragraph: -1, offset: 0 };

/**
 * EPUBs and PDFs default to Pages; articles default to Long scroll.
 * `pdfFallback` carries the old app-wide PDF layout for PDFs saved before
 * the format became a per-document choice.
 */
export function effectiveReadMode(
  doc: Pick<PapyrusDocument, 'kind' | 'readMode'>,
  pdfFallback: 'paged' | 'scroll' = 'paged'
): 'paged' | 'scroll' {
  return doc.readMode ?? (doc.kind === 'article' ? 'scroll' : doc.kind === 'pdf' ? pdfFallback : 'paged');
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

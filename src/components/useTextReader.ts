import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { chapterStart, effectiveReadMode, legacyPosition, measureBook } from '../core/readingPosition';
import { usePapyrusStore } from '../core/store';
import type { PapyrusDocument, ReaderSettings, TextPosition } from '../core/types';

type Destination = TextPosition | { page: number };

// CSS columns and vertical scroll share the same DOM. Only inspect the lines
// around the viewport, even for a chapter consisting of a single long paragraph.
function characterRect(block: HTMLElement, offset: number) {
  const text = block.querySelector('[data-text]')?.firstChild;
  if (!text?.textContent) return block.getClientRects()[0];
  const range = document.createRange();
  const index = Math.min(offset, text.textContent.length - 1);
  range.setStart(text, index);
  range.setEnd(text, index + 1);
  return range.getClientRects()[0] || block.getClientRects()[0];
}

function firstMatch(count: number, test: (index: number) => boolean) {
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (test(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

function visiblePosition(view: HTMLElement, paged: boolean): TextPosition {
  const distance = paged ? view.scrollLeft : view.scrollTop;
  if (distance <= 0) return chapterStart;
  const box = view.getBoundingClientRect();
  const visible = (rect: DOMRect) => paged ? rect.left >= box.left - 1 : rect.bottom > box.top;
  const blocks = view.querySelectorAll<HTMLElement>('[data-paragraph]');
  const index = firstMatch(blocks.length, i => {
    const rects = blocks[i].getClientRects();
    return rects.length > 0 && visible(rects[rects.length - 1]);
  });
  const block = blocks[index];
  if (!block || (paged && block.getClientRects()[0].left >= box.right)) {
    return { paragraph: -1, offset: distance };
  }

  const length = block.querySelector('[data-text]')?.textContent?.length || 0;
  const offset = firstMatch(length, i => visible(characterRect(block, i)));
  const line = characterRect(block, offset);
  return {
    paragraph: Number(block.dataset.paragraph),
    offset,
    inset: paged ? undefined : line.top - box.top
  };
}

function positionDistance(view: HTMLElement, position: TextPosition, paged: boolean) {
  if (position.paragraph < 0) return position.offset;
  const block = view.querySelector<HTMLElement>(`[data-paragraph="${position.paragraph}"]`);
  if (!block) return 0;
  const line = characterRect(block, position.offset);
  const box = view.getBoundingClientRect();
  return paged ? view.scrollLeft + line.left - box.left
    : view.scrollTop + line.top - box.top - (position.inset ?? 0);
}

export function useTextReader(doc: PapyrusDocument, settings: ReaderSettings, comments: boolean, summaryOpen: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const updateProgress = usePapyrusStore(s => s.updateProgress);
  const paged = effectiveReadMode(doc) === 'paged' && !comments;
  const progress = useMemo(() => measureBook(doc.chapters), [doc.chapters]);
  const [pageCount, setPageCount] = useState(1);
  const [chapterIdx, setChapterIdx] = useState(doc.currentChapter);
  const destination = useRef<Destination>(doc.position ?? legacyPosition(doc.currentPage, settings));
  const restore = useRef<(() => void) | null>(null);
  const flush = useRef<(() => void) | null>(null);

  function navigate(chapter: number, target: Destination = chapterStart) {
    destination.current = target;
    if (chapter === chapterIdx) restore.current?.();
    else setChapterIdx(chapter);
  }

  // On unmount the old DOM is still measurable. A settings or chapter change,
  // however, has already replaced that layout by the time its effect cleans up.
  useLayoutEffect(() => () => flush.current?.(), []);

  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view || comments || doc.kind === 'pdf') return;
    const flow = view.firstElementChild as HTMLElement;
    let lastTop = 0;
    let timer: number | undefined;
    let count = 1;
    let stride = 1;

    function save(el: HTMLElement, page: number, position: TextPosition) {
      destination.current = position;
      const end = paged ? page === count - 1 : el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      const progressPct = progress(chapterIdx, position, end && (chapterIdx > 0 || page > 0 || el.scrollTop > 0));
      const previous = usePapyrusStore.getState().documents.find(d => d.id === doc.id);
      if (previous?.currentChapter === chapterIdx && previous.currentPage === page &&
          previous.progressPct === progressPct && previous.position?.paragraph === position.paragraph &&
          previous.position.offset === position.offset && previous.position.inset === position.inset) return;
      void updateProgress(doc.id, {
        currentChapter: chapterIdx, currentPage: page, totalPages: doc.totalPages, progressPct, position, readMode: doc.readMode
      });
    }

    const layout = () => {
      if (!view.clientWidth || !view.clientHeight) return;
      window.clearTimeout(timer);
      timer = undefined;
      const gap = parseFloat(getComputedStyle(flow).columnGap) || 0;
      stride = paged ? view.clientWidth + gap : view.clientHeight;
      count = Math.max(1, paged ? Math.round((view.scrollWidth + gap) / stride) : Math.ceil(view.scrollHeight / stride));
      setPageCount(count);
      const target = destination.current;
      const distance = 'page' in target ? target.page * stride : positionDistance(view, target, paged);
      const page = Math.max(0, Math.min(count - 1, Math.floor((distance + 0.5) / stride)));
      view.scrollLeft = paged ? page * stride : 0;
      view.scrollTop = paged ? 0 : distance;
      lastTop = view.scrollTop;
      // Preserve the anchor through repeated font changes. Snapping to the
      // start of every newly laid-out page would gradually move it backwards.
      const position = 'page' in target ? visiblePosition(view, paged) : target;
      save(view, paged ? page : Math.floor(lastTop / stride), position);
    };

    const capture = () => {
      window.clearTimeout(timer);
      timer = undefined;
      if (paged || view.scrollTop === lastTop) return;
      lastTop = view.scrollTop;
      save(view, Math.max(0, Math.floor(lastTop / stride)), visiblePosition(view, false));
    };
    const scroll = () => {
      if (!paged && timer === undefined) timer = window.setTimeout(capture, 120);
    };
    const hidden = () => { if (document.hidden) capture(); };

    flush.current = capture;
    restore.current = layout;
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(view);
    view.addEventListener('scroll', scroll, { passive: true });
    view.addEventListener('load', layout, true);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', capture);
    return () => {
      window.clearTimeout(timer);
      flush.current = null;
      restore.current = null;
      observer.disconnect();
      view.removeEventListener('scroll', scroll);
      view.removeEventListener('load', layout, true);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', capture);
    };
  }, [doc.id, doc.kind, doc.totalPages, chapterIdx, progress, paged, comments, summaryOpen, settings.fontFamily,
    settings.fontSize, settings.lineHeight, settings.margins, updateProgress]);

  return { viewport, chapterIdx, paged, pageCount, navigate };
}

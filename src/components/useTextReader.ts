import { useLayoutEffect, useRef, useState } from 'react';
import { chapterStart, effectiveReadMode, legacyPosition } from '../core/readingPosition';
import { usePapyrusStore } from '../core/store';
import type { ChapterContent, PapyrusDocument, ReaderSettings, TextPosition } from '../core/types';

/**
 * Text reading engine for EPUBs and articles.
 *
 * Both formats share one position: a chapter plus a character inside a paragraph.
 * - Pages lays out only the current chapter in CSS columns and moves between pages
 *   with a transform. It never scrolls, so WebKit cannot clamp or drift the offset.
 *   A hidden copy measures the other chapters in the background, so whole-book page
 *   numbers start as an estimate and become exact.
 * - Long scroll renders every chapter in normal flow. The position is read on every
 *   scroll frame, and the reader puts that same line back whenever the size changes.
 * Switching format re-places the same character, so no pixel offsets are carried over.
 */

type Spot = { chapter: number; position: TextPosition };
/** A page number for a chapter that is not laid out yet, applied once it is. */
type Pending = { page: number | 'last' } | null;

const COLUMN_GAP = 32;
/** Characters that stand in for an image or chapter header when estimating pages. */
const IMAGE_WEIGHT = 700;
const HEADER_WEIGHT = 240;

function characterRect(block: HTMLElement, offset: number): DOMRect | undefined {
  const content = block.querySelector('[data-text]');
  let text = content?.firstChild;
  // Bilingual paragraphs have one span per language. Positions still refer
  // to a single sequence of characters within the original paragraph ID.
  if (content && text?.nodeType === Node.ELEMENT_NODE) {
    const firstLength = text.textContent?.length || 0;
    if (offset >= firstLength && text.nextSibling) {
      offset -= firstLength;
      text = text.nextSibling;
    }
    text = text.firstChild;
  }
  if (!text?.textContent) return block.getClientRects()[0];
  const range = document.createRange();
  const index = Math.max(0, Math.min(offset, text.textContent.length - 1));
  range.setStart(text, index);
  range.setEnd(text, index + 1);
  return range.getClientRects()[0] || block.getClientRects()[0];
}

/** Right edge of the last painted box inside a block (a line of text or an image). */
function contentRight(block: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(block);
  let right = -Infinity;
  for (const r of range.getClientRects()) if (r.width || r.height) right = Math.max(right, r.right);
  if (right === -Infinity) {
    const r = block.getBoundingClientRect();
    if (r.width || r.height) right = r.right;
  }
  return right;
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

function applyColumns(flow: HTMLElement, width: number, height: number) {
  flow.style.width = `${width}px`;
  flow.style.height = `${height}px`;
  flow.style.columnWidth = `${width}px`;
  flow.style.columnCount = 'auto';
  flow.style.columnGap = `${COLUMN_GAP}px`;
  flow.style.columnFill = 'auto';
}

function clearColumns(flow: HTMLElement) {
  for (const p of ['width', 'height', 'column-width', 'column-count', 'column-gap', 'column-fill', 'transform'])
    flow.style.removeProperty(p);
}

/** Number of pages a column-laid-out chapter occupies. */
function countPages(flow: HTMLElement, blocks: HTMLElement[], stride: number) {
  const left = flow.getBoundingClientRect().left;
  let right = 0;
  for (let i = blocks.length - 1; i >= Math.max(0, blocks.length - 4); i--) {
    const r = contentRight(blocks[i]);
    if (r > -Infinity) right = Math.max(right, r - left);
  }
  if (!right) return 1;
  return Math.max(1, Math.floor((right - 1) / stride) + 1);
}

function chapterWeight(chapter: ChapterContent) {
  let weight = HEADER_WEIGHT;
  for (const p of chapter.paragraphs) weight += p.imageUrl ? IMAGE_WEIGHT : p.text.length + 40;
  return weight;
}

/** Element that holds a position: the header/hero for the chapter start, else the paragraph. */
function anchorElement(root: HTMLElement, spot: Spot) {
  const section = root.querySelector<HTMLElement>(`[data-chapter="${spot.chapter}"]`);
  const { paragraph } = spot.position;
  if (paragraph === -1) {
    const hero = spot.chapter === 0 ? root.querySelector<HTMLElement>('[data-hero]') : null;
    return hero || section?.querySelector<HTMLElement>('[data-paragraph="-1"]') || section;
  }
  return section?.querySelector<HTMLElement>(`[data-paragraph="${paragraph}"]`) || section;
}

/** Paragraph blocks in reading order. The article hero counts as the start of chapter 0. */
function readingBlocks(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('[data-paragraph]')];
}

function spotOf(block: HTMLElement, offset: number, inset?: number): Spot {
  const chapter = Number(block.closest<HTMLElement>('[data-chapter]')?.dataset.chapter ?? 0);
  return { chapter, position: { paragraph: Number(block.dataset.paragraph), offset, inset } };
}

export function useTextReader(
  doc: PapyrusDocument,
  settings: ReaderSettings,
  comments: boolean
) {
  const viewport = useRef<HTMLDivElement>(null);
  const measurer = useRef<HTMLDivElement>(null);
  const update = usePapyrusStore((s) => s.updateProgress);
  const paged = effectiveReadMode(doc) === 'paged' && !comments;
  const chapters = doc.chapters;

  const [chapter, setChapter] = useState(() =>
    Math.max(0, Math.min(chapters.length - 1, doc.currentChapter))
  );
  const [geometry, setGeometry] = useState('');
  const [measureIdx, setMeasureIdx] = useState<number | null>(null);
  const [view, setView] = useState({
    page: Math.max(0, doc.currentPage),
    total: Math.max(1, doc.totalPages),
    fraction: Math.max(0, Math.min(1, doc.progressPct / 100)),
    starts: [] as number[]
  });

  const anchor = useRef<Spot>({
    chapter: doc.currentChapter,
    position: doc.position ?? legacyPosition(doc.currentPage, settings)
  });
  const pending = useRef<Pending>(null);
  /** Page counts per chapter for one geometry (size + typography). */
  const measured = useRef<{ key: string; counts: (number | undefined)[] }>({ key: '', counts: [] });
  const local = useRef({ page: 0, count: 1, stride: 1 });
  const placeRef = useRef<(page?: number) => void>(() => {});
  const flush = useRef<() => void>(() => {});
  const scrollSeek = useRef<(ratio: number) => void>(() => {});

  // Entering Pages from Long scroll: show the chapter that holds the current line.
  const wasPaged = useRef(paged);
  if (paged && !wasPaged.current && anchor.current.chapter !== chapter) setChapter(anchor.current.chapter);
  wasPaged.current = paged;

  const weights = useRef<{ for: ChapterContent[]; list: number[] }>({ for: [], list: [] });
  if (weights.current.for !== chapters) weights.current = { for: chapters, list: chapters.map(chapterWeight) };

  /** Page counts for every chapter, measured where known and estimated elsewhere. */
  function pageTable() {
    const { counts } = measured.current;
    const list = weights.current.list;
    let pages = 0,
      weight = 0;
    counts.forEach((c, i) => {
      if (c) {
        pages += c;
        weight += list[i];
      }
    });
    const perWeight = weight ? pages / weight : 1 / 1600;
    return list.map((w, i) => counts[i] ?? Math.max(1, Math.round(w * perWeight)));
  }

  function bookPosition(ch: number, page: number) {
    const table = pageTable();
    const before = table.slice(0, ch).reduce((a, b) => a + b, 0);
    const total = Math.max(1, table.reduce((a, b) => a + b, 0));
    const starts = table.map((_, i) => table.slice(0, i).reduce((a, b) => a + b, 0) + 1);
    const global = Math.min(total - 1, before + page);
    return { global, total, starts, fraction: total <= 1 ? 1 : global / (total - 1) };
  }

  function save(spot: Spot, page: number, total: number, fraction: number) {
    const progressPct = fraction >= 0.9999999 ? 100 : Math.min(99, Math.round(fraction * 100));
    const previous = usePapyrusStore.getState().documents.find((d) => d.id === doc.id);
    const { position } = spot;
    if (
      previous &&
      previous.currentChapter === spot.chapter &&
      previous.currentPage === page &&
      previous.totalPages === total &&
      previous.progressPct === progressPct &&
      previous.position?.paragraph === position.paragraph &&
      previous.position.offset === position.offset &&
      previous.position.inset === position.inset
    )
      return;
    void update(doc.id, {
      currentChapter: spot.chapter,
      currentPage: page,
      totalPages: total,
      progressPct,
      position
    });
  }

  function publishPaged(store = true) {
    const { page } = local.current;
    const book = bookPosition(chapter, page);
    setView({ page: book.global, total: book.total, fraction: book.fraction, starts: book.starts });
    if (store) save(anchor.current, book.global, book.total, book.fraction);
  }

  // ---------------------------------------------------------------- Pages
  useLayoutEffect(() => {
    const vp = viewport.current;
    if (!paged || !vp || comments) return;
    const flow = vp.firstElementChild as HTMLElement;
    let disposed = false;

    function layout() {
      if (disposed || !vp) return;
      const rect = vp.getBoundingClientRect();
      const w = Math.floor(rect.width);
      const h = Math.floor(rect.height);
      if (!w || !h) return;
      const key = [w, h, settings.fontFamily, settings.fontSize, settings.lineHeight, settings.margins].join('|');
      if (measured.current.key !== key) measured.current = { key, counts: [] };
      setGeometry(key);

      flow.style.transform = 'translate3d(0,0,0)';
      applyColumns(flow, w, h);
      const stride = w + COLUMN_GAP;
      const blocks = readingBlocks(flow);
      const count = countPages(flow, blocks, stride);
      measured.current.counts[chapter] = count;
      local.current = { page: local.current.page, count, stride };

      const want = pending.current;
      pending.current = null;
      if (want) {
        place(want.page === 'last' ? count - 1 : want.page);
      } else placeAnchor();
    }

    /** Show the page holding the saved character. The anchor itself stays untouched so a
     *  round trip through Pages returns Long scroll to the exact same line. */
    function placeAnchor() {
      const el = anchor.current.chapter === chapter ? anchorElement(flow, anchor.current) : null;
      const r = el && characterRect(el, Math.max(0, anchor.current.position.offset));
      const left = flow.getBoundingClientRect().left;
      place(r ? Math.floor((r.left - left + 1) / local.current.stride) : 0, false);
    }

    /** Show a page of the current chapter. `track` re-reads the anchor from that page. */
    function place(page: number, track = true) {
      const { count, stride } = local.current;
      const p = Math.max(0, Math.min(count - 1, page));
      local.current.page = p;
      flow.style.transform = `translate3d(${-p * stride}px,0,0)`;
      if (track) {
        if (p === 0) anchor.current = { chapter, position: chapterStart };
        else {
          const left = flow.getBoundingClientRect().left + p * stride;
          const blocks = readingBlocks(flow);
          const i = firstMatch(blocks.length, (n) => contentRight(blocks[n]) > left + 1);
          const block = blocks[Math.min(i, blocks.length - 1)];
          if (block) {
            const size = block.querySelector('[data-text]')?.textContent?.length || 0;
            const offset = firstMatch(size, (n) => (characterRect(block, n)?.left ?? 0) >= left - 1);
            anchor.current = spotOf(block, Math.min(offset, Math.max(0, size - 1)));
          }
        }
      }
      publishPaged();
    }

    placeRef.current = (page?: number) => (page === undefined ? placeAnchor() : place(page));
    flush.current = () => publishPaged();
    layout();

    const observer = new ResizeObserver(() => layout());
    observer.observe(vp);
    const onLoad = () => requestAnimationFrame(layout);
    vp.addEventListener('load', onLoad, true);
    void document.fonts?.ready.then(() => !disposed && layout());

    return () => {
      disposed = true;
      observer.disconnect();
      vp.removeEventListener('load', onLoad, true);
      placeRef.current = () => {};
      flush.current = () => {};
      clearColumns(flow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, chapters, paged, comments, chapter, settings.fontFamily, settings.fontSize, settings.lineHeight, settings.margins]);

  // Background measuring of the other chapters, one per idle slot.
  useLayoutEffect(() => {
    if (!paged || comments || !geometry) return;
    const next = () => {
      const counts = measured.current.counts;
      for (let i = 0; i < chapters.length; i++) if (!counts[i]) return i;
      return null;
    };
    if (measureIdx === null) {
      const idx = next();
      if (idx === null) return;
      const t = window.setTimeout(() => setMeasureIdx(idx), 120);
      return () => window.clearTimeout(t);
    }
    const el = measurer.current;
    const vp = viewport.current;
    if (!el || !vp) return;
    const [w, h] = geometry.split('|').map(Number);
    const key = geometry;
    applyColumns(el, w, h);
    const count = countPages(el, readingBlocks(el), w + COLUMN_GAP);
    clearColumns(el);
    if (measured.current.key === key && !measured.current.counts[measureIdx])
      measured.current.counts[measureIdx] = count;
    const idx = next();
    const finished = idx === null;
    publishPaged(finished);
    const t = window.setTimeout(() => setMeasureIdx(idx), 16);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paged, comments, geometry, measureIdx]);

  // ---------------------------------------------------------------- Long scroll
  useLayoutEffect(() => {
    const vp = viewport.current;
    if (paged || !vp || comments || doc.kind === 'pdf') return;
    const flow = vp.firstElementChild as HTMLElement;
    clearColumns(flow);
    let travel = 0,
      frame = 0,
      timer = 0,
      own = -1,
      disposed = false;

    const sectionStarts = () => {
      const top = vp.getBoundingClientRect().top - vp.scrollTop;
      return [...flow.querySelectorAll<HTMLElement>('[data-chapter]')].map((s) =>
        Math.round(Math.min(1, (s.getBoundingClientRect().top - top) / Math.max(1, travel)) * 100)
      );
    };

    /** The viewport runs under the status bar. Reading starts below it, at the scroll padding. */
    function readingBox() {
      const rect = vp!.getBoundingClientRect();
      const inset = parseFloat(getComputedStyle(vp!).scrollPaddingTop) || 0;
      return { top: rect.top + inset };
    }

    function read(): Spot {
      if (vp!.scrollTop <= 0.5) return { chapter: 0, position: chapterStart };
      const box = readingBox();
      const blocks = readingBlocks(flow);
      const i = firstMatch(blocks.length, (n) => {
        const rects = blocks[n].getClientRects();
        return !!rects.length && rects[rects.length - 1].bottom > box.top + 0.5;
      });
      const block = blocks[Math.min(i, blocks.length - 1)];
      if (!block) return { chapter: 0, position: chapterStart };
      const size = block.querySelector('[data-text]')?.textContent?.length || 0;
      const offset = firstMatch(size, (n) => (characterRect(block, n)?.bottom ?? 0) > box.top + 0.5);
      const line = characterRect(block, Math.min(offset, Math.max(0, size - 1)));
      return spotOf(block, Math.min(offset, Math.max(0, size - 1)), line ? line.top - box.top : 0);
    }

    function publish() {
      window.clearTimeout(timer);
      timer = 0;
      const fraction = travel ? Math.min(1, vp!.scrollTop / travel) : 1;
      const h = Math.max(1, vp!.clientHeight);
      const total = Math.max(1, Math.ceil(vp!.scrollHeight / h));
      const page = Math.min(total - 1, Math.floor(vp!.scrollTop / h));
      setView((v) => ({ ...v, page, total, fraction, starts: sectionStarts() }));
      save(anchor.current, page, total, fraction);
    }

    function setTop(top: number) {
      vp!.scrollLeft = 0;
      // WebKit truncates fractional offsets, so round to land on the same pixel everywhere.
      vp!.scrollTop = Math.round(Math.max(0, Math.min(travel, top)));
      own = vp!.scrollTop;
    }

    function layout() {
      if (disposed) return;
      travel = Math.max(0, vp!.scrollHeight - vp!.clientHeight);
      const spot = anchor.current;
      const el = anchorElement(flow, spot);
      if (!el || (spot.chapter === 0 && spot.position.paragraph === -1 && !spot.position.inset)) setTop(0);
      else {
        const r = characterRect(el, Math.max(0, spot.position.offset));
        const box = readingBox();
        if (r) setTop(vp!.scrollTop + r.top - box.top - (spot.position.inset ?? 0));
      }
      publish();
    }

    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (Math.abs(vp.scrollTop - own) < 1) return;
        own = -1;
        anchor.current = read();
        setView((v) => ({ ...v, fraction: travel ? Math.min(1, vp.scrollTop / travel) : 1 }));
        window.clearTimeout(timer);
        timer = window.setTimeout(publish, 160);
      });
    };
    const capture = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (Math.abs(vp.scrollTop - own) >= 1) {
        own = -1;
        anchor.current = read();
      }
      publish();
    };
    const hidden = () => document.hidden && capture();

    scrollSeek.current = (ratio) => {
      setTop(ratio * travel);
      anchor.current = read();
      publish();
    };
    placeRef.current = () => layout();
    flush.current = capture;
    layout();

    const observer = new ResizeObserver(() => layout());
    observer.observe(vp);
    observer.observe(flow);
    vp.addEventListener('scroll', onScroll, { passive: true });
    vp.addEventListener('scrollend', capture);
    window.addEventListener('pagehide', capture);
    document.addEventListener('visibilitychange', hidden);
    void document.fonts?.ready.then(() => !disposed && layout());

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      observer.disconnect();
      vp.removeEventListener('scroll', onScroll);
      vp.removeEventListener('scrollend', capture);
      window.removeEventListener('pagehide', capture);
      document.removeEventListener('visibilitychange', hidden);
      scrollSeek.current = () => {};
      placeRef.current = () => {};
      flush.current = () => {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, doc.kind, chapters, paged, comments, settings.fontFamily, settings.fontSize, settings.lineHeight, settings.margins]);

  useLayoutEffect(() => () => flush.current(), []);

  // ---------------------------------------------------------------- Navigation
  function goToChapter(ch: number, want: Pending) {
    pending.current = want;
    if (ch === chapter) {
      const p = want?.page === 'last' ? local.current.count - 1 : (want?.page ?? 0);
      pending.current = null;
      placeRef.current(p);
    } else setChapter(ch);
  }

  /** Jump to a character position, in either format. */
  function navigate(ch: number, target: TextPosition | { page: number } = chapterStart) {
    if ('page' in target) return seekGlobal(target.page);
    const c = Math.max(0, Math.min(chapters.length - 1, ch));
    anchor.current = { chapter: c, position: target };
    if (paged && c !== chapter) {
      pending.current = null;
      setChapter(c);
    } else placeRef.current();
  }

  function seekGlobal(global: number) {
    const table = pageTable();
    let c = 0,
      before = 0;
    while (c < table.length - 1 && before + table[c] <= global) before += table[c++];
    goToChapter(c, { page: Math.max(0, global - before) });
  }

  /** Next or previous page, crossing chapter boundaries. Long scroll moves by most of a screen. */
  function turn(delta: number) {
    if (!paged) {
      const vp = viewport.current;
      vp?.scrollBy({
        top: delta * vp.clientHeight * 0.88,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
      });
      return true;
    }
    const { page, count } = local.current;
    if (page + delta >= 0 && page + delta < count) {
      placeRef.current(page + delta);
      return true;
    }
    if (delta > 0 && chapter < chapters.length - 1) {
      goToChapter(chapter + 1, { page: 0 });
      return true;
    }
    if (delta < 0 && chapter > 0) {
      goToChapter(chapter - 1, { page: 'last' });
      return true;
    }
    return false;
  }

  function seekRatio(ratio: number) {
    if (!paged) return scrollSeek.current(ratio);
    const total = pageTable().reduce((a, b) => a + b, 0);
    seekGlobal(Math.round(Math.max(0, Math.min(1, ratio)) * Math.max(0, total - 1)));
  }

  return {
    viewport,
    measurer,
    /** Chapter shown in Pages; Long scroll shows them all. */
    renderChapter: paged ? chapter : null,
    /** Chapter being measured in the hidden copy, if any. */
    measureChapter: paged ? measureIdx : null,
    chapterIdx: paged ? chapter : doc.currentChapter,
    paged,
    pageCount: view.total,
    currentPage: view.page,
    starts: view.starts,
    fraction: view.fraction,
    navigate,
    turn,
    seekRatio,
    capture: () => flush.current()
  };
}

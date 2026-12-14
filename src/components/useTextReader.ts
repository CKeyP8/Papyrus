import { useLayoutEffect, useRef, useState } from 'react';
import { chapterStart, effectiveReadMode, legacyPosition } from '../core/readingPosition';
import { usePapyrusStore } from '../core/store';
import type { PapyrusDocument, ReaderSettings, TextPosition } from '../core/types';

type Destination = TextPosition | { page: number };

// CSS columns and vertical scroll share the same DOM. Only inspect the lines
// around the viewport, even for a chapter consisting of a single long paragraph.
function characterRect(block: HTMLElement, offset: number) {
  const text = block.querySelector('[data-text]')?.firstChild;
  if (!text?.textContent) return block.getClientRects()[0];
  const range = document.createRange();
  const index = Math.max(0, Math.min(offset, text.textContent.length - 1));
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

type Spot = { chapter: number; position: TextPosition };

function visibleSpot(view: HTMLElement, blocks: HTMLElement[], paged: boolean): Spot {
  if ((paged ? view.scrollLeft : view.scrollTop) <= 0.5) return { chapter: 0, position: chapterStart };
  const box = view.getBoundingClientRect();
  const visible = (r: DOMRect) => (paged ? r.left >= box.left - 1 : r.bottom > box.top + 0.5);
  const index = firstMatch(blocks.length, (i) => {
    const rects = blocks[i].getClientRects();
    return !!rects.length && visible(rects[rects.length - 1]);
  });
  const block = blocks[Math.min(index, blocks.length - 1)];
  if (!block) return { chapter: 0, position: chapterStart };
  const chapter = Number(block.closest<HTMLElement>('[data-chapter]')?.dataset.chapter ?? 0);
  const length = block.querySelector('[data-text]')?.textContent?.length || 0;
  const offset = firstMatch(length, (i) => visible(characterRect(block, i)));
  const line = characterRect(block, offset);
  return {
    chapter,
    position: {
      paragraph: Number(block.dataset.paragraph),
      offset,
      inset: paged ? undefined : line.top - box.top
    }
  };
}

export function useTextReader(
  doc: PapyrusDocument,
  settings: ReaderSettings,
  comments: boolean,
  summaryOpen: boolean
) {
  const viewport = useRef<HTMLDivElement>(null);
  const update = usePapyrusStore((s) => s.updateProgress);
  const paged = effectiveReadMode(doc) === 'paged' && !comments;
  const [fraction, setFraction] = useState(0);
  const [starts, setStarts] = useState<number[]>([]);
  const anchor = useRef<Spot>({
    chapter: doc.currentChapter,
    position: doc.position ?? legacyPosition(doc.currentPage, settings)
  });
  const flush = useRef<() => void>(() => {});
  const seek = useRef<(dest?: { page: number } | { ratio: number }) => void>(() => {});
  function navigate(chapter: number, target: Destination = chapterStart) {
    if ('page' in target) seek.current(target);
    else {
      anchor.current = { chapter, position: target };
      seek.current();
    }
  }
  useLayoutEffect(() => () => flush.current(), []);
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view || comments || doc.kind === 'pdf') return;
    const flow = view.firstElementChild as HTMLElement;
    const sections = [...flow.querySelectorAll<HTMLElement>('[data-chapter]')];
    const blocks = [...flow.querySelectorAll<HTMLElement>('[data-paragraph]')];
    let lastTop = -1,
      stride = 1,
      count = 1,
      travel = 0,
      timer = 0,
      frame = 0;
    function clear() {
      window.clearTimeout(timer);
      timer = 0;
    }
    function publish(spot: Spot, page: number, ratio: number) {
      anchor.current = spot;
      setFraction(ratio);
      const previous = usePapyrusStore.getState().documents.find((d) => d.id === doc.id);
      const progressPct = ratio >= 0.9999999 ? 100 : Math.min(99, Math.round(ratio * 100));
      const { chapter, position } = spot;
      if (
        previous?.currentChapter === chapter &&
        previous.currentPage === page &&
        previous.totalPages === count &&
        previous.progressPct === progressPct &&
        previous.position?.paragraph === position.paragraph &&
        previous.position.offset === position.offset &&
        previous.position.inset === position.inset
      )
        return;
      void update(doc.id, {
        currentChapter: chapter,
        currentPage: page,
        totalPages: count,
        progressPct,
        position
      });
    }
    function coordinate(rect: DOMRect) {
      const box = view!.getBoundingClientRect();
      return paged ? view!.scrollLeft + rect.left - box.left : view!.scrollTop + rect.top - box.top;
    }
    function distance() {
      const { chapter, position } = anchor.current;
      const section = sections[chapter] ?? flow;
      const el =
        (position.paragraph === -1 && flow.querySelector<HTMLElement>('[data-hero]')) ||
        section.querySelector<HTMLElement>('[data-paragraph="' + position.paragraph + '"]') ||
        section;
      const line = characterRect(el, Math.max(0, position.offset));
      return line ? coordinate(line) - (paged ? 0 : (position.inset ?? 0)) : 0;
    }
    // Map the start of each screen to the continuous scroll track. Read each
    // layout in one batch, before painting, never while turning a page.
    let stops: number[] = [];
    let restoredFraction = 0;
    let measuredSpot: Spot | undefined;
    function pageStops() {
      if (!view || !paged || count <= 1) return [];
      const left = view.getBoundingClientRect().left - view.scrollLeft;
      const locations: Array<{ el: HTMLElement; offset: number } | undefined> = new Array(count);
      let next = 1;
      for (const el of blocks) {
        if (next >= count) break;
        const rects = el.getClientRects();
        if (!rects.length) continue;
        const last = Math.floor((rects[rects.length - 1].left - left + 1) / stride);
        if (last < next) continue;
        const size = el.querySelector('[data-text]')?.textContent?.length || 0;
        while (next <= last && next < count) {
          const edge = left + next * stride - 1;
          const offset =
            rects[0].left >= edge ? 0 : firstMatch(size, (i) => characterRect(el, i).left >= edge);
          locations[next++] = { el, offset };
        }
      }
      const oldX = view.scrollLeft;
      view.classList.remove('is-paged');
      view.style.overflow = 'hidden';
      const height = Math.max(1, view.scrollHeight - view.clientHeight);
      const top = view.getBoundingClientRect().top - view.scrollTop;
      const at = (el: HTMLElement, offset: number) => characterRect(el, offset).top - top;
      const { chapter, position } = anchor.current;
      const el =
        (position.paragraph === -1 && flow.querySelector<HTMLElement>('[data-hero]')) ||
        sections[chapter]?.querySelector<HTMLElement>('[data-paragraph="' + position.paragraph + '"]');
      measuredSpot = anchor.current;
      restoredFraction = el
        ? Math.max(0, Math.min(1, (at(el, position.offset) - (position.inset ?? 0)) / height))
        : 0;
      const result = [0];
      for (let i = 1; i < count - 1; i++) {
        const loc = locations[i];
        const ratio = loc ? at(loc.el, loc.offset) / height : i / (count - 1);
        const epsilon = 0.04 / count;
        result.push(Math.min(1 - (count - 1 - i) * epsilon, Math.max(result[i - 1] + epsilon, ratio)));
      }
      result.push(1);
      view.classList.add('is-paged');
      view.style.removeProperty('overflow');
      view.scrollLeft = oldX;
      return result;
    }
    function closestPage(r: number) {
      const i = firstMatch(stops.length, (n) => stops[n] >= r);
      if (!i) return 0;
      if (i === stops.length) return i - 1;
      return r - stops[i - 1] < stops[i] - r ? i - 1 : i;
    }
    function move(to?: { page: number } | { ratio: number }) {
      if (!view || !view.clientWidth || !view.clientHeight) return;
      clear();
      const dest = to
        ? 'page' in to
          ? to.page * stride
          : paged
            ? closestPage(to.ratio) * stride
            : to.ratio * travel
        : distance();
      const page = Math.min(count - 1, Math.max(0, Math.floor((dest + 1) / stride)));
      if (paged) {
        view.scrollTop = 0;
        view.scrollLeft = page * stride;
      } else {
        view.scrollLeft = 0;
        view.scrollTop = Math.min(travel, Math.max(0, dest));
      }
      lastTop = view.scrollTop;
      const spot = to ? visibleSpot(view, blocks, paged) : anchor.current;
      const ratio = paged
        ? !to && spot === measuredSpot && spot.position.inset !== undefined
          ? restoredFraction
          : (stops[page] ?? 0)
        : lastTop / Math.max(1, travel);
      publish(spot, paged ? page : Math.floor(lastTop / stride), ratio);
    }
    function layout() {
      if (!view || !view.clientWidth || !view.clientHeight) return;
      const gap = parseFloat(getComputedStyle(flow).columnGap) || 0;
      stride = paged ? view.clientWidth + gap : view.clientHeight;
      count = Math.max(
        1,
        paged ? Math.round((view.scrollWidth + gap) / stride) : Math.ceil(view.scrollHeight / stride)
      );
      travel = paged ? (count - 1) * stride : Math.max(0, view.scrollHeight - view.clientHeight);
      stops = pageStops();
      const points = sections.map((el) => {
        const rect = el.getClientRects()[0];
        const start = rect ? coordinate(rect) : 0;
        return paged
          ? Math.floor((start + 1) / stride) + 1
          : Math.round(Math.min(1, start / Math.max(1, travel)) * 100);
      });
      setStarts((prev) =>
        prev.length === points.length && prev.every((x, i) => x === points[i]) ? prev : points
      );
      move();
    }
    function capture() {
      clear();
      if (!view || paged || Math.abs(view.scrollTop - lastTop) < 0.25) return;
      lastTop = Math.max(0, Math.min(travel, view.scrollTop));
      publish(visibleSpot(view, blocks, false), Math.floor(lastTop / stride), lastTop / Math.max(1, travel));
    }
    const scroll = () => {
      if (paged) return;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          setFraction(Math.min(1, Math.max(0, view.scrollTop / Math.max(1, travel))));
        });
      if (!timer) timer = window.setTimeout(capture, 90);
    };
    const hidden = () => {
      if (document.hidden) capture();
    };
    // Loading a group of illustrations can trigger many events within a frame.
    let imageFrame = 0;
    function imageLoaded() {
      if (imageFrame) return;
      imageFrame = requestAnimationFrame(() => {
        imageFrame = 0;
        capture();
        layout();
      });
    }
    const observer = new ResizeObserver(layout);
    flush.current = capture;
    seek.current = move;
    layout();
    observer.observe(view);
    if (!paged) observer.observe(flow);
    view.addEventListener('scroll', scroll, { passive: true });
    view.addEventListener('scrollend', capture);
    if (paged) view.addEventListener('load', imageLoaded, true);
    window.addEventListener('pagehide', capture);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      clear();
      cancelAnimationFrame(frame);
      flush.current = () => {};
      seek.current = () => {};
      observer.disconnect();
      view.removeEventListener('scroll', scroll);
      view.removeEventListener('scrollend', capture);
      cancelAnimationFrame(imageFrame);
      view.removeEventListener('load', imageLoaded, true);
      window.removeEventListener('pagehide', capture);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [
    doc.id,
    doc.kind,
    doc.chapters,
    paged,
    comments,
    summaryOpen,
    settings.fontFamily,
    settings.fontSize,
    settings.lineHeight,
    settings.margins,
    update
  ]);
  return {
    viewport,
    chapterIdx: doc.currentChapter,
    paged,
    pageCount: doc.totalPages,
    starts,
    fraction,
    navigate,
    capture: () => flush.current(),
    seekRatio: (ratio: number) => seek.current({ ratio })
  };
}

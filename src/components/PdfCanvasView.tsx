import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { swipeDirection } from '../core/readingPosition';
import { pdfjsLib } from '../platform/pdfParser';
import { storageAdapter } from '../platform/storage';
import { PDF_FILTERS } from '../core/themes';
import type { PdfFilterId } from '../core/types';

interface PdfCanvasViewProps {
  docId: string;
  currentPage: number; // 0-indexed
  /** Long scroll: viewport top relative to the current page's top, as a fraction of its height. */
  pageOffset: number;
  pdfFilter: PdfFilterId;
  pdfLayout: 'single' | 'scroll';
  pdfZoom: number;
  pdfCropMargins: boolean;
  chromeVisible?: boolean;
  audioOpen?: boolean;
  onTotalPagesLoaded: (total: number) => void;
  onPageTurn: (delta: number) => void;
  onVisiblePageChange?: (pageIdx: number, pageOffset: number) => void;
  onToggleChrome: () => void;
  onCycleZoom: () => void;
}

/** Share of the page trimmed from each side by Crop Margins. */
const CROP = 0.07;
const MAX_WIDTH = 768;
/** Page label under each page plus the gap to the next page, in CSS pixels. */
const LABEL = 26;
const GAP = 16;
const PAD_TOP = 80;
const PAD_BOTTOM = 128;

type Size = { w: number; h: number };
type Box = { width: number; height: number; scale: number; shiftX: number; shiftY: number };

/** Exact on-screen box for a page, known before it renders, so nothing moves while pages load. */
function pageBox(size: Size, available: number, zoom: number, crop: boolean): Box {
  const width = Math.max(40, Math.round(Math.min(available, MAX_WIDTH) * zoom));
  const visible = crop ? 1 - 2 * CROP : 1;
  const scale = width / (size.w * visible);
  return {
    width,
    height: Math.round(size.h * visible * scale),
    scale,
    shiftX: crop ? Math.round(size.w * CROP * scale) : 0,
    shiftY: crop ? Math.round(size.h * CROP * scale) : 0
  };
}

const PdfPageCanvas: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  box: Box;
  cssFilter: string;
  onDoubleTap: () => void;
}> = ({ pdf, pageNumber, box, cssFilter, onDoubleTap }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rendering, setRendering] = useState(true);
  const lastTapRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    (async () => {
      setRendering(true);
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const vp = page.getViewport({ scale: box.scale * dpr });
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;
        canvas.width = Math.round(vp.width);
        canvas.height = Math.round(vp.height);
        canvas.style.width = `${Math.round(vp.width / dpr)}px`;
        canvas.style.height = `${Math.round(vp.height / dpr)}px`;
        task = page.render({ canvasContext: ctx, viewport: vp });
        await task.promise;
        if (!cancelled) setRendering(false);
      } catch {
        if (!cancelled) setRendering(false);
      }
    })();
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // ignore cancel race
      }
    };
  }, [pdf, pageNumber, box.scale]);

  return (
    <div
      onClick={() => {
        const now = Date.now();
        if (now - lastTapRef.current < 300) onDoubleTap();
        lastTapRef.current = now;
      }}
      className="relative rounded-md shadow-lg overflow-hidden bg-white mx-auto"
      style={{ width: box.width, height: box.height, filter: cssFilter, transition: 'filter 0.25s ease' }}
    >
      <canvas
        ref={canvasRef}
        className="block absolute"
        style={{ left: -box.shiftX, top: -box.shiftY }}
      />
      {rendering && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/5 text-xs text-neutral-500">
          Rendering page {pageNumber}…
        </div>
      )}
    </div>
  );
};

/** Only holds a canvas while near the viewport, so 500+ page PDFs stay fast on iPhone. */
const LazyPdfSlot: React.FC<{
  pdf: PDFDocumentProxy;
  index: number;
  box: Box;
  top: number;
  cssFilter: string;
  mutedColor: string;
  onDoubleTap: () => void;
}> = ({ pdf, index, box, top, cssFilter, mutedColor, onDoubleTap }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return setNear(true);
    const obs = new IntersectionObserver((e) => e[0] && setNear(e[0].isIntersecting), {
      rootMargin: '1200px 0px'
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      data-pdf-page={index}
      className="absolute left-0 right-0"
      style={{ top, height: box.height + LABEL }}
    >
      {near ? (
        <PdfPageCanvas pdf={pdf} pageNumber={index + 1} box={box} cssFilter={cssFilter} onDoubleTap={onDoubleTap} />
      ) : (
        <div
          className="rounded-md bg-black/5 flex items-center justify-center text-xs mx-auto"
          style={{ width: box.width, height: box.height, color: mutedColor }}
        >
          Page {index + 1}
        </div>
      )}
      <div className="text-center text-[11px] mt-1.5" style={{ color: mutedColor }}>
        Page {index + 1} of {pdf.numPages}
      </div>
    </div>
  );
};

export const PdfCanvasView: React.FC<PdfCanvasViewProps> = ({
  docId,
  currentPage,
  pageOffset,
  pdfFilter,
  pdfLayout,
  pdfZoom,
  pdfCropMargins,
  chromeVisible = true,
  audioOpen = false,
  onTotalPagesLoaded,
  onPageTurn,
  onVisiblePageChange,
  onToggleChrome,
  onCycleZoom
}) => {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<Size[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [available, setAvailable] = useState(0);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  /** Last position this view reported, so outside jumps (slider, contents) can be told apart. */
  const reported = useRef<{ page: number; offset: number } | null>(null);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);
  const report = useRef(onVisiblePageChange);
  report.current = onVisiblePageChange;
  const pf = PDF_FILTERS[pdfFilter];
  const pad = pdfCropMargins ? 6 : 14;

  useEffect(() => {
    let mounted = true;
    let loaded: PDFDocumentProxy | null = null;
    (async () => {
      setError(null);
      setPdf(null);
      setSizes(null);
      try {
        const buffer = await storageAdapter.loadBinaryBlob(docId);
        if (!buffer) {
          if (mounted) setError('PDF binary file was not found in local storage.');
          return;
        }
        loaded = await pdfjsLib.getDocument({ data: buffer.slice(0) }).promise;
        if (!mounted) return void loaded.destroy();
        // Every page size up front: Long scroll positions are exact before anything renders.
        const list: Size[] = [];
        for (let i = 1; i <= loaded.numPages; i += 24) {
          const batch = await Promise.all(
            Array.from({ length: Math.min(24, loaded.numPages - i + 1) }, async (_, k) => {
              try {
                const vp = (await loaded!.getPage(i + k)).getViewport({ scale: 1 });
                return { w: vp.width || 612, h: vp.height || 792 };
              } catch {
                return list[0] ?? { w: 612, h: 792 };
              }
            })
          );
          list.push(...batch);
          if (!mounted) return;
        }
        setSizes(list);
        setPdf(loaded);
        onTotalPagesLoaded(loaded.numPages);
      } catch (err) {
        if (mounted) setError(err instanceof Error ? err.message : 'Failed to open PDF.');
      }
    })();
    return () => {
      mounted = false;
      loaded?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId]);

  // Width available to pages; follows rotation and window size.
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const measure = () => setAvailable(Math.max(0, el.clientWidth - 2 * pad));
    measure();
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, [pdf, pdfLayout, pad]);

  const layout = useMemo(() => {
    if (!sizes || !available) return null;
    const boxes = sizes.map((s) => pageBox(s, available, pdfZoom, pdfCropMargins));
    const tops: number[] = [];
    let y = PAD_TOP;
    for (const b of boxes) {
      tops.push(y);
      y += b.height + LABEL + GAP;
    }
    return { boxes, tops, height: y - GAP + PAD_BOTTOM };
  }, [sizes, available, pdfZoom, pdfCropMargins]);

  // Long scroll: put the saved page and offset at the top, again after any size change.
  const scroll = pdfLayout === 'scroll';
  const placed = useRef('');
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (!scroll || !el || !layout) return;
    const key = [layout.height, available].join('|');
    const outside =
      !reported.current || reported.current.page !== currentPage || Math.abs(reported.current.offset - pageOffset) > 1e-6;
    if (!outside && placed.current === key) return;
    placed.current = key;
    const page = Math.max(0, Math.min(layout.tops.length - 1, currentPage));
    const slot = layout.boxes[page].height + LABEL + GAP;
    // WebKit truncates fractional offsets, so round to land on the same pixel everywhere.
    el.scrollTop = Math.round(layout.tops[page] - PAD_TOP + pageOffset * slot);
    reported.current = { page, offset: pageOffset };
  }, [scroll, layout, currentPage, pageOffset, available]);

  // Long scroll: report the page at the middle of the screen, plus where the screen top sits.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!scroll || !el || !layout) return;
    let timer = 0;
    const capture = () => {
      window.clearTimeout(timer);
      timer = 0;
      const middle = el.scrollTop + el.clientHeight / 2;
      let lo = 0,
        hi = layout.tops.length - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (layout.tops[mid] <= middle) lo = mid;
        else hi = mid - 1;
      }
      const slot = layout.boxes[lo].height + LABEL + GAP;
      const offset = Math.round(((el.scrollTop + PAD_TOP - layout.tops[lo]) / slot) * 1e4) / 1e4;
      if (reported.current?.page === lo && reported.current.offset === offset) return;
      reported.current = { page: lo, offset };
      report.current?.(lo, offset);
    };
    const onScroll = () => {
      if (!timer) timer = window.setTimeout(capture, 140);
    };
    const onHidden = () => document.hidden && capture();
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('scrollend', capture);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', capture);
    return () => {
      if (el.isConnected) capture();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('scrollend', capture);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', capture);
    };
  }, [scroll, layout]);

  // Pages has no offset inside a page; switching back to Long scroll starts at the page top.
  useEffect(() => {
    if (!scroll) reported.current = null;
  }, [scroll]);

  if (error) {
    return (
      <div className="flex-1 flex items-center justify-center p-8 text-center">
        <div className="max-w-sm rounded-2xl p-5 text-sm" style={{ background: pf.surface, color: pf.text }}>
          {error}
        </div>
      </div>
    );
  }

  if (!pdf) {
    return (
      <div className="flex-1 flex items-center justify-center text-sm" style={{ color: pf.muted }}>
        Opening PDF document…
      </div>
    );
  }

  if (scroll) {
    return (
      <div
        key="scroll"
        ref={scrollerRef}
        data-pdf-scroll
        className="flex-1 overflow-y-auto overflow-x-auto relative"
        style={{ paddingLeft: pad, paddingRight: pad, overflowAnchor: 'none' }}
        onClick={onToggleChrome}
      >
        {layout && (
          <div className="relative" style={{ height: layout.height, minWidth: layout.boxes[0]?.width }}>
            {layout.boxes.map((box, idx) => (
              <LazyPdfSlot
                key={idx}
                pdf={pdf}
                index={idx}
                box={box}
                top={layout.tops[idx]}
                cssFilter={pf.cssFilter}
                mutedColor={pf.muted}
                onDoubleTap={onCycleZoom}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const index = Math.max(0, Math.min(pdf.numPages - 1, currentPage));
  const box = layout?.boxes[index];

  return (
    <div
      key="pages"
      className="flex-1 relative overflow-hidden flex flex-col"
      onClick={onToggleChrome}
      onTouchStart={(e) => {
        swipeRef.current =
          pdfZoom <= 1.02 && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
      }}
      onTouchEnd={(e) => {
        const start = swipeRef.current;
        swipeRef.current = null;
        if (!start || e.changedTouches.length !== 1) return;
        const dir = swipeDirection(e.changedTouches[0].clientX - start.x, e.changedTouches[0].clientY - start.y);
        if (dir) onPageTurn(dir);
      }}
    >
      <button
        type="button"
        aria-label="Previous PDF Page"
        onClick={(e) => {
          e.stopPropagation();
          onPageTurn(-1);
        }}
        className="absolute inset-y-0 left-0 w-10 z-10 bg-transparent border-0 cursor-pointer"
      />
      <button
        type="button"
        aria-label="Next PDF Page"
        onClick={(e) => {
          e.stopPropagation();
          onPageTurn(1);
        }}
        className="absolute inset-y-0 right-0 w-10 z-10 bg-transparent border-0 cursor-pointer"
      />
      <div
        ref={scrollerRef}
        data-pdf-page={index}
        className="flex-1 overflow-y-auto overflow-x-auto"
        style={{
          paddingLeft: pad,
          paddingRight: pad,
          paddingTop: chromeVisible
            ? 'calc(max(env(safe-area-inset-top), 10px) + 70px)'
            : 'calc(max(env(safe-area-inset-top), 10px) + 6px)',
          paddingBottom:
            chromeVisible || audioOpen
              ? 'calc(max(env(safe-area-inset-bottom), 12px) + 116px)'
              : 'max(env(safe-area-inset-bottom), 12px)'
        }}
      >
        {box && (
          <PdfPageCanvas key={index} pdf={pdf} pageNumber={index + 1} box={box} cssFilter={pf.cssFilter} onDoubleTap={onCycleZoom} />
        )}
      </div>
    </div>
  );
};

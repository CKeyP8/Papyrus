import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { swipeDirection } from '../core/readingPosition';
import { pdfjsLib } from '../platform/pdfParser';
import { storageAdapter } from '../platform/storage';
import { PDF_FILTERS } from '../core/themes';
import type { PdfFilterId } from '../core/types';

interface PdfCanvasViewProps {
  docId: string;
  currentPage: number; // 0-indexed
  pdfFilter: PdfFilterId;
  pdfLayout: 'single' | 'scroll';
  pdfZoom: number;
  pdfCropMargins: boolean;
  onTotalPagesLoaded: (total: number) => void;
  onPageTurn: (delta: number) => void;
  onVisiblePageChange?: (pageIdx: number) => void;
  onToggleChrome: () => void;
  onCycleZoom: () => void;
}

const PdfSinglePageCanvas: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  zoom: number;
  cropMargins: boolean;
  cssFilter: string;
  onDoubleTap: () => void;
}> = ({ pdf, pageNumber, zoom, cropMargins, cssFilter, onDoubleTap }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rendering, setRendering] = useState(true);
  const lastTapRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    async function renderPage() {
      setRendering(true);
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const containerWidth = containerRef.current?.clientWidth || Math.min(window.innerWidth - 24, 680);
        const baseVp = page.getViewport({ scale: 1 });
        const cropBoost = cropMargins ? 1.16 : 1;
        const fitScale = (containerWidth / Math.max(1, baseVp.width)) * zoom * cropBoost;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        const renderVp = page.getViewport({ scale: fitScale * dpr });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.round(renderVp.width);
        canvas.height = Math.round(renderVp.height);
        canvas.style.width = `${Math.round(renderVp.width / dpr)}px`;
        canvas.style.height = `${Math.round(renderVp.height / dpr)}px`;

        renderTask = page.render({ canvasContext: ctx, viewport: renderVp });
        await renderTask.promise;
        if (!cancelled) setRendering(false);
      } catch {
        if (!cancelled) setRendering(false);
      }
    }

    renderPage();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // ignore cancel race
      }
    };
  }, [pdf, pageNumber, zoom, cropMargins]);

  const handleTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      onDoubleTap();
    }
    lastTapRef.current = now;
  };

  return (
    <div
      ref={containerRef}
      onClick={handleTap}
      className="w-full flex justify-center overflow-x-auto no-scrollbar"
    >
      <div
        className="relative rounded-md shadow-lg overflow-hidden bg-white"
        style={{
          maxWidth: cropMargins ? '100%' : undefined,
          filter: cssFilter,
          transition: 'filter 0.25s ease'
        }}
      >
        <canvas
          ref={canvasRef}
          className="block"
          style={
            cropMargins
              ? {
                  margin: '-6% -7%'
                }
              : undefined
          }
        />
        {rendering && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/5 text-xs text-neutral-500">
            Rendering page {pageNumber}…
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Lazy-mounted page slot for unlimited PDF scroll mode.
 * Only allocates a canvas while near the viewport so 500+ page PDFs stay fast on iPhone Safari.
 */
const LazyPdfScrollSlot: React.FC<{
  pdf: PDFDocumentProxy;
  pageNumber: number;
  aspectRatio: number;
  zoom: number;
  cropMargins: boolean;
  cssFilter: string;
  mutedColor: string;
  onDoubleTap: () => void;
}> = ({ pdf, pageNumber, aspectRatio, zoom, cropMargins, cssFilter, mutedColor, onDoubleTap }) => {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [nearViewport, setNearViewport] = useState(pageNumber <= 3);

  useEffect(() => {
    const el = slotRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]) setNearViewport(entries[0].isIntersecting);
      },
      { rootMargin: '900px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <div
      ref={slotRef}
      id={`pdf-scroll-page-${pageNumber - 1}`}
      data-pdf-page={pageNumber - 1}
      className="max-w-3xl mx-auto"
    >
      {nearViewport ? (
        <PdfSinglePageCanvas
          pdf={pdf}
          pageNumber={pageNumber}
          zoom={zoom}
          cropMargins={cropMargins}
          cssFilter={cssFilter}
          onDoubleTap={onDoubleTap}
        />
      ) : (
        <div
          className="w-full rounded-md bg-black/5 flex items-center justify-center text-xs"
          style={{ aspectRatio: String(aspectRatio), color: mutedColor }}
        >
          Page {pageNumber}
        </div>
      )}
      <div className="text-center text-[11px] mt-1.5" style={{ color: mutedColor }}>
        Page {pageNumber} of {pdf.numPages}
      </div>
    </div>
  );
};

export const PdfCanvasView: React.FC<PdfCanvasViewProps> = ({
  docId,
  currentPage,
  pdfFilter,
  pdfLayout,
  pdfZoom,
  pdfCropMargins,
  onTotalPagesLoaded,
  onPageTurn,
  onVisiblePageChange,
  onToggleChrome,
  onCycleZoom
}) => {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageAspect, setPageAspect] = useState(0.75);
  const [error, setError] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastReportedPageRef = useRef(currentPage);
  const restoredScrollDocRef = useRef<string | null>(null);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);
  const pf = PDF_FILTERS[pdfFilter];

  useEffect(() => {
    let mounted = true;
    let loadedDoc: PDFDocumentProxy | null = null;
    restoredScrollDocRef.current = null;

    async function load() {
      setError(null);
      setPdf(null);
      try {
        const buffer = await storageAdapter.loadBinaryBlob(docId);
        if (!buffer) {
          if (mounted) setError('PDF binary file was not found in local storage.');
          return;
        }
        const task = pdfjsLib.getDocument({ data: buffer.slice(0) });
        loadedDoc = await task.promise;
        if (!mounted) {
          loadedDoc.destroy();
          return;
        }
        try {
          const p1 = await loadedDoc.getPage(1);
          const vp = p1.getViewport({ scale: 1 });
          if (vp.width > 0 && vp.height > 0 && mounted) {
            setPageAspect(vp.width / vp.height);
          }
        } catch {
          // keep default 0.75 aspect ratio
        }
        setPdf(loadedDoc);
        onTotalPagesLoaded(loadedDoc.numPages);
      } catch (err) {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Failed to open PDF.');
        }
      }
    }

    load();
    return () => {
      mounted = false;
      loadedDoc?.destroy();
    };
  }, [docId]);

  // Restore saved page in scroll mode (and jump when bottom scrubber moves currentPage externally)
  useEffect(() => {
    if (!pdf || pdfLayout !== 'scroll') return;
    if (
      restoredScrollDocRef.current === docId &&
      lastReportedPageRef.current === currentPage
    ) {
      return;
    }
    restoredScrollDocRef.current = docId;
    lastReportedPageRef.current = currentPage;
    const target = document.getElementById(`pdf-scroll-page-${currentPage}`);
    if (target) {
      target.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, [pdf, pdfLayout, docId, currentPage]);

  // Track visible page while scrolling so closing/exiting resumes on the exact PDF page!
  useEffect(() => {
    if (!pdf || pdfLayout !== 'scroll' || !onVisiblePageChange) return;
    const scroller = scrollContainerRef.current;
    if (!scroller) return;

    let timer: number | undefined;
    const captureVisible = () => {
      timer = undefined;
      const box = scroller.getBoundingClientRect();
      const midY = box.top + box.height * 0.35;
      const slots = scroller.querySelectorAll<HTMLElement>('[data-pdf-page]');
      let found = lastReportedPageRef.current;
      for (const el of slots) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom >= midY) {
          found = Number(el.dataset.pdfPage);
          break;
        }
      }
      if (found !== lastReportedPageRef.current) {
        lastReportedPageRef.current = found;
        onVisiblePageChange(found);
      }
    };

    const onScroll = () => {
      if (timer === undefined) timer = window.setTimeout(captureVisible, 160);
    };
    const onHidden = () => {
      if (document.hidden) captureVisible();
    };

    scroller.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', captureVisible);
    return () => {
      window.clearTimeout(timer);
      scroller.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', captureVisible);
    };
  }, [pdf, pdfLayout, onVisiblePageChange]);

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

  if (pdfLayout === 'scroll') {
    return (
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto pt-20 pb-32 space-y-4"
        style={{ paddingLeft: pdfCropMargins ? 6 : 14, paddingRight: pdfCropMargins ? 6 : 14 }}
        onClick={onToggleChrome}
      >
        {Array.from({ length: pdf.numPages }, (_, idx) => (
          <LazyPdfScrollSlot
            key={idx}
            pdf={pdf}
            pageNumber={idx + 1}
            aspectRatio={pageAspect}
            zoom={pdfZoom}
            cropMargins={pdfCropMargins}
            cssFilter={pf.cssFilter}
            mutedColor={pf.muted}
            onDoubleTap={onCycleZoom}
          />
        ))}
      </div>
    );
  }

  const safePageNum = Math.max(1, Math.min(pdf.numPages, currentPage + 1));

  return (
    <div
      className="flex-1 relative overflow-hidden flex flex-col"
      onClick={onToggleChrome}
      onTouchStart={(e) => {
        if (pdfZoom <= 1.02 && e.touches.length === 1) {
          swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        } else {
          swipeRef.current = null;
        }
      }}
      onTouchEnd={(e) => {
        const start = swipeRef.current;
        swipeRef.current = null;
        if (!start || e.changedTouches.length !== 1) return;
        const dir = swipeDirection(
          e.changedTouches[0].clientX - start.x,
          e.changedTouches[0].clientY - start.y
        );
        if (dir) onPageTurn(dir);
      }}
    >
      {/* Left / Right Invisible Page-Turn Zones */}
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
        className="flex-1 overflow-y-auto overflow-x-auto pt-20 pb-32"
        style={{ paddingLeft: pdfCropMargins ? 6 : 14, paddingRight: pdfCropMargins ? 6 : 14 }}
      >
        <div className="max-w-3xl mx-auto">
          <PdfSinglePageCanvas
            pdf={pdf}
            pageNumber={safePageNum}
            zoom={pdfZoom}
            cropMargins={pdfCropMargins}
            cssFilter={pf.cssFilter}
            onDoubleTap={onCycleZoom}
          />
        </div>
      </div>
    </div>
  );
};

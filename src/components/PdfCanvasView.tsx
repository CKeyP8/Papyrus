import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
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
        // Auto-crop zooms the page slightly (~16%) inside an overflow-hidden wrapper to trim blank margins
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

export const PdfCanvasView: React.FC<PdfCanvasViewProps> = ({
  docId,
  currentPage,
  pdfFilter,
  pdfLayout,
  pdfZoom,
  pdfCropMargins,
  onTotalPagesLoaded,
  onPageTurn,
  onToggleChrome,
  onCycleZoom
}) => {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pf = PDF_FILTERS[pdfFilter];

  useEffect(() => {
    let mounted = true;
    let loadedDoc: PDFDocumentProxy | null = null;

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
    const pagesToShow = Math.min(pdf.numPages, 40);
    return (
      <div
        className="flex-1 overflow-y-auto pt-20 pb-32 space-y-4"
        style={{ paddingLeft: pdfCropMargins ? 6 : 14, paddingRight: pdfCropMargins ? 6 : 14 }}
        onClick={onToggleChrome}
      >
        {Array.from({ length: pagesToShow }, (_, idx) => (
          <div key={idx} id={`pdf-scroll-page-${idx}`} className="max-w-3xl mx-auto">
            <PdfSinglePageCanvas
              pdf={pdf}
              pageNumber={idx + 1}
              zoom={pdfZoom}
              cropMargins={pdfCropMargins}
              cssFilter={pf.cssFilter}
              onDoubleTap={onCycleZoom}
            />
            <div className="text-center text-[11px] mt-1.5" style={{ color: pf.muted }}>
              Page {idx + 1} of {pdf.numPages}
            </div>
          </div>
        ))}
        {pdf.numPages > pagesToShow && (
          <div className="text-center text-xs py-4" style={{ color: pf.muted }}>
            Switch to Single Page mode or use the bottom scrubber to jump past page {pagesToShow}.
          </div>
        )}
      </div>
    );
  }

  const safePageNum = Math.max(1, Math.min(pdf.numPages, currentPage + 1));

  return (
    <div className="flex-1 relative overflow-hidden flex flex-col" onClick={onToggleChrome}>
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

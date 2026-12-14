import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ChapterContent, PapyrusDocument, TextParagraph } from '../core/types';

// Configure bundled local worker so PDF rendering works 100% offline in the GitHub Pages PWA!
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export { pdfjsLib };

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Parses a local .pdf file using PDF.js:
 * - Renders Page 1 as a crisp thumbnail cover image (original PDF cover!)
 * - Extracts full text per page for instant in-PDF search, AI Q&A/summaries, and Audio Read-Aloud
 * - Extracts PDF outline (bookmarks/TOC) if embedded
 * Returns both the PapyrusDocument metadata and raw ArrayBuffer to persist in IndexedDB.
 */
export async function parsePdfFile(
  file: File
): Promise<{ doc: PapyrusDocument; buffer: ArrayBuffer }> {
  const buffer = await file.arrayBuffer();
  // Clone buffer because PDF.js transfers ownership to its worker
  const pdfTask = pdfjsLib.getDocument({ data: buffer.slice(0) });
  const pdf = await pdfTask.promise;

  const docId = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const meta = await pdf.getMetadata().catch(() => null);
  const info = (meta?.info || {}) as Record<string, unknown>;

  const title =
    (typeof info.Title === 'string' && info.Title.trim()) || file.name.replace(/\.pdf$/i, '');
  const author =
    (typeof info.Author === 'string' && info.Author.trim()) || 'PDF Document';

  // Render Page 1 cover thumbnail
  let coverImage: string | undefined;
  try {
    const firstPage = await pdf.getPage(1);
    const baseVp = firstPage.getViewport({ scale: 1 });
    const targetWidth = 360;
    const scale = Math.min(1.5, targetWidth / Math.max(1, baseVp.width));
    const vp = firstPage.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      await firstPage.render({ canvasContext: ctx, viewport: vp }).promise;
      coverImage = canvas.toDataURL('image/jpeg', 0.82);
    }
  } catch {
    // Fallback to PDF platform cover if canvas render fails
  }

  // Extract PDF outline if available
  const pdfOutline: { title: string; pageIdx: number }[] = [];
  try {
    const rawOutline = await pdf.getOutline();
    if (rawOutline && rawOutline.length > 0) {
      for (const item of rawOutline.slice(0, 60)) {
        let pageIdx = 0;
        if (typeof item.dest === 'string') {
          const dest = await pdf.getDestination(item.dest).catch(() => null);
          if (dest && dest[0]) {
            pageIdx = await pdf.getPageIndex(dest[0]).catch(() => 0);
          }
        } else if (Array.isArray(item.dest) && item.dest[0]) {
          pageIdx = await pdf.getPageIndex(item.dest[0]).catch(() => 0);
        }
        pdfOutline.push({ title: item.title || `Page ${pageIdx + 1}`, pageIdx });
      }
    }
  } catch {
    // Ignore malformed outlines
  }

  // Extract text across ALL PDF pages (zero page cap; yields periodically so iOS Safari stays responsive)
  const chapters: ChapterContent[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    if (pageNum % 25 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
    let paragraphs: TextParagraph[] = [];
    try {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      const rawStrings = textContent.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (rawStrings) {
        // Chunk into readable ~350-char sentences/paragraphs for search, AI & audio
        const sentences = rawStrings.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [rawStrings];
        let buf = '';
        let pIdx = 0;
        for (const s of sentences) {
          if ((buf + ' ' + s).length > 340 && buf.trim()) {
            paragraphs.push({ id: `${docId}-p${pageNum}-${pIdx++}`, text: buf.trim() });
            buf = s.trim();
          } else {
            buf = (buf ? buf + ' ' : '') + s.trim();
          }
        }
        if (buf.trim()) {
          paragraphs.push({ id: `${docId}-p${pageNum}-${pIdx++}`, text: buf.trim() });
        }
      }
    } catch {
      // Scanned or protected page — still renderable as canvas
    }

    if (paragraphs.length === 0) {
      paragraphs = [{ id: `${docId}-p${pageNum}-empty`, text: `(Visual PDF page ${pageNum})` }];
    }

    chapters.push({
      id: `${docId}-page-${pageNum}`,
      number: `Page ${pageNum}`,
      title: pdfOutline.find((o) => o.pageIdx === pageNum - 1)?.title || `Page ${pageNum}`,
      readTime: '1 min',
      paragraphs
    });
  }

  const doc: PapyrusDocument = {
    id: docId,
    kind: 'pdf',
    platform: 'pdf',
    title,
    author,
    coverImage,
    hasOriginalCover: Boolean(coverImage),
    fileSize: formatFileSize(file.size),
    addedAt: Date.now(),
    lastOpenedAt: Date.now(),
    currentChapter: 0,
    currentPage: 0,
    totalPages: pdf.numPages,
    progressPct: Math.max(1, Math.round((1 / Math.max(1, pdf.numPages)) * 100)),
    chapters,
    pdfOutline: pdfOutline.length > 0 ? pdfOutline : undefined,
    hasBinaryBlob: true,
    chatHistory: []
  };

  return { doc, buffer };
}

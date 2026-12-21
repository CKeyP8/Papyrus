import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { Block } from './articleExport';

const width = 595, height = 842, margin = 54;
const ink = rgb(0.1, 0.14, 0.19);
const muted = rgb(0.26, 0.35, 0.45);

function wrap(text: string, measure: (s: string) => number, limit: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (measure(next) <= limit) { line = next; continue; }
    if (line) lines.push(line);
    line = '';
    if (measure(word) <= limit) { line = word; continue; }
    // Long URLs and scripts without spaces must wrap without splitting surrogate pairs.
    const chars = typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter().segment(word), c => c.segment) : Array.from(word);
    for (const char of chars) {
      if (line && measure(line + char) > limit) { lines.push(line); line = ''; }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function articlePdf(blocks: Block[], author: string, signal: AbortSignal) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(blocks[0].text);
  pdf.setAuthor(author);
  pdf.setCreator('Papyrus');
  const body = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const italic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const small = await pdf.embedFont(StandardFonts.Helvetica);
  const pageWidth = width - 2 * margin;
  let page = pdf.addPage([width, height]);
  let y = height - margin;
  function reserve(space: number) {
    if (y - space < margin) {
      page = pdf.addPage([width, height]);
      y = height - margin;
    }
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const supported = new Set(body.getCharacterSet());
  let lastYield = performance.now();
  for (const { kind, image, text } of blocks) {
    if (image) {
      const jpg = await pdf.embedJpg(image);
      const scale = Math.min(pageWidth / jpg.width, 350 / jpg.height, 1);
      const w = jpg.width * scale, h = jpg.height * scale;
      reserve(h + (text ? 36 : 16));
      page.drawImage(jpg, { x: (width - w) / 2, y: y - h, width: w, height: h });
      y -= h + (text ? 7 : 14);
    }
    const heading = kind === 'heading' || kind === 'title';
    const note = kind === 'meta' || kind === 'image' || kind === 'source';
    const font = heading ? bold : note ? small : kind === 'quote' ? italic : body;
    const size = kind === 'title' ? 25 : heading ? 18 : note ? 10 : 13;
    const step = Math.ceil(size * 1.46);
    const indent = kind === 'quote' ? 16 : 0;
    const room = pageWidth - indent * 2;
    for (const paragraph of text.split(/\r?\n+/)) {
      const clean = paragraph.replace(/[\x00-\x1f]/g, ' ').trim();
      if (!clean) continue;
      const native = Array.from(clean).every(c => supported.has(c.codePointAt(0)!));
      // Use platform shaping and fallback fonts for scripts unavailable in the standard PDF fonts.
      const css = (heading ? 'bold ' : '') + size + 'px ' + (note ? 'sans-serif' : 'serif');
      ctx.font = css;
      const lines = wrap(clean, s => native ? font.widthOfTextAtSize(s, size) : ctx.measureText(s).width, room);
      reserve(Math.min(2, lines.length) * step + (heading ? 32 : 0));
      for (const line of lines) {
        if (performance.now() - lastYield > 45) {
          await new Promise(resolve => setTimeout(resolve, 0));
          signal.throwIfAborted();
          lastYield = performance.now();
        }
        reserve(step);
        if (native) {
          page.drawText(line, { x: margin + indent, y: y - size, size, font, color: note ? muted : ink });
        } else {
          canvas.width = room * 3;
          canvas.height = step * 3;
          ctx.scale(3, 3);
          ctx.font = css;
          ctx.fillStyle = 'white';
          ctx.fillRect(0, 0, room, step);
          ctx.fillStyle = note ? '#425973' : '#192430';
          const rtl = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(clean);
          ctx.direction = rtl ? 'rtl' : 'ltr';
          ctx.textAlign = rtl ? 'right' : 'left';
          ctx.fillText(line, rtl ? room : 0, size * 1.05, room);
          const strip = await pdf.embedJpg(canvas.toDataURL('image/jpeg', 0.94));
          page.drawImage(strip, { x: margin + indent, y: y - step, width: room, height: step });
        }
        y -= step;
      }
      y -= kind === 'meta' ? 4 : 10;
    }
  }
  canvas.width = canvas.height = 0;
  pdf.getPages().forEach((p, index) => {
    p.drawLine({ start: { x: margin, y: 39 }, end: { x: width - margin, y: 39 }, thickness: 0.5, color: rgb(.8,.83,.87) });
    p.drawText('Papyrus', { x: margin, y: 23, font: small, size: 9, color: muted });
    const label = (index + 1) + ' / ' + pdf.getPageCount();
    p.drawText(label, { x: width - margin - small.widthOfTextAtSize(label, 9), y: 23, font: small, size: 9, color: muted });
  });
  return (await pdf.save()).buffer as ArrayBuffer;
}

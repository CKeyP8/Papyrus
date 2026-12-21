import type { PapyrusDocument } from '../core/types';
import { coverImageCandidates, decodeImage, fetchImageBlob } from './cover';

export type ExportFormat = 'pdf' | 'html';
export type Block = { kind: 'title' | 'meta' | 'source' | 'heading' | 'quote' | 'body' | 'image'; text: string; image?: string };

// Re-encode to an inert, size-limited JPEG. Never put remote scripts or publisher markup in a file.
async function picture(raw: string, worker: string, deadline: number) {
  const candidates = new Set(coverImageCandidates(raw, worker).map(c => c.src));
  for (const url of candidates) {
    const local = /^(data|blob):/i.test(url);
    if (!local && (!navigator.onLine || Date.now() > deadline)) continue;
    const blob = await fetchImageBlob(url, local ? 3000 : Math.min(3500, deadline - Date.now()));
    if (!blob || blob.size > 16 * 1024 * 1024) continue;
    const src = URL.createObjectURL(blob);
    const canvas = document.createElement('canvas');
    try {
      const img = await decodeImage(src, 3500);
      const scale = Math.min(1, 1440 / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.86);
      if (data.startsWith('data:image/jpeg;')) return data;
    } catch { /* Try the next available copy. */ }
    finally {
      URL.revokeObjectURL(src);
      canvas.width = canvas.height = 0;
    }
  }
}

function htmlFile(blocks: Block[]) {
  const html = document.implementation.createHTMLDocument(blocks[0].text);
  html.head.insertAdjacentHTML('afterbegin', '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">');
  const style = html.createElement('style');
  style.textContent = `
    body{max-width:38em;margin:3em auto;padding:0 6%;font:19px/1.65 Georgia,serif;color:#1d2530;background:#fff;overflow-wrap:anywhere}
    h1,h2{line-height:1.18;letter-spacing:-.025em}h1{margin-bottom:.4em}
    blockquote{border-inline-start:3px solid #42759e;padding-inline-start:1em;margin:1.5em 0;font-style:italic}
    .meta,a,figcaption{font:15px/1.5 system-ui;color:#455d76;margin:.25em 0}
    figure{break-inside:avoid;margin:2em 0}img{display:block;max-width:100%;margin:auto}figcaption{text-align:center}
    h1,h2,p,blockquote,figcaption{white-space:pre-wrap}`;
  html.head.append(style);
  const article = html.createElement('article');
  html.body.append(article);
  for (const { kind, text, image } of blocks) {
    const tag = { title: 'h1', meta: 'p', source: 'a', heading: 'h2', quote: 'blockquote', body: 'p', image: 'figure' }[kind];
    const el = html.createElement(tag);
    el.className = kind;
    el.dir = 'auto';
    if (kind === 'image') {
      if (image) {
        const img = html.createElement('img');
        img.src = image;
        img.alt = text;
        el.append(img);
      }
      if (text) {
        const caption = html.createElement('figcaption');
        caption.textContent = text;
        el.append(caption);
      }
    } else {
      if (kind === 'source') el.setAttribute('href', text);
      el.textContent = text;
    }
    article.append(el);
  }
  return '<!doctype html>\n' + html.documentElement.outerHTML;
}

export async function exportArticle(doc: PapyrusDocument, format: ExportFormat, worker: string, signal: AbortSignal) {
  const paragraphs = doc.chapters.flatMap(c => c.paragraphs);
  const blocks: Block[] = [{ kind: 'title', text: doc.title }, { kind: 'meta', text: [doc.author, doc.subtitle].filter(Boolean).join(' · ') }];
  if (doc.sourceUrl && /^https?:\/\//i.test(doc.sourceUrl)) blocks.push({ kind: 'source', text: doc.sourceUrl });
  const cover = doc.hasOriginalCover ? doc.coverImage : undefined;
  const isCover = (url: string) => url === doc.coverLead || url === cover;
  if (cover && !paragraphs.some(p => p.imageUrl && isCover(p.imageUrl))) blocks.push({ kind: 'image', text: '', image: cover });
  for (const p of paragraphs) {
    if (p.imageUrl) {
      const image = cover?.startsWith('data:') && isCover(p.imageUrl) ? cover : p.imageUrl;
      blocks.push({ kind: 'image', text: p.imageCaption || p.text, image });
    } else if (p.text) {
      blocks.push({ kind: p.isHeading ? 'heading' : p.isQuote ? 'quote' : 'body', text: p.text });
    }
  }
  const queue = blocks.filter(b => b.image);
  const deadline = Date.now() + 15000;
  let missing = 0;
  async function loadPictures() {
    while (queue.length && !signal.aborted) {
      const block = queue.shift()!;
      block.image = await picture(block.image!, worker, deadline);
      if (!block.image) missing++;
    }
  }
  await Promise.all(Array.from({ length: Math.min(queue.length, 3) }, loadPictures));
  signal.throwIfAborted();
  const title = Array.from(doc.title.replace(/[\x00-\x1f\\/:*?"<>|\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, 55).join('').replace(/[. ]+$/, '') || 'Article';
  const suffix = doc.translationMode === 'bilingual' ? ' - Bilingual' : doc.translationMode === 'translated' ? ' - English' : '';
  const data = format === 'html' ? htmlFile(blocks) : await (await import('./articlePdf')).articlePdf(blocks, doc.author, signal);
  const file = new File([data], title + suffix + '.' + format, { type: format === 'html' ? 'text/html' : 'application/pdf' });
  return { file, missing };
}

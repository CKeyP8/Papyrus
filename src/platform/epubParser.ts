import JSZip from 'jszip';
import type { ChapterContent, PapyrusDocument, TextParagraph } from '../core/types';

function unescapePath(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
function resolvePath(baseDir: string, relativePath: string): string {
  const cleanRel = unescapePath(relativePath.split('#')[0].split('?')[0]);
  if (cleanRel.startsWith('/')) baseDir = '';
  const stack = baseDir.split('/').filter(Boolean);
  for (const part of cleanRel.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

function getDirName(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx >= 0 ? filePath.slice(0, idx) : '';
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function estimateReadTime(paragraphs: TextParagraph[]): string {
  const words = paragraphs.reduce((acc, p) => acc + p.text.split(/\s+/).filter(Boolean).length, 0);
  const mins = Math.max(1, Math.round(words / 220));
  return `${mins} min`;
}

function mimeFromExt(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

async function zipImageToDataUrl(zip: JSZip, path: string): Promise<string | undefined> {
  const file = zip.file(path) || zip.file(unescapePath(path));
  if (!file) return undefined;
  const base64 = await file.async('base64');
  return `data:${mimeFromExt(path)};base64,${base64}`;
}

/**
 * Parses a local .epub file completely client-side (100% offline) using JSZip + DOMParser.
 * Extracts metadata, original cover image, chapter hierarchy, inline images, and clean paragraph blocks
 * for Papyrus's themes, highlights, search, AI Q&A, and Audio Read-Aloud.
 */
export async function parseEpubFile(file: File): Promise<PapyrusDocument> {
  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);
  const domParser = new DOMParser();

  // 1. Locate OPF package via META-INF/container.xml
  const containerXml = await zip.file('META-INF/container.xml')?.async('string');
  if (!containerXml) {
    throw new Error('Invalid EPUB file: missing META-INF/container.xml');
  }
  const containerDoc = domParser.parseFromString(containerXml, 'application/xml');
  const rootfileEl = containerDoc.querySelector('rootfile');
  const opfPath = rootfileEl?.getAttribute('full-path');
  if (!opfPath) {
    throw new Error('Invalid EPUB file: missing OPF rootfile path');
  }

  const opfDir = getDirName(opfPath);
  const opfXml = await zip.file(opfPath)?.async('string');
  if (!opfXml) {
    throw new Error('Invalid EPUB file: could not read OPF manifest');
  }
  const opfDoc = domParser.parseFromString(opfXml, 'application/xml');

  // 2. Metadata
  const rawTitle =
    opfDoc.querySelector('metadata title, dc\\:title')?.textContent?.trim() ||
    file.name.replace(/\.epub$/i, '');
  const rawAuthor =
    opfDoc.querySelector('metadata creator, dc\\:creator')?.textContent?.trim() || 'Unknown Author';

  // 3. Manifest map
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  opfDoc.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (id && href) {
      manifest.set(id, {
        href,
        mediaType: item.getAttribute('media-type') || '',
        properties: item.getAttribute('properties') || ''
      });
    }
  });

  // 4. Cover extraction (EPUB3 properties="cover-image" OR EPUB2 <meta name="cover">)
  let coverImage: string | undefined;
  let coverHref: string | undefined;
  for (const [, entry] of manifest) {
    if (entry.properties.includes('cover-image')) {
      coverHref = entry.href;
      break;
    }
  }
  if (!coverHref) {
    const coverMeta = opfDoc.querySelector('metadata meta[name="cover"]');
    const coverId = coverMeta?.getAttribute('content');
    if (coverId && manifest.has(coverId)) {
      coverHref = manifest.get(coverId)?.href;
    }
  }
  if (!coverHref) {
    // Fallback: look for an image manifest item whose href or id contains "cover"
    for (const [id, entry] of manifest) {
      if (
        entry.mediaType.startsWith('image/') &&
        (id.toLowerCase().includes('cover') || entry.href.toLowerCase().includes('cover'))
      ) {
        coverHref = entry.href;
        break;
      }
    }
  }
  if (coverHref) {
    coverImage = await zipImageToDataUrl(zip, resolvePath(opfDir, coverHref));
  }

  // Keep destinations, not just filenames. One XHTML can contain several
  // chapters, and publishers also split one chapter over many spine items.
  type Entry = { path: string; fragment: string; title: string; depth: number };
  const toc: Entry[] = [];
  function register(dir: string, href: string | null, title?: string | null, depth = 0) {
    if (!href || !title?.trim() || /^(?:\w+:|\/\/)/.test(href)) return;
    const path = resolvePath(dir, href);
    const fragment = unescapePath(href.split('#')[1] || '');
    if (!toc.some((t) => t.path === path && t.fragment === fragment)) {
      toc.push({ path, fragment, title: title.replace(/\s+/g, ' ').trim(), depth });
    }
  }

  const items = [...manifest.values()];
  const navItem = items.find((m) => m.properties.split(/\s+/).includes('nav'));
  if (navItem) {
    const path = resolvePath(opfDir, navItem.href);
    const xml = await zip.file(path)?.async('string');
    if (xml) {
      const navDoc = domParser.parseFromString(xml, 'text/html');
      const navs = [...navDoc.querySelectorAll('nav')];
      const nav =
        navs.find(
          (n) =>
            n.getAttribute('epub:type')?.split(/\s+/).includes('toc') || n.getAttribute('role') === 'doc-toc'
        ) ?? navs.find((n) => !n.hasAttribute('epub:type') && !n.getAttribute('role'));
      for (const a of nav?.querySelectorAll('a[href]') ?? []) {
        let depth = 0;
        for (let el = a.parentElement; el && el !== nav; el = el.parentElement)
          if (el.localName === 'li') depth++;
        register(getDirName(path), a.getAttribute('href'), a.textContent, Math.max(0, depth - 1));
      }
    }
  }
  if (!toc.length) {
    const ncx =
      manifest.get(opfDoc.querySelector('spine')?.getAttribute('toc') ?? '') ??
      items.find((m) => m.mediaType.includes('dtbncx'));
    if (ncx) {
      const path = resolvePath(opfDir, ncx.href);
      const xml = await zip.file(path)?.async('string');
      if (xml) {
        const tree = domParser.parseFromString(xml, 'application/xml');
        for (const item of tree.getElementsByTagNameNS('*', 'navPoint')) {
          const kids = [...item.children];
          const href = kids.find((n) => n.localName === 'content')?.getAttribute('src') ?? null;
          let depth = 0;
          for (let el = item.parentElement; el; el = el.parentElement)
            if (el.localName === 'navPoint') depth++;
          register(getDirName(path), href, kids.find((n) => n.localName === 'navLabel')?.textContent, depth);
        }
      }
    }
  }
  const spineRefs = [...opfDoc.querySelectorAll('spine > itemref')]
    .filter((ref) => ref.getAttribute('linear') !== 'no')
    .map((ref) => ref.getAttribute('idref') ?? '');
  const starts = new Map<number, Entry>();
  const fileStarts = new Map<number, string>();
  const headingStarts = new Map<number, string>();
  const all: TextParagraph[] = [];
  const docId = 'epub-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
  const chapters: ChapterContent[] = [];

  for (const id of spineRefs) {
    const entry = manifest.get(id);
    if (!entry || entry === navItem) continue;
    const path = resolvePath(opfDir, entry.href);
    const xhtml = await zip.file(path)?.async('string');
    if (!xhtml) continue;
    const html = domParser.parseFromString(xhtml, 'text/html');
    const body = html.body;
    if (!body) continue;
    body.querySelectorAll('script,style,nav,noscript').forEach((n) => n.remove());
    const start = all.length;
    const elements: Element[] = [];
    const add = (el: Element, p: Omit<TextParagraph, 'id'>) => {
      elements.push(el);
      all.push({ id: docId + '-p' + all.length, ...p });
    };
    const blocks = 'h1,h2,h3,h4,h5,h6,p,blockquote,li,pre,img,image,figcaption,dd,dt,td,th';
    for (const el of body.querySelectorAll(blocks + ',div,section,article')) {
      const tag = el.localName;
      if (tag === 'img' || tag === 'image') {
        const src = el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('xlink:href');
        if (!src) continue;
        const imgPath = resolvePath(getDirName(path), src);
        const url = await zipImageToDataUrl(zip, imgPath);
        if (!url) continue;
        if (!coverImage && (all.length === 0 || /cover/i.test(path))) coverImage = url;
        // A separate cover plate stays on the shelf and out of the chapter list.
        if (url === coverImage && !body.textContent?.trim()) continue;
        const alt = el.getAttribute('alt')?.trim();
        add(el, { text: alt || '', imageUrl: url, imageCaption: alt });
        continue;
      }
      if (
        ['div', 'section', 'article', 'blockquote', 'li', 'td', 'th'].includes(tag) &&
        el.querySelector(blocks + ',div,section,article')
      )
        continue;
      const text = el.textContent?.replace(/\s+/g, ' ').trim();
      if (!text) continue;
      if (tag === 'h1') headingStarts.set(all.length, text);
      add(el, { text, isHeading: /^h\d$/.test(tag), isQuote: !!el.closest('blockquote') });
    }
    if (!elements.length && body.textContent?.trim()) add(body, { text: body.textContent.trim() });
    if (!elements.length) continue;
    fileStarts.set(start, all.slice(start).find((p) => p.isHeading)?.text || html.title || '');
    for (const target of toc.filter((t) => t.path === path)) {
      const anchor = target.fragment
        ? (html.getElementById(target.fragment) ?? html.getElementsByName(target.fragment)[0])
        : body;
      if (!anchor) continue;
      const i = elements.findIndex(
        (el) =>
          el === anchor ||
          el.contains(anchor) ||
          (anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      );
      if (i < 0) continue;
      const key = start + i;
      const existing = starts.get(key);
      if (!existing || existing.depth > target.depth) starts.set(key, target);
    }
  }
  if (!starts.size) {
    const fallbacks = new Map(fileStarts);
    for (const [i, text] of headingStarts) fallbacks.set(i, text);
    for (const [i, title] of fallbacks) starts.set(i, { title, depth: 0, path: '', fragment: '' });
  }
  if (all.length && !starts.has(0))
    starts.set(0, { title: fileStarts.get(0) || 'Front matter', path: '', fragment: '', depth: 0 });
  const order = [...starts.keys()].sort((a, b) => a - b);
  for (const [idx, start] of order.entries()) {
    const target = starts.get(start)!;
    const paragraphs = all.slice(start, order[idx + 1]);
    const title = target.title || 'Section ' + (idx + 1);
    if (paragraphs[0]?.isHeading && paragraphs[0].text.toLowerCase() === title.toLowerCase())
      paragraphs.shift();
    chapters.push({
      id: docId + '-ch-' + idx,
      title,
      paragraphs,
      depth: target.depth,
      number: target.path ? 'Section ' + (idx + 1) : 'Part ' + (idx + 1),
      readTime: estimateReadTime(paragraphs)
    });
  }

  if (chapters.length === 0) {
    throw new Error('Could not extract readable text from this EPUB file.');
  }

  return {
    id: docId,
    kind: 'epub',
    platform: 'epub',
    title: rawTitle,
    author: rawAuthor,
    coverImage,
    hasOriginalCover: Boolean(coverImage),
    fileSize: formatFileSize(file.size),
    addedAt: Date.now(),
    lastOpenedAt: Date.now(),
    currentChapter: 0,
    currentPage: 0,
    totalPages: chapters.length,
    progressPct: 0,
    chapters,
    chatHistory: []
  };
}

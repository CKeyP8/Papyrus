import JSZip from 'jszip';
import type { ChapterContent, PapyrusDocument, TextParagraph } from '../core/types';

function resolvePath(baseDir: string, relativePath: string): string {
  const cleanRel = decodeURIComponent(relativePath.split('#')[0].split('?')[0]);
  if (!baseDir) return cleanRel.replace(/^\/+/, '');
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
  const file = zip.file(path) || zip.file(decodeURIComponent(path));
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

  // 5. Optional NCX / NAV titles map
  const tocTitles = new Map<string, string>();
  for (const [, entry] of manifest) {
    if (entry.properties.includes('nav')) {
      const navPath = resolvePath(opfDir, entry.href);
      const navDir = getDirName(navPath);
      const navStr = await zip.file(navPath)?.async('string');
      if (navStr) {
        const navDoc = domParser.parseFromString(navStr, 'text/html');
        navDoc.querySelectorAll('nav a[href]').forEach((a) => {
          const href = a.getAttribute('href');
          const label = a.textContent?.trim();
          if (href && label) {
            tocTitles.set(resolvePath(navDir, href), label);
          }
        });
      }
      break;
    }
  }
  if (tocTitles.size === 0) {
    const ncxItem = Array.from(manifest.values()).find((m) => m.mediaType.includes('dtbncx'));
    if (ncxItem) {
      const ncxPath = resolvePath(opfDir, ncxItem.href);
      const ncxDir = getDirName(ncxPath);
      const ncxStr = await zip.file(ncxPath)?.async('string');
      if (ncxStr) {
        const ncxDoc = domParser.parseFromString(ncxStr, 'application/xml');
        ncxDoc.querySelectorAll('navPoint').forEach((np) => {
          const src = np.querySelector('content')?.getAttribute('src');
          const label = np.querySelector('navLabel > text')?.textContent?.trim();
          if (src && label) {
            tocTitles.set(resolvePath(ncxDir, src), label);
          }
        });
      }
    }
  }

  // 6. Spine chapters
  const spineRefs = Array.from(opfDoc.querySelectorAll('spine > itemref'))
    .map((el) => el.getAttribute('idref'))
    .filter((id): id is string => Boolean(id));

  const docId = `epub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const chapters: ChapterContent[] = [];

  for (let i = 0; i < spineRefs.length; i++) {
    const entry = manifest.get(spineRefs[i]);
    if (!entry) continue;
    const chapterPath = resolvePath(opfDir, entry.href);
    const chapterDir = getDirName(chapterPath);
    const xhtml = await zip.file(chapterPath)?.async('string');
    if (!xhtml) continue;

    const doc = domParser.parseFromString(xhtml, 'text/html');
    const body = doc.body;
    if (!body) continue;

    // Remove script/style/nav junk
    body.querySelectorAll('script, style, nav').forEach((n) => n.remove());

    const paragraphs: TextParagraph[] = [];
    const blocks = body.querySelectorAll('h1, h2, h3, h4, p, blockquote, li, pre, img');
    let pCounter = 0;

    for (const el of Array.from(blocks)) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'img') {
        const src = el.getAttribute('src');
        if (src && paragraphs.length < 400) {
          const dataUrl = await zipImageToDataUrl(zip, resolvePath(chapterDir, src));
          if (dataUrl) {
            paragraphs.push({
              id: `${docId}-c${i}-img${pCounter++}`,
              text: el.getAttribute('alt')?.trim() || '',
              imageUrl: dataUrl,
              imageCaption: el.getAttribute('alt')?.trim() || undefined
            });
          }
        }
        continue;
      }

      // Skip paragraphs nested inside blockquote/li we already captured
      if (tag === 'p' && el.closest('blockquote, li')) continue;

      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 2) continue;

      paragraphs.push({
        id: `${docId}-c${i}-p${pCounter++}`,
        text,
        isHeading: tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4',
        isQuote: tag === 'blockquote'
      });
    }

    // Fallback if book uses plain divs instead of <p>
    if (paragraphs.length === 0) {
      const rawText = (body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
      if (rawText.length > 10) {
        rawText
          .split(/\n{2,}/)
          .map((t) => t.replace(/\s+/g, ' ').trim())
          .filter((t) => t.length > 2)
          .forEach((t) => {
            paragraphs.push({ id: `${docId}-c${i}-p${pCounter++}`, text: t });
          });
      }
    }

    if (paragraphs.length === 0) continue;

    const firstHeading = paragraphs.find((p) => p.isHeading)?.text;
    const chTitle = tocTitles.get(chapterPath) || firstHeading || `Section ${chapters.length + 1}`;

    chapters.push({
      id: `${docId}-ch-${chapters.length}`,
      number: `Chapter ${chapters.length + 1}`,
      title: chTitle.slice(0, 96),
      readTime: estimateReadTime(paragraphs),
      paragraphs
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
    progressPct: 1,
    chapters,
    chatHistory: []
  };
}

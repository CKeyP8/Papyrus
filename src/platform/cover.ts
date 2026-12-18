import type { PapyrusDocument } from '../core/types';

export interface CoverCandidate {
  src: string;
  referrerPolicy: 'no-referrer' | 'strict-origin-when-cross-origin';
}

const NON_IMAGE_EXT = /\.(?:mp4|webm|mov|m4v|m3u8|ico)(?:$|[?#])/i;

/** Clean a stored or freshly extracted cover URL (upgrade http -> https, decode &amp;, reject videos/.ico). */
export function sanitizeCoverUrl(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  let cleaned = raw.trim().replace(/&amp;/g, '&');
  if (!cleaned) return undefined;
  if (/^data:image\//i.test(cleaned) || /^blob:/i.test(cleaned)) return cleaned;
  if (cleaned.startsWith('//')) cleaned = `https:${cleaned}`;
  if (/^http:\/\//i.test(cleaned)) cleaned = cleaned.replace(/^http:\/\//i, 'https://');
  if (!/^https:\/\//i.test(cleaned)) return undefined;
  if (NON_IMAGE_EXT.test(cleaned)) return undefined;
  return cleaned;
}

export function workerImageProxyUrl(src: string, workerUrl?: string): string | null {
  const base = workerUrl?.trim().replace(/\/+$/, '');
  if (!base || !/^https?:\/\//i.test(src)) return null;
  return `${base}/?img=${encodeURIComponent(src)}`;
}

/** Ordered loading attempts: direct without referrer, direct with default referrer, then optional worker proxy. */
export function coverImageCandidates(raw?: string, workerUrl?: string): CoverCandidate[] {
  const src = sanitizeCoverUrl(raw);
  if (!src) return [];
  if (!/^https:\/\//i.test(src)) {
    return [{ src, referrerPolicy: 'no-referrer' }];
  }
  const out: CoverCandidate[] = [
    { src, referrerPolicy: 'no-referrer' },
    { src, referrerPolicy: 'strict-origin-when-cross-origin' }
  ];
  const proxied = workerImageProxyUrl(src, workerUrl);
  if (proxied) out.push({ src: proxied, referrerPolicy: 'no-referrer' });
  return out;
}

async function fetchImageBlob(url: string, timeoutMs: number): Promise<Blob | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      mode: 'cors',
      referrerPolicy: 'no-referrer',
      signal: controller.signal
    });
    if (!res.ok) return null;
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (type && !type.startsWith('image/')) return null;
    const blob = await res.blob();
    if (!blob.size || (blob.type && !blob.type.startsWith('image/'))) return null;
    return blob;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function decodeImage(url: string, timeoutMs: number): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      fn();
    };
    const timer = window.setTimeout(() => finish(() => reject(new Error('Image decode timed out'))), timeoutMs);
    img.onload = () => finish(() => resolve(img));
    img.onerror = () => finish(() => reject(new Error('Image failed to load')));
    img.src = url;
    if (typeof img.decode === 'function') {
      img.decode().then(
        () => finish(() => resolve(img)),
        () => {
          // Some browsers reject decode() for SVGs even when onload succeeds; let onload/onerror decide.
        }
      );
    }
  });
}

function encodeCanvas(canvas: HTMLCanvasElement): string | null {
  const webp = canvas.toDataURL('image/webp', 0.88);
  if (webp.startsWith('data:image/webp')) return webp;
  // Browsers without WebP encoding silently return huge PNGs; fall back to JPEG over a solid backdrop.
  const flat = document.createElement('canvas');
  flat.width = canvas.width;
  flat.height = canvas.height;
  const fctx = flat.getContext('2d');
  if (!fctx) return webp.startsWith('data:image/') ? webp : null;
  fctx.fillStyle = '#18202c';
  fctx.fillRect(0, 0, flat.width, flat.height);
  fctx.drawImage(canvas, 0, 0);
  const jpeg = flat.toDataURL('image/jpeg', 0.88);
  return jpeg.startsWith('data:image/') ? jpeg : null;
}

// Decode once when saving. A single static frame and a matching background
// are reused by the library and reader, even offline.
export async function prepareCover(doc: PapyrusDocument, workerUrl?: string) {
  if (doc.kind !== 'article') {
    if (doc.hasOriginalCover && doc.coverImage) await prepareImage(doc, doc.coverImage, workerUrl, 8000);
    return;
  }
  const choices = [
    doc.coverImage,
    ...(doc.coverCandidates || []),
    ...doc.chapters.flatMap((ch) => ch.paragraphs.map((p) => p.imageUrl))
  ];
  delete doc.coverCandidates;
  doc.hasOriginalCover = false;
  doc.coverImage = undefined;
  const urls = choices.map(sanitizeCoverUrl).filter((url): url is string => !!url);
  const deadline = Date.now() + 14000;
  for (const src of [...new Set(urls)].slice(0, 6)) {
    const timeout = Math.min(3500, deadline - Date.now());
    if (timeout <= 0) break;
    if (await prepareImage(doc, src, workerUrl, timeout)) {
      doc.hasOriginalCover = true;
      return;
    }
  }
}

async function prepareImage(doc: PapyrusDocument, src: string, workerUrl: string | undefined, timeout: number) {
  const isRemote = /^https:\/\//i.test(src);
  let objectUrl: string | null = null;
  try {
    let decodeTarget = src;
    if (isRemote) {
      // Fetch as a CORS blob instead of setting img.crossOrigin on the raw URL,
      // which can collide with Safari's no-cors image cache when a host declines CORS.
      let blob = await fetchImageBlob(src, timeout);
      if (!blob) {
        const proxied = workerImageProxyUrl(src, workerUrl);
        if (proxied) blob = await fetchImageBlob(proxied, timeout);
      }
      if (blob) {
        objectUrl = URL.createObjectURL(blob);
        decodeTarget = objectUrl;
      }
    }
    // A URL is only a candidate until the browser actually decodes its pixels.
    const img = await decodeImage(decodeTarget, timeout);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h || (isRemote && (w < 120 || h < 80))) return false;
    if (isRemote && !objectUrl) {
      // Some hosts allow <img> display but prohibit copying to an offline canvas.
      doc.coverImage = src;
      return true;
    }

    const scale = Math.min(1, 960 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const frame = encodeCanvas(canvas);
    if (!frame) return;

    canvas.width = 1;
    canvas.height = 2;
    ctx.drawImage(img, 0, 0, 1, 2);
    const colors = ctx.getImageData(0, 0, 1, 2).data;
    const tone = (index: number, dimming: number) => {
      const rgb = Array.from(colors.slice(index, index + 3)).map((n) => Math.round(n * dimming));
      return `rgb(${rgb.join(',')})`;
    };
    doc.coverTone = `linear-gradient(180deg,${tone(0, 0.86)},${tone(4, 0.46)})`;
    if (doc.kind === 'article') {
      const tint = [0, 1, 2].map((i) => Math.round(190 + (colors[i] + colors[i + 4]) * 0.125));
      doc.jacketColor = 'rgb(' + tint.join(',') + ')';
    }
    doc.coverImage = frame;
    return true;
  } catch {
    return false;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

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

function decodeImage(
  url: string,
  timeoutMs: number,
  referrerPolicy: CoverCandidate['referrerPolicy'] = 'no-referrer'
): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.referrerPolicy = referrerPolicy;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      fn();
    };
    const timer = window.setTimeout(() => {
      finish(() => {
        img.removeAttribute('src');
        reject(new Error('Image decode timed out'));
      });
    }, timeoutMs);
    // In WebKit, load can fire while a pending decode() still owns the pixels.
    // Racing the two produces a correctly sized but fully transparent canvas.
    img.onload = async () => {
      try {
        await img.decode();
      } catch {
        // Some SVGs fire load but reject decode(). Check their pixels below.
      }
      finish(() => resolve(img));
    };
    img.onerror = () => finish(() => reject(new Error('Image failed to load')));
    img.src = url;
  });
}

/** Only sample local images. A cross-origin display-only image taints the canvas. */
export function isEmptyFrame(img: HTMLImageElement, savedTone?: string): boolean {
  // A non-black tone means the previous importer already read visible pixels.
  if (savedTone && savedTone !== 'linear-gradient(180deg,rgb(0,0,0),rgb(0,0,0))') return false;
  const sample = document.createElement('canvas');
  sample.width = sample.height = 16;
  const ctx = sample.getContext('2d');
  if (!ctx) return false;
  let pixels: Uint8ClampedArray;
  try {
    ctx.drawImage(img, 0, 0, 16, 16);
    pixels = ctx.getImageData(0, 0, 16, 16).data;
  } catch {
    // If pixel reads are unavailable, keep a successfully decoded image.
    return false;
  }
  // The old JPEG fallback flattened transparent frames onto #18202c, but
  // sampled the tone from the transparent source. Opaque black art is valid.
  const checkMatte = savedTone && img.src.startsWith('data:image/jpeg');
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    if (
      !checkMatte ||
      Math.abs(pixels[i] - 24) > 3 ||
      Math.abs(pixels[i + 1] - 32) > 3 ||
      Math.abs(pixels[i + 2] - 44) > 3
    ) return false;
  }
  return true;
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

/** Retain a short list of alternatives until a local copy is safe to use offline. */
export async function prepareCover(doc: PapyrusDocument, workerUrl?: string) {
  if (doc.kind !== 'article') {
    if (doc.hasOriginalCover && doc.coverImage) {
      await prepareImage(doc, doc.coverImage, workerUrl, Date.now() + 8000);
    }
    return;
  }

  const choices = [
    doc.coverImage,
    ...(doc.coverCandidates || []),
    ...doc.chapters.flatMap((ch) => ch.paragraphs.map((p) => p.imageUrl))
  ];
  const urls = choices.map(sanitizeCoverUrl).filter((url): url is string => !!url);
  doc.coverCandidates = [...new Set(urls)].slice(0, 12);
  doc.hasOriginalCover = false;
  delete doc.coverImage;
  doc.coverTone = undefined;
  const deadline = Date.now() + 14000;
  for (const [index, src] of doc.coverCandidates.entries()) {
    if (Date.now() >= deadline) break;
    const last = index === doc.coverCandidates.length - 1;
    // A slow host must leave time for the next candidate.
    const until = last ? deadline : Math.min(deadline, Date.now() + 7000);
    if (await prepareImage(doc, src, workerUrl, until)) {
      doc.hasOriginalCover = true;
      return;
    }
  }
}

async function prepareImage(doc: PapyrusDocument, src: string, workerUrl: string | undefined, deadline: number) {
  const remote = /^https?:\/\//i.test(src);
  const remaining = () => Math.min(8000, deadline - Date.now());
  let fetchedDirectly = false;
  // Decode every response, including the proxy's. A successful HTTP response can
  // still contain an error page, a tracking pixel, or a corrupt image.
  for (const url of [src, workerImageProxyUrl(src, workerUrl)]) {
    if (!url || remaining() <= 0) continue;
    let objectUrl: string | undefined;
    try {
      if (remote) {
        const blob = await fetchImageBlob(url, remaining());
        if (!blob || remaining() <= 0) continue;
        if (url === src) fetchedDirectly = true;
        objectUrl = URL.createObjectURL(blob);
      }
      const img = await decodeImage(objectUrl || url, remaining());
      if (!usableImage(img, remote) || isEmptyFrame(img)) continue;
      // Keep the verified source if canvas encoding fails (e.g. low memory on iOS).
      doc.coverImage = src;
      try {
        storeFrame(doc, img);
      } catch {
        // Decoding succeeded. The original can still be displayed.
      }
      if (doc.coverImage.startsWith('data:')) delete doc.coverCandidates;
      return true;
    } catch {
      // Try the proxy or the next source.
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }
  if (!remote || fetchedDirectly) return false;
  // Some publishers permit <img> display but not CORS/canvas copies.
  for (const candidate of coverImageCandidates(src)) {
    if (remaining() <= 0) break;
    try {
      const img = await decodeImage(src, remaining(), candidate.referrerPolicy);
      if (!usableImage(img, true)) continue;
      doc.coverImage = src;
      return true;
    } catch {
      // Try the next referrer policy or image.
    }
  }
  return false;
}

function usableImage(img: HTMLImageElement, remote: boolean) {
  return img.naturalWidth >= (remote ? 120 : 1) && img.naturalHeight >= (remote ? 80 : 1);
}

function storeFrame(doc: PapyrusDocument, img: HTMLImageElement) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  // Keep enough vertical detail for high-density portrait crops of wide artwork.
  const limit = doc.kind === 'article' && w > h ? 1600 : 960;
  const scale = Math.min(1, limit / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const frame = encodeCanvas(canvas);
  if (!frame) return;
  doc.coverImage = frame;

  canvas.width = 1;
  canvas.height = 2;
  ctx.drawImage(img, 0, 0, 1, 2);
  const colors = ctx.getImageData(0, 0, 1, 2).data;
  const tone = (index: number, dimming: number) => {
    const rgb = Array.from(colors.slice(index, index + 3)).map((n) => Math.round(n * dimming));
    return `rgb(${rgb.join(',')})`;
  };
  doc.coverTone = `linear-gradient(180deg,${tone(0, 0.86)},${tone(4, 0.46)})`;
}

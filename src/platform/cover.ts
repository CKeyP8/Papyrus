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

/**
 * Public image resizer (images.weserv.nl) that answers with CORS headers. It lets the
 * app keep an offline copy of covers from hosts that refuse CORS, even without a worker.
 */
export function publicImageProxyUrl(src: string): string | null {
  if (!/^https?:\/\//i.test(src)) return null;
  return `https://wsrv.nl/?url=${encodeURIComponent(src)}&w=1400&h=1400&fit=inside&we`;
}

/** Ordered loading attempts: direct without referrer, direct with default referrer, the worker proxy, then the public resizer. */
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
  // An online-only cover can still be hotlink-blocked. The public resizer fetches
  // it on the app's behalf, so the cover shows instead of falling back to a pattern.
  const shared = publicImageProxyUrl(src);
  if (shared) out.push({ src: shared, referrerPolicy: 'no-referrer' });
  return out;
}

export async function fetchImageBlob(url: string, timeoutMs: number): Promise<Blob | null> {
  if (timeoutMs <= 0) return null;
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

export function decodeImage(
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
    }, Math.max(1, timeoutMs));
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

// ------------------------------------------------------------------ Choosing a cover

/** Path words that usually mean a site logo, an icon or a stock placeholder. */
const LOGO_HINT =
  /(?:^|[/_.\-=])(?:logos?|icons?|avatars?|sprites?|placeholders?|badges?|branding|favicon|wordmark|masthead|default[-_]?(?:image|share|og|thumb|cover)?|no[-_]?image)(?:[/_.\-?&=@]|$)/i;

interface Probe {
  src: string;
  img: HTMLImageElement;
  /** Pixels can be read, so an offline copy can be stored. */
  local: boolean;
  /** This is the article's own lead picture, not a site-wide share banner. */
  lead: boolean;
  objectUrl?: string;
  score: number;
}

function usableImage(img: HTMLImageElement, remote: boolean) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!remote) return w >= 1 && h >= 1;
  const ratio = w / h;
  // Thin banners, dividers and tracking pixels are never a cover.
  return w >= 160 && h >= 100 && ratio <= 4 && ratio >= 0.25;
}

/** A share-card image: the 1.91:1 / 1200x630 banner most sites declare for social previews. */
function looksLikeShareCard(img: HTMLImageElement) {
  const ratio = img.naturalWidth / img.naturalHeight;
  return (Math.abs(ratio - 1.905) < 0.06 || Math.abs(ratio - 2) < 0.06) && img.naturalWidth >= 600;
}

function scoreImage(
  img: HTMLImageElement,
  src: string,
  index: number,
  local: boolean,
  lead?: string
) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const ratio = w / h;
  let score = Math.min(1, (w * h) / (1200 * 675));
  const path = src.replace(/^https?:\/\/[^/]+/i, '');
  // A file named logo/icon wins on size easily; the article photo must still beat it.
  if (/^https?:/i.test(src) && LOGO_HINT.test(path)) score -= 1.2;
  // Small squares are nearly always avatars or site icons.
  if (Math.abs(ratio - 1) < 0.08 && Math.max(w, h) < 500) score -= 0.35;
  // Lead photos are landscape; a portrait or square image is usually incidental.
  if (ratio >= 1.3 && ratio <= 2.2) score += 0.1;
  // The story's own picture outranks a site-wide share banner of the same size.
  if (lead && src === lead) score += 0.5;
  else if (looksLikeShareCard(img)) score -= 0.25;
  if (!local) score -= 0.15;
  // The page's own preferred image (og:image, cover media) comes first.
  return score - index * 0.04;
}

/** Try the same photo at a smaller size before substituting another illustration. */
function smallerXPhoto(src: string): string | undefined {
  const match = src.match(/^https:\/\/pbs\.twimg\.com\/media\/([\w-]+)(?:\.(jpg|png|webp))?(\?[^#]*)?$/i);
  if (!match) return;
  const params = new URLSearchParams(match[3]);
  const format = match[2] || params.get('format');
  if (!format || !/^(jpg|png|webp)$/i.test(format)) return;
  const url = 'https://pbs.twimg.com/media/' + match[1] + '?format=' + format + '&name=small';
  return url === src ? undefined : url;
}

/** Load one candidate, keeping a display-only copy as a last resort. */
async function probe(
  src: string,
  index: number,
  workerUrl: string | undefined,
  deadline: number,
  lead?: string
): Promise<Probe | null> {
  const remaining = () => Math.min(src === lead ? 8000 : 6000, deadline - Date.now());
  const remote = /^https?:\/\//i.test(src);
  if (!remote) {
    try {
      const img = await decodeImage(src, remaining());
      if (!usableImage(img, false) || isEmptyFrame(img)) return null;
      const isLead = Boolean(lead && src === lead);
      return { src, img, local: true, lead: isLead, score: scoreImage(img, src, index, true, lead) };
    } catch {
      return null;
    }
  }
  let fetchedDirectly = false;
  // Decode every response, including the proxies'. A successful HTTP response can
  // still contain an error page, a tracking pixel, or a corrupt image.
  const smaller = src === lead ? smallerXPhoto(src) : undefined;
  for (const url of [src, smaller, workerImageProxyUrl(src, workerUrl), publicImageProxyUrl(src)]) {
    if (!url || remaining() <= 0) continue;
    const blob = await fetchImageBlob(url, remaining());
    if (!blob) continue;
    if (url === src) fetchedDirectly = true;
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await decodeImage(objectUrl, remaining());
      if (usableImage(img, true) && !isEmptyFrame(img)) {
        const isLead = Boolean(lead && src === lead);
        return { src, img, local: true, lead: isLead, objectUrl, score: scoreImage(img, src, index, true, lead) };
      }
    } catch {
      // Try the next route.
    }
    URL.revokeObjectURL(objectUrl);
  }
  // The host answered with something that is not an image.
  if (fetchedDirectly) return null;
  // Some publishers permit <img> display but not CORS/canvas copies.
  for (const referrer of ['no-referrer', 'strict-origin-when-cross-origin'] as const) {
    if (remaining() <= 0) break;
    try {
      const img = await decodeImage(src, remaining(), referrer);
      if (usableImage(img, true)) {
        const isLead = Boolean(lead && src === lead);
        return { src, img, local: false, lead: isLead, score: scoreImage(img, src, index, false, lead) };
      }
    } catch {
      // Try the next referrer policy.
    }
  }
  return null;
}

/** Try candidates three at a time and keep the best one that decodes. */
async function pickBest(sources: string[], workerUrl: string | undefined, deadline: number, lead?: string) {
  const found: Probe[] = [];
  let best: Probe | null = null;
  // Prefer a verified lead over a higher-resolution illustration. Don't block
  // on (or download) unrelated images when this one can already be saved.
  let start = 0;
  if (lead && sources[0] === lead && !LOGO_HINT.test(lead)) {
    start = 1;
    const leadDeadline = sources.length > 1 ? deadline - 4000 : deadline;
    best = await probe(lead, 0, workerUrl, leadDeadline, lead);
    if (best) found.push(best);
  }
  for (let i = start; !(best?.local && best.lead) && i < sources.length && Date.now() < deadline; i += 3) {
    const batch = await Promise.all(
      sources.slice(i, i + 3).map((src, j) => probe(src, i + j, workerUrl, deadline, lead))
    );
    for (const p of batch) {
      if (!p) continue;
      found.push(p);
      if (!best || p.score > best.score) best = p;
    }
  }
  return {
    best,
    release: () => found.forEach((p) => p.objectUrl && URL.revokeObjectURL(p.objectUrl))
  };
}

function rgbOf(ctx: CanvasRenderingContext2D, img: HTMLImageElement, sx: number, sy: number, sw: number, sh: number) {
  ctx.clearRect(0, 0, 1, 1);
  ctx.drawImage(img, sx, sy, Math.max(1, sw), Math.max(1, sh), 0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  // Transparent edges read as the library background instead of black.
  if (a < 40) return 'rgb(236,232,224)';
  return `rgb(${r},${g},${b})`;
}

/** The colours just outside a fitted image: top and bottom for wide art, left and right for tall art. */
function edgeColours(img: HTMLImageElement): string | undefined {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return undefined;
  try {
    if (w / h > 2 / 3) {
      const strip = Math.max(1, Math.round(h * 0.04));
      return `linear-gradient(180deg,${rgbOf(ctx, img, 0, 0, w, strip)},${rgbOf(ctx, img, 0, h - strip, w, strip)})`;
    }
    const strip = Math.max(1, Math.round(w * 0.04));
    return `linear-gradient(90deg,${rgbOf(ctx, img, 0, 0, strip, h)},${rgbOf(ctx, img, w - strip, 0, strip, h)})`;
  } catch {
    return undefined;
  }
}

function storeFrame(doc: PapyrusDocument, img: HTMLImageElement) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  // Keep enough detail for a sharp 2:3 jacket of wide artwork on a 3x screen.
  const limit = w > h ? 1400 : 1100;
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
  doc.coverAspect = w / h;
  doc.coverFocus = findCoverFocus(img);
  doc.coverEdges = edgeColours(img);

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

/**
 * Find the busiest region, so the 2:3 crop keeps a headline, a face or a diagram.
 * The scan window is exactly the part a 2:3 card can show, so a wide photo may
 * move its crop off-center to keep the subject.
 */
function findCoverFocus(img: HTMLImageElement): NonNullable<PapyrusDocument['coverFocus']> {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return { x: 50, y: 50 };
  const targetRatio = 2 / 3;
  const cols = 24;
  const rows = 24;
  const sample = document.createElement('canvas');
  sample.width = cols;
  sample.height = rows;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { x: 50, y: 50 };
  try {
    ctx.drawImage(img, 0, 0, w, h, 0, 0, cols, rows);
    const { data } = ctx.getImageData(0, 0, cols, rows);
    const lum = (x: number, y: number) => {
      const i = (y * cols + x) * 4;
      return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    };
    const energy = new Float32Array(cols * rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        let e = 0;
        if (x + 1 < cols) e += Math.abs(lum(x, y) - lum(x + 1, y));
        if (y + 1 < rows) e += Math.abs(lum(x, y) - lum(x, y + 1));
        energy[y * cols + x] = e;
      }
    }
    const ratio = w / h;
    // Fraction of the image each axis can show inside a 2:3 frame.
    const windowW = ratio > targetRatio ? Math.max(1, Math.round((targetRatio / ratio) * cols)) : cols;
    const windowH = ratio < targetRatio ? Math.max(1, Math.round((ratio / targetRatio) * rows)) : rows;
    let best = { x: Math.floor((cols - windowW) / 2), y: Math.floor((rows - windowH) / 2), score: -Infinity };
    for (let y = 0; y <= rows - windowH; y++) {
      for (let x = 0; x <= cols - windowW; x++) {
        let score = 0;
        for (let yy = y; yy < y + windowH; yy++)
          for (let xx = x; xx < x + windowW; xx++) score += energy[yy * cols + xx];
        // Only a nudge toward the middle; the subject wins over symmetry.
        score -= Math.hypot(x + windowW / 2 - cols / 2, y + windowH / 2 - rows / 2) * 0.4;
        if (score > best.score) best = { x, y, score };
      }
    }
    return {
      x: Math.round(((best.x + windowW / 2) / cols) * 100),
      y: Math.round(((best.y + windowH / 2) / rows) * 100)
    };
  } catch {
    return { x: 50, y: 50 };
  }
}

function applyProbe(doc: PapyrusDocument, chosen: Probe) {
  doc.coverImage = chosen.src;
  doc.coverAspect = chosen.img.naturalWidth / chosen.img.naturalHeight;
  if (chosen.local) {
    try {
      storeFrame(doc, chosen.img);
    } catch {
      // Decoding succeeded. The original can still be displayed.
    }
  }
}

function resetCover(doc: PapyrusDocument) {
  doc.hasOriginalCover = false;
  delete doc.coverImage;
  delete doc.coverTone;
  delete doc.coverAspect;
  delete doc.coverEdges;
  delete doc.coverFocus;
}

export function coverFields(doc: PapyrusDocument) {
  const { coverImage, coverTone, coverCandidates, coverLead, hasOriginalCover, coverAspect, coverEdges, coverFocus } = doc;
  return { coverImage, coverTone, coverCandidates, coverLead, hasOriginalCover, coverAspect, coverEdges, coverFocus };
}

/** Pick, verify and store a cover. Articles keep a short list of alternatives until a local copy exists. */
export async function prepareCover(doc: PapyrusDocument, workerUrl?: string) {
  if (doc.kind !== 'article') {
    // Already verified and re-encoded: keep the stored copy as it is.
    if (!doc.hasOriginalCover || !doc.coverImage || doc.coverAspect) return;
    const { best, release } = await pickBest([doc.coverImage], workerUrl, Date.now() + 8000);
    try {
      if (best) applyProbe(doc, best);
      else resetCover(doc);
    } finally {
      release();
    }
    return;
  }

  const choices = [
    doc.coverImage,
    ...(doc.coverCandidates || []),
    ...doc.chapters.flatMap((ch) => ch.paragraphs.map((p) => p.imageUrl))
  ];
  const urls = choices.map(sanitizeCoverUrl).filter((url): url is string => !!url);
  // The article's own lead picture is preferred and also ends the search as soon as it
  // decodes, so a site-wide share banner never becomes the cover by being first.
  const lead = sanitizeCoverUrl(doc.coverLead || doc.chapters.flatMap((ch) => ch.paragraphs).find((p) => p.imageUrl)?.imageUrl);
  const ordered = lead ? [lead, ...urls.filter((url) => url !== lead)] : urls;
  doc.coverCandidates = [...new Set(ordered)].slice(0, 12);
  resetCover(doc);
  const budget = lead && smallerXPhoto(lead) ? 23000 : 15000;
  const { best, release } = await pickBest(doc.coverCandidates, workerUrl, Date.now() + budget, lead);
  try {
    if (!best) return;
    applyProbe(doc, best);
    doc.hasOriginalCover = true;
    doc.coverLead = lead;
    if (doc.coverImage?.startsWith('data:')) delete doc.coverCandidates;
  } finally {
    release();
  }
}

/**
 * Size, focus point and edge colours for covers saved before they were recorded.
 * Focus needs pixels, so it is only computed for the app's own stored copies.
 */
export async function measureCover(
  src: string
): Promise<Pick<PapyrusDocument, 'coverAspect' | 'coverEdges' | 'coverFocus'> | null> {
  try {
    const img = await decodeImage(src, 6000);
    if (!img.naturalWidth || !img.naturalHeight) return null;
    const local = src.startsWith('data:') || src.startsWith('blob:');
    return {
      coverAspect: img.naturalWidth / img.naturalHeight,
      coverEdges: local ? edgeColours(img) : undefined,
      coverFocus: local ? findCoverFocus(img) : undefined
    };
  } catch {
    return null;
  }
}

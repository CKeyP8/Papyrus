import type { PapyrusDocument } from '../core/types';

// Decode once when saving. A single static frame and a matching background
// are reused by the library and reader, even offline.
export async function prepareCover(doc: PapyrusDocument) {
  const src = doc.coverImage;
  if (!src || !doc.hasOriginalCover) return;
  const img = new Image();
  img.referrerPolicy = 'no-referrer';
  if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous';
  img.src = src;
  let timer = 0;
  try {
    await Promise.race([
      img.decode(),
      new Promise<never>((_, reject) => (timer = window.setTimeout(reject, 3000)))
    ]);
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h) return;
    const scale = Math.min(1, 1200 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const frame = canvas.toDataURL('image/webp', 0.92);
    if (!frame.startsWith('data:image/')) return;
    canvas.width = 1;
    canvas.height = 2;
    ctx.drawImage(img, 0, 0, 1, 2);
    const colors = ctx.getImageData(0, 0, 1, 2).data;
    function tone(index: number, dimming: number) {
      const rgb = Array.from(colors.slice(index, index + 3)).map((n) => Math.round(n * dimming));
      return 'rgb(' + rgb.join(',') + ')';
    }
    doc.coverTone = 'linear-gradient(180deg,' + tone(0, 0.86) + ',' + tone(4, 0.46) + ')';
    doc.coverImage = frame;
  } catch {
    // A remote host may decline a canvas copy. Retain the direct URL.
  } finally {
    clearTimeout(timer);
  }
}

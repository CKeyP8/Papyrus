import { prepareCover } from '../platform/cover';
import { fetchArticleImages } from './linkAdapters';
import { usePapyrusStore } from './store';
import type { PapyrusDocument } from './types';

type CoverResult = 'offline' | 'online' | 'kept';
const pending = new Map<string, Promise<CoverResult>>();
const queued = new Set<string>();
const tried = new Set<string>();
let running = 0;

// The menu, the grid and the wide card can all request the same repair.
export function refreshArticleCover(id: string, repairing = false): Promise<CoverResult> {
  queued.delete(id);
  const active = pending.get(id);
  if (active) return active;
  const request = findAndSaveCover(id, repairing).finally(() => pending.delete(id));
  pending.set(id, request);
  return request;
}

async function findAndSaveCover(id: string, repairing: boolean): Promise<CoverResult> {
  const { documents, settings, updateCover } = usePapyrusStore.getState();
  const doc = documents.find((item) => item.id === id);
  if (doc?.kind !== 'article' || !doc.sourceUrl) throw new Error('No source link');
  const existing = doc.hasOriginalCover ? doc.coverImage : undefined;
  // Try known URLs before requesting fresh metadata. Never retry a blank
  // cached frame as its own replacement.
  const checkSourceFirst = Boolean(existing && !repairing);
  const copy: PapyrusDocument = { ...doc, coverImage: existing ? undefined : doc.coverImage };
  if (!checkSourceFirst) await prepareCover(copy, settings.workerUrl);
  if (!copy.coverImage) {
    const urls = await fetchArticleImages(doc.sourceUrl, settings.workerUrl);
    if (checkSourceFirst) {
      copy.coverCandidates = [...urls, ...(doc.coverCandidates || [])];
    } else {
      const attempted = new Set(copy.coverCandidates);
      copy.coverCandidates = urls.filter((url) => !attempted.has(url));
      copy.chapters = []; // The first pass already tried the stored paragraph images.
    }
    await prepareCover(copy, settings.workerUrl);
  }

  const { coverImage, coverTone, coverCandidates, hasOriginalCover } = copy;
  if (!coverImage || !hasOriginalCover) throw new Error('No usable cover');
  const latest = usePapyrusStore.getState().documents.find((item) => item.id === id);
  if (!latest) throw new Error('Article removed');
  if (latest.coverImage !== doc.coverImage) return 'kept';
  if (!repairing && existing?.startsWith('data:') && !coverImage.startsWith('data:')) return 'kept';
  // updateCover merges into the current document, preserving changes during the lookup.
  await updateCover(id, { coverImage, coverTone, coverCandidates, hasOriginalCover });
  return coverImage.startsWith('data:') ? 'offline' : 'online';
}

export function queueCoverRepair(doc: PapyrusDocument) {
  if (doc.kind !== 'article' || !doc.sourceUrl || !navigator.onLine || tried.has(doc.id)) return;
  queued.add(doc.id);
  runNext();
}

function runNext() {
  if (!navigator.onLine || running >= 2) return;
  const id = queued.values().next().value;
  if (!id) return;
  tried.add(id);
  running++;
  refreshArticleCover(id, true)
    .catch(() => { /* Some articles have no photo. Leave Find cover available. */ })
    .finally(() => {
      running--;
      runNext();
    });
}

export function repairMissingCovers() {
  if (!navigator.onLine) return;
  tried.clear();
  const missing = usePapyrusStore.getState().documents
    .filter((doc) => !doc.hasOriginalCover || !doc.coverImage)
    .sort((a, b) => b.addedAt - a.addedAt);
  missing.forEach(queueCoverRepair);
  runNext();
}

import { measureCover, prepareCover } from '../platform/cover';
import { fetchArticleImages } from './linkAdapters';
import { usePapyrusStore } from './store';
import type { PapyrusDocument } from './types';

type CoverResult = 'offline' | 'online' | 'kept';
const pending = new Map<string, Promise<CoverResult>>();
const queued = new Set<string>();
const tried = new Set<string>();
let running = 0;

// The menu, the grid and the Continue reading card can all request the same repair.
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
  // An online-only cover is retried first so it can become an offline copy.
  const remoteOnly = Boolean(existing && !existing.startsWith('data:'));
  // Try known URLs before requesting fresh metadata. Never retry a blank
  // cached frame as its own replacement.
  const checkSourceFirst = Boolean(existing && !repairing && !remoteOnly);
  let copy: PapyrusDocument = { ...doc, coverImage: existing && !remoteOnly ? undefined : doc.coverImage };
  if (!checkSourceFirst) await prepareCover(copy, settings.workerUrl);
  const found = copy.hasOriginalCover ? copy.coverImage : undefined;
  // Ask the page again when nothing worked, or when a manual refresh only found an online copy.
  if (!found || (!repairing && !found.startsWith('data:'))) {
    const urls = await fetchArticleImages(doc.sourceUrl, settings.workerUrl).catch(() => [] as string[]);
    const next: PapyrusDocument = { ...copy, coverImage: undefined };
    if (checkSourceFirst || found) {
      next.coverCandidates = [...new Set([...urls, ...(doc.coverCandidates || [])])];
    } else {
      const attempted = new Set(copy.coverCandidates);
      next.coverCandidates = urls.filter((url) => !attempted.has(url));
      next.chapters = []; // The first pass already tried the stored paragraph images.
      next.coverLead = undefined; // Its lead picture lived in those paragraphs.
    }
    if (next.coverCandidates?.length) await prepareCover(next, settings.workerUrl);
    const better = next.hasOriginalCover && next.coverImage && (!found || next.coverImage.startsWith('data:'));
    if (better) copy = next;
  }

  const { coverImage, coverTone, coverCandidates, coverLead, hasOriginalCover, coverAspect, coverEdges, coverFocus } = copy;
  if (!coverImage || !hasOriginalCover) throw new Error('No usable cover');
  const latest = usePapyrusStore.getState().documents.find((item) => item.id === id);
  if (!latest) throw new Error('Article removed');
  if (latest.coverImage !== doc.coverImage) return 'kept';
  if (!repairing && existing?.startsWith('data:') && !coverImage.startsWith('data:')) return 'kept';
  // updateCover merges into the current document, preserving changes during the lookup.
  await updateCover(id, { coverImage, coverTone, coverCandidates, coverLead, hasOriginalCover, coverAspect, coverEdges, coverFocus });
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

const needsRepair = (doc: PapyrusDocument) =>
  !doc.hasOriginalCover || !doc.coverImage || (doc.kind === 'article' && !doc.coverImage.startsWith('data:'));

export function repairMissingCovers() {
  if (!navigator.onLine) return;
  tried.clear();
  const missing = usePapyrusStore.getState().documents
    .filter(needsRepair)
    .sort((a, b) => b.addedAt - a.addedAt);
  missing.forEach(queueCoverRepair);
  runNext();
}

/** Record the size and edge colours of covers saved by earlier versions, one at a time. */
export async function measureSavedCovers() {
  const docs = usePapyrusStore.getState().documents.filter(
    (doc) => doc.hasOriginalCover && doc.coverImage && !doc.coverAspect
  );
  for (const doc of docs) {
    const metrics = await measureCover(doc.coverImage!);
    if (!metrics) continue;
    const latest = usePapyrusStore.getState().documents.find((d) => d.id === doc.id);
    if (latest?.coverImage !== doc.coverImage) continue;
    await usePapyrusStore.getState().updateCover(doc.id, metrics);
  }
}

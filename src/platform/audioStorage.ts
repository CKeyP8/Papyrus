import { openDB, type DBSchema } from 'idb';
import type { Narrator, Source } from '../core/narration';

export interface Cue {
  chapter: number;
  paragraph: number;
  start: number;
}
export interface Track {
  id: string;
  docId: string;
  title: string;
  label: string;
  source: Source;
  narrator: Narrator;
  cues: Cue[];
  seconds: number;
  size: number;
  total: number;
  rate: number;
}
interface AudioDB extends DBSchema {
  tracks: { key: string; value: Track };
  // Some WebKit builds reject Blob/File writes, including large voice files.
  parts: { key: [string, number]; value: ArrayBuffer };
  assets: { key: string; value: ArrayBuffer };
}
let dbPromise: ReturnType<typeof openDB<AudioDB>> | undefined;
export function audioDb() {
  return (dbPromise ??= openDB<AudioDB>('papyrus-audio', 1, {
    upgrade(db) {
      db.createObjectStore('tracks');
      db.createObjectStore('parts');
      db.createObjectStore('assets');
    }
  }));
}
export const positionKey = (id: string) => 'papyrus:listen:' + id;

export async function eraseAudio(id: string) {
  const db = await audioDb();
  const tx = db.transaction(['parts', 'tracks'], 'readwrite');
  await Promise.all([
    tx.objectStore('parts').delete(IDBKeyRange.bound([id, 0], [id, Infinity])),
    tx.objectStore('tracks').delete(id),
    tx.done
  ]);
  try {
    localStorage.removeItem(positionKey(id));
  } catch {
    /* Storage unavailable */
  }
}
export async function removeRecordings(docId: string) {
  const tracks = await (await audioDb()).getAll('tracks');
  await Promise.all(tracks.filter((t) => t.docId === docId).map((t) => eraseAudio(t.id)));
}
export async function savePart(track: Track, audio: Blob) {
  const bytes = await audio.arrayBuffer();
  const db = await audioDb();
  const tx = db.transaction(['parts', 'tracks'], 'readwrite');
  await Promise.all([
    tx.objectStore('parts').put(bytes, [track.id, track.cues.length - 1]),
    tx.objectStore('tracks').put(track, track.id),
    tx.done
  ]);
}
export async function recording(track: Track) {
  const db = await audioDb();
  // Convert batches to blobs so long books don't require every ArrayBuffer
  // to be resident in the JS heap at the same time.
  const batches: Blob[] = [];
  for (let i = 0; i < track.cues.length; i += 24) {
    const end = Math.min(i + 24, track.cues.length);
    const chunks = await db.getAll('parts', IDBKeyRange.bound([track.id, i], [track.id, end - 1]));
    if (chunks.length !== end - i) throw new Error('Recording unavailable. Download the audio again.');
    batches.push(new Blob(chunks));
  }
  return new Blob(batches, { type: 'audio/mpeg' });
}

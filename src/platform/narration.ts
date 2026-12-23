import { models, type Narrator, type Passage, type Reading } from '../core/narration';
import { audioDb, savePart, type Track } from './audioStorage';
import { localSynth } from './localVoice';

// Keep complete MPEG Layer III frames. ID3 tags and per-clip Xing lengths
// in the middle of a joined file break continuous playback and seeking.
export async function mp3Frames(blob: Blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  let i = 0,
    seconds = 0,
    rate = 0;
  const tag = (at: number, name: string) => name.split('').every((c, j) => b[at + j] === c.charCodeAt(0));
  if (tag(0, 'ID3')) i = 10 + b.slice(6, 10).reduce((n, c) => n * 128 + c, 0) + (b[5] & 16 ? 10 : 0);
  let start = i;
  while (i + 4 <= b.length) {
    const version = (b[i + 1] >> 3) & 3;
    if (b[i] !== 255 || (b[i + 1] & 230) !== 226 || version === 1) break;
    const v1 = version === 3;
    const kb = (
      v1
        ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
        : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
    )[b[i + 2] >> 4];
    const hz = [44100, 48000, 32000][(b[i + 2] >> 2) & 3] / (v1 ? 1 : version === 2 ? 2 : 4);
    const size = Math.floor(((v1 ? 144000 : 72000) * kb) / hz) + ((b[i + 2] >> 1) & 1);
    if (!kb || !hz || i + size > b.length || (rate && rate !== hz)) break;
    rate = hz;
    const mono = b[i + 3] >> 6 === 3;
    const info = i + 4 + (v1 ? (mono ? 17 : 32) : mono ? 9 : 17);
    if (i === start && (tag(info, 'Xing') || tag(info, 'Info') || tag(i + 36, 'VBRI'))) start += size;
    else seconds += (v1 ? 1152 : 576) / rate;
    i += size;
  }
  if (!seconds || (i < b.length && !tag(i, 'TAG') && !tag(i, 'ID3') && b.subarray(i).some(Boolean))) {
    throw new Error('Incomplete or invalid MP3. Retry or choose a different voice.');
  }
  return { audio: blob.slice(start, i, 'audio/mpeg'), seconds, rate };
}

async function requestSpeech(text: string, narrator: Narrator, key: string, signal: AbortSignal) {
  if (!key.trim()) throw new Error('Add an OpenRouter key first.');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 90000);
  try {
    const response = await fetch('https://openrouter.ai/api/v1/audio/speech', {
      method: 'POST',
      signal: controller.signal,
      headers: { Authorization: 'Bearer ' + key.trim(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: models[narrator.engine as keyof typeof models],
        input: text,
        voice: narrator.voice || undefined,
        response_format: 'mp3'
      })
    });
    if (!response.ok) {
      const message: Record<number, string> = {
        401: 'Check your OpenRouter key.',
        402: 'Insufficient OpenRouter credit.',
        429: 'Voice rate limit reached. Resume later.'
      };
      throw new Error(
        message[response.status] || 'Voice unavailable (' + response.status + '). Retry or switch models.'
      );
    }
    return await response.blob();
  } catch (e) {
    if (controller.signal.aborted) throw new Error('Request stopped. You can resume any saved sections.');
    if (e instanceof TypeError)
      throw new Error('Could not reach OpenRouter. Check the connection and resume.');
    throw e;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
}

export async function synthesize(
  narrator: Narrator,
  key: string,
  signal: AbortSignal,
  run: (speak: (text: string) => Promise<Blob>) => Promise<void>
) {
  signal.throwIfAborted();
  const local = narrator.engine === 'local' ? localSynth(signal) : null;
  try {
    await run((text) =>
      local ? local.speak(text, narrator.voice) : requestSpeech(text, narrator, key, signal)
    );
  } finally {
    local?.close();
  }
}

export async function trackFor(read: Reading, passages: Passage[], narrator: Narrator): Promise<Track> {
  const bytes = new TextEncoder().encode(JSON.stringify([1, read.docId, read.source, narrator, passages]));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const id = Array.from(digest, (v) => v.toString(16).padStart(2, '0')).join('');
  return (
    (await (await audioDb()).get('tracks', id)) || {
      id,
      docId: read.docId,
      title: read.title,
      label: read.label,
      source: read.source,
      narrator,
      cues: [],
      seconds: 0,
      size: 0,
      total: passages.length,
      rate: 0
    }
  );
}
export async function generate(
  track: Track,
  passages: Passage[],
  key: string,
  signal: AbortSignal,
  saved: (track: Track) => void
) {
  await synthesize(track.narrator, key, signal, async (speak) => {
    for (let i = track.cues.length; i < passages.length; i++) {
      signal.throwIfAborted();
      const { text, chapter, paragraph } = passages[i];
      const { audio, seconds, rate } = await mp3Frames(await speak(text));
      signal.throwIfAborted();
      if (track.rate && track.rate !== rate)
        throw new Error('Audio format changed. Resume later or select a different model.');
      track = {
        ...track,
        cues: [...track.cues, { chapter, paragraph, start: track.seconds }],
        seconds: track.seconds + seconds,
        size: track.size + audio.size,
        rate
      };
      await savePart(track, audio);
      saved(track);
    }
  });
}

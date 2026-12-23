import wasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import phonemeWasm from 'espeak-phonemizer/dist/wasm/espeak-ng.wasm?url';
import data from 'espeak-phonemizer/dist/data/data.data?url';
import manifest from 'espeak-phonemizer/dist/data/manifest.json?url';
import { audioDb } from './audioStorage';
import { voices, type Language } from '../core/narration';

const base =
  'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/';
const files = new Map<string, string>([
  ['runtime-1.22', wasm],
  ['phonemes-0.2', phonemeWasm],
  ['data-0.2', data],
  ['manifest-0.2', manifest],
  ['kokoro-v1', base + 'onnx/model_quantized.onnx']
]);
for (const l of ['en', 'fr', 'zh'] as Language[]) {
  for (const voice of Object.keys(voices('local', l))) files.set(voice, base + 'voices/' + voice + '.bin');
}
export async function voiceInstalled() {
  const keys = await (await audioDb()).getAllKeys('assets');
  return [...files.keys()].every((k) => keys.includes(k));
}
export async function installVoices(signal: AbortSignal, onProgress: (status: string) => void) {
  const db = await audioDb();
  const keys = await db.getAllKeys('assets');
  for (const [key, url] of files) {
    if (keys.includes(key)) continue;
    signal.throwIfAborted();
    onProgress(key.startsWith('kokoro') ? 'Downloading Kokoro · 92 MB' : 'Downloading ' + key);
    const response = await fetch(url, { signal, referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Voice download failed. Check the connection and retry.');
    const bytes = await response.arrayBuffer();
    const expected = key === 'kokoro-v1' ? 92361116 : url.endsWith('.bin') ? 522240 : 0;
    if (
      !bytes.byteLength ||
      (expected && bytes.byteLength !== expected) ||
      response.headers.get('content-type')?.includes('html')
    )
      throw new Error('Incomplete voice download. Retry to continue.');
    signal.throwIfAborted();
    await db.put('assets', bytes, key);
  }
}

export function localSynth(signal: AbortSignal) {
  const worker = new Worker(new URL('./kokoro.worker.ts', import.meta.url), { type: 'module' });
  const close = () => worker.terminate();
  signal.addEventListener('abort', close, { once: true });
  return {
    close() {
      close();
      signal.removeEventListener('abort', close);
    },
    async speak(text: string, voice: string) {
      signal.throwIfAborted();
      return new Promise<Blob>((resolve, reject) => {
        const stop = () => {
          finish();
          reject(new DOMException('Stopped', 'AbortError'));
        };
        const finish = () => {
          signal.removeEventListener('abort', stop);
          clearTimeout(timer);
        };
        const timer = window.setTimeout(() => {
          finish();
          close();
          reject(new Error('Local narration timed out. Try a shorter section.'));
        }, 180000);
        signal.addEventListener('abort', stop, { once: true });
        worker.onmessage = ({ data }) => {
          finish();
          if (data instanceof Blob) resolve(data);
          else reject(new Error(data.error || 'Local synthesis failed.'));
        };
        worker.onerror = () => {
          finish();
          reject(new Error('Could not start the local voice. Try opening Papyrus online.'));
        };
        worker.postMessage({ text, voice });
      });
    }
  };
}

import * as ort from 'onnxruntime-web/wasm';
import runtimeModule from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import { Mp3Encoder } from '@breezystack/lamejs';
import { getPhonemes, initialize, setVoice } from 'espeak-phonemizer';
import { pinyin } from 'pinyin-pro';
import { audioDb } from './audioStorage';

// Kokoro v1 tokenizer.json, onnx-community/Kokoro-82M-v1.0-ONNX
const vocab: Record<string, number> = {
  $: 0,
  ';': 1,
  ':': 2,
  ',': 3,
  '.': 4,
  '!': 5,
  '?': 6,
  '—': 9,
  '…': 10,
  '"': 11,
  '(': 12,
  ')': 13,
  '“': 14,
  '”': 15,
  ' ': 16,
  '̃': 17,
  ʣ: 18,
  ʥ: 19,
  ʦ: 20,
  ʨ: 21,
  ᵝ: 22,
  'ꭧ': 23,
  A: 24,
  I: 25,
  O: 31,
  Q: 33,
  S: 35,
  T: 36,
  W: 39,
  Y: 41,
  ᵊ: 42,
  a: 43,
  b: 44,
  c: 45,
  d: 46,
  e: 47,
  f: 48,
  h: 50,
  i: 51,
  j: 52,
  k: 53,
  l: 54,
  m: 55,
  n: 56,
  o: 57,
  p: 58,
  q: 59,
  r: 60,
  s: 61,
  t: 62,
  u: 63,
  v: 64,
  w: 65,
  x: 66,
  y: 67,
  z: 68,
  ɑ: 69,
  ɐ: 70,
  ɒ: 71,
  æ: 72,
  β: 75,
  ɔ: 76,
  ɕ: 77,
  ç: 78,
  ɖ: 80,
  ð: 81,
  ʤ: 82,
  ə: 83,
  ɚ: 85,
  ɛ: 86,
  ɜ: 87,
  ɟ: 90,
  ɡ: 92,
  ɥ: 99,
  ɨ: 101,
  ɪ: 102,
  ʝ: 103,
  ɯ: 110,
  ɰ: 111,
  ŋ: 112,
  ɳ: 113,
  ɲ: 114,
  ɴ: 115,
  ø: 116,
  ɸ: 118,
  θ: 119,
  œ: 120,
  ɹ: 123,
  ɾ: 125,
  ɻ: 126,
  ʁ: 128,
  ɽ: 129,
  ʂ: 130,
  ʃ: 131,
  ʈ: 132,
  ʧ: 133,
  ʊ: 135,
  ʋ: 136,
  ʌ: 138,
  ɣ: 139,
  ɤ: 140,
  χ: 142,
  ʎ: 143,
  ʒ: 147,
  ʔ: 148,
  ˈ: 156,
  ˌ: 157,
  ː: 158,
  ʰ: 162,
  ʲ: 164,
  '↓': 169,
  '→': 171,
  '↗': 172,
  '↘': 173,
  ᵻ: 177
};
const initials: Record<string, string> = {
  b: 'p',
  p: 'pʰ',
  m: 'm',
  f: 'f',
  d: 't',
  t: 'tʰ',
  n: 'n',
  l: 'l',
  g: 'k',
  k: 'kʰ',
  h: 'x',
  j: 'ʨ',
  q: 'ʨʰ',
  x: 'ɕ',
  zh: 'ꭧ',
  ch: 'ꭧʰ',
  sh: 'ʂ',
  r: 'ɻ',
  z: 'ʦ',
  c: 'ʦʰ',
  s: 's'
};
const finals: Record<string, string> = {
  a: 'a',
  ai: 'ai',
  an: 'an',
  ang: 'aŋ',
  ao: 'au',
  e: 'ɤ',
  ei: 'ei',
  en: 'ən',
  eng: 'əŋ',
  er: 'ɚ',
  o: 'o',
  ou: 'ou',
  ong: 'ʊŋ',
  i: 'i',
  ia: 'ja',
  iao: 'jau',
  ian: 'jɛn',
  iang: 'jaŋ',
  ie: 'jɛ',
  in: 'in',
  ing: 'iŋ',
  iu: 'jou',
  iong: 'jʊŋ',
  u: 'u',
  ua: 'wa',
  uai: 'wai',
  uan: 'wan',
  uang: 'waŋ',
  ui: 'wei',
  un: 'wən',
  uo: 'wo',
  ueng: 'wəŋ',
  ü: 'y',
  üe: 'ɥɛ',
  üan: 'ɥɛn',
  ün: 'yn'
};
function mandarin(text: string) {
  const normalized = text
    .replace(/\d/g, (d) => '零一二三四五六七八九'[Number(d)])
    .replace(/[，、]/g, ', ')
    .replace(/。/g, '. ')
    .replace(/？/g, '? ')
    .replace(/！/g, '! ');
  return pinyin(normalized, { type: 'array', toneType: 'num' })
    .map((token) => {
      const match = /^([a-zü]+)([0-5])$/.exec(token);
      if (!match) return token.toLowerCase();
      const syllable = match[1]
        .replace(/^yu/, 'ü')
        .replace(/^yi/, 'i')
        .replace(/^you/, 'iu')
        .replace(/^y/, 'i')
        .replace(/^wu/, 'u')
        .replace(/^wei/, 'ui')
        .replace(/^wen$/, 'un')
        .replace(/^w/, 'u')
        .replace(/^([jqx])u/, '$1ü');
      const initial = syllable.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])/)?.[0] || '';
      const rest = syllable.slice(initial.length);
      const final = /^(zh|ch|sh|r)i$/.test(syllable) ? 'ɻ' : /^[zcs]i$/.test(syllable) ? 'ɨ' : finals[rest];
      const tone = ['', '→', '↗', '↓', '↘', ''][Number(match[2])];
      return (initials[initial] || '') + (final || rest).replace(/^([jwɥ]?.)/u, '$1' + tone);
    })
    .join('');
}
async function phonemes(text: string, voice: string) {
  if (voice.startsWith('z')) return mandarin(text);
  await setVoice(voice.startsWith('f') ? 'fr' : voice.startsWith('b') ? 'en-gb-x-rp' : 'en-us');
  const ipa = getPhonemes(text)
    .map((x) => x.phonemes + x.terminator)
    .join(' ')
    .replace(/[\u200d\u0361]/g, '');
  if (voice.startsWith('f')) return ipa;
  return ipa
    .replace(/tʃ/g, 'ʧ')
    .replace(/dʒ/g, 'ʤ')
    .replace(/aɪ/g, 'I')
    .replace(/aʊ/g, 'W')
    .replace(/eɪ/g, 'A')
    .replace(/ɔɪ/g, 'Y')
    .replace(/oʊ/g, 'O')
    .replace(/əʊ/g, 'Q')
    .replace(/ɜːɹ/g, 'ɚ');
}
async function asset(key: string) {
  const value = await (await audioDb()).get('assets', key);
  if (!value) throw new Error('Download the local voices again.');
  return value;
}
let session: ort.InferenceSession | undefined;
let styles: Float32Array;
async function load(voice: string) {
  styles = new Float32Array(await asset(voice));
  if (!voice.startsWith('z')) {
    await initialize({
      wasm: new Blob([await asset('phonemes-0.2')], { type: 'application/wasm' }),
      data: new Blob([await asset('data-0.2')]),
      manifest: new Blob([await asset('manifest-0.2')])
    });
  }
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { mjs: new URL(runtimeModule, self.location.href).href };
  ort.env.wasm.wasmBinary = await asset('runtime-1.22');
  return ort.InferenceSession.create(new Uint8Array(await asset('kokoro-v1')), {
    executionProviders: ['wasm'],
    enableCpuMemArena: false,
    enableMemPattern: false,
    graphOptimizationLevel: 'all'
  });
}
async function speak(text: string, voice: string) {
  session ??= await load(voice);
  const ids = Array.from(await phonemes(text, voice), (c) => vocab[c]).filter(Boolean);
  if (!ids.length) throw new Error('Unable to pronounce this passage. Try a different language.');
  const encoder = new Mp3Encoder(1, 24000, 64);
  const parts: BlobPart[] = [];
  for (let i = 0; i < ids.length; i += 510) {
    const tokens = ids.slice(i, i + 510);
    const offset = (tokens.length - 1) * 256;
    const result = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from([0, ...tokens, 0], BigInt), [
        1,
        tokens.length + 2
      ]),
      speed: new ort.Tensor('float32', Float32Array.of(1), [1]),
      style: new ort.Tensor('float32', styles.slice(offset, offset + 256), [1, 256])
    });
    const samples = result[session.outputNames[0]].data as Float32Array;
    for (let n = 0; n < samples.length; n += 1152) {
      const pcm = Int16Array.from(samples.subarray(n, n + 1152), (s) => Math.max(-1, Math.min(1, s)) * 32767);
      parts.push(new Uint8Array(encoder.encodeBuffer(pcm)));
    }
  }
  parts.push(new Uint8Array(encoder.flush()));
  return new Blob(parts, { type: 'audio/mpeg' });
}
self.onmessage = async ({ data }) => {
  try {
    self.postMessage(await speak(data.text, data.voice));
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : 'Could not run Kokoro on this device.' });
  }
};

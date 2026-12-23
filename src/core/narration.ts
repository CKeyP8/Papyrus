import { languageOf } from './language';
import { libraryTitle, planArticle, translatedView } from './translation';
import type { PapyrusDocument } from './types';

export const languages = { en: 'English', fr: 'French', zh: 'Chinese (Mandarin)' };
export type Language = keyof typeof languages;
export const engines = {
  device: 'System voices',
  kokoro: 'Kokoro · OpenRouter',
  local: 'Kokoro · On this device',
  fish: 'Fish Audio S3 Pro · Free',
  voxtral: 'Voxtral Mini 3.1 · OpenRouter'
};
export type Engine = keyof typeof engines;
export interface Narrator {
  engine: Engine;
  language: Language;
  voice: string;
}
export type Source = 'original' | 'translated' | 'summary' | 'summary-en';
export const models = {
  kokoro: 'hexgrad/kokoro-82m',
  fish: 'fish-audio/s3-pro:free',
  voxtral: 'mistralai/voxtral-mini-tts-3-1'
};
export const examples = {
  en: 'At sunrise, the train crossed the river.',
  fr: 'À l’aube, le train traverse la rivière.',
  zh: '清晨，火车驶过了大桥。'
};
const presets = {
  en: {
    af_heart: 'Heart · US',
    am_michael: 'Michael · US',
    af_bella: 'Bella · US',
    bf_emma: 'Emma · UK',
    bm_george: 'George · UK'
  },
  fr: { ff_siwis: 'Siwis · France' },
  zh: { zf_xiaobei: 'Xiaobei · Mandarin', zm_yunxi: 'Yunxi · Mandarin', zf_xiaoxiao: 'Xiaoxiao · Mandarin' }
};
export function voices(engine: Engine, lang: Language): Record<string, string> {
  if (engine === 'device') return { '': 'Automatic' };
  if (engine === 'fish') return { '': 'Provider default' };
  if (engine === 'voxtral')
    return lang === 'en'
      ? { en_paul_neutral: 'Paul', gb_jane_neutral: 'Jane', gb_oliver_neutral: 'Oliver' }
      : lang === 'fr'
        ? { fr_marie_neutral: 'Marie' }
        : { voice_3150: 'Multilingual' };
  return presets[lang];
}
export function pickVoice(
  engine: Engine,
  language: Language,
  preferences?: Record<string, string>
): Narrator {
  const options = voices(engine, language);
  const chosen = preferences?.[engine + language];
  return {
    engine,
    language,
    voice: chosen && Object.hasOwn(options, chosen) ? chosen : Object.keys(options)[0]
  };
}
export function cloud(engine: Engine) {
  return engine in models;
}
export function estimate(engine: Engine, characters: number) {
  if (engine === 'fish') return 'Free tier · limits apply';
  if (engine === 'device' || engine === 'local') return 'On device · no AI fees';
  const amount = (characters * (engine === 'kokoro' ? 0.99 : 13)) / 1e6;
  return (
    (amount < 0.0001 ? 'Under $0.0001 at base rate' : 'From $' + amount.toFixed(amount < 0.01 ? 4 : 2)) +
    ' · provider rates vary'
  );
}
export function detectVoice(text: string): Language {
  const han = text.match(/\p{Script=Han}/gu)?.length || 0;
  if (han && han * 4 >= (text.match(/\p{L}/gu)?.length || 0)) return 'zh';
  return languageOf(text) === 'French' ||
    /\b(bonjour|merci|une|les|des|avec|dans|nous|vous)\b/i.test(text.slice(0, 95))
    ? 'fr'
    : 'en';
}
export interface Passage {
  text: string;
  chapter: number;
  paragraph: number;
}
export interface Reading {
  docId: string;
  title: string;
  label: string;
  source: Source;
  passages: Passage[];
}
export function reading(doc: PapyrusDocument, source: Source, start: number, throughEnd: boolean): Reading {
  const passages: Passage[] = [];
  let title = doc.title;
  let label = doc.kind === 'article' ? 'Article' : (doc.kind === 'pdf' ? 'Page ' : 'Chapter ') + (start + 1);
  if (source.startsWith('summary')) {
    label = 'Summary';
    const summary = source === 'summary-en' ? doc.summary?.english : doc.summary;
    if (summary)
      passages.push({
        text: [summary.tldr, ...(summary.bullets || [])].join('\n'),
        chapter: -1,
        paragraph: -1
      });
    if (source === 'summary-en') title = libraryTitle(doc);
  } else {
    let chapters = doc.chapters;
    if (source === 'translated' && doc.englishTranslation) {
      const plan = planArticle(title, chapters);
      if (plan.parts.length !== doc.englishTranslation.parts.length)
        throw new Error('Finish translating before listening in English.');
      const view = translatedView(title, chapters, plan, doc.englishTranslation.parts, 'translated');
      chapters = view.chapters;
      title = view.title;
    }
    if (doc.kind === 'article') start = 0;
    else if (throughEnd) label += ' to end';
    const end = throughEnd || doc.kind === 'article' ? chapters.length : start + 1;
    for (let i = start; i < end; i++) {
      chapters[i]?.paragraphs.forEach((p, paragraph) => {
        if (p.text?.trim() && !p.imageUrl) passages.push({ text: p.text.trim(), chapter: i, paragraph });
      });
    }
  }
  return { docId: doc.id, title, label, source, passages };
}

// Split on natural boundaries and keep the original paragraph coordinates.
export function segments(read: Reading, narrator: Narrator) {
  // Bound the peak working set of the WASM model on mobile.
  const max =
    narrator.engine === 'local'
      ? narrator.language === 'zh'
        ? 32
        : 110
      : narrator.language === 'zh'
        ? 125
        : 420;
  const result: Passage[] = [];
  for (const passage of read.passages) {
    const chars = Array.from(passage.text);
    for (let i = 0; i < chars.length; ) {
      let end = Math.min(i + max, chars.length);
      if (end < chars.length) {
        const min = i + Math.floor(max * 0.45);
        for (const pattern of [/[。！？.!?;\n]/, /[\s，、,]/]) {
          let n = end;
          while (n > min && !pattern.test(chars[n - 1])) n--;
          if (n > min) {
            end = n;
            break;
          }
        }
      }
      const text = chars.slice(i, end).join('').trim();
      if (text && /[\p{L}\p{N}]/u.test(text)) result.push({ ...passage, text });
      i = end;
    }
  }
  return result;
}

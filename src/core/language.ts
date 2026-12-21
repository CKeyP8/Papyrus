import { francAll } from 'franc-min';

/** Detect locally. Short clips and mixed-language text can still be translated manually. */
export function languageOf(sample: string) {
  const text = sample.replace(/https?:\/\/\S+|@\w+/g, '').trim().slice(0, 2048);
  const letters = text.match(/\p{L}/gu)?.length || 0;
  if (letters < 6 || (letters < 24 && /\p{Script=Latin}/u.test(text))) return;
  const [[code], second] = francAll(text, { minLength: 6 });
  // Repeated trigrams compress the score gap in longer samples. Use it
  // only to avoid claiming a language for an ambiguous short post.
  if (code === 'und' || (letters < 120 && second && second[1] > 0.94)) return;
  const language = /\p{Script=Hiragana}|\p{Script=Katakana}/u.test(text) && code === 'cmn' ? 'jpn' : code;
  try {
    return new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(language);
  } catch {
    return;
  }
}

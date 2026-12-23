import { useEffect, useRef, useState } from 'react';
import { usePapyrusStore } from '../core/store';
import {
  cloud,
  engines,
  estimate,
  examples,
  languages,
  pickVoice,
  voices,
  type Engine,
  type Language
} from '../core/narration';
import { audioDb, eraseAudio, type Track } from '../platform/audioStorage';
import { installVoices, voiceInstalled } from '../platform/localVoice';
import { mp3Frames, synthesize } from '../platform/narration';
import type { ReaderSettings } from '../core/types';

export const speechKey = (s: ReaderSettings) =>
  s.openRouterSpeechKey?.trim() || (s.ai.provider === 'openrouter' ? s.ai.apiKey.trim() : '');
export const sizeLabel = (n: number) =>
  n < 1000000 ? Math.ceil(n / 1000) + ' KB' : (n / 1000000).toFixed(1) + ' MB';
export const voiceLabel = (track: Track) => {
  const { engine, language, voice } = track.narrator;
  return (
    languages[language] +
    ' · ' +
    (voices(engine, language)[voice] || voice) +
    ' · ' +
    engines[engine].split(' · ')[0]
  );
};
export function VoiceOptions({
  language,
  changeLanguage,
  disabled,
  onReady,
  onPreview
}: {
  language?: Language;
  changeLanguage?: (v: Language) => void;
  disabled?: boolean;
  onReady?: (ready: boolean) => void;
  onPreview?: () => void;
}) {
  const settings = usePapyrusStore((s) => s.settings);
  const update = usePapyrusStore((s) => s.updateSettings);
  const lang = language || settings.voiceLanguage || 'en';
  const engine = settings.narrator || 'device';
  const narrator = pickVoice(engine, lang, settings.narrationVoices);
  const options = voices(engine, lang);
  const key = speechKey(settings);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const controller = useRef<AbortController | null>(null);
  const ready = engine === 'local' ? installed : !cloud(engine) || !!key;
  useEffect(() => {
    onReady?.(ready && !busy);
  }, [ready, busy, onReady]);
  useEffect(() => {
    voiceInstalled()
      .then(setInstalled)
      .catch(() => setError('Cannot access offline storage.'));
    return () => controller.current?.abort();
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview]
  );
  useEffect(() => {
    setPreview('');
    setError('');
  }, [engine, lang, narrator.voice, disabled]);

  async function run(task: 'install' | 'preview' | 'remove') {
    const handle = new AbortController();
    controller.current = handle;
    setError('');
    setPreview('');
    setBusy(task === 'preview' ? 'Preparing sample…' : 'Updating voices…');
    try {
      if (task === 'remove') {
        await (await audioDb()).clear('assets');
        setInstalled(false);
      } else if (task === 'install') {
        await installVoices(handle.signal, setBusy);
        setInstalled(true);
      } else {
        onPreview?.();
        await synthesize(narrator, key, handle.signal, async (speak) => {
          const { audio } = await mp3Frames(await speak(examples[lang]));
          if (!handle.signal.aborted) setPreview(URL.createObjectURL(audio));
        });
      }
    } catch (e) {
      if (!handle.signal.aborted) setError(e instanceof Error ? e.message : 'Voice unavailable.');
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="voice-options">
      <fieldset disabled={disabled || !!busy}>
        <label>
          Narration
          <select
            aria-label="Narration engine"
            value={engine}
            onChange={(e) => update({ narrator: e.target.value as Engine })}
          >
            {Object.entries(engines).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {(engine !== 'device' || language) && (
          <div className="flex gap-2">
            <label className="flex-1 min-w-0">
              Language
              <select
                aria-label="Voice language"
                value={lang}
                onChange={(e) => {
                  const value = e.target.value as Language;
                  if (changeLanguage) changeLanguage(value);
                  else update({ voiceLanguage: value });
                }}
              >
                {Object.entries(languages).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {engine !== 'device' && (
              <label className="flex-1 min-w-0">
                Voice
                <select
                  aria-label="Narration voice"
                  value={narrator.voice}
                  onChange={(e) =>
                    update({
                      narrationVoices: { ...settings.narrationVoices, [engine + lang]: e.target.value }
                    })
                  }
                >
                  {Object.entries(options).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        {engine === 'device' && (
          <p>For lock-screen playback and downloads, choose Kokoro or another AI voice.</p>
        )}
        {cloud(engine) && (
          <>
            <p>
              OpenRouter and the voice provider receive text when you generate audio. Previews send only a
              sample.
            </p>
            {settings.ai.provider === 'openrouter' && settings.ai.apiKey && !settings.openRouterSpeechKey ? (
              <p>Using the OpenRouter key from AI settings.</p>
            ) : (
              <input
                type="password"
                aria-label="OpenRouter speech key"
                autoComplete="off"
                placeholder="OpenRouter API key for speech"
                value={settings.openRouterSpeechKey || ''}
                onChange={(e) => update({ openRouterSpeechKey: e.target.value })}
              />
            )}
          </>
        )}
        {engine === 'local' && (
          <>
            <p>
              {installed ? 'Offline voices installed' : 'Download once over Wi-Fi to generate audio offline.'}{' '}
              · English, French and Mandarin. Experimental on iPhone. Long chapters may take time.
            </p>
            {!installed && (
              <button type="button" onClick={() => run('install')}>
                Download voices · ~120 MB
              </button>
            )}
            {!language && (
              <button type="button" onClick={() => run('remove')}>
                Remove voice files
              </button>
            )}
            {!language && (
              <a
                className="underline text-xs"
                href="./audio-licenses/index.txt"
                target="_blank"
                rel="noreferrer"
              >
                Voice credits and licenses
              </a>
            )}
          </>
        )}
        {engine !== 'device' && ready && (
          <button type="button" onClick={() => run('preview')}>
            Preview voice{cloud(engine) && ' · ' + estimate(engine, examples[lang].length).split(' · ')[0]}
          </button>
        )}
      </fieldset>
      {busy && <button onClick={() => controller.current?.abort()}>{busy} · Cancel</button>}
      {error && <p role="alert">{error}</p>}
      {preview && <audio aria-label="Voice sample" className="w-full" src={preview} controls autoPlay />}
    </div>
  );
}

export function AudioStorage() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const showToast = usePapyrusStore((s) => s.showToast);
  useEffect(() => {
    audioDb()
      .then((db) => db.getAll('tracks'))
      .then(setTracks)
      .catch(() => {});
  }, []);
  if (!tracks.length) return null;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer">
        Saved audio · {sizeLabel(tracks.reduce((n, t) => n + t.size, 0))}
      </summary>
      {tracks.map((t) => (
        <div key={t.id} className="flex items-center justify-between gap-2 py-2">
          <span className="min-w-0">
            <strong className="block truncate">{t.title}</strong>
            {t.label} · {voiceLabel(t)} · {sizeLabel(t.size)}
          </span>
          <button
            className="p-2"
            onClick={async () => {
              if (!confirm('Delete this recording from Papyrus?')) return;
              try {
                await eraseAudio(t.id);
                setTracks((items) => items.filter((item) => item.id !== t.id));
              } catch {
                showToast('Could not remove this recording.');
              }
            }}
          >
            Delete
          </button>
        </div>
      ))}
    </details>
  );
}

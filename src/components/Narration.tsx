import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Headphones, Pause, Play, X } from 'lucide-react';
import type { ThemePalette } from '../core/themes';
import type { PapyrusDocument } from '../core/types';
import { usePapyrusStore } from '../core/store';
import {
  detectVoice,
  estimate,
  pickVoice,
  reading,
  segments,
  type Language,
  type Reading,
  type Source
} from '../core/narration';
import { audioDb, eraseAudio, recording, type Cue, type Track } from '../platform/audioStorage';
import { generate, trackFor } from '../platform/narration';
import { VoiceOptions, speechKey, sizeLabel, voiceLabel } from './VoiceOptions';
import { clock, useRecording } from './useRecording';
import './narration.css';

const names = {
  original: 'Original',
  translated: 'English translation',
  summary: 'Summary',
  'summary-en': 'English summary'
};
const complete = (t: Track) => !!t.total && t.cues.length === t.total;

async function exportAudio(t: Track) {
  const file = new File(
    [await recording(t)],
    (t.title.slice(0, 90) + ' - ' + t.label + ' - ' + names[t.source]).replace(/[\\/:*?"<>|]/g, '-') + '.mp3',
    { type: 'audio/mpeg' }
  );
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.download = file.name;
  a.href = URL.createObjectURL(file);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

interface Props {
  doc: PapyrusDocument;
  chapter: number;
  translated: boolean;
  theme: ThemePalette;
  open: boolean;
  show: (visible: boolean) => void;
  follow: (cue?: Cue) => void;
  startSystem: (read: Reading, language: Language) => void;
  requested?: Source;
}
export function Narration({
  doc,
  chapter,
  translated,
  theme,
  open,
  show,
  follow,
  startSystem,
  requested
}: Props) {
  const settings = usePapyrusStore((s) => s.settings);
  const update = usePapyrusStore((s) => s.updateSettings);
  const engine = settings.narrator || 'device';
  const [source, setSource] = useState<Source>(
    requested || (translated && doc.translationMode === 'translated' ? 'translated' : 'original')
  );
  const [start, setStart] = useState(chapter);
  const [through, setThrough] = useState(false);
  const [language, setLanguage] = useState<Language>();
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [selected, setSelected] = useState<Track>();
  const controller = useRef<AbortController | null>(null);
  const player = useRecording(follow, setMessage);
  const playing = player.track;
  const article = doc.kind === 'article';
  const system = engine === 'device';
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    []
  );
  useEffect(() => {
    if (!open || busy) return;
    if (requested) {
      setSource(requested);
      setLanguage(undefined);
    } else if (!article && !playing) setStart(chapter);
    else if (article && !playing) {
      setSource(translated && doc.translationMode === 'translated' ? 'translated' : 'original');
      setLanguage(undefined);
    }
  }, [open, requested]);
  useEffect(() => {
    if (!open) return;
    audioDb()
      .then((db) => db.getAll('tracks'))
      .then((items) => setTracks(items.filter((t) => t.docId === doc.id)))
      .catch(() => setMessage('Offline storage unavailable.'));
  }, [doc.id, open]);
  const current = source === 'translated' && !translated ? 'original' : source;
  const read = useMemo(
    () => reading(doc, current, start, through),
    [doc.id, doc.title, doc.chapters, doc.englishTranslation, doc.summary, current, start, through]
  );
  const detected = useMemo(
    () =>
      current === 'translated' || current === 'summary-en'
        ? 'en'
        : detectVoice(
            read.passages
              .slice(0, 12)
              .map((p) => p.text)
              .join(' ')
              .slice(0, 2048)
          ),
    [read]
  );
  const narrator = useMemo(
    () => pickVoice(engine, language || detected, settings.narrationVoices),
    [engine, language, detected, settings.narrationVoices]
  );
  const clips = useMemo(() => segments(read, narrator), [read, narrator]);
  useEffect(() => {
    let active = true;
    setSelected(undefined);
    if (!system && clips.length)
      trackFor(read, clips, narrator)
        .then((t) => {
          if (active) setSelected(t);
        })
        .catch(() => setMessage('Cannot open audio storage. Check the available space.'));
    return () => {
      active = false;
    };
  }, [read, clips, narrator, system]);
  const count = selected?.cues.length || 0;
  const done = selected && complete(selected);
  const chars = useMemo(() => clips.slice(count).reduce((sum, p) => sum + p.text.length, 0), [clips, count]);
  const style = {
    background: theme.card,
    color: theme.text,
    '--voice-accent': theme.accent,
    '--voice-ink': theme.onAccent
  } as React.CSSProperties;
  const describe = (t: Track) => names[t.source] + ' · ' + t.label + ' · ' + voiceLabel(t);

  async function prepare(autoplay: boolean) {
    if (!selected || busy || !ready || !clips.length) return;
    const handle = new AbortController();
    controller.current = handle;
    setBusy(true);
    setMessage('');
    player.stop();
    try {
      const track = await trackFor(read, clips, narrator);
      let started = false;
      if (autoplay && track.cues.length) {
        started = true;
        await player.load(track, true);
      }
      await generate(track, clips, speechKey(settings), handle.signal, (t) => {
        if (handle.signal.aborted) return;
        setSelected(t);
        setTracks((items) => [t, ...items.filter((item) => item.id !== t.id)]);
        if (autoplay) {
          player.extend(t);
          if (!started) {
            started = true;
            void player.load(t, true);
          }
        }
      });
      if (!autoplay) await player.load(await trackFor(read, clips, narrator), false);
    } catch (e) {
      if (!handle.signal.aborted)
        setMessage(
          e instanceof DOMException && e.name === 'QuotaExceededError'
            ? 'Storage full. Remove saved audio in Settings.'
            : e instanceof Error
              ? e.message
              : 'Could not finish the recording.'
        );
    } finally {
      if (handle.signal.aborted) {
        const latest = await trackFor(read, clips, narrator).catch(() => null);
        if (latest) setSelected(latest);
      }
      setBusy(false);
      controller.current = null;
    }
  }
  async function remove(t: Track) {
    if (!confirm('Delete this recording from Papyrus?')) return;
    if (playing?.id === t.id) player.stop();
    try {
      await eraseAudio(t.id);
      setTracks((items) => items.filter((item) => item.id !== t.id));
      if (t.id === selected?.id) setSelected(await trackFor(read, clips, narrator));
    } catch {
      setMessage('Unable to delete recording.');
    }
  }
  const play = (t: Track) => {
    setMessage('');
    void player.load(t, true);
  };
  const toggle = (
    <button
      className="primary"
      onClick={() => {
        setMessage('');
        player.toggle();
      }}
      aria-label={player.playing ? 'Pause audio' : 'Play audio'}
    >
      {player.playing ? <Pause size={19} /> : <Play size={19} />}
    </button>
  );
  return (
    <>
      <audio ref={player.ref} preload="auto" aria-label="Papyrus recording" />
      {!open && (playing || busy) && (
        <div
          className="listen-mini listen-row fixed z-40 left-3 right-3 max-w-xl mx-auto rounded-2xl p-2"
          style={style}
        >
          {playing && toggle}
          <button className="min-w-0 truncate flex-1" onClick={() => show(true)}>
            {busy
              ? 'Preparing ' + count + ' / ' + clips.length
              : playing &&
                clock(player.seconds) + ' / ' + clock(playing.seconds) + ' · ' + names[playing.source]}
          </button>
          <button
            aria-label="Close audio"
            onClick={() => {
              controller.current?.abort();
              player.stop();
            }}
          >
            <X size={18} />
          </button>
        </div>
      )}
      {open && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 font-ui"
          onClick={() => show(false)}
        >
          <div
            role="dialog"
            aria-label="Listen"
            className="listen-panel anim-sheet w-full max-w-xl mx-auto rounded-t-[26px] px-4 pt-3"
            style={style}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="listen-row">
              <h2 className="flex gap-2 items-center font-semibold text-lg">
                <Headphones size={18} />
                Listen
              </h2>
              <button onClick={() => show(false)}>{playing || busy ? 'Minimize' : 'Done'}</button>
            </div>
            {playing && (
              <section className="rounded-2xl grid gap-2 p-3" style={{ background: theme.surface }}>
                <div className="listen-row">
                  <strong>{describe(playing)}</strong>
                  <button onClick={player.stop} aria-label="Stop audio">
                    <X size={15} />
                  </button>
                </div>
                <input
                  aria-label="Audio position"
                  type="range"
                  min={0}
                  max={playing.seconds}
                  step=".1"
                  value={player.seconds}
                  onChange={(e) => player.seek(Number(e.target.value) - player.seconds)}
                />
                <div className="listen-row tabular-nums">
                  {clock(player.seconds)}
                  <button aria-label="Back 15 seconds" onClick={() => player.seek(-15)}>
                    −15
                  </button>
                  {toggle}
                  <button aria-label="Forward 15 seconds" onClick={() => player.seek(15)}>
                    +15
                  </button>
                  {clock(playing.seconds)}
                </div>
                <div className="listen-row">
                  <select
                    aria-label="Playback speed"
                    value={player.rate}
                    onChange={(e) => update({ speechRate: Number(e.target.value) })}
                  >
                    {[0.75, 0.85, 1, 1.15, 1.25, 1.5, 1.75, 2].map((n) => (
                      <option key={n} value={n}>
                        {n}×
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Sleep timer"
                    value={player.sleep}
                    onChange={(e) => player.setSleep(Number(e.target.value))}
                  >
                    {[0, 10, 20, 30, 45, 60].map((n) => (
                      <option key={n} value={n}>
                        {n ? 'Sleep in ' + n + ' min' : 'Sleep timer off'}
                      </option>
                    ))}
                  </select>
                </div>
                <p>
                  {complete(playing)
                    ? 'Saved offline · Ready for the lock screen.'
                    : 'Playing a partial track. Switch to the full track before locking.'}
                </p>
              </section>
            )}
            {message && <p role="alert">{message}</p>}
            {article ? (
              <label>
                Read aloud
                <select
                  aria-label="Audio source"
                  disabled={busy}
                  value={current}
                  onChange={(e) => {
                    setSource(e.target.value as Source);
                    setLanguage(undefined);
                    setMessage('');
                  }}
                >
                  <option value="original">Original</option>
                  {translated && <option value="translated">{names.translated}</option>}
                  {doc.summary && <option value="summary">{names.summary}</option>}
                  {doc.summary?.english && <option value="summary-en">{names['summary-en']}</option>}
                </select>
              </label>
            ) : (
              <>
                <select
                  aria-label="Start reading at"
                  value={start}
                  disabled={busy}
                  onChange={(e) => {
                    setStart(Number(e.target.value));
                    setLanguage(undefined);
                  }}
                >
                  {doc.chapters.map((c, i) => (
                    <option key={i} value={i}>
                      {i + 1} · {c.title || 'Section'}
                    </option>
                  ))}
                </select>
                {start < doc.chapters.length - 1 && (
                  <label>
                    <input
                      type="checkbox"
                      checked={through}
                      disabled={busy}
                      onChange={(e) => setThrough(e.target.checked)}
                    />{' '}
                    Continue through the end of the book
                  </label>
                )}
              </>
            )}
            <VoiceOptions
              language={narrator.language}
              changeLanguage={setLanguage}
              disabled={busy}
              onReady={setReady}
              onPreview={() => player.ref.current?.pause()}
            />
            {!clips.length ? (
              <p>No readable text here. Select a section with text.</p>
            ) : system ? (
              <button
                className="primary"
                onClick={() => {
                  player.stop();
                  startSystem(read, narrator.language);
                }}
              >
                Read with system voice
              </button>
            ) : busy ? (
              <>
                <progress className="w-full" value={count} max={clips.length} />
                <p>
                  Preparing {count} of {clips.length}. Keep Papyrus open until the full track is ready.
                </p>
                <button onClick={() => controller.current?.abort()}>Stop download</button>
              </>
            ) : done ? (
              <>
                <p>
                  Saved offline · {sizeLabel(selected.size)} · {clock(selected.seconds)}
                </p>
                {(!playing || playing.id !== selected.id || !complete(playing)) && (
                  <button className="primary" onClick={() => play(selected)}>
                    Play full recording
                  </button>
                )}
                <button
                  onClick={() => exportAudio(selected).catch(() => setMessage('Unable to export audio.'))}
                >
                  Save MP3 to Files
                </button>
              </>
            ) : (
              <>
                <p>
                  {chars.toLocaleString()} characters · {estimate(engine, chars)}
                </p>
                <div className="listen-row">
                  <button className="flex-1" disabled={!ready || !selected} onClick={() => prepare(true)}>
                    Listen now
                  </button>
                  <button
                    className="primary flex-1"
                    disabled={!ready || !selected}
                    onClick={() => prepare(false)}
                  >
                    {count ? 'Resume download' : 'Download audio'}
                  </button>
                </div>
                <p>
                  Both options save audio. For the lock screen, download the full track first, then tap Play.
                </p>
              </>
            )}
            {!!tracks.length && (
              <details>
                <summary className="cursor-pointer py-2 font-semibold">
                  Saved recordings ({tracks.length})
                </summary>
                {tracks.map((t) => (
                  <div className="grid gap-2 border-t py-2" style={{ borderColor: theme.border }} key={t.id}>
                    <div>
                      {describe(t)} · {sizeLabel(t.size)}
                      {!complete(t) && ' · Partial'}
                    </div>
                    <div className="listen-row">
                      <button disabled={busy} onClick={() => play(t)}>
                        Play saved
                      </button>
                      {complete(t) && (
                        <button
                          onClick={() => exportAudio(t).catch(() => setMessage('Unable to export audio.'))}
                        >
                          Save MP3
                        </button>
                      )}
                      <button disabled={busy} onClick={() => remove(t)}>
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
              </details>
            )}
          </div>
        </div>
      )}
    </>
  );
}

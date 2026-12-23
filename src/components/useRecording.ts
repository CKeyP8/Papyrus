import { useEffect, useRef, useState } from 'react';
import { positionKey, recording, type Cue, type Track } from '../platform/audioStorage';
import { usePapyrusStore } from '../core/store';

export function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

// Use one native media element and one URL for the entire saved recording.
// A completed track needs no JavaScript or network round trips between passages.
export function useRecording(follow: (cue?: Cue) => void, report: (message: string) => void) {
  const rate = usePapyrusStore((s) => s.settings.speechRate);
  const [track, setTrack] = useState<Track>();
  const [playing, setPlaying] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [sleep, setSleep] = useState(0);
  const ref = useRef<HTMLAudioElement>(null);
  const current = useRef<Track | undefined>(undefined);
  const lastCue = useRef<Cue | undefined>(undefined);
  const latest = useRef<Track | undefined>(undefined);
  const waiting = useRef(false);
  const version = useRef(0);
  const callbacks = useRef({ follow, report, rate });
  callbacks.current = { follow, report, rate };

  function cue(value?: Cue) {
    if (lastCue.current === value) return;
    lastCue.current = value;
    callbacks.current.follow(value);
  }
  function save() {
    const a = ref.current,
      t = current.current;
    if (!a || !t || !a.readyState || a.seeking) return;
    const done = a.ended && t.total === t.cues.length;
    try {
      localStorage.setItem(positionKey(t.id), String(done ? 0 : a.currentTime));
    } catch {
      /* Private mode */
    }
  }
  function stop() {
    version.current++;
    waiting.current = false;
    latest.current = undefined;
    const a = ref.current;
    save();
    current.current = undefined;
    if (a?.src) {
      a.pause();
      URL.revokeObjectURL(a.src);
      a.removeAttribute('src');
      a.load();
    }
    setPlaying(false);
    setTrack(undefined);
    setSeconds(0);
    setSleep(0);
    cue();
  }
  function play() {
    const a = ref.current;
    if (!a?.src) return;
    const request = version.current;
    a.play().catch((e) => {
      if (request === version.current && e.name !== 'AbortError')
        callbacks.current.report('Tap Play to start the recording.');
    });
  }
  async function load(t: Track, autoplay: boolean, position?: number) {
    const request = ++version.current;
    waiting.current = false;
    try {
      const blob = await recording(t);
      const a = ref.current;
      if (!a || request !== version.current) return;
      save();
      if (a.src) {
        a.pause();
        URL.revokeObjectURL(a.src);
      }
      let start = position ?? 0;
      if (position === undefined) {
        try {
          start = Number(localStorage.getItem(positionKey(t.id))) || 0;
        } catch {
          /* Private mode */
        }
      }
      if (start >= t.seconds) start = 0;
      setSeconds(start);
      setTrack(t);
      current.current = t;
      a.onloadedmetadata = () => {
        if (request !== version.current) return;
        a.playbackRate = callbacks.current.rate;
        if (start && start < a.duration) a.currentTime = start;
      };
      a.src = URL.createObjectURL(blob);
      a.defaultPlaybackRate = callbacks.current.rate;
      a.load();
      if (autoplay) play();
    } catch {
      callbacks.current.report('Cannot open this recording. Try downloading it again.');
    }
  }
  // While generating, continue with newly available passages when the
  // previous snapshot ends. Once ready, play the rest as a single file.
  function extend(t: Track) {
    latest.current = t;
    const old = current.current;
    if (old?.id === t.id && waiting.current && t.cues.length > old.cues.length) {
      void load(t, true, old.seconds);
    }
  }
  function seek(delta: number) {
    const a = ref.current;
    if (a && isFinite(a.duration)) a.currentTime = Math.min(a.duration, Math.max(0, a.currentTime + delta));
  }
  useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate;
  }, [rate]);
  useEffect(() => {
    const a = ref.current!;
    function update() {
      const t = current.current;
      if (!t) return;
      setSeconds(a.currentTime);
      save();
      if (!a.paused && !document.hidden) {
        let n = t.cues.length - 1;
        while (n > 0 && t.cues[n].start > a.currentTime) n--;
        cue(t.cues[n]);
      }
      if ('mediaSession' in navigator && isFinite(a.duration) && a.duration > 0) {
        try {
          navigator.mediaSession.setPositionState({
            duration: a.duration,
            position: Math.min(a.duration, a.currentTime),
            playbackRate: a.playbackRate
          });
        } catch {
          /* Older Safari */
        }
      }
    }
    a.onseeked = a.ontimeupdate = update;
    a.onplay = () => {
      setPlaying(true);
      update();
    };
    a.onpause = () => {
      setPlaying(false);
      save();
      cue();
    };
    a.onended = () => {
      const t = current.current;
      if (!t) return;
      save();
      if (t.cues.length < t.total) {
        waiting.current = true;
        if (latest.current) extend(latest.current);
      } else {
        setSleep(0);
        setSeconds(0);
      }
    };
    a.onerror = () => {
      if (a.src) callbacks.current.report('Playback failed. Try saving the MP3 to Files.');
    };
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pagehide', save);
    return () => {
      version.current++;
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pagehide', save);
      a.onplay = a.onpause = a.onseeked = a.ontimeupdate = a.onended = a.onerror = a.onloadedmetadata = null;
      if (a.src) {
        a.pause();
        URL.revokeObjectURL(a.src);
        a.removeAttribute('src');
        a.load();
      }
    };
  }, []);
  useEffect(() => {
    if (!track) return;
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    const previous = session?.type;
    try {
      if (session) session.type = 'playback';
    } catch {
      /* Optional on iOS */
    }
    const media = navigator.mediaSession;
    const actions: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', play],
      ['pause', () => ref.current?.pause()],
      ['seekbackward', (e) => seek(-(e.seekOffset || 15))],
      ['seekforward', (e) => seek(e.seekOffset || 15)],
      [
        'seekto',
        (e) => {
          if (ref.current && e.seekTime !== undefined) ref.current.currentTime = e.seekTime;
        }
      ]
    ];
    if (media) {
      try {
        if (typeof MediaMetadata !== 'undefined')
          media.metadata = new MediaMetadata({
            title: track.title,
            artist: 'Papyrus · ' + track.label,
            artwork: [
              {
                src: new URL('./icons/icon-512.png', document.baseURI).href,
                sizes: '512x512',
                type: 'image/png'
              }
            ]
          });
      } catch {
        /* Keep audio playable if artwork is unsupported. */
      }
      for (const [name, handler] of actions)
        try {
          media.setActionHandler(name, handler);
        } catch {
          /* Unsupported action */
        }
    }
    return () => {
      try {
        if (session && previous) session.type = previous;
      } catch {
        /* Optional */
      }
      if (!media) return;
      try {
        media.metadata = null;
        media.setPositionState();
      } catch {
        /* Older Safari */
      }
      for (const [name] of actions)
        try {
          media.setActionHandler(name, null);
        } catch {
          /* Unsupported action */
        }
    };
  }, [track]);
  useEffect(() => {
    if (!sleep) return;
    const timer = setTimeout(() => {
      waiting.current = false;
      ref.current?.pause();
      setSleep(0);
    }, sleep * 60000);
    return () => clearTimeout(timer);
  }, [sleep]);
  return {
    ref,
    track,
    seconds,
    playing,
    rate,
    sleep,
    setSleep,
    load,
    extend,
    seek,
    stop,
    toggle: () => (ref.current?.paused ? play() : ref.current?.pause())
  };
}

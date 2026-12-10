/**
 * Papyrus Speech Engine (Platform Adapter)
 * Phase 1: Native iOS / Browser SpeechSynthesis with automatic preference for Apple Enhanced/Premium voices
 *          + Screen Wake Lock while listening.
 * Phase 2: Ready to plug in On-Device Neural Voices (Kokoro-82M via kokoro-js / sherpa-onnx in Expo)
 *          using the exact same start/pause/resume/stop interface.
 */

export interface SpeechCallbacks {
  onParagraphChange: (index: number) => void;
  onStateChange: (playing: boolean) => void;
  onFinish: () => void;
}

class PapyrusSpeechEngine {
  private queue: string[] = [];
  private currentIdx = 0;
  private rate = 1.0;
  private preferredVoiceURI = '';
  private playing = false;
  private callbacks: SpeechCallbacks | null = null;
  private wakeLock: WakeLockSentinel | null = null;

  getAvailableVoices(): SpeechSynthesisVoice[] {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
    const voices = window.speechSynthesis.getVoices();
    // Sort Apple Enhanced / Premium / English voices to the top
    return [...voices].sort((a, b) => {
      const score = (v: SpeechSynthesisVoice) => {
        let s = 0;
        if (/premium/i.test(v.name)) s += 100;
        if (/enhanced/i.test(v.name)) s += 70;
        if (/ava|zoe|samantha|jamie|daniel|siri/i.test(v.name)) s += 30;
        if (v.lang.toLowerCase().startsWith('en')) s += 20;
        if (v.localService) s += 10;
        return s;
      };
      return score(b) - score(a);
    });
  }

  private pickBestVoice(): SpeechSynthesisVoice | null {
    const voices = this.getAvailableVoices();
    if (voices.length === 0) return null;
    if (this.preferredVoiceURI) {
      const exact = voices.find((v) => v.voiceURI === this.preferredVoiceURI);
      if (exact) return exact;
    }
    return voices[0];
  }

  private async requestWakeLock() {
    try {
      if ('wakeLock' in navigator && navigator.wakeLock) {
        this.wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch {
      // Ignore if unsupported or battery saver blocks Wake Lock
    }
  }

  private releaseWakeLock() {
    if (this.wakeLock) {
      this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
  }

  start(
    paragraphs: string[],
    startIdx: number,
    rate: number,
    preferredVoiceURI: string,
    callbacks: SpeechCallbacks
  ) {
    this.stop();
    this.queue = paragraphs;
    this.currentIdx = Math.max(0, Math.min(paragraphs.length - 1, startIdx));
    this.rate = rate;
    this.preferredVoiceURI = preferredVoiceURI;
    this.callbacks = callbacks;
    this.playing = true;
    this.callbacks.onStateChange(true);
    this.requestWakeLock();
    this.speakCurrent();
  }

  private speakCurrent() {
    if (!this.playing) return;
    if (this.currentIdx >= this.queue.length) {
      this.stop();
      this.callbacks?.onFinish();
      return;
    }

    const text = (this.queue[this.currentIdx] || '').trim();
    if (!text) {
      this.currentIdx += 1;
      this.speakCurrent();
      return;
    }

    this.callbacks?.onParagraphChange(this.currentIdx);

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      this.stop();
      return;
    }

    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voice = this.pickBestVoice();
    if (voice) utter.voice = voice;
    utter.rate = this.rate;

    utter.onend = () => {
      if (!this.playing) return;
      this.currentIdx += 1;
      this.speakCurrent();
    };

    utter.onerror = (ev) => {
      if (ev.error === 'interrupted' || ev.error === 'canceled') return;
      if (!this.playing) return;
      this.currentIdx += 1;
      this.speakCurrent();
    };

    window.speechSynthesis.speak(utter);
  }

  setRate(rate: number) {
    this.rate = rate;
    if (this.playing) {
      this.speakCurrent();
    }
  }

  setPreferredVoice(uri: string) {
    this.preferredVoiceURI = uri;
    if (this.playing) {
      this.speakCurrent();
    }
  }

  jumpTo(index: number) {
    if (this.queue.length === 0) return;
    this.currentIdx = Math.max(0, Math.min(this.queue.length - 1, index));
    if (this.playing) {
      this.speakCurrent();
    } else {
      this.callbacks?.onParagraphChange(this.currentIdx);
    }
  }

  togglePause() {
    if (this.playing) {
      this.playing = false;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      this.releaseWakeLock();
      this.callbacks?.onStateChange(false);
    } else if (this.queue.length > 0) {
      this.playing = true;
      this.requestWakeLock();
      this.callbacks?.onStateChange(true);
      this.speakCurrent();
    }
  }

  stop() {
    this.playing = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.releaseWakeLock();
    this.callbacks?.onStateChange(false);
  }
}

export const speechEngine = new PapyrusSpeechEngine();

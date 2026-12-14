import type { VoiceActionId, VoiceLang, VoiceLangMode } from './types.js';

export const VOICE_LANGS: readonly VoiceLang[] = ['zh', 'ja', 'en'];

export function normalizeVoiceLangMode(mode: unknown): VoiceLangMode {
  return mode === 'zh' || mode === 'ja' || mode === 'en' || mode === 'random' ? mode : 'ja';
}

export function parseVoiceClipLang(key: string): VoiceLang | null {
  const m = /^voice_.+_(zh|ja|en)$/.exec(key);
  return m ? (m[1] as VoiceLang) : null;
}

export function voiceClipKey(action: VoiceActionId, lang: VoiceLang): string {
  return `voice_${action}_${lang}`;
}

export interface PetAudioOptions {
  /** Initial muted flag (synced with DND / mute toggle). */
  muted?: boolean;
  /** Master volume 0..1 (default 0.75). */
  volume?: number;
  /** Voice selection mode (default 'ja' for VOICEVOX anime girl voices). */
  voiceLang?: VoiceLangMode;
  /** Auto-suspend AudioContext after idle silence so CoreAudio uses 0% idle CPU. */
  idleSuspendMs?: number;
}

export interface PlaySoundOptions {
  /** Per-clip relative volume multiplier (default 1.0). */
  volumeScale?: number;
  /** Minimum ms between repeated plays of the same clip (default 900). */
  cooldownMs?: number;
  /** Bypass per-clip and global cooldowns (used for explicit user clicks & unmute feedback). */
  bypassCooldown?: boolean;
  /** Allow playing even if muted (used for explicit test button if desired). */
  force?: boolean;
}

type AudioContextCtor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/**
 * Lightweight, WKWebView-safe, zero-idle-CPU Web Audio playback engine for Gemini Pet:
 * - Decodes compact M4A clips via `fetch` + `AudioContext.decodeAudioData` (immune to
 *   Tauri custom-scheme Byte-Range quirks that break `<audio>` on macOS WKWebView).
 * - Unlocks cleanly on the first user pointer/keyboard gesture via `ctx.resume()` + silent prime.
 * - Auto-suspends the `AudioContext` after 6s of silence so macOS CoreAudio uses 0% idle CPU.
 * - Single-voice playback with graceful fallback to `HTMLAudioElement` and safe no-op in Node tests.
 */
export class PetAudioEngine {
  private readonly urls: Map<string, string>;
  private readonly bufferCache = new Map<string, Promise<AudioBuffer | null>>();
  private readonly lastPlayedAt = new Map<string, number>();
  private readonly idleSuspendMs: number;

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeSource: AudioBufferSourceNode | null = null;
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;
  private primed = false;
  private _muted: boolean;
  private _volume: number;
  private _voiceLang: VoiceLangMode;
  private randomVoiceCursor = 0;
  private lastAnyPlayAt = 0;
  private playSeq = 0;

  constructor(audioUrls: Map<string, string>, opts: PetAudioOptions = {}) {
    this.urls = new Map(audioUrls);
    this._muted = opts.muted ?? false;
    this._volume = Math.max(0, Math.min(1, opts.volume ?? 0.75));
    this._voiceLang = normalizeVoiceLangMode(opts.voiceLang);
    this.idleSuspendMs = opts.idleSuspendMs ?? 6000;
  }

  get muted(): boolean {
    return this._muted;
  }

  get volume(): number {
    return this._volume;
  }

  get voiceLang(): VoiceLangMode {
    return this._voiceLang;
  }

  setVoiceLang(mode: VoiceLangMode): void {
    const normalized = normalizeVoiceLangMode(mode);
    if (this._voiceLang === normalized) return;
    this._voiceLang = normalized;
    // Cancel any active playback or in-flight decode from the previous language immediately
    this.playSeq += 1;
    this.stopActiveVoice();
  }

  /**
   * Play a trilingual cute-girl action voice clip (`voice_<action>_<zh|ja|en>`).
   * - Fixed modes (`zh` / `ja` / `en`) are strictly isolated to their own pool with ZERO cross-language fallback.
   * - `'random'` mode rotates cleanly across `zh -> ja -> en` on each played trigger.
   * Respects mute, master volume, and cooldowns identically to `play()`.
   */
  async playVoice(action: VoiceActionId, opts: PlaySoundOptions = {}): Promise<VoiceLang | 'sfx' | null> {
    if ((this._muted && !opts.force) || this._volume <= 0.001) {
      return null;
    }

    const now = Date.now();
    const cooldownKey = `voice_action:${action}`;
    const cooldownMs = opts.cooldownMs ?? 900;
    if (!opts.bypassCooldown) {
      const prevAt = this.lastPlayedAt.get(cooldownKey) ?? 0;
      if (now - prevAt < cooldownMs) return null;
      if (now - this.lastAnyPlayAt < 180) return null;
    }

    const mode = this._voiceLang;
    // Strict pool isolation: fixed modes only ever look at their own language (never fall back to 'en').
    const candidates: VoiceLang[] =
      mode === 'random'
        ? VOICE_LANGS.map((_, i) => VOICE_LANGS[(this.randomVoiceCursor + i) % VOICE_LANGS.length]!)
        : [mode];
    let chosenLang: VoiceLang | null = null;
    let chosenKey: string | null = null;
    for (const lang of candidates) {
      const key = voiceClipKey(action, lang);
      if (this.urls.has(key)) {
        chosenLang = lang;
        chosenKey = key;
        break;
      }
    }

    if (!chosenLang || !chosenKey) {
      // Language-neutral non-verbal SFX (pose sound, no `voice_` prefix) is safe in every language mode
      if (!this.urls.has(action)) return null;
      this.lastPlayedAt.set(cooldownKey, now);
      const sfxOk = await this.play(action, { ...opts, bypassCooldown: true });
      return sfxOk ? 'sfx' : null;
    }

    this.lastPlayedAt.set(cooldownKey, now);
    const ok = await this.play(chosenKey, { ...opts, bypassCooldown: true });
    if (ok && mode === 'random') {
      // Advance only after a real playback so a superseded clip never silently skips a language
      this.randomVoiceCursor = (VOICE_LANGS.indexOf(chosenLang) + 1) % VOICE_LANGS.length;
    }
    return ok ? chosenLang : null;
  }

  get availableKeys(): string[] {
    return Array.from(this.urls.keys());
  }

  get isContextRunning(): boolean {
    return this.ctx?.state === 'running';
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    if (muted) {
      this.stopAll();
    }
  }

  setVolume(volume: number): void {
    this._volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.75));
    if (this.masterGain) {
      this.masterGain.gain.value = this._volume;
    }
    if (this.activeHtmlAudio) {
      this.activeHtmlAudio.volume = this._volume;
    }
    if (this._volume <= 0.001) {
      this.stopAll();
    }
  }

  /**
   * Synchronously wake & prime Web Audio inside any user gesture (`pointerdown`, `click`, `keydown`)
   * to satisfy macOS WKWebView / WebKit autoplay policies.
   */
  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    if (!this.primed) {
      this.primed = true;
      try {
        const silent = ctx.createBuffer(1, 1, 22050);
        const src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
      } catch {
        // ignore if context rejects silent prime
      }
    }

    if (!this.activeSource) {
      this.scheduleIdleSuspend();
    }
  }

  /** Play a named pose/action clip if unmuted and audible. Resolves true if playback started. */
  async play(key: string, opts: PlaySoundOptions = {}): Promise<boolean> {
    if ((this._muted && !opts.force) || this._volume <= 0.001) {
      return false;
    }

    const clipLang = parseVoiceClipLang(key);
    // A `voice_*` key without a valid zh/ja/en suffix can never bypass language isolation
    if (key.startsWith('voice_') && !clipLang) {
      return false;
    }
    if (clipLang && this._voiceLang !== 'random' && this._voiceLang !== clipLang) {
      return false;
    }

    const url = this.urls.get(key);
    if (!url) return false;

    const now = Date.now();
    const cooldownMs = opts.cooldownMs ?? 900;
    if (!opts.bypassCooldown) {
      const prevKeyAt = this.lastPlayedAt.get(key) ?? 0;
      if (now - prevKeyAt < cooldownMs) return false;
      if (now - this.lastAnyPlayAt < 180) return false;
    }

    this.lastPlayedAt.set(key, now);
    this.lastAnyPlayAt = now;
    const seq = ++this.playSeq;
    const volScale = Math.max(0.05, Math.min(1.5, opts.volumeScale ?? 1));

    const ctx = this.ensureContext();
    if (ctx && this.masterGain) {
      this.clearIdleSuspend();
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          // fall through to check fallback
        }
      }

      const buf = await this.decodeClip(url, ctx);
      // Bail if muted, language switched, superseded by newer clip, or disposed while decoding
      if (
        seq !== this.playSeq ||
        (this._muted && !opts.force) ||
        (clipLang && this._voiceLang !== 'random' && this._voiceLang !== clipLang) ||
        !this.ctx ||
        !this.masterGain
      ) {
        return false;
      }

      if (buf) {
        this.stopActiveVoice();
        try {
          const src = this.ctx.createBufferSource();
          src.buffer = buf;
          const clipGain = this.ctx.createGain();
          clipGain.gain.value = volScale;
          src.connect(clipGain);
          clipGain.connect(this.masterGain);
          src.onended = () => {
            if (this.activeSource === src) {
              this.activeSource = null;
              this.scheduleIdleSuspend();
            }
          };
          this.activeSource = src;
          src.start(0);
          return true;
        } catch {
          this.activeSource = null;
        }
      }
    }

    // Fallback to HTMLAudioElement if Web Audio is unavailable or failed to decode
    if (
      seq !== this.playSeq ||
      (this._muted && !opts.force) ||
      (clipLang && this._voiceLang !== 'random' && this._voiceLang !== clipLang)
    ) {
      return false;
    }
    return this.playHtmlAudioFallback(url, volScale);
  }

  stopAll(): void {
    this.playSeq += 1;
    this.stopActiveVoice();
    this.scheduleIdleSuspend();
  }

  dispose(): void {
    this.playSeq += 1;
    this.clearIdleSuspend();
    this.stopActiveVoice();
    this.bufferCache.clear();
    if (this.ctx) {
      const c = this.ctx;
      this.ctx = null;
      this.masterGain = null;
      if (typeof c.close === 'function') {
        void c.close().catch(() => {});
      }
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const gain = ctx.createGain();
      gain.gain.value = this._volume;
      gain.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = gain;
      return ctx;
    } catch {
      return null;
    }
  }

  private decodeClip(url: string, ctx: AudioContext): Promise<AudioBuffer | null> {
    const existing = this.bufferCache.get(url);
    if (existing) return existing;
    if (typeof fetch !== 'function') return Promise.resolve(null);

    const job = fetch(url)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((arr) => (arr ? ctx.decodeAudioData(arr.slice(0)) : null))
      .catch(() => null);

    this.bufferCache.set(url, job);
    return job;
  }

  private playHtmlAudioFallback(url: string, volScale: number): boolean {
    if (typeof Audio === 'undefined') return false;
    try {
      this.stopActiveVoice();
      const el = new Audio(url);
      el.volume = Math.max(0, Math.min(1, this._volume * volScale));
      el.onended = () => {
        if (this.activeHtmlAudio === el) {
          this.activeHtmlAudio = null;
        }
      };
      this.activeHtmlAudio = el;
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        void p.catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  private stopActiveVoice(): void {
    if (this.activeSource) {
      const src = this.activeSource;
      this.activeSource = null;
      src.onended = null;
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    if (this.activeHtmlAudio) {
      const el = this.activeHtmlAudio;
      this.activeHtmlAudio = null;
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        // ignore
      }
    }
  }

  private clearIdleSuspend(): void {
    if (this.idleSuspendTimer !== null) {
      clearTimeout(this.idleSuspendTimer);
      this.idleSuspendTimer = null;
    }
  }

  private scheduleIdleSuspend(): void {
    this.clearIdleSuspend();
    if (!this.ctx || this.idleSuspendMs <= 0) return;
    this.idleSuspendTimer = setTimeout(() => {
      this.idleSuspendTimer = null;
      if (this.ctx && !this.activeSource && this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
        void this.ctx.suspend().catch(() => {});
      }
    }, this.idleSuspendMs);
  }
}

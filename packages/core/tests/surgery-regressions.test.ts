import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GeminiPetEngine,
  normalizeVoiceLangMode,
  PetAudioEngine,
  createPhysicsState,
  stepPhysics,
  type LoadedPetPack,
} from '@gemini-pet/core';

describe('surgery regressions: run velocity ownership', () => {
  it('does not bleed velocity while locomotion is active, but settles at rest', () => {
    const vp = { width: 800, height: 600 };
    const phys = createPhysicsState(vp, 148, 148, { x: 300, y: 400 });
    phys.velocity.x = 275;
    phys.moveSpeed = 275;
    stepPhysics(phys, 0.05, vp, 148, 148, false, 'free', false);
    expect(phys.velocity.x).toBe(275);

    phys.moveSpeed = 0;
    stepPhysics(phys, 0.05, vp, 148, 148, false, 'free', false);
    expect(phys.velocity.x).toBeLessThan(275);
  });
});

describe('surgery regressions: curated Japanese voice lock & legacy voiceLang compatibility', () => {
  const fetched: string[] = [];
  let prevAC: unknown;
  let prevFetch: typeof fetch;

  beforeEach(() => {
    fetched.length = 0;
    const ctx = {
      state: 'running' as AudioContextState,
      destination: {},
      resume: vi.fn(async () => {}),
      suspend: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
      createBuffer: () => ({}),
      createBufferSource: () => ({ buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null }),
      decodeAudioData: vi.fn(async () => ({ duration: 1 })),
    };
    prevAC = (globalThis as { AudioContext?: unknown }).AudioContext;
    prevFetch = globalThis.fetch;
    (globalThis as { AudioContext?: unknown }).AudioContext = vi.fn(() => ctx);
    globalThis.fetch = vi.fn(async (url: string) => {
      fetched.push(String(url));
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    if (prevAC === undefined) delete (globalThis as { AudioContext?: unknown }).AudioContext;
    else (globalThis as { AudioContext?: unknown }).AudioContext = prevAC;
    globalThis.fetch = prevFetch;
  });

  const urls = () =>
    new Map<string, string>([
      ['voice_laser_zh', '/v/laser_zh.mp3'],
      ['voice_laser_ja', '/v/laser_ja.mp3'],
      ['voice_laser_en', '/v/laser_en.mp3'],
      ['voice_laser', '/v/laser_untagged.mp3'],
      ['pet_happy', '/a/pet_happy.m4a'],
    ]);

  it('normalizes legacy voiceLang values (zh/en/random/undefined/invalid) to ja and plays ja clips only', async () => {
    for (const legacy of ['zh', 'en', 'random', 'ja', undefined, 'invalid'] as const) {
      expect(normalizeVoiceLangMode(legacy)).toBe('ja');
      fetched.length = 0;
      const audio = new PetAudioEngine(urls(), { volume: 0.8, voiceLang: legacy, idleSuspendMs: 0 });
      expect(audio.voiceLang).toBe('ja');
      for (let i = 0; i < 3; i++) {
        expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe('ja');
      }
      expect(fetched).toEqual(['/v/laser_ja.mp3']);
      expect(await audio.play('voice_laser_zh', { bypassCooldown: true })).toBe(false);
      expect(await audio.play('voice_laser_en', { bypassCooldown: true })).toBe(false);
      expect(await audio.play('voice_laser', { bypassCooldown: true })).toBe(false);
      audio.dispose();
    }
  });

  it('pose SFX actions (眯眼撒娇) route through playVoice as neutral sfx and return null when missing', async () => {
    const audio = new PetAudioEngine(urls(), { volume: 0.8, voiceLang: 'en', idleSuspendMs: 0 });
    expect(await audio.playVoice('pet_happy', { bypassCooldown: true })).toBe('sfx');
    expect(await audio.playVoice('doze', { bypassCooldown: true })).toBeNull();
    expect(fetched).toEqual(['/a/pet_happy.m4a']);
    audio.dispose();
  });

  it('safely falls back legacy LocalStorage voiceLang (zh/en/random) to ja in GeminiPetEngine without muting', () => {
    const g = globalThis as Record<string, unknown>;
    const savedGlobals: Record<string, unknown> = {
      window: g.window,
      document: g.document,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
    };

    const ctx2d = new Proxy(
      {},
      {
        get: (_target, prop) => (prop === 'canvas' ? mockCanvas : vi.fn()),
      },
    );
    const mockCanvas = {
      width: 800,
      height: 600,
      style: {} as Record<string, string>,
      getContext: vi.fn(() => ctx2d),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    } as unknown as HTMLCanvasElement;

    const packDir = path.resolve(import.meta.dirname, '../../../packs/gemini-cat');
    const manifest = JSON.parse(fs.readFileSync(path.join(packDir, 'pet.json'), 'utf-8'));

    try {
      for (const legacyLang of ['zh', 'en', 'random']) {
        const storage = new Map<string, string>([
          ['gemini-pet:v2:prefs', JSON.stringify({ voiceLang: legacyLang, volume: 0.8, dnd: false })],
        ]);
        g.window = {
          innerWidth: 800,
          innerHeight: 600,
          devicePixelRatio: 1,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          matchMedia: () => ({ matches: false }),
          localStorage: {
            getItem: (k: string) => storage.get(k) ?? null,
            setItem: (k: string, v: string) => storage.set(k, v),
          },
        };
        g.document = { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
        g.requestAnimationFrame = vi.fn(() => 1);
        g.cancelAnimationFrame = vi.fn();

        const engine = new GeminiPetEngine({
          canvas: mockCanvas,
          pack: {
            manifest,
            baseUrl: '/packs/gemini-cat',
            poseAssets: new Map(),
            expressionUrls: new Map(),
            audioUrls: new Map([
              ['voice_laser_ja', '/v/laser_ja.mp3'],
              ['pet_happy', '/a/pet_happy.m4a'],
            ]),
            dispose: () => {},
          },
        });
        expect(engine.currentConfig.voiceLang).toBe('ja');
        expect(engine.currentConfig.dnd).toBe(false);
        expect(engine.currentConfig.volume).toBe(0.8);
        engine.destroy();
      }
    } finally {
      for (const [key, val] of Object.entries(savedGlobals)) {
        if (val === undefined) delete g[key];
        else g[key] = val;
      }
    }
  });

  it('gemini-cat audio manifest keeps all 9 curated VOICEVOX/cute clips + pure SFX and has 0 deleted zh/en references or orphan files', () => {
    const packDir = path.resolve(import.meta.dirname, '../../../packs/gemini-cat');
    const manifest = JSON.parse(fs.readFileSync(path.join(packDir, 'pet.json'), 'utf-8')) as {
      audio: Record<string, string>;
    };
    const requiredJaActions = [
      'laser',
      'yarn',
      'zoomies',
      'hum_dance',
      'tail_chase',
      'hide_and_seek',
      'pounce',
      'angry',
    ];
    for (const action of requiredJaActions) {
      const key = `voice_${action}_ja`;
      expect(manifest.audio[key]).toBe(`audio/voice/${action}_ja.mp3`);
      expect(manifest.audio[`voice_${action}_zh`]).toBeUndefined();
      expect(manifest.audio[`voice_${action}_en`]).toBeUndefined();
      const abs = path.join(packDir, manifest.audio[key]!);
      expect(fs.existsSync(abs)).toBe(true);
      expect(fs.statSync(abs).size).toBeGreaterThan(4000);
    }
    const requiredSfx = ['idle_sit', 'drag', 'pet_happy', 'doze', 'jump_excited', 'dizzy', 'stretch'];
    for (const poseKey of requiredSfx) {
      expect(manifest.audio[poseKey]).toBe(`audio/${poseKey}.m4a`);
      expect(fs.statSync(path.join(packDir, manifest.audio[poseKey]!)).size).toBeGreaterThan(4000);
    }

    // Zero legacy zh/en keys in manifest
    const legacyKeys = Object.keys(manifest.audio).filter((k) => /_(zh|en)$/.test(k));
    expect(legacyKeys).toEqual([]);

    // Zero legacy zh/en files on disk and zero unreferenced orphan audio files
    const voiceFiles = fs.readdirSync(path.join(packDir, 'audio/voice')).sort();
    expect(voiceFiles.filter((f) => f.endsWith('_zh.mp3') || f.endsWith('_en.mp3'))).toEqual([]);
    expect(voiceFiles).toEqual(requiredJaActions.map((a) => `${a}_ja.mp3`).sort());

    const rootAudioFiles = fs
      .readdirSync(path.join(packDir, 'audio'))
      .filter((f) => fs.statSync(path.join(packDir, 'audio', f)).isFile())
      .sort();
    const manifestPaths = new Set(Object.values(manifest.audio));
    for (const f of rootAudioFiles) {
      expect(manifestPaths.has(`audio/${f}`)).toBe(true);
    }
    for (const f of voiceFiles) {
      expect(manifestPaths.has(`audio/voice/${f}`)).toBe(true);
    }
  });
});

describe('surgery regressions: paused ghost-petting guard', () => {
  it('returns false and blocks petting/voice from evaluateGlobalCursorHit while paused, then resumes cleanly', () => {
    const g = globalThis as Record<string, unknown>;
    const savedGlobals: Record<string, unknown> = {
      window: g.window,
      document: g.document,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
      AudioContext: g.AudioContext,
      fetch: g.fetch,
    };

    const fetched: string[] = [];
    const onInteract = vi.fn();

    const ctx2d = new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (prop === 'canvas') return mockCanvas;
          return vi.fn();
        },
      },
    );
    const mockCanvas = {
      width: 800,
      height: 600,
      style: {} as Record<string, string>,
      getContext: vi.fn(() => ctx2d),
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 800,
        height: 600,
        right: 800,
        bottom: 600,
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    } as unknown as HTMLCanvasElement;

    g.window = {
      innerWidth: 800,
      innerHeight: 600,
      devicePixelRatio: 1,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      matchMedia: () => ({ matches: false }),
    };
    g.document = {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    g.requestAnimationFrame = vi.fn(() => 1);
    g.cancelAnimationFrame = vi.fn();
    g.AudioContext = vi.fn(() => ({
      state: 'running',
      destination: {},
      resume: vi.fn(async () => {}),
      suspend: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
      createBuffer: () => ({}),
      createBufferSource: () => ({ buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null }),
      decodeAudioData: vi.fn(async () => ({ duration: 1 })),
    }));
    g.fetch = vi.fn(async (url: string) => {
      fetched.push(String(url));
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
    });

    vi.useFakeTimers();
    try {
      const packDir = path.resolve(import.meta.dirname, '../../../packs/gemini-cat');
      const manifest = JSON.parse(fs.readFileSync(path.join(packDir, 'pet.json'), 'utf-8'));
      const pack: LoadedPetPack = {
        manifest,
        baseUrl: '/packs/gemini-cat',
        poseAssets: new Map(),
        expressionUrls: new Map(),
        audioUrls: new Map([['pet_happy', '/a/pet_happy.m4a']]),
        dispose: () => {},
      };

      const engine = new GeminiPetEngine({
        canvas: mockCanvas,
        pack,
        onInteract,
      });

      engine.start();
      engine.pause();

      const bounds = engine.getPetBounds();
      const headY = bounds.y + bounds.height * 0.25;
      const centerX = bounds.x + bounds.width * 0.5;

      for (let i = 0; i < 12; i++) {
        vi.advanceTimersByTime(60);
        const x = centerX + (i % 2 === 0 ? -18 : 18);
        expect(engine.evaluateGlobalCursorHit(x, headY)).toBe(false);
      }

      expect(onInteract).not.toHaveBeenCalled();
      expect(fetched).toEqual([]);

      engine.resume();
      expect(engine.evaluateGlobalCursorHit(centerX, headY)).toBe(true);

      engine.destroy();
    } finally {
      vi.useRealTimers();
      for (const [key, val] of Object.entries(savedGlobals)) {
        if (val === undefined) delete g[key];
        else g[key] = val;
      }
    }
  });
});

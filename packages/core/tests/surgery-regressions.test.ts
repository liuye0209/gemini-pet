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

describe('surgery regressions: trilingual voice isolation', () => {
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

  it('fixed zh / ja / en modes play 100% their own language only', async () => {
    for (const lang of ['zh', 'ja', 'en'] as const) {
      fetched.length = 0;
      const audio = new PetAudioEngine(urls(), { volume: 0.8, voiceLang: lang, idleSuspendMs: 0 });
      for (let i = 0; i < 5; i++) {
        expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe(lang);
      }
      expect(fetched.every((u) => u === `/v/laser_${lang}.mp3`)).toBe(true);
      for (const other of ['zh', 'ja', 'en'].filter((l) => l !== lang)) {
        expect(await audio.play(`voice_laser_${other}`, { bypassCooldown: true })).toBe(false);
      }
      audio.dispose();
    }
  });

  it('untagged voice_* keys can never bypass isolation', async () => {
    const audio = new PetAudioEngine(urls(), { volume: 0.8, voiceLang: 'zh', idleSuspendMs: 0 });
    expect(await audio.play('voice_laser', { bypassCooldown: true })).toBe(false);
    audio.setVoiceLang('random');
    expect(await audio.play('voice_laser', { bypassCooldown: true })).toBe(false);
    expect(fetched).not.toContain('/v/laser_untagged.mp3');
    audio.dispose();
  });

  it('random mode truly covers all three languages', async () => {
    const audio = new PetAudioEngine(urls(), { volume: 0.8, voiceLang: 'random', idleSuspendMs: 0 });
    const seen = new Set<string | null>();
    for (let i = 0; i < 3; i++) seen.add(await audio.playVoice('laser', { bypassCooldown: true }));
    expect(seen).toEqual(new Set(['zh', 'ja', 'en']));
    audio.dispose();
  });

  it('pose voice actions (眯眼撒娇) route through playVoice with neutral SFX only, never another language', async () => {
    const audio = new PetAudioEngine(urls(), { volume: 0.8, voiceLang: 'en', idleSuspendMs: 0 });
    expect(await audio.playVoice('pet_happy', { bypassCooldown: true })).toBe('sfx');
    expect(await audio.playVoice('doze', { bypassCooldown: true })).toBeNull();
    expect(fetched).toEqual(['/a/pet_happy.m4a']);
    audio.dispose();
  });

  it('defaults voiceLang to ja out of the box and isolates missing en clips without cross-language fallback', async () => {
    expect(normalizeVoiceLangMode(undefined)).toBe('ja');
    expect(normalizeVoiceLangMode('invalid')).toBe('ja');

    const jaAndZhOnly = new Map<string, string>([
      ['voice_laser_zh', '/v/laser_zh.mp3'],
      ['voice_laser_ja', '/v/laser_ja.mp3'],
      ['pet_happy', '/a/pet_happy.m4a'],
    ]);
    const audio = new PetAudioEngine(jaAndZhOnly, { volume: 0.8, idleSuspendMs: 0 });
    expect(audio.voiceLang).toBe('ja');
    expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe('ja');
    expect(fetched).toEqual(['/v/laser_ja.mp3']);

    // Switching to 'en' with no *_en files never leaks zh or ja clips
    audio.setVoiceLang('en');
    expect(await audio.playVoice('laser', { bypassCooldown: true })).toBeNull();
    expect(fetched).toEqual(['/v/laser_ja.mp3']);
    audio.dispose();
  });

  it('gemini-cat audio manifest includes all Route A Japanese anime clips + pet_happy and zero legacy *_en.mp3 files', () => {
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
      expect(manifest.audio[`voice_${action}_en`]).toBeUndefined();
      const abs = path.join(packDir, manifest.audio[key]!);
      expect(fs.existsSync(abs)).toBe(true);
      expect(fs.statSync(abs).size).toBeGreaterThan(4000);
    }
    for (const poseKey of ['pet_happy', 'doze', 'dizzy', 'jump_excited']) {
      expect(manifest.audio[poseKey]).toBe(`audio/${poseKey}.m4a`);
      expect(fs.statSync(path.join(packDir, manifest.audio[poseKey]!)).size).toBeGreaterThan(4000);
    }
    const voiceFiles = fs.readdirSync(path.join(packDir, 'audio/voice'));
    expect(voiceFiles.filter((f) => f.endsWith('_en.mp3'))).toEqual([]);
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

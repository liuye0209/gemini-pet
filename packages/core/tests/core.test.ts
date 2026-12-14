import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import {
  PetStateMachine,
  GestureController,
  classifyHitArea,
  createPhysicsState,
  getCenterPosition,
  isPhysicsSettled,
  applySquashImpulse,
  stepPhysics,
  clampPosition,
  applyHopImpulse,
  detectNearestEdge,
  getEdgeAnchorPosition,
  ChoreographyPlayer,
  CHOREOGRAPHY_CLIPS,
  AiBehaviorDirector,
  PetStatsSystem,
  ToysSystem,
  CompanionSensing,
  CanvasStage,
  SpriteSheetPlayer,
  GeminiPetEngine,
  PetAudioEngine,
  PET_HIT_PAD,
  getCircadianSlot,
  type KeyValueStorage,
  type LoadedPetPack,
  type PetPackManifest,
  type SpritesheetPoseSpec,
} from '../src/index.js';
import { validatePetPack } from '../../../scripts/validate-pack.js';

const SAMPLE_HITBOXES = {
  head: { x: 0.2, y: 0.04, w: 0.6, h: 0.44 },
  body: { x: 0.24, y: 0.48, w: 0.48, h: 0.44 },
  tail: { x: 0.72, y: 0.5, w: 0.26, h: 0.38 },
};

function createMemoryStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

describe('PetStateMachine (3-layer priority)', () => {
  it('enforces priority layers (auto < interact < preempt) and timed reverts', () => {
    const fsm = new PetStateMachine();
    expect(fsm.transition('zoomies')).toBe(true);
    expect(fsm.layer).toBe('auto');

    expect(fsm.transition('rub_purr')).toBe(true);
    expect(fsm.layer).toBe('interact');
    expect(fsm.transition('doze')).toBe(false);

    expect(fsm.transition('drag')).toBe(true);
    expect(fsm.layer).toBe('preempt');
    expect(fsm.transition('dizzy')).toBe(false);

    expect(fsm.transition('jump_excited', { force: true, durationMs: 400 })).toBe(true);
    fsm.tick(450);
    expect(fsm.state).toBe('idle_sit');
  });
});

describe('GestureController v1.5 (rub, shake-dizzy, runaway escalation)', () => {
  it('detects continuous hover head rubbing without holding mouse button', () => {
    let now = 1000;
    const onRubTick = vi.fn();
    const onRubEnd = vi.fn();
    const gc = new GestureController(
      {
        onTap: vi.fn(),
        onDoubleTap: vi.fn(),
        onCombo: vi.fn(),
        onRubTick,
        onRubEnd,
        onDragStart: vi.fn(),
        onDragMove: vi.fn(),
        onDragEnd: vi.fn(),
      },
      { now: () => now },
    );

    // Back-and-forth hover strokes on head
    const xs = [100, 125, 145, 120, 95, 125, 150];
    for (const x of xs) {
      now += 60;
      gc.hoverMove({ x, y: 80 }, 'head');
    }
    expect(gc.rubbing).toBe(true);
    expect(onRubTick).toHaveBeenCalled();

    // Stop moving for 600ms -> rub ends gracefully
    now += 600;
    gc.tickHover();
    expect(gc.rubbing).toBe(false);
    expect(onRubEnd).toHaveBeenCalledTimes(1);
  });

  it('detects vigorous horizontal drag shaking -> wasShaken = true on release', () => {
    let now = 2000;
    const onDragEnd = vi.fn();
    const gc = new GestureController(
      {
        onTap: vi.fn(),
        onDoubleTap: vi.fn(),
        onCombo: vi.fn(),
        onRubTick: vi.fn(),
        onRubEnd: vi.fn(),
        onDragStart: vi.fn(),
        onDragMove: vi.fn(),
        onDragEnd,
      },
      { now: () => now },
    );

    gc.pointerDown({ x: 200, y: 200 }, 'body');
    const swing = [230, 170, 240, 165, 245, 170];
    for (const x of swing) {
      now += 80;
      gc.pointerMove({ x, y: 200 });
    }
    gc.pointerUp({ x: 170, y: 200 });
    expect(onDragEnd).toHaveBeenCalledWith({ x: 170, y: 200 }, true);
  });

  it('escalates rapid pokes through cuddle -> tsundere -> runaway and separates hitboxes', () => {
    expect(classifyHitArea(0.5, 0.2, SAMPLE_HITBOXES)).toBe('head');
    expect(classifyHitArea(0.84, 0.65, SAMPLE_HITBOXES)).toBe('tail');
    expect(classifyHitArea(0.45, 0.7, SAMPLE_HITBOXES)).toBe('body');

    let now = 5000;
    const onCombo = vi.fn();
    const gc = new GestureController(
      {
        onTap: vi.fn(),
        onDoubleTap: vi.fn(),
        onCombo,
        onRubTick: vi.fn(),
        onRubEnd: vi.fn(),
        onDragStart: vi.fn(),
        onDragMove: vi.fn(),
        onDragEnd: vi.fn(),
      },
      { now: () => now, comboCuddleCount: 3, comboTsundereCount: 5, comboRunawayCount: 7 },
    );

    for (let i = 1; i <= 7; i++) {
      now += 120;
      gc.pointerDown({ x: 50, y: 50 }, 'body');
      gc.pointerUp({ x: 50, y: 50 });
    }
    expect(onCombo).toHaveBeenCalledWith('cuddle', 3, 'body');
    expect(onCombo).toHaveBeenCalledWith('tsundere', 5, 'body');
    expect(onCombo).toHaveBeenLastCalledWith('runaway', 7, 'body');
  });
});

describe('2D Free-Roam Pin-Anywhere Physics & 4-Edge Peeking', () => {
  it('keeps pet pinned at drop coordinates in FREE mode (no bottom-floor fall!)', () => {
    const vp = { width: 1200, height: 800 };
    const phys = createPhysicsState(vp, 136, 136);
    phys.position = { x: 320, y: 140 };
    phys.velocity = { x: 80, y: -30 };
    phys.isSettling = true;

    let settled = false;
    for (let i = 0; i < 120; i++) {
      const res = stepPhysics(phys, 1 / 60, vp, 136, 136, false, 'free');
      if (res.landed) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    // Still hovering right near upper-left drop height (y ~ 135), NOT dropped to bottom (y ~ 650)!
    expect(phys.position.y).toBeLessThan(220);
  });

  it('still falls to bottom floor when optional GRAVITY mode is selected', () => {
    const vp = { width: 1000, height: 700 };
    const phys = createPhysicsState(vp, 136, 136);
    phys.position = { x: 200, y: 120 };
    phys.isFalling = true;

    let landed = false;
    for (let i = 0; i < 120; i++) {
      const res = stepPhysics(phys, 1 / 60, vp, 136, 136, false, 'gravity');
      if (res.landed) {
        landed = true;
        break;
      }
    }
    expect(landed).toBe(true);
    expect(phys.position.y).toBeGreaterThan(520);
    applyHopImpulse(phys.spring, 220);
    expect(phys.spring.hopVelY).toBeLessThan(0);
    const clamped = clampPosition({ x: -50, y: 9999 }, vp, 136, 136);
    expect(clamped.x).toBeGreaterThanOrEqual(0);
  });

  it('detects all 4 screen edges and computes inward pop normals accurately', () => {
    const vp = { width: 1200, height: 800 };
    expect(detectNearestEdge({ x: 8, y: 300 }, vp, 136, 136, 24)).toBe('left');
    expect(detectNearestEdge({ x: 1055, y: 300 }, vp, 136, 136, 24)).toBe('right');
    expect(detectNearestEdge({ x: 500, y: 10 }, vp, 136, 136, 24)).toBe('top');
    expect(detectNearestEdge({ x: 500, y: 655 }, vp, 136, 136, 24)).toBe('bottom');
    expect(detectNearestEdge({ x: 500, y: 350 }, vp, 136, 136, 24)).toBeNull();

    expect(getEdgeAnchorPosition('top', { x: 500, y: 0 }, vp, 136, 136).inwardNormal).toEqual({ x: 0, y: 1 });
    expect(getEdgeAnchorPosition('left', { x: 0, y: 300 }, vp, 136, 136).inwardNormal).toEqual({ x: 1, y: 0 });
    expect(getEdgeAnchorPosition('right', { x: 1100, y: 300 }, vp, 136, 136).inwardNormal).toEqual({ x: -1, y: 0 });
    expect(getEdgeAnchorPosition('bottom', { x: 500, y: 700 }, vp, 136, 136).inwardNormal).toEqual({ x: 0, y: -1 });
  });
});

describe('ChoreographyPlayer & AiBehaviorDirector', () => {
  it('advances multi-phase choreography clips smoothly and fires completion', () => {
    const player = new ChoreographyPlayer();
    const poses: string[] = [];
    const done = vi.fn();
    const cbs = {
      onPoseChange: (id: string) => poses.push(id),
      onEmitParticles: vi.fn(),
      onComplete: done,
    };

    player.play(CHOREOGRAPHY_CLIPS.stretch_yawn, cbs);
    expect(player.playing).toBe(true);

    for (let i = 0; i < 160; i++) {
      player.update(20, cbs);
    }
    expect(done).toHaveBeenCalledWith('stretch_yawn');
    expect(player.playing).toBe(false);
    expect(poses).toContain('stretch');
    expect(poses).toContain('idle_sit');
  });

  it('plays multi-frame spritesheets with loop/once/pingpong modes and accurate cell aspect', () => {
    const sp = new SpriteSheetPlayer();
    const specOnce: SpritesheetPoseSpec = {
      type: 'spritesheet',
      src: 'sheets/jump_excited.webp',
      pivot: [0.5, 1],
      cols: 4,
      rows: 2,
      fps: 10,
      frames: 8,
      playback: 'once',
    };
    sp.reset('jump_excited');
    for (let i = 0; i < 10; i++) sp.advance(0.1, specOnce, false);
    expect(sp.isCompleted).toBe(true);
    expect(sp.currentFrameIndex).toBe(7);
    const cell = sp.getCellRect(1152, 576, specOnce);
    expect(cell.sw).toBe(288);
    expect(cell.sh).toBe(288);
    expect(cell.aspect).toBe(1);

    const specPing: SpritesheetPoseSpec = { ...specOnce, frames: 4, playback: 'pingpong' };
    sp.reset('peek_edge');
    for (let i = 0; i < 5; i++) sp.advance(0.1, specPing, false);
    // 0 -> 1 -> 2 -> 3 -> 2 -> 1
    expect(sp.currentFrameIndex).toBe(1);
  });

  it('builds multi-step full-screen 2D behavior chains (zoomies, patrol, hide_and_seek)', () => {
    const director = new AiBehaviorDirector();
    const stats = new PetStatsSystem({ storage: createMemoryStorage() }).view;
    const plan = director.buildRoutine('zoomies', {
      viewport: { width: 1440, height: 900 },
      petSize: { width: 136, height: 136 },
      currentPos: { x: 600, y: 400 },
      stats,
      isLateNight: false,
      edgeSnapEnabled: true,
      freeMovement: true,
    });
    expect(plan.steps.length).toBeGreaterThanOrEqual(7);
    const moveSteps = plan.steps.filter((s) => s.kind === 'move_to');
    expect(moveSteps.length).toBe(3);
  });
});

describe('PetStatsSystem, Full-Screen Toys & CompanionSensing', () => {
  it('persists 4 stats and never drops affinity', () => {
    let clock = 1_700_000_000_000;
    const storage = createMemoryStorage();
    const s1 = new PetStatsSystem({ storage, now: () => clock });
    s1.adjust({ fullness: -20, mood: 10, affinity: 50 });
    clock += 2 * 3_600_000;
    const s2 = new PetStatsSystem({ storage, now: () => clock });
    expect(s2.view.affinity).toBe(70);
    s2.adjust({ affinity: -999 });
    expect(s2.view.affinity).toBe(70);
  });

  it('flies snack on parabola, bounces yarn off all 4 walls in free mode, and tracks circadian slots', () => {
    const toys = new ToysSystem();
    const vp = { width: 1000, height: 700 };
    toys.spawnSnack('fish', { x: 400, y: 200 }, 136, 136, vp, 'free');
    for (let i = 0; i < 120; i++) toys.update(1 / 60, vp, 'free');
    expect(toys.snack?.onFloor).toBe(true);
    // In free mode, snack lands near Gemini's elevated Y (not bottom 700!)
    expect(toys.snack!.y).toBeLessThan(400);

    toys.spawnYarnBall({ x: 400, y: 300 }, 136, 136, vp);
    for (let i = 0; i < 90; i++) toys.update(1 / 60, vp, 'free');
    expect(toys.yarn.y).toBeGreaterThanOrEqual(toys.yarn.radius);
    expect(toys.yarn.y).toBeLessThanOrEqual(vp.height);

    expect(getCircadianSlot(new Date(2026, 11, 10, 8, 0))).toBe('morning');
    const sensing = new CompanionSensing({ afkThresholdSec: 90, welcomeBackThresholdSec: 240 });
    const dayTime = new Date(2026, 11, 10, 14, 0);
    sensing.evaluate(1, dayTime, { idleSeconds: 0, isTyping: false }, false);
    expect(sensing.evaluate(1, dayTime, { idleSeconds: 100, isTyping: false }, false)?.kind).toBe('auto_doze');
  });
});

describe('v2.1 Right-Click Preemption, Physics Equilibrium & On-Demand Canvas Rendering', () => {
  it('aborts pending tap, active drag, and active rub immediately on right-click cancel', () => {
    vi.useFakeTimers();
    try {
      let now = 10_000;
      const onTap = vi.fn();
      const onRubTick = vi.fn();
      const onDragEnd = vi.fn();
      const gc = new GestureController(
        {
          onTap,
          onDoubleTap: vi.fn(),
          onCombo: vi.fn(),
          onRubTick,
          onRubEnd: vi.fn(),
          onDragStart: vi.fn(),
          onDragMove: vi.fn(),
          onDragEnd,
        },
        { now: () => now },
      );

      // 1. Trigger a left-click that schedules a pending single-tap timer, then right-click preempts it
      gc.pointerDown({ x: 100, y: 100 }, 'head');
      gc.pointerUp({ x: 102, y: 101 });
      expect(gc.hasPendingTap).toBe(true);
      gc.cancel({ suppressRubMs: 300, silent: true });
      expect(gc.hasPendingTap).toBe(false);
      vi.advanceTimersByTime(300);
      expect(onTap).not.toHaveBeenCalled();

      // 2. Micro-jitter (5px < 8px dragThreshold) does NOT start a drag
      now += 500;
      gc.pointerDown({ x: 100, y: 100 }, 'body');
      gc.pointerMove({ x: 105, y: 100 });
      expect(gc.dragging).toBe(false);

      // 3. Real drag (>= 8px) followed by right-click cancel cleanly aborts without triggering onDragEnd
      gc.pointerMove({ x: 120, y: 100 });
      expect(gc.dragging).toBe(true);
      gc.cancel({ suppressRubMs: 300, silent: true });
      expect(gc.dragging).toBe(false);
      expect(gc.pressed).toBe(false);
      expect(onDragEnd).not.toHaveBeenCalled();

      // 4. Hover rub within 300ms suppress window after right-click does not fire
      for (const x of [100, 130, 95, 135, 90, 140]) {
        now += 30;
        gc.hoverMove({ x, y: 80 }, 'head');
      }
      expect(gc.rubbing).toBe(false);
      expect(onRubTick).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('centers pet cleanly and settles damped springs to exact equilibrium for idle throttling', () => {
    const vp = { width: 1440, height: 900 };
    const center = getCenterPosition(vp, 148, 148);
    expect(center.x).toBe(Math.round((1440 - 148) * 0.5));
    expect(center.y).toBe(Math.round((900 - 148) * 0.5));

    const phys = createPhysicsState(vp, 148, 148, center);
    expect(isPhysicsSettled(phys, false)).toBe(true);

    applySquashImpulse(phys.spring, 0.14);
    expect(isPhysicsSettled(phys, false)).toBe(false);
    for (let i = 0; i < 180; i++) {
      stepPhysics(phys, 1 / 60, vp, 148, 148, false, 'free', false);
    }
    expect(isPhysicsSettled(phys, false)).toBe(true);
  });

  it('skips redundant Canvas clears/redraws between 12fps sprite frames and redraws immediately on changes', () => {
    const clearRect = vi.fn();
    const drawImage = vi.fn();
    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      clearRect,
      beginPath: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      drawImage,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      globalAlpha: 1,
      fillStyle: '#000',
    };
    const fakeCanvas = {
      width: 1280,
      height: 800,
      style: { width: '', height: '' },
      parentElement: { clientWidth: 1280, clientHeight: 800 },
      getContext: () => fakeCtx,
    } as unknown as HTMLCanvasElement;

    const spec: SpritesheetPoseSpec = {
      type: 'spritesheet',
      src: 'sheets/idle_sit.webp',
      pivot: [0.5, 1],
      cols: 8,
      rows: 6,
      fps: 12,
      frames: 48,
      playback: 'loop',
    };
    const manifest: PetPackManifest = {
      schemaVersion: 2,
      id: 'test-cat',
      name: 'Gemini',
      author: 'test',
      license: 'MIT',
      species: 'cat',
      meta: { baseWidth: 148, baseHeight: 148, defaultScale: 1, themeAccent: '#c4b5fd', personality: [] },
      hitboxes: SAMPLE_HITBOXES,
      poses: { idle_sit: spec },
      expressions: {},
      dialogues: {},
    };
    const assets = new Map([
      [
        'idle_sit',
        {
          spec,
          source: {} as ImageBitmap,
          naturalWidth: 2304,
          naturalHeight: 1728,
          url: 'sheets/idle_sit.webp',
        },
      ],
    ]);

    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 2 };
    try {
      const stage = new CanvasStage({ canvas: fakeCanvas, pack: manifest, poseAssets: assets });
      const phys = createPhysicsState({ width: 1280, height: 800 }, 148, 148, { x: 500, y: 300 });
      const rc = {
        physics: phys,
        scale: 1,
        opacity: 1,
        effectsEnabled: true,
        debugHitboxes: false,
        gazeLeanX: 0,
        rubLeanX: 0,
        isRubbing: false,
        isShakingDrag: false,
      };

      // Simulate 60 rAF ticks (~1 second at 60Hz) for a 12fps idle sprite sheet
      for (let i = 0; i < 60; i++) {
        stage.update(1 / 60, true);
        stage.render(rc);
      }

      // Only ~12-13 frames should actually draw; >=45 redundant frames must be skipped!
      expect(stage.renderedFrames).toBeGreaterThanOrEqual(11);
      expect(stage.renderedFrames).toBeLessThanOrEqual(14);
      expect(stage.skippedFrames).toBeGreaterThanOrEqual(45);
      expect(clearRect).toHaveBeenCalledTimes(stage.renderedFrames);

      // Partial dirty-rect clear should be strictly smaller than full 1280x800 viewport after first frame
      const lastClearArgs = clearRect.mock.calls[clearRect.mock.calls.length - 1] as number[];
      expect(lastClearArgs[2]).toBeLessThan(1280);
      expect(lastClearArgs[3]).toBeLessThan(800);

      // Moving the pet must trigger an immediate redraw even without a sprite frame change
      const beforeMoveDraws = stage.renderedFrames;
      phys.position.x += 12;
      expect(stage.render(rc)).toBe(true);
      expect(stage.renderedFrames).toBe(beforeMoveDraws + 1);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it('defaults hoverPanelEnabled to false and pauses autonomous roaming while HUD is open', () => {
    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      globalAlpha: 1,
      fillStyle: '#000',
    };
    const fakeCanvas = {
      width: 1280,
      height: 800,
      style: { width: '', height: '', cursor: 'default' },
      parentElement: { clientWidth: 1280, clientHeight: 800 },
      getContext: () => fakeCtx,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }),
    } as unknown as HTMLCanvasElement;

    const spec: SpritesheetPoseSpec = {
      type: 'spritesheet',
      src: 'sheets/idle_sit.webp',
      pivot: [0.5, 1],
      cols: 8,
      rows: 6,
      fps: 12,
      frames: 48,
      playback: 'loop',
    };
    const manifest: PetPackManifest = {
      schemaVersion: 2,
      id: 'test-cat',
      name: 'Gemini',
      author: 'test',
      license: 'MIT',
      species: 'cat',
      meta: { baseWidth: 148, baseHeight: 148, defaultScale: 1, themeAccent: '#c4b5fd', personality: [] },
      hitboxes: SAMPLE_HITBOXES,
      poses: { idle_sit: spec, walk: spec },
      expressions: {},
      dialogues: {},
    };
    const pack: LoadedPetPack = {
      baseUrl: '/packs/test-cat',
      manifest,
      poseAssets: new Map([
        [
          'idle_sit',
          { spec, source: {} as ImageBitmap, naturalWidth: 2304, naturalHeight: 1728, url: 'idle_sit.webp' },
        ],
        [
          'walk',
          { spec, source: {} as ImageBitmap, naturalWidth: 2304, naturalHeight: 1728, url: 'walk.webp' },
        ],
      ]),
      expressionUrls: new Map(),
      dispose: () => {},
    };

    const prevWin = (globalThis as { window?: unknown }).window;
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { window?: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 2,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as { document?: unknown }).document = {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    try {
      const engine = new GeminiPetEngine({ canvas: fakeCanvas, pack });
      expect(engine.currentConfig.hoverPanelEnabled).toBe(false);

      // Explicit sprint keeps its single run channel while HUD opens (hudOpen only pauses autonomous roaming)
      engine.playShow('zoomies');
      expect(engine.getDebugSnapshot().state).toBe('zoomies');

      engine.setHudOpen(true);
      expect(engine.isHudOpen).toBe(true);
      expect(engine.getDebugSnapshot().state).toBe('zoomies');
      expect(engine.getDebugSnapshot().isHudOpen).toBe(true);

      // Reset position centers pet safely
      engine.resetPosition('center');
      const pos = engine.getDebugSnapshot().position;
      expect(pos.x).toBe(Math.round((1280 - 148) * 0.5));
      expect(pos.y).toBe(Math.round((800 - 148) * 0.5));

      // Closing HUD resumes autonomous capability
      engine.setHudOpen(false);
      expect(engine.isHudOpen).toBe(false);
      engine.destroy();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});

describe('packs/gemini-cat validation (Anti-Wing Gate)', () => {
  it('passes schema v2, all 11 WebP sprite sheets, 5 expressions, and anime voice + SFX clips (no English robot files)', () => {
    const packDir = path.resolve(import.meta.dirname, '../../../packs/gemini-cat');
    const result = validatePetPack(packDir);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.checkedFiles).toBeGreaterThanOrEqual(42);
  });
});

describe('v2.1.1 regressions: drag lock, right-click preemption/dedupe, padded hitTest, and PetAudioEngine', () => {
  it('locks click-through OFF during press & whip-drag, hits with PET_HIT_PAD, and dedupes right-click + contextmenu', () => {
    const canvasListeners = new Map<string, Set<(ev: Record<string, unknown>) => void>>();
    const winListeners = new Map<string, Set<(ev: Record<string, unknown>) => void>>();
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();

    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      globalAlpha: 1,
      fillStyle: '#000',
    };
    const fakeCanvas = {
      width: 1280,
      height: 800,
      style: { width: '', height: '', cursor: 'default' },
      parentElement: { clientWidth: 1280, clientHeight: 800 },
      getContext: () => fakeCtx,
      addEventListener: (type: string, fn: (ev: Record<string, unknown>) => void) => {
        if (!canvasListeners.has(type)) canvasListeners.set(type, new Set());
        canvasListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: Record<string, unknown>) => void) => {
        canvasListeners.get(type)?.delete(fn);
      },
      setPointerCapture,
      hasPointerCapture: () => true,
      releasePointerCapture,
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }),
    } as unknown as HTMLCanvasElement;

    const spec: SpritesheetPoseSpec = {
      type: 'spritesheet',
      src: 'sheets/idle_sit.webp',
      pivot: [0.5, 1],
      cols: 8,
      rows: 6,
      fps: 12,
      frames: 48,
      playback: 'loop',
    };
    const manifest: PetPackManifest = {
      schemaVersion: 2,
      id: 'test-cat',
      name: 'Gemini',
      author: 'test',
      license: 'MIT',
      species: 'cat',
      meta: { baseWidth: 148, baseHeight: 148, defaultScale: 1, themeAccent: '#c4b5fd', personality: [] },
      hitboxes: SAMPLE_HITBOXES,
      poses: { idle_sit: spec, walk: spec, drag: spec, pet_happy: spec },
      expressions: {},
      audio: { pet_happy: 'audio/pet_happy.m4a', drag: 'audio/drag.m4a' },
      dialogues: {},
    };
    const pack: LoadedPetPack = {
      baseUrl: '/packs/test-cat',
      manifest,
      poseAssets: new Map([
        ['idle_sit', { spec, source: {} as ImageBitmap, naturalWidth: 2304, naturalHeight: 1728, url: 'idle_sit.webp' }],
        ['walk', { spec, source: {} as ImageBitmap, naturalWidth: 2304, naturalHeight: 1728, url: 'walk.webp' }],
        ['drag', { spec, source: {} as ImageBitmap, naturalWidth: 2304, naturalHeight: 1728, url: 'drag.webp' }],
        ['pet_happy', { spec, source: {} as ImageBitmap, naturalWidth: 2304, naturalHeight: 1728, url: 'pet_happy.webp' }],
      ]),
      expressionUrls: new Map(),
      audioUrls: new Map([
        ['pet_happy', '/packs/test-cat/audio/pet_happy.m4a'],
        ['drag', '/packs/test-cat/audio/drag.m4a'],
      ]),
      dispose: () => {},
    };

    const prevWin = (globalThis as { window?: unknown }).window;
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { window?: unknown }).window = {
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 2,
      addEventListener: (type: string, fn: (ev: Record<string, unknown>) => void) => {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: (ev: Record<string, unknown>) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    };
    (globalThis as { document?: unknown }).document = {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const emitCanvas = (type: string, ev: Record<string, unknown>) => {
      for (const fn of canvasListeners.get(type) ?? []) fn(ev);
    };
    const emitWin = (type: string, ev: Record<string, unknown>) => {
      for (const fn of winListeners.get(type) ?? []) fn(ev);
    };

    try {
      const ignoreHistory: boolean[] = [];
      const lockHistory: boolean[] = [];
      const onContextMenu = vi.fn();

      const engine = new GeminiPetEngine({
        canvas: fakeCanvas,
        pack,
        host: {
          setIgnoreCursorEvents: (ignore) => {
            ignoreHistory.push(ignore);
          },
        },
        onContextMenu,
        onInteractionLockChange: (locked) => lockHistory.push(locked),
      });
      engine.resetPosition('center');
      const b = engine.getPetBounds();

      // 1. Padded hitTest catches clicks inside PET_HIT_PAD (14px outside sprite), misses past pad (24px)
      expect(PET_HIT_PAD).toBe(18);
      expect(engine.hitTestPoint(b.x - 14, b.y + 40)).toBe(true);
      expect(engine.hitTestPoint(b.x - 24, b.y + 40)).toBe(false);
      expect(engine.stage.hitTest(b.x - 14, b.y + 40, { x: b.x, y: b.y }, 1, 0)).toBeNull();

      // 2. Pressing on pet locks click-through OFF even BEFORE 8px drag threshold & during fast whip-drag!
      emitCanvas('pointerdown', { button: 0, pointerId: 7, clientX: b.x + 50, clientY: b.y + 50 });
      expect(setPointerCapture).toHaveBeenCalledWith(7);
      expect(engine.isInteractionLocked).toBe(true);
      expect(lockHistory[lockHistory.length - 1]).toBe(true);
      expect(engine.evaluateGlobalCursorHit(0, 0)).toBe(true);
      expect(ignoreHistory[ignoreHistory.length - 1]).toBe(false);

      // Whip cursor 300px away -> drag starts and stays locked
      emitWin('pointermove', { clientX: b.x + 350, clientY: b.y + 220 });
      expect(engine.getDebugSnapshot().isDragging).toBe(true);
      expect(engine.evaluateGlobalCursorHit(10, 10)).toBe(true);

      // Release -> capture & lock release cleanly
      emitWin('pointerup', { button: 0, clientX: b.x + 350, clientY: b.y + 220 });
      expect(releasePointerCapture).toHaveBeenCalledWith(7);
      expect(engine.isInteractionLocked).toBe(false);
      expect(lockHistory[lockHistory.length - 1]).toBe(false);

      // 3. Right-click pointerdown inside padded zone immediately fires onContextMenu once,
      //    and paired contextmenu within 350ms is suppressed (preventDefault only, no double toggle!)
      const b2 = engine.getPetBounds();
      const pdPrevent = vi.fn();
      const pdStop = vi.fn();
      emitCanvas('pointerdown', {
        button: 2,
        clientX: b2.x - 10,
        clientY: b2.y + 50,
        preventDefault: pdPrevent,
        stopPropagation: pdStop,
      });
      expect(pdPrevent).toHaveBeenCalled();
      expect(pdStop).toHaveBeenCalled();
      expect(onContextMenu).toHaveBeenCalledTimes(1);

      const cmPrevent = vi.fn();
      emitCanvas('contextmenu', {
        clientX: b2.x - 10,
        clientY: b2.y + 50,
        preventDefault: cmPrevent,
      });
      expect(cmPrevent).toHaveBeenCalled();
      expect(onContextMenu).toHaveBeenCalledTimes(1);

      engine.destroy();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  it('PetAudioEngine unlocks suspended AudioContext, gates by mute/volume, and auto-suspends on idle', async () => {
    vi.useFakeTimers();
    const resume = vi.fn(async () => {
      mockCtx.state = 'running';
    });
    const suspend = vi.fn(async () => {
      mockCtx.state = 'suspended';
    });
    const close = vi.fn(async () => {});
    const start = vi.fn();
    const stop = vi.fn();
    const sources: Array<{ onended: (() => void) | null }> = [];
    const gainNodes: Array<{ gain: { value: number }; connect: ReturnType<typeof vi.fn> }> = [];

    const mockCtx = {
      state: 'suspended' as AudioContextState,
      destination: {},
      resume,
      suspend,
      close,
      createGain: () => {
        const g = { gain: { value: 1 }, connect: vi.fn() };
        gainNodes.push(g);
        return g;
      },
      createBuffer: () => ({}),
      createBufferSource: () => {
        const s = { buffer: null, connect: vi.fn(), start, stop, onended: null as (() => void) | null };
        sources.push(s);
        return s;
      },
      decodeAudioData: vi.fn(async () => ({ duration: 1.5 })),
    };

    const prevAC = (globalThis as { AudioContext?: unknown }).AudioContext;
    const prevFetch = globalThis.fetch;
    (globalThis as { AudioContext?: unknown }).AudioContext = vi.fn(() => mockCtx);
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(16),
    })) as unknown as typeof fetch;

    try {
      const audio = new PetAudioEngine(new Map([['pet_happy', '/packs/gemini-cat/audio/pet_happy.m4a']]), {
        muted: true,
        volume: 0.8,
        idleSuspendMs: 1000,
      });

      // Muted blocks playback
      expect(await audio.play('pet_happy', { bypassCooldown: true })).toBe(false);

      // Unlock resumes suspended context
      audio.unlock();
      expect(resume).toHaveBeenCalled();

      // Unmute + play decodes & starts AudioBufferSourceNode
      audio.setMuted(false);
      const played = await audio.play('pet_happy', { bypassCooldown: true });
      expect(played).toBe(true);
      expect(mockCtx.decodeAudioData).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalled();

      // Volume change updates master gain
      audio.setVolume(0.45);
      expect(gainNodes[0]!.gain.value).toBe(0.45);

      // Ending playback triggers idle auto-suspend to keep CoreAudio CPU at 0%
      sources[sources.length - 1]?.onended?.();
      vi.advanceTimersByTime(1100);
      expect(suspend).toHaveBeenCalled();

      // Re-muting stops active playback cleanly
      audio.setMuted(true);
      audio.dispose();
      expect(close).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      if (prevAC === undefined) delete (globalThis as { AudioContext?: unknown }).AudioContext;
      else (globalThis as { AudioContext?: unknown }).AudioContext = prevAC;
      globalThis.fetch = prevFetch;
    }
  });

  it('T1: explicit horizontal run & zoomies move across safe area with edge turnaround even when HUD is open, then settle back to idle sleep', () => {
    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      ellipse: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      drawImage: vi.fn(),
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      globalAlpha: 1,
      fillStyle: '#000',
      strokeStyle: '#fff',
      lineWidth: 1,
      lineCap: 'round',
    };
    const fakeCanvas = {
      width: 800,
      height: 600,
      style: { width: '', height: '', cursor: 'default' },
      parentElement: { clientWidth: 800, clientHeight: 600 },
      getContext: () => fakeCtx,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;

    const spec: SpritesheetPoseSpec = {
      type: 'spritesheet',
      src: 'sheets/walk.webp',
      pivot: [0.5, 1],
      cols: 6,
      rows: 4,
      fps: 15,
      frames: 24,
      playback: 'loop',
      naturalFacing: 'right',
    };
    const manifest: PetPackManifest = {
      schemaVersion: 2,
      id: 'test-cat',
      name: 'Gemini',
      author: 'test',
      license: 'MIT',
      species: 'cat',
      meta: { baseWidth: 148, baseHeight: 148, defaultScale: 1, themeAccent: '#c4b5fd', personality: [] },
      hitboxes: SAMPLE_HITBOXES,
      poses: { idle_sit: spec, walk: spec, jump_excited: spec, dizzy: spec },
      expressions: {},
      dialogues: {},
    };
    const asset = { spec, source: {} as ImageBitmap, naturalWidth: 1728, naturalHeight: 1152, url: 'walk.webp' };
    const pack: LoadedPetPack = {
      baseUrl: '/packs/test-cat',
      manifest,
      poseAssets: new Map([
        ['idle_sit', asset],
        ['walk', asset],
        ['jump_excited', asset],
        ['dizzy', asset],
      ]),
      expressionUrls: new Map(),
      dispose: () => {},
    };

    const prevWin = (globalThis as { window?: unknown }).window;
    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { window?: unknown }).window = {
      innerWidth: 800,
      innerHeight: 600,
      devicePixelRatio: 2,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    (globalThis as { document?: unknown }).document = {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    try {
      const engine = new GeminiPetEngine({ canvas: fakeCanvas, pack, initialConfig: { behaviorMode: 'quiet' } });
      engine.resetPosition('center');
      engine.setHudOpen(true);

      const stepEngine = (engine as unknown as { step: (dtMs: number) => void; canIdleThrottle: () => boolean });

      // Trigger direct run while HUD is open AND behaviorMode is 'quiet'
      engine.triggerPose('walk', 'roam', 2600);
      const startX = engine.getDebugSnapshot().position.x;
      const seenFacings = new Set<boolean>();
      let minSeenX = startX;
      let maxSeenX = startX;

      for (let i = 0; i < 240; i++) {
        const prevX = engine.getDebugSnapshot().position.x;
        stepEngine.step(20);
        const snap = engine.getDebugSnapshot();
        const dx = snap.position.x - prevX;
        const atEdge = snap.position.x <= 14.5 || snap.position.x >= 800 - 148 - 14.5;
        if (Math.abs(dx) > 0.5 && !atEdge) {
          // Strict vx -> visual facing binding: vx > 0 faces right (!isFacingLeft), vx < 0 faces left (isFacingLeft)
          expect(engine.stage.isFacingLeft).toBe(dx < 0);
        }
        seenFacings.add(engine.stage.isFacingLeft);
        minSeenX = Math.min(minSeenX, snap.position.x);
        maxSeenX = Math.max(maxSeenX, snap.position.x);
        expect(snap.position.x).toBeGreaterThanOrEqual(14);
        expect(snap.position.x).toBeLessThanOrEqual(800 - 148 - 14);
      }

      // Must actually run horizontally and turn around at the visible edge
      expect(maxSeenX - minSeenX).toBeGreaterThan(220);
      expect(seenFacings.size).toBe(2);

      // After finishing deceleration & settle_pin, returns to idle_sit and restores idle throttle
      for (let i = 0; i < 120; i++) {
        stepEngine.step(20);
      }
      expect(engine.getDebugSnapshot().state).toBe('idle_sit');
      expect(stepEngine.canIdleThrottle()).toBe(true);

      // Explicit playShow('zoomies') also runs cleanly while HUD is open
      const beforeZoomX = engine.getDebugSnapshot().position.x;
      engine.playShow('zoomies');
      for (let i = 0; i < 60; i++) {
        stepEngine.step(20);
      }
      expect(Math.abs(engine.getDebugSnapshot().position.x - beforeZoomX)).toBeGreaterThan(120);

      // Opening the HUD mid-sprint must NOT freeze the run in place (hudOpen only pauses autonomous roaming)
      engine.setHudOpen(false);
      engine.resetPosition('center');
      engine.triggerPose('walk', 'roam', 3000);
      for (let i = 0; i < 10; i++) stepEngine.step(20);
      engine.setHudOpen(true);
      const midRunX = engine.getDebugSnapshot().position.x;
      for (let i = 0; i < 20; i++) stepEngine.step(20);
      expect(Math.abs(engine.getDebugSnapshot().position.x - midRunX)).toBeGreaterThan(40);

      engine.destroy();
    } finally {
      if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWin;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  it('T2: PetAudioEngine rotates zh/ja/en in random mode, honors fixed language & mute/volume', async () => {
    const fetchedUrls: string[] = [];
    const mockCtx = {
      state: 'running' as AudioContextState,
      destination: {},
      resume: vi.fn(async () => {}),
      suspend: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      createGain: () => ({ gain: { value: 1 }, connect: vi.fn() }),
      createBuffer: () => ({}),
      createBufferSource: () => ({ buffer: null, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null }),
      decodeAudioData: vi.fn(async () => ({ duration: 1.2 })),
    };

    const prevAC = (globalThis as { AudioContext?: unknown }).AudioContext;
    const prevFetch = globalThis.fetch;
    (globalThis as { AudioContext?: unknown }).AudioContext = vi.fn(() => mockCtx);
    globalThis.fetch = vi.fn(async (url: string) => {
      fetchedUrls.push(String(url));
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
    }) as unknown as typeof fetch;

    try {
      const urls = new Map<string, string>([
        ['voice_laser_zh', '/packs/gemini-cat/audio/voice/laser_zh.mp3'],
        ['voice_laser_ja', '/packs/gemini-cat/audio/voice/laser_ja.mp3'],
        ['voice_laser_en', '/packs/gemini-cat/audio/voice/laser_en.mp3'],
      ]);
      const audio = new PetAudioEngine(urls, { muted: false, volume: 0.8, voiceLang: 'random', idleSuspendMs: 0 });

      // Random mode rotates cleanly across zh -> ja -> en -> zh
      expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe('zh');
      expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe('ja');
      expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe('en');
      expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe('zh');
      expect(fetchedUrls).toEqual([
        '/packs/gemini-cat/audio/voice/laser_zh.mp3',
        '/packs/gemini-cat/audio/voice/laser_ja.mp3',
        '/packs/gemini-cat/audio/voice/laser_en.mp3',
      ]);

      // Fixed Japanese mode always returns 'ja' and NEVER falls back to 'en' even when 'ja' clip is missing
      audio.setVoiceLang('ja');
      expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe('ja');
      expect(await audio.playVoice('laser', { bypassCooldown: true })).toBe('ja');
      expect(await audio.play('voice_laser_en', { bypassCooldown: true })).toBe(false);

      // Fixed Chinese mode strictly isolates to 'zh' and rejects cross-language fallback when missing
      const enOnlyUrls = new Map<string, string>([
        ['voice_laser_en', '/packs/gemini-cat/audio/voice/laser_en.mp3'],
        ['voice_yarn_zh', '/packs/gemini-cat/audio/voice/yarn_zh.mp3'],
        ['voice_yarn_ja', '/packs/gemini-cat/audio/voice/yarn_ja.mp3'],
        ['voice_yarn_en', '/packs/gemini-cat/audio/voice/yarn_en.mp3'],
      ]);
      const isolated = new PetAudioEngine(enOnlyUrls, { muted: false, volume: 0.8, voiceLang: 'zh', idleSuspendMs: 0 });
      const beforeEnOnlyCount = fetchedUrls.length;
      expect(await isolated.playVoice('laser', { bypassCooldown: true })).toBeNull();
      expect(fetchedUrls.length).toBe(beforeEnOnlyCount);
      expect(await isolated.playVoice('yarn', { bypassCooldown: true })).toBe('zh');
      isolated.setVoiceLang('ja');
      expect(await isolated.playVoice('laser', { bypassCooldown: true })).toBeNull();
      expect(await isolated.playVoice('yarn', { bypassCooldown: true })).toBe('ja');
      isolated.setVoiceLang('en');
      expect(await isolated.playVoice('laser', { bypassCooldown: true })).toBe('en');

      // Mid-decode language switch cancels stale in-flight English playback (zero leak into zh/ja)
      let releaseDecode!: (v: { duration: number }) => void;
      let notifyDecodeStarted!: () => void;
      const decodeStarted = new Promise<void>((r) => {
        notifyDecodeStarted = r;
      });
      mockCtx.decodeAudioData.mockImplementationOnce(
        () => new Promise((resolve) => {
          releaseDecode = resolve;
          notifyDecodeStarted();
        }),
      );
      const pendingEn = isolated.playVoice('yarn', { bypassCooldown: true });
      await decodeStarted;
      isolated.setVoiceLang('zh');
      releaseDecode({ duration: 1.2 });
      expect(await pendingEn).toBeNull();
      isolated.dispose();

      // Muted blocks playback
      audio.setMuted(true);
      expect(await audio.playVoice('laser', { bypassCooldown: true })).toBeNull();
      audio.dispose();
    } finally {
      if (prevAC === undefined) delete (globalThis as { AudioContext?: unknown }).AudioContext;
      else (globalThis as { AudioContext?: unknown }).AudioContext = prevAC;
      globalThis.fetch = prevFetch;
    }
  });

  it('T3: tail_chase renders 2.5D cos(phase) horizontal turnaround (no upside-down rotate), 4-layer silhouette ghosts, foot dust, waist wind rings, and restores idle sleep', () => {
    const clearRect = vi.fn();
    const drawImage = vi.fn();
    const ellipse = vi.fn();
    const arc = vi.fn();
    const stroke = vi.fn();
    const rotate = vi.fn();
    const scaleSpy = vi.fn();
    const drawAlphas: number[] = [];
    let currentAlpha = 1;
    const fakeCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      clearRect,
      beginPath: vi.fn(),
      ellipse,
      arc,
      stroke,
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      translate: vi.fn(),
      rotate,
      scale: scaleSpy,
      drawImage: (...args: unknown[]) => {
        drawAlphas.push(currentAlpha);
        drawImage(...args);
      },
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      get globalAlpha() {
        return currentAlpha;
      },
      set globalAlpha(v: number) {
        currentAlpha = v;
      },
      fillStyle: '#000',
      strokeStyle: '#fff',
      lineWidth: 1,
      lineCap: 'round',
    };
    const fakeCanvas = {
      width: 1280,
      height: 800,
      style: { width: '', height: '' },
      parentElement: { clientWidth: 1280, clientHeight: 800 },
      getContext: () => fakeCtx,
    } as unknown as HTMLCanvasElement;

    const spec: SpritesheetPoseSpec = {
      type: 'spritesheet',
      src: 'sheets/jump_excited.webp',
      pivot: [0.5, 1],
      cols: 8,
      rows: 4,
      fps: 15,
      frames: 32,
      playback: 'loop',
    };
    const manifest: PetPackManifest = {
      schemaVersion: 2,
      id: 'test-cat',
      name: 'Gemini',
      author: 'test',
      license: 'MIT',
      species: 'cat',
      meta: { baseWidth: 148, baseHeight: 148, defaultScale: 1, themeAccent: '#c4b5fd', personality: [] },
      hitboxes: SAMPLE_HITBOXES,
      poses: { idle_sit: spec, jump_excited: spec, dizzy: spec },
      expressions: {},
      dialogues: {},
    };
    const asset = { spec, source: {} as ImageBitmap, naturalWidth: 2304, naturalHeight: 1152, url: 'jump.webp' };
    const assets = new Map([
      ['idle_sit', asset],
      ['jump_excited', asset],
      ['dizzy', asset],
    ]);

    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDoc = (globalThis as { document?: unknown }).document;
    const silOps: string[] = [];
    const fakeSilCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      imageSmoothingEnabled: true,
      globalAlpha: 1,
      fillStyle: '',
      get globalCompositeOperation() {
        return silOps[silOps.length - 1] ?? 'source-over';
      },
      set globalCompositeOperation(op: string) {
        silOps.push(op);
      },
    };
    (globalThis as { window?: unknown }).window = { innerWidth: 1280, innerHeight: 800, devicePixelRatio: 2 };
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => fakeSilCtx }),
    };
    try {
      const stage = new CanvasStage({ canvas: fakeCanvas, pack: manifest, poseAssets: assets });
      const phys = createPhysicsState({ width: 1280, height: 800 }, 148, 148, { x: 520, y: 320 });
      const player = new ChoreographyPlayer();
      const cbs = {
        onPoseChange: (id: string) => stage.setPose(id),
        onEmitParticles: vi.fn(),
        onComplete: vi.fn(),
      };

      player.play(CHOREOGRAPHY_CLIPS.tail_chase, cbs);
      let peakIntensity = 0;
      let maxDustCount = 0;
      let sawNegativeTurnScaleX = false;
      let sawPositiveTurnScaleX = false;
      let checkedFourLayerFrame = false;

      // Advance into peak horizontal spin (~750ms = 45 ticks @ 16.67ms)
      for (let i = 0; i < 45; i++) {
        const deform = player.update(16.67, cbs);
        peakIntensity = Math.max(peakIntensity, deform.spinIntensity);
        if (deform.spinFlip < -0.25) sawNegativeTurnScaleX = true;
        if (deform.spinFlip > 0.25) sawPositiveTurnScaleX = true;
        stage.update(1 / 60, true);
        drawAlphas.length = 0;
        rotate.mockClear();
        stage.render({
          physics: phys,
          scale: 1,
          opacity: 1,
          effectsEnabled: true,
          debugHitboxes: false,
          deform,
        });
        maxDustCount = Math.max(maxDustCount, stage.spinDustCount);
        if (i >= 32 && !checkedFourLayerFrame && stage.spinAfterimageCount === 4) {
          checkedFourLayerFrame = true;
          // First 4 drawImage calls are the 4 horizontally-offset silhouette ghosts (0.08 -> 0.38)
          expect(drawAlphas[0]!).toBeGreaterThanOrEqual(0.06);
          expect(drawAlphas[0]!).toBeLessThanOrEqual(0.11);
          expect(drawAlphas[3]!).toBeGreaterThanOrEqual(0.32);
          expect(drawAlphas[3]!).toBeLessThanOrEqual(0.4);
          for (let k = 0; k < 3; k++) {
            expect(drawAlphas[k]!).toBeLessThan(drawAlphas[k + 1]!);
          }
          // Full-canvas clear prevents afterimage/dust smearing
          const lastClear = clearRect.mock.calls[clearRect.mock.calls.length - 1] as number[];
          expect(lastClear).toEqual([0, 0, 1280, 800]);
        }
      }

      expect(checkedFourLayerFrame).toBe(true);
      expect(peakIntensity).toBeGreaterThan(0.9);
      expect(sawNegativeTurnScaleX).toBe(true);
      expect(sawPositiveTurnScaleX).toBe(true);
      expect(silOps).toContain('source-in');
      expect(maxDustCount).toBeGreaterThanOrEqual(5);
      expect(maxDustCount).toBeLessThanOrEqual(7);
      expect(ellipse).toHaveBeenCalled();
      expect(stroke).toHaveBeenCalled();

      // Finish tail_chase + allow all dust puffs to finish fading -> idle skipping resumes immediately
      for (let i = 0; i < 200; i++) {
        const deform = player.update(16.67, cbs);
        stage.update(1 / 60, true);
        stage.render({
          physics: phys,
          scale: 1,
          opacity: 1,
          effectsEnabled: true,
          debugHitboxes: false,
          deform,
        });
      }
      expect(cbs.onComplete).toHaveBeenCalledWith('tail_chase');
      expect(stage.spinAfterimageCount).toBe(0);
      expect(stage.spinDustCount).toBe(0);
      expect(stage.hasActiveSpinFx).toBe(false);

      const skippedBefore = stage.skippedFrames;
      stage.update(1 / 120, true);
      stage.render({
        physics: phys,
        scale: 1,
        opacity: 1,
        effectsEnabled: true,
        debugHitboxes: false,
      });
      expect(stage.skippedFrames).toBeGreaterThan(skippedBefore);
    } finally {
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window;
      else (globalThis as { window?: unknown }).window = prevWindow;
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});

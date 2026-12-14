import { AiBehaviorDirector, type RoutineStep } from './ai-director.js';
import { normalizeVoiceLangMode, PetAudioEngine } from './audio-engine.js';
import { CHOREOGRAPHY_CLIPS, ChoreographyPlayer, type ChoreographyCallbacks } from './choreography.js';
import { CompanionSensing, getCircadianSlot, type InputActivitySample } from './companion-sensing.js';
import { GestureController } from './gesture-controller.js';
import type { LoadedPetPack } from './pack-loader.js';
import {
  applyHopImpulse,
  applySquashImpulse,
  clampPosition,
  createPhysicsState,
  detectNearestEdge,
  FLOOR_MARGIN,
  getCenterPosition,
  getDefaultCornerPosition,
  getEdgeAnchorPosition,
  isPhysicsSettled,
  SIDE_MARGIN,
  stepPhysics,
  type PetPhysicsState,
} from './physics.js';
import { CanvasStage } from './renderer/canvas-stage.js';
import { PetStateMachine } from './state-machine.js';
import { PetStatsSystem, type PetStatsView } from './stats-system.js';
import { ToysSystem, type SnackKind } from './toys/toys-system.js';
import type {
  BehaviorMode,
  EdgeSide,
  HitArea,
  HitRect,
  HostBridge,
  ParticleKind,
  PetBubbleEvent,
  PetDebugSnapshot,
  PetEngineConfig,
  PetInteractionEvent,
  PetState,
  PetStateChangeEvent,
  PhysicsMode,
  Vec2,
  VoiceActionId,
  VoiceLangMode,
} from './types.js';

const PREFS_KEY = 'gemini-pet:v2:prefs';
const POS_KEY = 'gemini-pet:v2:pos';

/** Generous outer hit padding (in CSS px) around the pet sprite for reliable drag & right-click hits. */
export const PET_HIT_PAD = 18;

/** Pose-level actions that are routed exclusively through the language-isolated `playVoice` channel. */
const POSE_VOICE_ACTIONS: ReadonlySet<string> = new Set<VoiceActionId>([
  'pet_happy',
  'doze',
  'dizzy',
  'stretch',
  'jump_excited',
  'idle_sit',
  'drag',
  'pounce',
  'angry',
]);

function isPoseVoiceAction(id: string): id is VoiceActionId {
  return POSE_VOICE_ACTIONS.has(id);
}

const SHOW_VOICE_MAP: Partial<Record<MiniShowKind, VoiceActionId>> = {
  zoomies: 'zoomies',
  tail_chase: 'tail_chase',
  hum_dance: 'hum_dance',
  hide_and_seek: 'hide_and_seek',
};

type BubbleVoiceAction = 'laser' | 'yarn' | 'zoomies' | 'hum_dance' | 'tail_chase' | 'hide_and_seek' | 'pounce' | 'angry';

const ACTION_CHINESE_BUBBLES: Record<BubbleVoiceAction, { text: string; expression: string }> = {
  laser: { text: '哇呀，小红点别跑！看我把你抓住喵！', expression: 'shocked' },
  yarn: { text: '嘿嘿，发现大毛线球啦！滚来滚去好好玩呀！', expression: 'happy' },
  zoomies: { text: '冲鸭！蹦蹦跳跳，猫猫速度全开咯！', expression: 'happy' },
  hum_dance: { text: '啦啦啦，一起来跳舞转圈圈吧，喵呜！', expression: 'happy' },
  tail_chase: { text: '哎呀呀，尾巴你别跑呀！转得我都晕乎乎啦！', expression: 'shocked' },
  hide_and_seek: { text: '嘘——我躲在这里哦，猜猜你找不找得到我？', expression: 'curious' },
  pounce: { text: '悄悄靠近，瞄准目标……嘿！抓到你啦！', expression: 'curious' },
  angry: { text: '哼！不许欺负人家啦，本喵真的生气气咯！', expression: 'shocked' },
};

interface ActiveHorizontalRun {
  dir: 1 | -1;
  speed: number;
  targetSpeed: number;
  remainingSec: number;
  decelerating: boolean;
}

export type MiniShowKind = 'zoomies' | 'stretch_yawn' | 'tail_chase' | 'hum_dance' | 'hide_and_seek';

export interface PetBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GeminiPetEngineOptions {
  canvas: HTMLCanvasElement;
  pack: LoadedPetPack;
  host?: HostBridge;
  initialConfig?: Partial<PetEngineConfig>;
  onBubble?: (bubble: PetBubbleEvent) => void;
  onStateChange?: (event: PetStateChangeEvent) => void;
  onStatsChange?: (stats: PetStatsView) => void;
  onInteract?: (event: PetInteractionEvent) => void;
  onContextMenu?: (pos: Vec2) => void;
  onHoverChange?: (hovering: boolean, bounds: PetBounds) => void;
  onPositionChange?: (bounds: PetBounds) => void;
  onInteractionLockChange?: (locked: boolean) => void;
}

export class GeminiPetEngine {
  readonly stage: CanvasStage;
  readonly audio: PetAudioEngine;
  readonly fsm = new PetStateMachine();
  readonly stats: PetStatsSystem;
  readonly toys = new ToysSystem();
  readonly sensing = new CompanionSensing();
  readonly choreography = new ChoreographyPlayer();
  readonly director = new AiBehaviorDirector();

  private readonly pack: LoadedPetPack;
  private readonly host?: HostBridge;
  private readonly gestures: GestureController;
  private readonly physics: PetPhysicsState;
  private readonly config: PetEngineConfig;

  private rafId: number | null = null;
  private idleTimerId: ReturnType<typeof setTimeout> | null = null;
  private loopFn: ((now: number) => void) | null = null;
  private lastFrameMs = 0;
  private ambientParticleAccum = 0;
  private lastGazeLeanX = 0;

  private activeStep: RoutineStep | null = null;
  private activeRun: ActiveHorizontalRun | null = null;
  private stepTimerSec = 0;
  private peekEdge: EdgeSide | null = null;
  private runawayEdge: EdgeSide | null = null;
  private pounceTarget: Vec2 | null = null;
  private pounceElapsedSec = 0;
  private suppressNextPounceVoice = false;

  private lastCursorPos: Vec2 = { x: 400, y: 300 };
  private localLastInputMs = Date.now();
  private externalInputSample: InputActivitySample | null = null;
  private lastLaserHopMs = 0;
  private lastYarnSwatMs = 0;
  private lastStalkAtMs = 0;
  private cursorNearSec = 0;
  private rubLeanX = 0;
  private lastRubBubbleMs = 0;
  private isShakingDrag = false;

  private isPaused = false;
  private isHoveringPet = false;
  private uiZoneActive = false;
  private hudOpen = false;
  private explicitShowActive = false;
  private lastReportedPosX = -9999;
  private lastReportedPosY = -9999;
  private lastReportedScale = -1;
  private dragGrabOffset: Vec2 = { x: 0, y: 0 };
  private draggingYarn = false;
  private lastYarnPointer: Vec2 = { x: 0, y: 0 };
  private lastIgnoreCursor: boolean | null = null;
  private activePointerId: number | null = null;
  private lastReportedInteractionLock = false;

  private readonly unsubFsm: () => void;
  private readonly unsubStats: () => void;

  private readonly handlePointerDownBound: (e: PointerEvent) => void;
  private readonly handlePointerMoveBound: (e: PointerEvent) => void;
  private readonly handlePointerUpBound: (e: PointerEvent) => void;
  private readonly handlePointerCancelBound: (e: PointerEvent) => void;
  private readonly handleContextMenuBound: (e: MouseEvent) => void;
  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleResizeBound: () => void;
  private readonly handleVisibilityBound: () => void;

  constructor(private readonly opts: GeminiPetEngineOptions) {
    this.pack = opts.pack;
    this.host = opts.host;
    this.stats = new PetStatsSystem();

    const saved = this.loadPrefs();
    const rawOpacity = opts.initialConfig?.opacity ?? saved.opacity ?? 1;
    const initialOpacity = Number.isFinite(rawOpacity) ? Math.max(0.35, Math.min(1, rawOpacity)) : 1;
    const rawVoiceLang: unknown = opts.initialConfig?.voiceLang ?? saved.voiceLang ?? 'ja';
    const initialVoiceLang: VoiceLangMode = normalizeVoiceLangMode(rawVoiceLang);
    this.config = {
      petName: opts.initialConfig?.petName ?? saved.petName ?? opts.pack.manifest.name ?? 'Gemini',
      scale: opts.initialConfig?.scale ?? saved.scale ?? opts.pack.manifest.meta.defaultScale ?? 1,
      opacity: initialOpacity,
      effectsEnabled: opts.initialConfig?.effectsEnabled ?? saved.effectsEnabled ?? true,
      debugHitboxes: opts.initialConfig?.debugHitboxes ?? false,
      behaviorMode: opts.initialConfig?.behaviorMode ?? saved.behaviorMode ?? 'roam',
      physicsMode: opts.initialConfig?.physicsMode ?? saved.physicsMode ?? 'free',
      dnd: opts.initialConfig?.dnd ?? saved.dnd ?? false,
      volume: opts.initialConfig?.volume ?? saved.volume ?? 0.75,
      voiceLang: initialVoiceLang,
      alwaysOnTop: opts.initialConfig?.alwaysOnTop ?? saved.alwaysOnTop ?? true,
      edgeSnapEnabled: opts.initialConfig?.edgeSnapEnabled ?? saved.edgeSnapEnabled ?? true,
      sensingEnabled: opts.initialConfig?.sensingEnabled ?? saved.sensingEnabled ?? true,
      hoverPanelEnabled: opts.initialConfig?.hoverPanelEnabled ?? saved.hoverPanelEnabled ?? false,
    };

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.stage = new CanvasStage({
      canvas: opts.canvas,
      pack: opts.pack.manifest,
      poseAssets: opts.pack.poseAssets,
      reducedMotion,
    });

    this.audio = new PetAudioEngine(opts.pack.audioUrls ?? new Map(), {
      muted: this.config.dnd,
      volume: this.config.volume,
      voiceLang: this.config.voiceLang,
    });

    const box = this.stage.getDrawRect({ x: 0, y: 0 }, this.config.scale);
    const savedPos = this.config.physicsMode === 'free' ? this.loadPosition() : null;
    this.physics = createPhysicsState(this.stage.viewportSize, box.width, box.height, savedPos);

    this.unsubFsm = this.fsm.onChange((ev) => {
      this.stage.setPose(ev.poseId);
      if (ev.to === 'doze') {
        void this.audio.playVoice('doze', { volumeScale: 0.6, cooldownMs: 5000 });
      } else if (ev.to === 'cursor_pounce') {
        if (this.suppressNextPounceVoice) {
          this.suppressNextPounceVoice = false;
        } else {
          void this.audio.playVoice('pounce', { volumeScale: 0.88, cooldownMs: 1200 });
        }
      }
      this.opts.onStateChange?.(ev);
    });
    this.unsubStats = this.stats.onChange((view) => {
      this.opts.onStatsChange?.(view);
    });

    this.gestures = new GestureController({
      onTap: (area, esc) => this.handleTap(area, esc),
      onDoubleTap: (area) => this.handleDoubleTap(area),
      onCombo: (stage, count, area) => this.handleCombo(stage, count, area),
      onRubTick: (area, dirX) => this.handleRubTick(area, dirX),
      onRubEnd: () => this.handleRubEnd(),
      onDragStart: (pointer) => this.handleDragStart(pointer),
      onDragMove: (pointer, delta, shaking) => this.handleDragMove(pointer, delta, shaking),
      onDragEnd: (_pointer, wasShaken) => this.handleDragEnd(wasShaken),
    });

    this.handlePointerDownBound = (e) => this.onPointerDown(e);
    this.handlePointerMoveBound = (e) => this.onPointerMove(e);
    this.handlePointerUpBound = (e) => this.onPointerUp(e);
    this.handlePointerCancelBound = (e) => this.onPointerCancel(e);
    this.handleContextMenuBound = (e) => this.onContextMenu(e);
    this.handleKeyDownBound = (e) => this.onKeyDown(e);
    this.handleResizeBound = () => this.onResize();
    this.handleVisibilityBound = () => this.onVisibilityChange();

    opts.canvas.addEventListener('pointerdown', this.handlePointerDownBound);
    window.addEventListener('pointermove', this.handlePointerMoveBound);
    window.addEventListener('pointerup', this.handlePointerUpBound);
    window.addEventListener('pointercancel', this.handlePointerCancelBound);
    opts.canvas.addEventListener('contextmenu', this.handleContextMenuBound);
    window.addEventListener('keydown', this.handleKeyDownBound);
    window.addEventListener('resize', this.handleResizeBound);
    document.addEventListener('visibilitychange', this.handleVisibilityBound);

    void this.host?.setAlwaysOnTop?.(this.config.alwaysOnTop);
  }

  get currentConfig(): Readonly<PetEngineConfig> {
    return { ...this.config };
  }

  start(): void {
    if (this.rafId !== null || this.idleTimerId !== null) return;
    this.isPaused = false;
    this.lastFrameMs = performance.now();
    const loop = (now: number) => {
      this.rafId = null;
      if (this.isPaused) {
        return;
      }
      const dtMs = Math.min(120, Math.max(0, now - this.lastFrameMs));
      this.lastFrameMs = now;
      this.step(dtMs);
      if (this.isPaused) return;
      if (this.canIdleThrottle()) {
        const nextMs = this.stage.msUntilNextSpriteFrame();
        const delayMs = Number.isFinite(nextMs) ? Math.max(16, Math.min(75, Math.floor(nextMs))) : 75;
        this.idleTimerId = setTimeout(() => {
          this.idleTimerId = null;
          if (!this.isPaused && this.rafId === null) {
            this.rafId = requestAnimationFrame(loop);
          }
        }, delayMs);
      } else {
        this.rafId = requestAnimationFrame(loop);
      }
    };
    this.loopFn = loop;
    this.rafId = requestAnimationFrame(loop);
  }

  /** Immediately exit idle sleep and schedule a crisp 60Hz rAF tick on user interaction or state update. */
  wakeFrame(): void {
    if (this.isPaused || !this.loopFn) return;
    if (this.idleTimerId !== null) {
      clearTimeout(this.idleTimerId);
      this.idleTimerId = null;
      if (this.rafId === null) {
        this.rafId = requestAnimationFrame(this.loopFn);
      }
    }
  }

  pause(): void {
    this.isPaused = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.idleTimerId !== null) {
      clearTimeout(this.idleTimerId);
      this.idleTimerId = null;
    }
  }

  resume(): void {
    this.start();
  }

  destroy(): void {
    this.pause();
    this.stats.save();
    this.savePosition();
    this.releasePointerCapture();
    this.gestures.cancel();
    this.audio.dispose();
    this.unsubFsm();
    this.unsubStats();
    this.opts.canvas.removeEventListener('pointerdown', this.handlePointerDownBound);
    window.removeEventListener('pointermove', this.handlePointerMoveBound);
    window.removeEventListener('pointerup', this.handlePointerUpBound);
    window.removeEventListener('pointercancel', this.handlePointerCancelBound);
    this.opts.canvas.removeEventListener('contextmenu', this.handleContextMenuBound);
    window.removeEventListener('keydown', this.handleKeyDownBound);
    window.removeEventListener('resize', this.handleResizeBound);
    document.removeEventListener('visibilitychange', this.handleVisibilityBound);
  }

  setPetName(name: string): void {
    const clean = name.trim().slice(0, 20);
    if (!clean) return;
    this.config.petName = clean;
    this.savePrefs();
    this.emitBubble(`以后就叫我「${clean}」吧 ✦`, 'happy', 2200, true);
  }

  setScale(scale: number): void {
    this.config.scale = Math.max(0.6, Math.min(1.8, scale));
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    if (!this.peekEdge) {
      this.physics.position = clampPosition(
        this.physics.position,
        this.stage.viewportSize,
        rect.width,
        rect.height,
      );
    }
    this.stage.markDirty(true);
    this.lastReportedPosX = Math.round(this.physics.position.x);
    this.lastReportedPosY = Math.round(this.physics.position.y);
    this.lastReportedScale = this.config.scale;
    this.opts.onPositionChange?.(this.getPetBounds());
    this.wakeFrame();
    this.savePrefs();
  }

  setOpacity(opacity: number): void {
    this.config.opacity = Math.max(0.35, Math.min(1, opacity));
    this.stage.markDirty(false);
    this.wakeFrame();
    this.savePrefs();
  }

  setHoverPanelEnabled(enabled: boolean): void {
    this.config.hoverPanelEnabled = enabled;
    if (!enabled) {
      this.setHoveringPet(false);
    }
    this.savePrefs();
  }

  /** Called by floating UI overlays (GameplayHudCard / HoverQuickPanel / ContextMenu) to keep click-through off while cursor is inside UI. */
  setUiInteractiveZone(active: boolean): void {
    this.uiZoneActive = active;
    if (active) {
      this.syncCursorIgnore(false);
    }
  }

  get isHudOpen(): boolean {
    return this.hudOpen;
  }

  get isInteractionLocked(): boolean {
    return this.gestures.pressed || this.gestures.dragging || this.draggingYarn;
  }

  /** Returns padded interactive rects for the pet sprite and active yarn ball (for native Rust zero-IPC click-through). */
  getInteractiveRects(): HitRect[] {
    const b = this.getPetBounds();
    const rects: HitRect[] = [
      {
        x: b.x - PET_HIT_PAD,
        y: b.y - PET_HIT_PAD,
        width: b.width + PET_HIT_PAD * 2,
        height: b.height + PET_HIT_PAD * 2,
      },
    ];
    if (this.toys.yarn.active) {
      const r = this.toys.yarn.radius + 16;
      rects.push({
        x: this.toys.yarn.x - r,
        y: this.toys.yarn.y - r,
        width: r * 2,
        height: r * 2,
      });
    }
    return rects;
  }

  /**
   * Persistent HUD open state (v2.1):
   * - While open, immediately aborts active gestures and pauses autonomous roaming / cursor-stalking
   *   so the cat never wanders away while the user operates the control panel (in-place idle breathing continues).
   * - On close, automatically resumes autonomous activity and re-syncs click-through hit-testing.
   */
  setHudOpen(open: boolean): void {
    if (this.hudOpen === open) return;
    this.hudOpen = open;
    if (open) {
      this.abortActiveGestures();
      this.setHoveringPet(false);
      // hudOpen only pauses AUTONOMOUS roaming; an explicit sprint keeps its single run channel alive.
      if (!this.activeRun) {
        this.explicitShowActive = false;
        this.cancelRoutine();
        this.choreography.stop();
        this.physics.velocity = { x: 0, y: 0 };
        this.physics.isSettling = false;
        this.physics.isFalling = false;
        if (
          (this.fsm.layer === 'auto' && this.fsm.state !== 'peek_edge' && this.fsm.state !== 'doze') ||
          this.fsm.state === 'runaway' ||
          this.fsm.state === 'cursor_stalk' ||
          this.fsm.state === 'cursor_pounce'
        ) {
          this.fsm.transition(this.peekEdge ? 'peek_edge' : 'idle_sit', { force: true });
        }
      }
      this.wakeFrame();
    } else {
      if (!this.activeStep && !this.activeRun && !this.choreography.playing) {
        this.explicitShowActive = false;
      }
      this.evaluateGlobalCursorHit(this.lastCursorPos.x, this.lastCursorPos.y);
      this.wakeFrame();
    }
  }

  /** Check whether a viewport coordinate hits the pet sprite (with generous outer padding) or active yarn ball. */
  hitTestPoint(clientX: number, clientY: number, padPx = PET_HIT_PAD): boolean {
    const bounds = this.opts.canvas.getBoundingClientRect();
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;
    return (
      this.stage.hitTest(x, y, this.physics.position, this.config.scale, padPx) !== null ||
      this.toys.hitTestYarn(x, y)
    );
  }

  /** Immediately cancel any ongoing press/drag/rub/pending-tap gesture (right-click preemption). */
  abortActiveGestures(): void {
    this.releasePointerCapture();
    this.gestures.cancel({ suppressRubMs: 300, silent: true });
    this.draggingYarn = false;
    this.toys.yarn.dragging = false;
    this.isShakingDrag = false;
    this.rubLeanX = 0;
    this.opts.canvas.style.cursor = 'default';
    if (this.fsm.state === 'drag' || this.fsm.state === 'rub_purr') {
      this.physics.velocity = { x: 0, y: 0 };
      this.physics.isSettling = false;
      this.physics.isFalling = false;
      this.fsm.transition(this.peekEdge ? 'peek_edge' : 'idle_sit', { force: true });
    }
    this.syncInteractionLock();
    this.stage.markDirty(false);
  }

  getPetBounds(): PetBounds {
    return this.stage.getDrawRect(this.physics.position, this.config.scale);
  }

  setEffectsEnabled(enabled: boolean): void {
    this.config.effectsEnabled = enabled;
    if (!enabled) this.stage.particles.clear();
    this.stage.markDirty(true);
    this.wakeFrame();
    this.savePrefs();
  }

  setDebugHitboxes(enabled: boolean): void {
    this.config.debugHitboxes = enabled;
    this.stage.markDirty(true);
    this.wakeFrame();
  }

  setBehaviorMode(mode: BehaviorMode): void {
    this.config.behaviorMode = mode;
    this.cancelRoutine();
    if (mode === 'quiet' && this.fsm.layer === 'auto') {
      this.peekEdge = null;
      this.fsm.transition('idle_sit', { force: true });
    }
    this.savePrefs();
  }

  setPhysicsMode(mode: PhysicsMode): void {
    this.config.physicsMode = mode;
    if (mode === 'gravity' && !this.peekEdge) {
      this.physics.isSettling = true;
      this.physics.isFalling = true;
    } else if (mode === 'free') {
      this.physics.isFalling = false;
      this.physics.isSettling = false;
    }
    this.savePrefs();
  }

  setDnd(enabled: boolean): void {
    this.config.dnd = enabled;
    this.audio.setMuted(enabled);
    if (enabled) {
      this.setLaserActive(false);
      this.toys.dismissYarnBall();
      this.cancelRoutine();
      if (this.fsm.layer !== 'preempt') {
        this.peekEdge = null;
        this.fsm.transition('idle_sit', { force: true });
      }
    } else {
      this.audio.unlock();
      void this.audio.playVoice('pet_happy', { bypassCooldown: true, volumeScale: 0.9 });
    }
    this.savePrefs();
  }

  setVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.75));
    this.config.volume = clamped;
    this.audio.setVolume(clamped);
    this.savePrefs();
  }

  setVoiceLang(mode: unknown = 'ja'): void {
    const normalized: VoiceLangMode = normalizeVoiceLangMode(mode);
    this.config.voiceLang = normalized;
    this.audio.setVoiceLang(normalized);
    this.savePrefs();
  }

  unlockAudio(): void {
    this.audio.unlock();
  }

  async testAudio(): Promise<boolean> {
    if (this.config.dnd) {
      this.config.dnd = false;
      this.audio.setMuted(false);
      this.savePrefs();
    }
    if (this.config.volume < 0.1) {
      this.setVolume(0.75);
    }
    this.audio.unlock();
    const ok = (await this.audio.playVoice('pet_happy', { bypassCooldown: true, force: true })) !== null;
    if (ok) {
      this.emitBubble('喵呜~ 声音已经开启啦 ♪', 'happy', 2000, true);
    }
    return ok;
  }

  setAlwaysOnTop(enabled: boolean): void {
    this.config.alwaysOnTop = enabled;
    void this.host?.setAlwaysOnTop?.(enabled);
    this.savePrefs();
  }

  setEdgeSnapEnabled(enabled: boolean): void {
    this.config.edgeSnapEnabled = enabled;
    this.savePrefs();
  }

  setSensingEnabled(enabled: boolean): void {
    this.config.sensingEnabled = enabled;
    this.savePrefs();
  }

  resetPosition(target: 'center' | 'corner' = 'center'): void {
    this.cancelRoutine();
    this.peekEdge = null;
    const rect = this.stage.getDrawRect({ x: 0, y: 0 }, this.config.scale);
    this.physics.position =
      target === 'corner'
        ? getDefaultCornerPosition(this.stage.viewportSize, rect.width, rect.height)
        : getCenterPosition(this.stage.viewportSize, rect.width, rect.height);
    this.physics.velocity = { x: 0, y: 0 };
    this.physics.isSettling = false;
    this.physics.isFalling = false;
    this.physics.moveSpeed = 0;
    this.stage.setFacingLeft(false);
    this.fsm.transition('idle_sit', { force: true });
    this.playClip('settle_pin');
    this.stage.markDirty(true);
    this.savePosition();
    this.opts.onPositionChange?.(this.getPetBounds());
    this.wakeFrame();
    this.emitBubble(target === 'corner' ? '回到角落啦~' : '回到屏幕中央啦 ✦', 'calm', 1800, true);
  }

  /**
   * Bind visual horizontal facing strictly to horizontal velocity sign:
   * `vx > 0` => visual right (`facingLeft = false`), `vx < 0` => visual left (`facingLeft = true`).
   */
  private syncFacingFromVx(vx: number, snap = false): void {
    if (Math.abs(vx) < 0.01) return;
    const faceLeft = vx < 0;
    const targetFace = faceLeft ? -1 : 1;
    this.stage.setFacingLeft(faceLeft);
    this.physics.moveDirX = targetFace;
    if (snap || Math.sign(this.physics.spring.facingScaleX || targetFace) !== targetFace) {
      this.physics.spring.facingScaleX = targetFace;
    }
  }

  /**
   * Real horizontal sprint across the viewport safe area:
   * - Strictly binds visual facing to horizontal travel velocity (`vx > 0` right, `vx < 0` left)
   * - Synchronously flips `vx` and visual facing when turning around at safe-area edges
   * - Smoothly decelerates back to `idle_sit` and restores v2.1 idle throttling
   * - Runs cleanly even when `hudOpen` / `quiet` / `dnd` pause autonomous roaming
   */
  startHorizontalRun(durationSec = 3.6): void {
    this.audio.unlock();
    this.setLaserActive(false);
    this.cancelRoutine();
    this.choreography.stop();
    this.peekEdge = null;
    this.explicitShowActive = true;

    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    const minX = SIDE_MARGIN;
    const maxX = Math.max(minX, this.stage.viewportSize.width - rect.width - SIDE_MARGIN);
    const roomRight = maxX - this.physics.position.x;
    const roomLeft = this.physics.position.x - minX;
    const dir: 1 | -1 = roomRight >= roomLeft ? 1 : -1;

    this.activeRun = {
      dir,
      speed: 95,
      targetSpeed: 275,
      remainingSec: Math.max(0.8, durationSec),
      decelerating: false,
    };
    this.physics.velocity.x = dir * this.activeRun.speed;
    this.physics.moveSpeed = this.activeRun.speed;
    this.syncFacingFromVx(this.physics.velocity.x, true);
    this.fsm.transition('zoomies', { force: true, poseId: 'walk' });
    applySquashImpulse(this.physics.spring, 0.08);
    void this.audio.playVoice('zoomies', { bypassCooldown: true, volumeScale: 0.92 });
    this.emitBubble(ACTION_CHINESE_BUBBLES.zoomies.text, ACTION_CHINESE_BUBBLES.zoomies.expression, 2400, true);
    this.wakeFrame();
  }

  triggerPose(poseId: string, state: PetState = 'idle_sit', durationMs?: number): void {
    this.audio.unlock();
    if (poseId === 'peek_edge' || state === 'peek_edge') {
      this.enterEdgePeek();
      return;
    }
    if (poseId === 'walk') {
      this.startHorizontalRun(durationMs ? durationMs / 1000 : 3.6);
      return;
    }
    if (!this.pack.poseAssets.has(poseId)) return;
    this.cancelRoutine();
    this.choreography.stop();
    this.peekEdge = null;
    if (poseId === 'pounce' && state === 'cursor_pounce') {
      this.suppressNextPounceVoice = true;
    }
    this.fsm.transition(state, { force: true, poseId, durationMs });
    applySquashImpulse(this.physics.spring, 0.08);
    if (poseId === 'pounce') {
      void this.audio.playVoice('pounce', { bypassCooldown: true, volumeScale: 0.92 });
      this.emitBubble(ACTION_CHINESE_BUBBLES.pounce.text, ACTION_CHINESE_BUBBLES.pounce.expression, 2400, true);
    } else if (poseId === 'angry') {
      void this.audio.playVoice('angry', { bypassCooldown: true, volumeScale: 0.92 });
      this.emitBubble(ACTION_CHINESE_BUBBLES.angry.text, ACTION_CHINESE_BUBBLES.angry.expression, 2400, true);
    } else if (isPoseVoiceAction(poseId)) {
      void this.audio.playVoice(poseId, { bypassCooldown: true });
    }
    this.wakeFrame();
  }

  playShow(kind: MiniShowKind): void {
    this.audio.unlock();
    this.setLaserActive(false);
    this.cancelRoutine();
    this.choreography.stop();
    this.peekEdge = null;
    this.explicitShowActive = true;
    this.opts.onInteract?.({ type: 'show' });
    if (kind === 'zoomies') {
      // Single locomotion channel: explicit parkour is driven only by the horizontal-run integrator
      this.startHorizontalRun(4.2);
      return;
    }
    const plan = this.director.buildRoutine(kind, this.buildDirectorContext());
    this.director.enqueuePlan(plan);
    this.advanceRoutineStep();
    const voiceAction = SHOW_VOICE_MAP[kind];
    if (voiceAction) {
      void this.audio.playVoice(voiceAction, { bypassCooldown: true, volumeScale: 0.92 });
      if (kind === 'hide_and_seek') {
        this.emitBubble(
          ACTION_CHINESE_BUBBLES.hide_and_seek.text,
          ACTION_CHINESE_BUBBLES.hide_and_seek.expression,
          2600,
          true,
        );
      }
    } else {
      void this.audio.playVoice('stretch', { bypassCooldown: true });
    }
    this.wakeFrame();
  }

  enterEdgePeek(edge?: EdgeSide, opts?: { silent?: boolean }): void {
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    const chosen: EdgeSide =
      edge ??
      detectNearestEdge(this.physics.position, this.stage.viewportSize, rect.width, rect.height, 9999) ??
      'bottom';
    const { pos } = getEdgeAnchorPosition(
      chosen,
      this.physics.position,
      this.stage.viewportSize,
      rect.width,
      rect.height,
    );
    this.peekEdge = chosen;
    this.physics.position = pos;
    this.physics.velocity = { x: 0, y: 0 };
    this.physics.isSettling = false;
    this.physics.isFalling = false;
    this.physics.moveSpeed = 0;
    this.stage.setFacingLeft(false);
    this.choreography.stop();
    this.stage.clearSpinTrail();
    this.fsm.transition('peek_edge', { force: true, poseId: 'peek_edge' });
    applySquashImpulse(this.physics.spring, 0.1);
    this.stage.markDirty(true);
    this.savePosition();
    if (!opts?.silent) {
      void this.audio.playVoice('hide_and_seek', { cooldownMs: 1800, volumeScale: 0.9 });
      this.emitBubble(
        ACTION_CHINESE_BUBBLES.hide_and_seek.text,
        ACTION_CHINESE_BUBBLES.hide_and_seek.expression,
        2500,
      );
    }
    this.wakeFrame();
  }

  feed(kind: SnackKind = 'fish'): void {
    this.audio.unlock();
    const view = this.stats.view;
    this.opts.onInteract?.({ type: 'feed' });
    if (view.fullness >= 96) {
      applySquashImpulse(this.physics.spring, 0.07);
      void this.audio.playVoice('idle_sit', { bypassCooldown: true, volumeScale: 0.75 });
      this.emitBubble('肚子圆滚滚啦，晚点再吃小零食吧…', 'calm', 2200, true);
      return;
    }
    this.cancelRoutine();
    this.peekEdge = null;
    this.setLaserActive(false);
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    this.toys.spawnSnack(
      kind,
      this.physics.position,
      rect.width,
      rect.height,
      this.stage.viewportSize,
      this.config.physicsMode,
    );
    this.fsm.transition('eat_snack', { force: true, poseId: 'stand_front' });
    void this.audio.playVoice('jump_excited', { bypassCooldown: true, volumeScale: 0.9 });
    this.wakeFrame();
    this.emitBubble(kind === 'fish' ? '哇！接住赛博小鱼干！' : '飞来的星光曲奇 ✦', 'happy', 1800, true);
  }

  setLaserActive(active: boolean): void {
    if (active && this.config.dnd) {
      this.config.dnd = false;
      this.audio.setMuted(false);
      this.savePrefs();
    }
    if (active) {
      this.audio.unlock();
      this.cancelRoutine();
      this.peekEdge = null;
      void this.audio.playVoice('laser', { bypassCooldown: true, volumeScale: 0.92 });
    }
    this.toys.setLaserActive(active, this.lastCursorPos);
    this.opts.onInteract?.({ type: 'laser' });
    if (active) {
      this.fsm.transition('laser_chase', { force: true, poseId: 'walk' });
      this.emitBubble(ACTION_CHINESE_BUBBLES.laser.text, ACTION_CHINESE_BUBBLES.laser.expression, 2400, true);
    } else if (this.fsm.state === 'laser_chase') {
      this.physics.moveSpeed = 0;
      this.fsm.transition('idle_sit', { force: true });
      this.playClip('brake_skid');
    }
    this.wakeFrame();
  }

  toggleLaser(): boolean {
    const next = !this.toys.laser.active;
    this.setLaserActive(next);
    return next;
  }

  spawnYarnBall(): void {
    if (this.config.dnd) {
      this.config.dnd = false;
      this.audio.setMuted(false);
      this.savePrefs();
    }
    this.audio.unlock();
    this.cancelRoutine();
    this.peekEdge = null;
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    this.toys.spawnYarnBall(this.physics.position, rect.width, rect.height, this.stage.viewportSize);
    this.opts.onInteract?.({ type: 'yarn' });
    this.fsm.transition('yarn_play', { force: true, poseId: 'walk' });
    void this.audio.playVoice('yarn', { bypassCooldown: true, volumeScale: 0.92 });
    this.wakeFrame();
    this.emitBubble(ACTION_CHINESE_BUBBLES.yarn.text, ACTION_CHINESE_BUBBLES.yarn.expression, 2400, true);
  }

  toggleYarnBall(): boolean {
    if (this.toys.yarn.active) {
      this.toys.dismissYarnBall();
      if (this.fsm.state === 'yarn_play') {
        this.physics.moveSpeed = 0;
        this.fsm.transition('idle_sit', { force: true });
        this.playClip('brake_skid');
      }
      this.wakeFrame();
      return false;
    }
    this.spawnYarnBall();
    return true;
  }

  updateInputActivity(sample: InputActivitySample): void {
    this.externalInputSample = sample;
  }

  evaluateGlobalCursorHit(localX: number, localY: number): boolean {
    if (this.isPaused) return false;
    this.lastCursorPos = { x: localX, y: localY };

    if (this.toys.laser.active) {
      this.toys.updateLaserTarget(this.lastCursorPos);
      this.wakeFrame();
    }

    const hitArea = this.stage.hitTest(localX, localY, this.physics.position, this.config.scale, PET_HIT_PAD);
    const hoveringNow =
      this.config.hoverPanelEnabled &&
      hitArea !== null &&
      !this.gestures.pressed &&
      !this.gestures.dragging &&
      !this.hudOpen;
    this.setHoveringPet(hoveringNow);

    if (
      !this.gestures.pressed &&
      !this.gestures.dragging &&
      !this.draggingYarn &&
      !this.hudOpen
    ) {
      this.gestures.hoverMove(this.lastCursorPos, hitArea);
    }

    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    const cx = this.physics.position.x + rect.width * 0.5;
    const nextGaze = Math.max(-4.5, Math.min(4.5, (localX - cx) * 0.018));
    if (Math.abs(nextGaze - this.lastGazeLeanX) >= 0.25) {
      this.wakeFrame();
    }

    if (
      this.gestures.pressed ||
      this.gestures.dragging ||
      this.draggingYarn ||
      this.uiZoneActive
    ) {
      this.syncCursorIgnore(false);
      return true;
    }

    const hitYarn = this.toys.hitTestYarn(localX, localY);
    const interactive = hitArea !== null || hitYarn;
    this.syncCursorIgnore(!interactive);
    return interactive;
  }

  private setHoveringPet(hovering: boolean): void {
    if (this.isHoveringPet === hovering) return;
    this.isHoveringPet = hovering;
    this.opts.onHoverChange?.(hovering, this.getPetBounds());
  }

  getAnchorForBubble(): Vec2 {
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    const yOffset = this.peekEdge === 'top' ? rect.height + 34 : -8;
    return {
      x: rect.x + rect.width * 0.5,
      y: rect.y + Math.min(0, this.physics.spring.hopOffsetY + this.physics.gait.hopY) + yOffset,
    };
  }

  getDebugSnapshot(): PetDebugSnapshot {
    return {
      petName: this.config.petName,
      state: this.fsm.state,
      layer: this.fsm.layer,
      poseId: this.fsm.poseId,
      position: { ...this.physics.position },
      velocity: { ...this.physics.velocity },
      tiltDeg: this.physics.spring.tiltDeg + this.physics.gait.leanDeg,
      scale: this.config.scale,
      opacity: this.config.opacity,
      behaviorMode: this.config.behaviorMode,
      physicsMode: this.config.physicsMode,
      peekEdge: this.peekEdge,
      dnd: this.config.dnd,
      volume: this.config.volume,
      voiceLang: this.config.voiceLang,
      alwaysOnTop: this.config.alwaysOnTop,
      hoverPanelEnabled: this.config.hoverPanelEnabled,
      laserActive: this.toys.laser.active,
      yarnActive: this.toys.yarn.active,
      isDragging: this.gestures.dragging,
      isRubbing: this.gestures.rubbing,
      isHudOpen: this.hudOpen,
      isPaused: this.isPaused,
    };
  }

  private canIdleThrottle(): boolean {
    if (
      this.gestures.dragging ||
      this.draggingYarn ||
      this.gestures.rubbing ||
      this.isShakingDrag ||
      this.choreography.playing ||
      this.activeRun !== null ||
      this.stage.hasActiveSpinFx ||
      this.stage.isTransitioning ||
      this.stage.isTwitching ||
      this.stage.particles.count > 0 ||
      this.toys.snack !== null ||
      this.toys.laser.active ||
      this.toys.yarn.active ||
      Math.abs(this.rubLeanX) >= 0.05
    ) {
      return false;
    }

    const idleState =
      this.fsm.state === 'idle_sit' ||
      this.fsm.state === 'doze' ||
      this.fsm.state === 'peek_edge';
    if (!idleState) return false;

    if (
      this.activeStep &&
      this.activeStep.kind !== 'pause' &&
      this.activeStep.kind !== 'doze' &&
      !(this.activeStep.kind === 'peek_edge' && this.peekEdge !== null)
    ) {
      return false;
    }

    return isPhysicsSettled(this.physics, this.stage.isFacingLeft);
  }

  private step(dtMs: number): void {
    const dtSec = dtMs / 1000;
    const nowDate = new Date();
    const slot = getCircadianSlot(nowDate);
    const isLateNight = slot === 'late_night';

    this.fsm.tick(dtMs);
    this.gestures.tickHover();

    if (!this.gestures.rubbing) {
      this.rubLeanX *= Math.pow(0.01, dtSec);
    }

    const deform = this.choreography.update(dtMs, this.choreoCallbacks());

    this.stats.tick(dtSec, {
      isDozing: this.fsm.state === 'doze',
      isPlaying:
        this.fsm.state === 'laser_chase' ||
        this.fsm.state === 'yarn_play' ||
        this.fsm.state === 'zoomies' ||
        this.fsm.state === 'tail_chase',
      isLateNight,
    });

    this.toys.update(dtSec, this.stage.viewportSize, this.config.physicsMode);

    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    this.physics.moveSpeed = 0;

    if (this.gestures.pressed && !this.gestures.dragging) {
      this.physics.velocity = { x: 0, y: 0 };
    } else if (this.fsm.layer !== 'preempt') {
      if (this.fsm.state === 'runaway' && this.runawayEdge) {
        this.stepRunawayToEdge(dtSec, rect);
      } else if (this.fsm.state === 'cursor_pounce' && this.pounceTarget) {
        this.stepCursorPounce(dtSec, rect);
      } else if (this.activeRun) {
        this.stepHorizontalRun(dtSec, rect);
      } else if (this.toys.snack || this.toys.laser.active || this.toys.yarn.active) {
        this.stepToyInteractions(dtSec, rect);
      } else if (!this.gestures.rubbing && this.fsm.state !== 'dizzy' && this.fsm.state !== 'cursor_stalk') {
        this.stepAutonomousAndDirector(dtSec, rect, isLateNight);
        this.stepCursorStalkCheck(dtSec, rect);
      }
    }

    if (this.config.sensingEnabled) {
      const sample: InputActivitySample = this.externalInputSample ?? {
        idleSeconds: Math.max(0, (Date.now() - this.localLastInputMs) / 1000),
        isTyping: false,
      };
      const reaction = this.sensing.evaluate(dtSec, nowDate, sample, this.fsm.state === 'doze');
      if (reaction) {
        this.applyCompanionReaction(reaction);
      }
    }

    const { landed, strideStep } = stepPhysics(
      this.physics,
      dtSec,
      this.stage.viewportSize,
      rect.width,
      rect.height,
      this.gestures.dragging,
      this.config.physicsMode,
      this.stage.isFacingLeft,
    );

    if (strideStep && this.physics.moveSpeed > 130) {
      this.spawnAt('dust', 0.5, 0.94, 2);
      if (this.physics.moveSpeed > 260) {
        this.spawnAt('starlight', 0.5, 0.72, 1);
      }
    }

    if (landed) {
      this.spawnAt('dust', 0.5, 0.95, 4);
      this.savePosition();
      if (this.fsm.state === 'drop') {
        this.fsm.transition('idle_sit', { force: true });
        this.playClip('settle_pin');
      }
    }

    const activePose = this.pack.manifest.poses[this.fsm.poseId];
    if (
      this.config.effectsEnabled &&
      activePose?.particles &&
      (this.fsm.poseId === 'doze' || this.fsm.poseId === 'hum_sway')
    ) {
      this.ambientParticleAccum += dtSec;
      if (this.ambientParticleAccum >= 1.45) {
        this.ambientParticleAccum = 0;
        this.spawnAt(activePose.particles, 0.68, 0.18, 1);
      }
    }

    let gazeLeanX = 0;
    if (this.fsm.state !== 'doze' && !this.gestures.dragging && !this.peekEdge) {
      const cx = this.physics.position.x + rect.width * 0.5;
      const dx = this.lastCursorPos.x - cx;
      gazeLeanX = Math.max(-4.5, Math.min(4.5, dx * 0.018));
    }
    this.lastGazeLeanX = gazeLeanX;

    this.stage.update(dtSec, this.config.effectsEnabled);
    this.stage.render({
      physics: this.physics,
      scale: this.config.scale,
      opacity: this.config.opacity,
      effectsEnabled: this.config.effectsEnabled,
      debugHitboxes: this.config.debugHitboxes,
      toys: this.toys,
      lateNightDim: isLateNight,
      deform,
      peekEdge: this.peekEdge,
      gazeLeanX,
      rubLeanX: this.rubLeanX,
      isRubbing: this.gestures.rubbing,
      isShakingDrag: this.isShakingDrag,
    });

    // Notify anchored HUD/Hover overlays when position or scale changes
    const px = Math.round(this.physics.position.x);
    const py = Math.round(this.physics.position.y);
    if (px !== this.lastReportedPosX || py !== this.lastReportedPosY || this.config.scale !== this.lastReportedScale) {
      this.lastReportedPosX = px;
      this.lastReportedPosY = py;
      this.lastReportedScale = this.config.scale;
      this.opts.onPositionChange?.(this.getPetBounds());
    }
  }

  private moveToward2D(
    targetX: number,
    targetY: number,
    speed: number,
    dtSec: number,
    rect: { width: number; height: number },
    stopRadius = 10,
  ): boolean {
    const floorY = Math.max(SIDE_MARGIN, this.stage.viewportSize.height - rect.height - FLOOR_MARGIN);
    const goalY = this.config.physicsMode === 'free' ? targetY : floorY;
    const dx = targetX - this.physics.position.x;
    const dy = goalY - this.physics.position.y;
    const dist = Math.hypot(dx, dy);

    if (dist <= stopRadius) {
      this.physics.moveSpeed = 0;
      return true;
    }

    const decelFactor = dist < 56 ? Math.max(0.32, dist / 56) : 1;
    const effSpeed = speed * decelFactor;
    const stepDist = Math.min(dist, effSpeed * dtSec);
    const nx = dx / dist;
    const ny = dy / dist;
    this.physics.position.x += nx * stepDist;
    this.physics.position.y += ny * stepDist;
    this.physics.position = clampPosition(
      this.physics.position,
      this.stage.viewportSize,
      rect.width,
      rect.height,
    );

    const vx = nx * effSpeed;
    const vy = ny * effSpeed;
    this.physics.velocity.x = vx;
    this.physics.velocity.y = vy;
    this.physics.moveSpeed = effSpeed;
    if (Math.abs(vx) > 0.5) {
      this.syncFacingFromVx(vx);
    }
    this.wakeFrame();
    return false;
  }

  private stepHorizontalRun(dtSec: number, rect: { width: number; height: number }): void {
    const run = this.activeRun;
    if (!run) return;

    const minX = SIDE_MARGIN;
    const maxX = Math.max(SIDE_MARGIN, this.stage.viewportSize.width - rect.width - SIDE_MARGIN);
    if (maxX - minX <= 4) {
      this.activeRun = null;
      this.explicitShowActive = false;
      this.physics.moveSpeed = 0;
      this.physics.velocity = { x: 0, y: 0 };
      this.fsm.transition('idle_sit', { force: true });
      return;
    }

    if (!run.decelerating) {
      run.speed += (run.targetSpeed - run.speed) * Math.min(1, dtSec * 8);
      run.remainingSec -= dtSec;
      if (run.remainingSec <= 0) {
        run.decelerating = true;
      }
    } else {
      run.speed = Math.max(0, run.speed * Math.pow(0.05, dtSec) - 180 * dtSec);
    }

    this.physics.position.x += run.dir * run.speed * dtSec;

    let bounced = false;
    if (this.physics.position.x <= minX && run.dir < 0) {
      this.physics.position.x = minX;
      run.dir = 1;
      run.speed = Math.max(85, run.speed * 0.45);
      bounced = true;
      applySquashImpulse(this.physics.spring, 0.08);
      this.spawnAt('dust', 0.5, 0.94, 3);
    } else if (this.physics.position.x >= maxX && run.dir > 0) {
      this.physics.position.x = maxX;
      run.dir = -1;
      run.speed = Math.max(85, run.speed * 0.45);
      bounced = true;
      applySquashImpulse(this.physics.spring, 0.08);
      this.spawnAt('dust', 0.5, 0.94, 3);
    }

    this.physics.position = clampPosition(
      this.physics.position,
      this.stage.viewportSize,
      rect.width,
      rect.height,
    );

    if (run.decelerating && run.speed < 12) {
      this.activeRun = null;
      this.explicitShowActive = false;
      this.physics.moveSpeed = 0;
      this.physics.velocity = { x: 0, y: 0 };
      this.savePosition();
      this.fsm.transition('idle_sit', { force: true });
      this.playClip('settle_pin');
      return;
    }

    const vx = run.dir * run.speed;
    this.physics.velocity.x = vx;
    this.physics.moveSpeed = run.speed;
    this.syncFacingFromVx(vx, bounced);
    this.wakeFrame();
  }

  private stepToyInteractions(
    dtSec: number,
    rect: { x: number; y: number; width: number; height: number },
  ): void {
    if (this.toys.snack) {
      const snack = this.toys.snack;
      const targetX = snack.x - rect.width * 0.5;
      const targetY = snack.restY - rect.height + 16;
      const arrived = this.moveToward2D(targetX, targetY, 215, dtSec, rect, 28);
      if (!arrived && this.fsm.poseId !== 'walk') {
        this.stage.setPose('walk');
      }
      const distNow = Math.hypot(
        snack.x - (this.physics.position.x + rect.width * 0.5),
        snack.y - (this.physics.position.y + rect.height * 0.55),
      );
      if (!snack.onFloor && Math.abs(snack.x - (this.physics.position.x + rect.width * 0.5)) < 48 && snack.y > targetY - 65) {
        if (this.physics.spring.hopOffsetY === 0) {
          applyHopImpulse(this.physics.spring, 210);
          this.stage.setPose('pounce', true);
        }
      }
      if (distNow < 42 || (arrived && snack.onFloor)) {
        const caughtInAir = !snack.onFloor;
        const kind = this.toys.consumeSnack();
        const isFish = kind === 'fish';
        this.physics.moveSpeed = 0;
        this.stats.adjust({
          fullness: isFish ? 18 : 12,
          mood: isFish ? 11 : 8,
          energy: 5,
          affinity: isFish ? 5 : 4,
        });
        applyHopImpulse(this.physics.spring, 175);
        this.spawnAt('heart', 0.5, 0.2, 6);
        this.spawnAt('starlight', 0.5, 0.3, 5);
        this.spawnFloat(isFish ? '+18 饱食 · 美味!' : '+12 饱食 ✦');
        this.fsm.transition('cuddle_lean', { force: true, poseId: 'pet_happy', durationMs: 2200 });
        this.emitBubble(
          caughtInAir
            ? '空中一口接住！本喵身手不错吧 ✦'
            : isFish
              ? '咔哧咔哧…小鱼干太好吃啦 ♪'
              : '甜丝丝的星光曲奇，谢谢你 ✦',
          'happy',
          2400,
          true,
        );
      }
      return;
    }

    if (this.toys.laser.active) {
      const targetX = this.toys.laser.x - rect.width * 0.5;
      const targetY = this.toys.laser.y - rect.height * 0.65;
      const dist = Math.hypot(targetX - this.physics.position.x, targetY - this.physics.position.y);
      const speed = Math.min(350, 150 + dist * 0.95);
      const arrived = this.moveToward2D(targetX, targetY, speed, dtSec, rect, 22);
      if (!arrived && this.fsm.poseId !== 'walk' && Date.now() - this.lastLaserHopMs > 550) {
        this.stage.setPose('walk');
      }

      const now = Date.now();
      if (dist < 110 && now - this.lastLaserHopMs > 950) {
        this.lastLaserHopMs = now;
        applyHopImpulse(this.physics.spring, 170);
        this.stage.setPose('pounce', true);
        this.spawnAt('starlight', 0.5, 0.45, 3);
        this.stats.adjust({ mood: 1.5, affinity: 0.6 });
      }
      return;
    }

    if (this.toys.yarn.active && !this.toys.yarn.dragging) {
      const targetX = this.toys.yarn.x - rect.width * 0.5;
      const targetY = this.toys.yarn.y - rect.height * 0.65;
      const arrived = this.moveToward2D(targetX, targetY, 240, dtSec, rect, 40);
      if (!arrived) {
        if (this.fsm.state !== 'yarn_play' || this.fsm.poseId !== 'walk') {
          this.fsm.transition('yarn_play', { force: true, poseId: 'walk' });
        }
      } else if (Date.now() - this.lastYarnSwatMs > 900) {
        this.lastYarnSwatMs = Date.now();
        this.toys.swatYarn(
          this.physics.position.x + rect.width * 0.5,
          this.physics.position.y + rect.height * 0.6,
          420,
          this.config.physicsMode === 'free',
        );
        applyHopImpulse(this.physics.spring, 165);
        this.spawnAt('starlight', 0.5, 0.4, 5);
        this.spawnFloat('猫猫拳! ✦');
        this.stats.adjust({ mood: 2.5, affinity: 1 });
        this.fsm.transition('yarn_play', { force: true, poseId: 'pounce', durationMs: 1100 });
      }
    }
  }

  private stepRunawayToEdge(dtSec: number, rect: { width: number; height: number }): void {
    if (!this.runawayEdge) return;
    const { pos } = getEdgeAnchorPosition(
      this.runawayEdge,
      this.physics.position,
      this.stage.viewportSize,
      rect.width,
      rect.height,
    );
    const arrived = this.moveToward2D(pos.x, pos.y, 355, dtSec, rect, 18);
    if (arrived) {
      const edge = this.runawayEdge;
      this.runawayEdge = null;
      this.enterEdgePeek(edge);
      this.emitBubble('哼…我就躲在边上偷偷看你！', 'curious', 2800);
    }
  }

  private stepCursorPounce(dtSec: number, rect: { width: number; height: number }): void {
    if (!this.pounceTarget) return;
    this.pounceElapsedSec += dtSec;
    const arrived = this.moveToward2D(this.pounceTarget.x, this.pounceTarget.y, 340, dtSec, rect, 16);
    if (arrived || this.pounceElapsedSec > 0.55) {
      this.pounceTarget = null;
      this.physics.moveSpeed = 0;
      const distToCursor = Math.hypot(
        this.lastCursorPos.x - (this.physics.position.x + rect.width * 0.5),
        this.lastCursorPos.y - (this.physics.position.y + rect.height * 0.5),
      );
      this.spawnFloat(distToCursor < 120 ? '扑到啦! ✦' : '诶? 跑掉了?');
      this.savePosition();
    }
  }

  private stepCursorStalkCheck(dtSec: number, rect: { width: number; height: number }): void {
    if (this.hudOpen || this.config.dnd || this.config.behaviorMode === 'quiet') {
      this.cursorNearSec = 0;
      return;
    }
    if (this.fsm.state !== 'idle_sit' || this.activeStep || this.choreography.playing || this.peekEdge) {
      this.cursorNearSec = 0;
      return;
    }

    const cx = this.physics.position.x + rect.width * 0.5;
    const cy = this.physics.position.y + rect.height * 0.5;
    const dist = Math.hypot(this.lastCursorPos.x - cx, this.lastCursorPos.y - cy);
    const now = Date.now();

    if (dist >= 95 && dist <= 220 && now - this.lastStalkAtMs > 18_000) {
      this.cursorNearSec += dtSec;
      if (this.cursorNearSec >= 1.15) {
        this.cursorNearSec = 0;
        this.lastStalkAtMs = now;
        this.stage.setFacingLeft(this.lastCursorPos.x < cx);
        this.fsm.transition('cursor_stalk', { force: true });
        this.emitBubble('盯——（摇屁股准备猛扑）', 'curious', 1200);
        this.playClip('cursor_stalk');
      }
    } else {
      this.cursorNearSec = Math.max(0, this.cursorNearSec - dtSec * 1.5);
    }
  }

  private stepAutonomousAndDirector(
    dtSec: number,
    rect: { x: number; y: number; width: number; height: number },
    isLateNight: boolean,
  ): void {
    if (this.fsm.layer !== 'auto') return;
    if (!this.explicitShowActive) {
      if (this.hudOpen) return;
      if (this.config.dnd || this.config.behaviorMode === 'quiet') return;
    }

    if (this.config.behaviorMode === 'follow' && !this.activeStep) {
      const cx = this.physics.position.x + rect.width * 0.5;
      const cy = this.physics.position.y + rect.height * 0.5;
      const dx = this.lastCursorPos.x - cx;
      const dy = this.config.physicsMode === 'free' ? this.lastCursorPos.y - cy : 0;
      const dist = Math.hypot(dx, dy);
      if (dist > 125) {
        this.peekEdge = null;
        const ratio = (dist - 110) / dist;
        this.moveToward2D(
          this.physics.position.x + dx * ratio,
          this.physics.position.y + dy * ratio,
          160,
          dtSec,
          rect,
          6,
        );
        if (this.fsm.state !== 'follow') {
          this.fsm.transition('follow');
        }
      } else if (this.fsm.state === 'follow') {
        this.fsm.transition('idle_sit');
        this.playClip('settle_pin');
        this.savePosition();
      }
      return;
    }

    if (this.activeStep) {
      const step = this.activeStep;
      if (step.kind === 'move_to') {
        const arrived = this.moveToward2D(step.target.x, step.target.y, step.speed, dtSec, rect, 14);
        if (arrived) {
          this.savePosition();
          this.advanceRoutineStep();
        }
      } else if (step.kind === 'pause' || step.kind === 'doze') {
        this.stepTimerSec -= dtSec;
        if (this.stepTimerSec <= 0) {
          this.advanceRoutineStep();
        }
      } else if (step.kind === 'peek_edge') {
        if (!this.peekEdge) {
          const { pos } = getEdgeAnchorPosition(
            step.edge,
            this.physics.position,
            this.stage.viewportSize,
            rect.width,
            rect.height,
          );
          const arrived = this.moveToward2D(pos.x, pos.y, 175, dtSec, rect, 16);
          if (arrived) {
            this.enterEdgePeek(step.edge, { silent: this.explicitShowActive });
            this.stepTimerSec = step.durationSec;
          }
        } else {
          this.stepTimerSec -= dtSec;
          if (this.stepTimerSec <= 0) {
            this.popInFromEdge(false);
            this.advanceRoutineStep();
          }
        }
      }
      return;
    }

    if (this.fsm.state === 'doze') return;

    const plan = this.director.tickIdle(dtSec, this.buildDirectorContext(isLateNight));
    if (plan) {
      this.advanceRoutineStep();
    }
  }

  private advanceRoutineStep(): void {
    const next = this.director.nextStep();
    this.activeStep = next;
    if (!next) {
      this.explicitShowActive = false;
      this.physics.moveSpeed = 0;
      if (this.fsm.layer === 'auto' && !this.peekEdge) {
        this.fsm.transition('idle_sit', { force: true });
      }
      return;
    }

    if (next.kind === 'clip') {
      const stateMap: Record<string, PetState> = {
        zoom_launch: 'zoomies',
        stretch_yawn: 'stretch_yawn',
        tail_chase: 'tail_chase',
        hum_dance: 'hum_dance',
        brake_skid: 'idle_sit',
        settle_pin: 'idle_sit',
      };
      this.fsm.transition(stateMap[next.clipId] ?? 'idle_sit', { force: true });
      if (next.bubble) {
        this.emitBubble(next.bubble.text, next.bubble.expression, 2400, this.explicitShowActive);
      }
      this.playClip(next.clipId);
    } else if (next.kind === 'move_to') {
      this.peekEdge = null;
      this.syncFacingFromVx(next.target.x - this.physics.position.x, true);
      this.fsm.transition(next.style === 'zoom' ? 'zoomies' : 'roam', { force: true });
      this.wakeFrame();
    } else if (next.kind === 'pause') {
      this.stepTimerSec = next.durationSec;
      this.fsm.transition('idle_sit', { force: true, poseId: next.poseId ?? 'idle_sit' });
    } else if (next.kind === 'doze') {
      this.stepTimerSec = next.durationSec;
      this.fsm.transition('doze', { force: true });
    } else if (next.kind === 'peek_edge') {
      this.peekEdge = null;
      this.fsm.transition('roam', { force: true });
      this.wakeFrame();
    }
  }

  private cancelRoutine(): void {
    this.director.clear();
    this.activeStep = null;
    this.activeRun = null;
    this.stepTimerSec = 0;
    this.runawayEdge = null;
    this.pounceTarget = null;
    this.physics.moveSpeed = 0;
    this.stage.clearSpinTrail();
  }

  private popInFromEdge(startled: boolean): void {
    if (!this.peekEdge) return;
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    const { inwardNormal } = getEdgeAnchorPosition(
      this.peekEdge,
      this.physics.position,
      this.stage.viewportSize,
      rect.width,
      rect.height,
    );
    this.peekEdge = null;

    this.physics.position = clampPosition(
      {
        x: this.physics.position.x + inwardNormal.x * 115,
        y: this.physics.position.y + inwardNormal.y * 115,
      },
      this.stage.viewportSize,
      rect.width,
      rect.height,
    );
    this.savePosition();

    if (startled) {
      this.fsm.transition('jump_excited', { force: true, durationMs: 1100 });
      this.playClip('peek_pop');
      this.spawnFloat('呀! 被发现了');
      this.emitBubble('呀！偷看被你抓包啦！', 'shocked', 2100);
    } else {
      this.fsm.transition('idle_sit', { force: true });
      this.playClip('settle_pin');
    }
  }

  private playClip(clipId: string): void {
    const clip = CHOREOGRAPHY_CLIPS[clipId];
    if (!clip) return;
    this.choreography.play(clip, this.choreoCallbacks());
  }

  private choreoCallbacks(): ChoreographyCallbacks {
    return {
      onPoseChange: (poseId) => this.stage.setPose(poseId),
      onEmitParticles: (kind, count) => this.spawnAt(kind, 0.5, 0.35, count),
      onComplete: (clipId) => {
        if (clipId === 'cursor_stalk') {
          const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
          const cx = this.physics.position.x + rect.width * 0.5;
          const cy = this.physics.position.y + rect.height * 0.5;
          const dx = this.lastCursorPos.x - cx;
          const dy = this.config.physicsMode === 'free' ? this.lastCursorPos.y - cy : 0;
          const dist = Math.max(1, Math.hypot(dx, dy));
          const leap = Math.max(20, Math.min(130, dist - 75));
          this.pounceTarget = clampPosition(
            {
              x: this.physics.position.x + (dx / dist) * leap,
              y: this.physics.position.y + (dy / dist) * leap,
            },
            this.stage.viewportSize,
            rect.width,
            rect.height,
          );
          this.pounceElapsedSec = 0;
          this.fsm.transition('cursor_pounce', { force: true, durationMs: 1100 });
          this.opts.onInteract?.({ type: 'cursor_pounce' });
          this.playClip('cursor_pounce');
          return;
        }
        if (clipId === 'dizzy') {
          this.fsm.transition('idle_sit', { force: true });
          return;
        }
        if (this.activeStep?.kind === 'clip' && this.activeStep.clipId === clipId) {
          this.advanceRoutineStep();
        }
      },
    };
  }

  private applyCompanionReaction(reaction: ReturnType<CompanionSensing['evaluate']>): void {
    if (!reaction) return;
    if (reaction.kind === 'auto_doze') {
      if (!this.hudOpen && this.fsm.layer === 'auto' && !this.toys.laser.active && !this.toys.yarn.active) {
        this.cancelRoutine();
        this.peekEdge = null;
        this.fsm.transition('doze');
      }
      return;
    }
    if (this.config.dnd) return;

    if (reaction.kind === 'welcome_back') {
      if (this.fsm.state === 'doze') {
        this.fsm.transition('idle_sit', { force: true });
        this.playClip('stretch_yawn');
      }
      this.spawnAt('starlight', 0.5, 0.22, 4);
      if (reaction.text) this.emitBubble(reaction.text, reaction.expression, 2600);
    } else if (reaction.kind === 'typing_cheer') {
      this.spawnAt('starlight', 0.52, 0.16, 2);
      this.stats.adjust({ affinity: 1 });
    } else if (reaction.text) {
      this.emitBubble(reaction.text, reaction.expression, 3000);
    }
  }

  private toCanvasPoint(e: MouseEvent | PointerEvent): Vec2 {
    const bounds = this.opts.canvas.getBoundingClientRect();
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
  }

  private onPointerDown(e: PointerEvent): void {
    this.localLastInputMs = Date.now();
    this.audio.unlock();
    const pt = this.toCanvasPoint(e);

    // Right-click (or macOS Ctrl+Click): immediately preempt active gestures and toggle HUD on hit
    // without waiting solely on WKWebView's `contextmenu` event (which can be suppressed on inactive windows).
    if (e.button === 2 || (e.button === 0 && e.ctrlKey)) {
      const area = this.stage.hitTest(pt.x, pt.y, this.physics.position, this.config.scale, PET_HIT_PAD);
      const hitYarn = this.toys.hitTestYarn(pt.x, pt.y);
      this.abortActiveGestures();
      this.wakeFrame();
      if (area || hitYarn) {
        e.preventDefault();
        e.stopPropagation();
        this.triggerContextMenu(area ?? 'body', e.clientX, e.clientY);
      }
      return;
    }
    if (e.button !== 0) return;

    if (this.toys.hitTestYarn(pt.x, pt.y)) {
      this.draggingYarn = true;
      this.toys.yarn.dragging = true;
      this.toys.yarn.vx = 0;
      this.toys.yarn.vy = 0;
      this.lastYarnPointer = pt;
      this.opts.canvas.style.cursor = 'grabbing';
      this.capturePointer(e.pointerId);
      this.syncCursorIgnore(false);
      this.syncInteractionLock();
      this.wakeFrame();
      return;
    }

    const area = this.stage.hitTest(pt.x, pt.y, this.physics.position, this.config.scale, PET_HIT_PAD);
    if (!area) return;

    this.dragGrabOffset = {
      x: pt.x - this.physics.position.x,
      y: pt.y - this.physics.position.y,
    };
    this.capturePointer(e.pointerId);
    this.gestures.pointerDown(pt, area);
    this.syncCursorIgnore(false);
    this.syncInteractionLock();
    this.wakeFrame();
  }

  private onPointerMove(e: PointerEvent): void {
    this.localLastInputMs = Date.now();
    const pt = this.toCanvasPoint(e);
    this.lastCursorPos = pt;

    if (this.toys.laser.active) {
      this.toys.updateLaserTarget(pt);
      this.wakeFrame();
    }

    if (this.draggingYarn) {
      const dx = pt.x - this.lastYarnPointer.x;
      const dy = pt.y - this.lastYarnPointer.y;
      this.toys.yarn.x = pt.x;
      this.toys.yarn.y = pt.y;
      this.toys.yarn.vx = dx * 30;
      this.toys.yarn.vy = dy * 30;
      this.lastYarnPointer = pt;
      this.wakeFrame();
      return;
    }

    this.gestures.pointerMove(pt);

    if (!this.gestures.dragging && !this.gestures.pressed) {
      const hitArea = this.stage.hitTest(pt.x, pt.y, this.physics.position, this.config.scale, PET_HIT_PAD);
      const hitYarn = this.toys.hitTestYarn(pt.x, pt.y);
      this.opts.canvas.style.cursor = hitArea || hitYarn ? 'grab' : 'default';
      this.setHoveringPet(
        this.config.hoverPanelEnabled &&
          hitArea !== null &&
          !this.hudOpen,
      );
      if (!this.hudOpen) {
        this.gestures.hoverMove(pt, hitArea);
      }
      if (hitArea || hitYarn) {
        this.wakeFrame();
      }
    } else {
      this.wakeFrame();
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.releasePointerCapture();
    if (this.draggingYarn) {
      this.draggingYarn = false;
      this.toys.yarn.dragging = false;
      this.opts.canvas.style.cursor = 'default';
      this.syncInteractionLock();
      this.wakeFrame();
      return;
    }
    const pt = this.toCanvasPoint(e);
    this.gestures.pointerUp(pt);
    this.syncInteractionLock();
    this.wakeFrame();
  }

  private onPointerCancel(_e: PointerEvent): void {
    if (!this.gestures.pressed && !this.gestures.dragging && !this.draggingYarn) return;
    this.abortActiveGestures();
    this.wakeFrame();
  }

  /**
   * The ONLY right-click channel is `onPointerDown(button=2 | ctrl+click)`. The native `contextmenu`
   * event merely suppresses the WebView default menu over the pet, so it can never double-toggle the HUD.
   */
  private onContextMenu(e: MouseEvent): void {
    const pt = this.toCanvasPoint(e);
    const area = this.stage.hitTest(pt.x, pt.y, this.physics.position, this.config.scale, PET_HIT_PAD + 12);
    if (area || this.toys.hitTestYarn(pt.x, pt.y)) {
      e.preventDefault();
    }
  }

  private triggerContextMenu(area: HitArea, clientX: number, clientY: number): void {
    this.opts.onInteract?.({ type: 'context_menu', area });
    this.opts.onContextMenu?.({ x: clientX, y: clientY });
  }

  private capturePointer(pointerId: number): void {
    if (typeof pointerId !== 'number') return;
    this.activePointerId = pointerId;
    try {
      this.opts.canvas.setPointerCapture?.(pointerId);
    } catch {
      // Ignore synthetic/non-capturable events in unit tests
    }
  }

  private releasePointerCapture(): void {
    if (this.activePointerId === null) return;
    const id = this.activePointerId;
    this.activePointerId = null;
    try {
      if (this.opts.canvas.hasPointerCapture?.(id)) {
        this.opts.canvas.releasePointerCapture?.(id);
      }
    } catch {
      // Ignore if capture was already released
    }
  }

  private syncInteractionLock(): void {
    const locked = this.isInteractionLocked;
    if (locked === this.lastReportedInteractionLock) return;
    this.lastReportedInteractionLock = locked;
    this.opts.onInteractionLockChange?.(locked);
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.localLastInputMs = Date.now();
    if (e.key === 'Escape' && this.toys.laser.active) {
      this.setLaserActive(false);
    }
  }

  private onResize(): void {
    this.stage.resize();
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    if (this.peekEdge) {
      const { pos } = getEdgeAnchorPosition(
        this.peekEdge,
        this.physics.position,
        this.stage.viewportSize,
        rect.width,
        rect.height,
      );
      this.physics.position = pos;
    } else {
      this.physics.position = clampPosition(
        this.physics.position,
        this.stage.viewportSize,
        rect.width,
        rect.height,
      );
    }
    this.stage.markDirty(true);
    this.lastReportedPosX = Math.round(this.physics.position.x);
    this.lastReportedPosY = Math.round(this.physics.position.y);
    this.lastReportedScale = this.config.scale;
    this.opts.onPositionChange?.(this.getPetBounds());
    this.wakeFrame();
  }

  private onVisibilityChange(): void {
    if (document.hidden) this.pause();
    else this.start();
  }

  private handleRubTick(_area: HitArea, dirX: number): void {
    if (this.fsm.layer === 'preempt' || this.peekEdge) return;
    this.cancelRoutine();
    this.rubLeanX = dirX * 7.5;
    this.stats.adjust({ mood: 0.9, affinity: 0.6 });
    if (this.fsm.state !== 'rub_purr') {
      this.fsm.transition('rub_purr', { force: true, poseId: 'pet_happy' });
    }
    this.spawnAt('heart', 0.5, 0.16, 1);
    this.spawnAt('purr', 0.65, 0.25, 1);
    this.opts.onInteract?.({ type: 'rub', area: 'head' });

    const now = Date.now();
    if (now - this.lastRubBubbleMs > 2800) {
      this.lastRubBubbleMs = now;
      this.spawnFloat('呼噜呼噜 ♡', '#f9a8d4');
      this.emitBubble('呼噜呼噜…手法好舒服，别停呀 ♡', 'happy', 2200);
      void this.audio.playVoice('pet_happy', { cooldownMs: 2600, volumeScale: 0.72 });
    }
  }

  private handleRubEnd(): void {
    if (this.fsm.state === 'rub_purr') {
      this.fsm.transition('idle_sit', { force: true });
      this.playClip('settle_pin');
    }
  }

  private handleTap(area: HitArea, escalation: number): void {
    if (this.peekEdge) {
      this.popInFromEdge(true);
      return;
    }

    this.cancelRoutine();
    this.opts.onInteract?.({ type: 'tap', area });

    if (area === 'head') {
      this.stats.adjust({ mood: 3, affinity: 2 });
      applySquashImpulse(this.physics.spring, 0.12);
      this.fsm.transition('tap_head', { force: true, durationMs: 1800 });
      this.spawnAt('heart', 0.5, 0.16, 3);
      this.spawnFloat('+2 亲密 ♡', '#f9a8d4');
      void this.audio.playVoice('pet_happy', { bypassCooldown: true, volumeScale: 0.85 });
      this.emitBubble(this.pickDialogue('tap_head', '呼噜呼噜…手暖暖的'), 'happy');
    } else if (area === 'tail') {
      this.stats.adjust({ mood: -1.5, affinity: 1 });
      this.fsm.transition('tap_tail', { force: true, durationMs: 1400 });
      this.playClip('tail_protest');
      this.spawnFloat('不许拽尾巴!', '#fde68a');
      void this.audio.playVoice('angry', { bypassCooldown: true, volumeScale: 0.9 });
      this.emitBubble(this.pickDialogue('tap_tail', '尾巴可是敏感区域，不许随便拽！'), 'shocked');
    } else {
      this.stats.adjust({ mood: escalation >= 3 ? -1 : 1.5, affinity: 1 });
      this.fsm.transition('tap_body', { force: true, durationMs: 1500 });
      this.playClip('belly_roll');
      this.spawnAt('starlight', 0.5, 0.35, 3);
      if (escalation >= 3) {
        void this.audio.playVoice('angry', { bypassCooldown: true, volumeScale: 0.85 });
      } else {
        void this.audio.playVoice('idle_sit', { bypassCooldown: true, volumeScale: 0.85 });
      }
      const line =
        escalation >= 3
          ? '唔…不要一直戳肚子啦，会痒的！'
          : this.pickDialogue('tap_body', '……嗯？你在看我吗？');
      this.emitBubble(line, escalation >= 3 ? 'shocked' : 'curious');
    }
  }

  private handleDoubleTap(area: HitArea): void {
    if (this.peekEdge) {
      this.popInFromEdge(true);
      return;
    }
    this.cancelRoutine();
    this.stats.adjust({ mood: 5, affinity: 3, energy: -1.5 });
    this.fsm.transition('jump_excited', { force: true, durationMs: 1800 });
    applyHopImpulse(this.physics.spring, 265);
    this.spawnAt('starlight', 0.5, 0.28, 7);
    this.spawnFloat('星光跃起 ✦');
    void this.audio.playVoice('jump_excited', { bypassCooldown: true });
    this.opts.onInteract?.({ type: 'double_tap', area });
    this.emitBubble(this.pickDialogue('double_tap', '抓到一点星光送给你！'), 'happy');
  }

  private handleCombo(stage: 'cuddle' | 'tsundere' | 'runaway', count: number, area: HitArea): void {
    this.cancelRoutine();
    this.peekEdge = null;

    if (stage === 'cuddle') {
      this.stats.adjust({ mood: 6, affinity: 4 });
      this.fsm.transition('cuddle_lean', { force: true, durationMs: 2200 });
      this.playClip('belly_roll');
      this.spawnAt('heart', 0.5, 0.2, 6);
      this.spawnFloat('+4 亲密 ♡', '#f9a8d4');
      void this.audio.playVoice('pet_happy', { bypassCooldown: true });
      this.opts.onInteract?.({ type: 'combo_cuddle', area, comboCount: count });
      this.emitBubble(this.pickDialogue('combo_cuddle', '好啦好啦，分你一半好运气 ♪'), 'happy');
    } else if (stage === 'tsundere') {
      this.stats.adjust({ mood: -3, affinity: 1 });
      this.fsm.transition('tsundere_puff', { force: true, durationMs: 2400 });
      this.playClip('tail_protest');
      this.spawnFloat('再戳生气咯!', '#fde68a');
      void this.audio.playVoice('angry', { bypassCooldown: true });
      this.opts.onInteract?.({ type: 'combo_tsundere', area, comboCount: count });
      this.emitBubble(this.pickDialogue('combo_tsundere', '够啦够啦，再戳就要咬你鼠标线啦！'), 'shocked');
    } else {
      this.stats.adjust({ mood: -5, affinity: 2 });
      const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
      const cx = this.physics.position.x + rect.width * 0.5;
      this.runawayEdge = cx > this.stage.viewportSize.width * 0.5 ? 'left' : 'right';
      this.fsm.transition('runaway', { force: true });
      applyHopImpulse(this.physics.spring, 200);
      this.spawnAt('spark', 0.5, 0.2, 6);
      this.spawnFloat('哼! 跑路!', '#fda4af');
      void this.audio.playVoice('angry', { bypassCooldown: true });
      this.opts.onInteract?.({ type: 'combo_runaway', area, comboCount: count });
      this.emitBubble('哼！不理你了，本喵去墙角躲起来！', 'shocked', 2600, true);
    }
  }

  private handleDragStart(_pointer: Vec2): void {
    this.cancelRoutine();
    this.peekEdge = null;
    this.isShakingDrag = false;
    this.opts.canvas.style.cursor = 'grabbing';
    this.physics.isSettling = false;
    this.physics.isFalling = false;
    this.stage.setFacingLeft(false);
    this.choreography.stop();
    this.fsm.transition('drag', { force: true });
    applySquashImpulse(this.physics.spring, -0.09);
    void this.audio.playVoice('drag', { bypassCooldown: true, volumeScale: 0.9 });
    this.opts.onInteract?.({ type: 'drag_start' });
    this.emitBubble(this.pickDialogue('drag_start', '哇呀！脚离地了！'), 'shocked', 1400);
  }

  private handleDragMove(pointer: Vec2, delta: Vec2, shaking: boolean): void {
    this.isShakingDrag = shaking;
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    const nextPos = {
      x: pointer.x - this.dragGrabOffset.x,
      y: pointer.y - this.dragGrabOffset.y,
    };
    this.physics.position = clampPosition(nextPos, this.stage.viewportSize, rect.width, rect.height);
    this.physics.velocity = {
      x: delta.x * 30,
      y: delta.y * 30,
    };
  }

  private handleDragEnd(wasShaken: boolean): void {
    this.isShakingDrag = false;
    this.opts.canvas.style.cursor = 'grab';
    this.opts.onInteract?.({ type: 'drag_end' });

    if (wasShaken) {
      this.physics.velocity = { x: 0, y: 0 };
      this.physics.isSettling = this.config.physicsMode === 'gravity';
      this.physics.isFalling = this.config.physicsMode === 'gravity';
      this.savePosition();
      this.fsm.transition('dizzy', { force: true });
      this.playClip('dizzy');
      this.spawnFloat('晕猫猫了…', '#fde68a');
      void this.audio.playVoice('dizzy', { bypassCooldown: true });
      this.opts.onInteract?.({ type: 'dizzy' });
      this.emitBubble('呜哇…好多小星星在转圈圈…头好晕…', 'shocked', 3000, true);
      return;
    }

    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    if (this.config.edgeSnapEnabled) {
      const edge = detectNearestEdge(
        this.physics.position,
        this.stage.viewportSize,
        rect.width,
        rect.height,
        24,
      );
      if (edge) {
        this.enterEdgePeek(edge);
        return;
      }
    }

    this.physics.isSettling = true;
    this.physics.isFalling = this.config.physicsMode === 'gravity';
    this.lastReportedPosX = Math.round(this.physics.position.x);
    this.lastReportedPosY = Math.round(this.physics.position.y);
    this.lastReportedScale = this.config.scale;
    this.opts.onPositionChange?.(this.getPetBounds());
    this.fsm.transition('drop', { force: true, durationMs: 1200 });
  }

  private buildDirectorContext(isLateNight = getCircadianSlot() === 'late_night') {
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    return {
      viewport: this.stage.viewportSize,
      petSize: { width: rect.width, height: rect.height },
      currentPos: { ...this.physics.position },
      stats: this.stats.view,
      isLateNight,
      edgeSnapEnabled: this.config.edgeSnapEnabled,
      freeMovement: this.config.physicsMode === 'free',
    };
  }

  private spawnAt(kind: ParticleKind, normX: number, normY: number, count: number): void {
    if (!this.config.effectsEnabled) return;
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    this.stage.particles.spawn(
      kind,
      { x: rect.x + rect.width * normX, y: rect.y + rect.height * normY },
      count,
    );
  }

  private spawnFloat(text: string, color = '#e9d5ff'): void {
    if (!this.config.effectsEnabled) return;
    const rect = this.stage.getDrawRect(this.physics.position, this.config.scale);
    this.stage.particles.spawnLabel(text, { x: rect.x + rect.width * 0.5, y: rect.y + 8 }, color);
  }

  private pickDialogue(key: string, fallback: string): string {
    const pool = this.pack.manifest.dialogues[key];
    if (!pool || pool.length === 0) return fallback;
    return pool[Math.floor(Math.random() * pool.length)] ?? fallback;
  }

  private emitBubble(text: string, expression?: string, durationMs = 2200, bypassDnd = false): void {
    if (!this.config.effectsEnabled) return;
    if (this.config.dnd && !bypassDnd) return;
    this.opts.onBubble?.({ text, expression, durationMs });
  }

  private syncCursorIgnore(ignore: boolean): void {
    if (this.lastIgnoreCursor === ignore) return;
    this.lastIgnoreCursor = ignore;
    void this.host?.setIgnoreCursorEvents?.(ignore);
  }

  private loadPrefs(): Partial<PetEngineConfig> {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return {};
      const raw = window.localStorage.getItem(PREFS_KEY);
      if (!raw) return {};
      return JSON.parse(raw) as Partial<PetEngineConfig>;
    } catch {
      return {};
    }
  }

  private savePrefs(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({
          petName: this.config.petName,
          scale: this.config.scale,
          opacity: this.config.opacity,
          effectsEnabled: this.config.effectsEnabled,
          behaviorMode: this.config.behaviorMode,
          physicsMode: this.config.physicsMode,
          dnd: this.config.dnd,
          volume: this.config.volume,
          voiceLang: this.config.voiceLang,
          alwaysOnTop: this.config.alwaysOnTop,
          edgeSnapEnabled: this.config.edgeSnapEnabled,
          sensingEnabled: this.config.sensingEnabled,
          hoverPanelEnabled: this.config.hoverPanelEnabled,
        }),
      );
    } catch {
      // Ignore storage errors
    }
  }

  private loadPosition(): Vec2 | null {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return null;
      const raw = window.localStorage.getItem(POS_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw) as Partial<Vec2>;
      if (typeof p.x === 'number' && typeof p.y === 'number' && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        return { x: p.x, y: p.y };
      }
      return null;
    } catch {
      return null;
    }
  }

  private savePosition(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(
        POS_KEY,
        JSON.stringify({ x: Math.round(this.physics.position.x), y: Math.round(this.physics.position.y) }),
      );
    } catch {
      // Ignore storage errors
    }
  }
}

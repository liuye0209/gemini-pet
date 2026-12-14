import type { EdgeSide, HitArea, PetPackManifest, PoseSpec, Vec2, ViewportSize } from '../types.js';
import type { PetPhysicsState } from '../physics.js';
import type { MotionDeformState } from '../choreography.js';
import { neutralDeform } from '../choreography.js';
import { classifyHitArea } from '../gesture-controller.js';
import { ParticleFxSystem } from './particle-fx.js';
import { SpriteSheetPlayer } from './sprite-player.js';
import type { ToysSystem } from '../toys/toys-system.js';

export interface LoadedPoseAsset {
  spec: PoseSpec;
  source: ImageBitmap | HTMLImageElement;
  naturalWidth: number;
  naturalHeight: number;
  url: string;
}

export interface CanvasStageOptions {
  canvas: HTMLCanvasElement;
  pack: PetPackManifest;
  poseAssets: Map<string, LoadedPoseAsset>;
  reducedMotion?: boolean;
}

export interface StageRenderContext {
  physics: PetPhysicsState;
  scale: number;
  opacity?: number;
  effectsEnabled: boolean;
  debugHitboxes: boolean;
  toys?: ToysSystem;
  lateNightDim?: boolean;
  deform?: MotionDeformState;
  peekEdge?: EdgeSide | null;
  /** Subtle head-lean toward cursor in px (-5..+5). */
  gazeLeanX?: number;
  /** Continuous head-rubbing sway offset in px. */
  rubLeanX?: number;
  isRubbing?: boolean;
  isShakingDrag?: boolean;
}

const MESH_STRIPS = 16;

interface SpinAfterimageSample {
  anchorX: number;
  anchorY: number;
  pivX: number;
  pivY: number;
  phaseRad: number;
  turnScaleX: number;
  scaleX: number;
  scaleY: number;
  drawW: number;
  drawH: number;
  poseId: string;
  frameIndex: number;
  silhouetteMix: number;
}

interface SpinDustPuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  startRadius: number;
  targetRadius: number;
  radius: number;
  age: number;
  maxAge: number;
  side: -1 | 1;
  rotation: number;
  vRot: number;
}

const SPIN_TRAIL_MAX_LAYERS = 4;
const SPIN_TRAIL_ALPHAS = [0.38, 0.27, 0.17, 0.08] as const;
const SPIN_TRAIL_OFFSET_X = [7, 15, 23, 31] as const;
const SPIN_DUST_MAX_PUFFS = 7;

/**
 * High-DPI Canvas 2D renderer upgraded for v2.0:
 * - True multi-frame WebP spritesheet playback via ported dsh-pet SpriteSheetPlayer
 *   (loop / once / pingpong, per-frame durations, watchdog recovery, naturalFacing mirror)
 * - Accurate per-cell aspect ratio & GPU-decoded ImageBitmap rendering
 * - 4-edge rotated animated peek_edge rendering (top / bottom / left / right)
 * - Clamped pet opacity rendering
 * - Tasteful motion follow-through + expressive Canvas overlays
 */
export class CanvasStage {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly activePlayer = new SpriteSheetPlayer();
  private readonly prevPlayer = new SpriteSheetPlayer();
  private dpr = 1;
  private viewport: ViewportSize = { width: 800, height: 600 };

  private activePoseId = 'idle_sit';
  private prevPoseId: string | null = null;
  private transitionProgress = 1;
  private elapsedSec = 0;
  private reducedMotion = false;
  private facingLeft = false;

  // Periodic organic ear-twitch / micro-liveliness timer (for static fallback poses)
  private nextTwitchSec = 3.2;
  private twitchProgress = 1;

  // v2.1 On-demand dirty-flag rendering & partial dirty-rect clear tracking
  private dirty = true;
  private fullClearRequired = true;
  private lastSpriteFrameChanged = false;
  private lastRenderSig = '';
  private lastHadParticles = false;
  private lastHadToys = false;
  private lastHadDynamicOverlay = false;
  private lastHadSpinFx = false;
  private lastHadSpinDust = false;
  private readonly spinTrail: SpinAfterimageSample[] = [];
  private readonly spinDust: SpinDustPuff[] = [];
  private lastSpinDustEmitSec = -10;
  private spinDustSideToggle: -1 | 1 = 1;
  private spinSilCanvas: HTMLCanvasElement | null = null;
  private spinSilCtx: CanvasRenderingContext2D | null = null;
  private lastDirtyRect: { x: number; y: number; w: number; h: number } | null = null;
  private _renderedFrames = 0;
  private _skippedFrames = 0;

  readonly particles = new ParticleFxSystem();

  constructor(private readonly opts: CanvasStageOptions) {
    const ctx = opts.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to initialize Canvas 2D rendering context');
    }
    this.ctx = ctx;
    this.reducedMotion = opts.reducedMotion ?? false;
    this.activePlayer.reset(this.activePoseId);
    this.resize();
  }

  get viewportSize(): ViewportSize {
    return this.viewport;
  }

  get isFacingLeft(): boolean {
    return this.facingLeft;
  }

  get isTransitioning(): boolean {
    return this.transitionProgress < 1;
  }

  get isTwitching(): boolean {
    return this.twitchProgress < 1;
  }

  get renderedFrames(): number {
    return this._renderedFrames;
  }

  get skippedFrames(): number {
    return this._skippedFrames;
  }

  get spinAfterimageCount(): number {
    return this.spinTrail.length;
  }

  get spinDustCount(): number {
    return this.spinDust.length;
  }

  get hasActiveSpinFx(): boolean {
    return this.lastHadSpinFx || this.spinTrail.length > 0 || this.spinDust.length > 0 || this.lastHadSpinDust;
  }

  clearSpinTrail(): void {
    if (this.spinTrail.length > 0 || this.spinDust.length > 0 || this.lastHadSpinFx || this.lastHadSpinDust) {
      this.spinTrail.length = 0;
      this.spinDust.length = 0;
      this.markDirty(true);
    }
  }

  markDirty(fullClear = false): void {
    this.dirty = true;
    if (fullClear) this.fullClearRequired = true;
  }

  msUntilNextSpriteFrame(): number {
    const activeAsset = this.opts.poseAssets.get(this.activePoseId);
    return this.activePlayer.msUntilNextFrame(activeAsset?.spec, this.reducedMotion);
  }

  setReducedMotion(reduced: boolean): void {
    if (this.reducedMotion === reduced) return;
    this.reducedMotion = reduced;
    this.markDirty(false);
  }

  setFacingLeft(left: boolean): void {
    if (this.facingLeft === left) return;
    this.facingLeft = left;
    this.markDirty(false);
  }

  resize(width?: number, height?: number): void {
    const parent = this.opts.canvas.parentElement;
    const w = width ?? (parent ? parent.clientWidth : window.innerWidth);
    const h = height ?? (parent ? parent.clientHeight : window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.viewport = { width: Math.max(1, w), height: Math.max(1, h) };
    this.opts.canvas.width = Math.round(this.viewport.width * this.dpr);
    this.opts.canvas.height = Math.round(this.viewport.height * this.dpr);
    this.opts.canvas.style.width = `${this.viewport.width}px`;
    this.opts.canvas.style.height = `${this.viewport.height}px`;
    this.markDirty(true);
  }

  setPose(poseId: string, forceRestart = false): void {
    if (poseId === this.activePoseId && !forceRestart) return;
    if (!this.opts.poseAssets.has(poseId)) return;
    this.prevPoseId = this.activePoseId;
    this.prevPlayer.reset(this.prevPoseId);
    this.activePoseId = poseId;
    this.activePlayer.reset(poseId);
    this.transitionProgress = this.reducedMotion ? 1 : 0;
    this.markDirty(true);
  }

  get currentFrameIndex(): number {
    return this.activePlayer.currentFrameIndex;
  }

  getDrawRect(position: Vec2, scale: number): { x: number; y: number; width: number; height: number } {
    const baseW = this.opts.pack.meta.baseWidth * scale;
    const baseH = this.opts.pack.meta.baseHeight * scale;
    return {
      x: position.x,
      y: position.y,
      width: baseW,
      height: baseH,
    };
  }

  hitTest(clientX: number, clientY: number, position: Vec2, scale: number, padPx = 0): HitArea | null {
    const rect = this.getDrawRect(position, scale);
    const pad = Math.max(0, padPx);
    if (
      clientX < rect.x - pad ||
      clientX > rect.x + rect.width + pad ||
      clientY < rect.y - pad ||
      clientY > rect.y + rect.height + pad
    ) {
      return null;
    }
    const normX = Math.max(0, Math.min(1, (clientX - rect.x) / rect.width));
    const normY = Math.max(0, Math.min(1, (clientY - rect.y) / rect.height));
    return classifyHitArea(normX, normY, this.opts.pack.hitboxes);
  }

  update(dtSec: number, effectsEnabled: boolean): void {
    const spriteDt = Math.max(0, Math.min(dtSec, 0.15));
    const dt = Math.min(dtSec, 0.05);
    this.elapsedSec += spriteDt;
    if (this.transitionProgress < 1) {
      this.transitionProgress = Math.min(1, this.transitionProgress + spriteDt / 0.12);
      this.dirty = true;
    }

    // Advance active multi-frame sprite sheet track & record whether frame index changed
    const activeAsset = this.opts.poseAssets.get(this.activePoseId);
    const frameChanged = this.activePlayer.advance(spriteDt, activeAsset?.spec, this.reducedMotion);
    if (frameChanged) {
      this.lastSpriteFrameChanged = true;
      this.dirty = true;
    }

    // Periodic cat ear-twitch & micro-nod (only used by static single-image fallback poses)
    const isAnimatedSheet =
      activeAsset?.spec.type === 'spritesheet' &&
      (activeAsset.spec.frames ?? activeAsset.spec.cols * activeAsset.spec.rows) > 1;
    if (!this.reducedMotion && !isAnimatedSheet) {
      if (this.twitchProgress < 1) {
        this.twitchProgress = Math.min(1, this.twitchProgress + dt / 0.22);
        this.dirty = true;
      } else if (this.elapsedSec >= this.nextTwitchSec) {
        this.twitchProgress = 0;
        this.nextTwitchSec = this.elapsedSec + 3.0 + Math.random() * 2.6;
        this.dirty = true;
      }
    } else {
      this.twitchProgress = 1;
    }

    const prevParticles = this.particles.count;
    if (effectsEnabled) {
      if (prevParticles > 0) {
        this.particles.update(dt);
      }
    } else if (prevParticles > 0) {
      this.particles.clear();
    }
    if (prevParticles > 0 || this.particles.count > 0) {
      this.dirty = true;
      this.fullClearRequired = true;
    }

    const prevSpinDust = this.spinDust.length;
    if (effectsEnabled) {
      for (let i = this.spinDust.length - 1; i >= 0; i--) {
        const p = this.spinDust[i]!;
        p.age += dt;
        if (p.age >= p.maxAge) {
          this.spinDust.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.pow(0.2, dt);
        p.vy *= Math.pow(0.42, dt);
        p.rotation += p.vRot * dt;
        const u = Math.min(1, p.age / p.maxAge);
        const eased = 1 - (1 - u) * (1 - u);
        p.radius = p.startRadius + (p.targetRadius - p.startRadius) * eased;
      }
    } else if (prevSpinDust > 0) {
      this.spinDust.length = 0;
    }
    if (prevSpinDust > 0 || this.spinDust.length > 0) {
      this.dirty = true;
      this.fullClearRequired = true;
    }
  }

  private buildVisualSignature(rc: StageRenderContext, deform: MotionDeformState): string {
    const p = rc.physics;
    const s = p.spring;
    const g = p.gait;
    return [
      this.activePoseId,
      this.activePlayer.currentFrameIndex,
      Math.round(p.position.x * 4),
      Math.round(p.position.y * 4),
      Math.round(rc.scale * 1000),
      Math.round((rc.opacity ?? 1) * 1000),
      rc.lateNightDim ? 1 : 0,
      rc.debugHitboxes ? 1 : 0,
      rc.peekEdge ?? '',
      Math.round(s.scaleX * 1000),
      Math.round(s.scaleY * 1000),
      Math.round(s.hopOffsetY * 4),
      Math.round(s.tiltDeg * 20),
      Math.round(s.headBendX * 20),
      Math.round(s.facingScaleX * 1000),
      Math.round(g.hopY * 4),
      Math.round(g.leanDeg * 20),
      Math.round(g.squashX * 1000),
      Math.round(g.squashY * 1000),
      Math.round((rc.gazeLeanX ?? 0) * 5),
      Math.round((rc.rubLeanX ?? 0) * 10),
      Math.round(deform.scaleX * 1000),
      Math.round(deform.scaleY * 1000),
      Math.round(deform.tiltDeg * 20),
      Math.round(deform.headBendX * 20),
      Math.round(deform.shearX * 20),
      Math.round(deform.hopY * 4),
      Math.round(deform.wiggleX * 20),
      Math.round(deform.arch * 100),
      Math.round(deform.spinFlip * 1000),
      Math.round((deform.spinAngleRad ?? 0) * 100),
      Math.round((deform.spinIntensity ?? 0) * 100),
      Math.round((deform.orbitOffsetX ?? 0) * 10),
      Math.round((deform.orbitOffsetY ?? 0) * 10),
      this.spinTrail.length,
      this.spinDust.length,
    ].join('|');
  }

  /**
   * On-demand dirty-flag render: skips clear & redraw when the spritesheet frame,
   * position, physics/deform, toys, and particles are unchanged since the previous draw.
   * Returns `true` when the canvas was repainted, `false` when skipped.
   */
  render(rc: StageRenderContext, force = false): boolean {
    const { physics, scale, effectsEnabled, debugHitboxes, toys, lateNightDim = false } = rc;
    const deform = rc.deform ?? neutralDeform();
    const peekEdge = rc.peekEdge ?? null;
    const active = this.opts.poseAssets.get(this.activePoseId);
    const isAnimatedSheet =
      active?.spec.type === 'spritesheet' &&
      (active.spec.frames ?? active.spec.cols * active.spec.rows) > 1;

    const hasParticles = effectsEnabled && this.particles.count > 0;
    const hasToys = Boolean(toys && (toys.snack !== null || toys.laser.active || toys.yarn.active));
    const overlayKind = rc.isRubbing ? 'blush' : deform.overlay;
    const hasDynamicOverlay = overlayKind !== 'none' || Boolean(rc.isShakingDrag);
    const hasSpinFx = !this.reducedMotion && (deform.spinIntensity ?? 0) > 0.02;
    const hasSpinDust = effectsEnabled && this.spinDust.length > 0;
    const hasStaticFallbackMotion =
      !this.reducedMotion &&
      !isAnimatedSheet &&
      ((active?.spec.motion?.breatheAmp ?? 0.024) > 0 || (active?.spec.motion?.swayDeg ?? 0) !== 0);

    const visualSig = this.buildVisualSignature(rc, deform);
    const mustRedraw =
      force ||
      this.dirty ||
      this.lastSpriteFrameChanged ||
      this.transitionProgress < 1 ||
      this.twitchProgress < 1 ||
      hasParticles ||
      this.lastHadParticles ||
      hasToys ||
      this.lastHadToys ||
      hasDynamicOverlay ||
      this.lastHadDynamicOverlay ||
      hasSpinFx ||
      this.lastHadSpinFx ||
      this.spinTrail.length > 0 ||
      hasSpinDust ||
      this.lastHadSpinDust ||
      hasStaticFallbackMotion ||
      visualSig !== this.lastRenderSig;

    if (!mustRedraw) {
      this._skippedFrames += 1;
      return false;
    }

    this._renderedFrames += 1;
    this.dirty = false;
    this.lastSpriteFrameChanged = false;
    this.lastRenderSig = visualSig;

    const baseOpacity = Math.max(0.3, Math.min(1, rc.opacity ?? 1));

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const box = this.getDrawRect(physics.position, scale);
    const pad = Math.ceil(Math.max(box.width, box.height) * 0.65 + 48);
    const curDirtyX = Math.max(0, Math.floor(box.x - pad));
    const curDirtyY = Math.max(0, Math.floor(box.y - pad));
    const curDirtyRight = Math.min(this.viewport.width, Math.ceil(box.x + box.width + pad));
    const curDirtyBottom = Math.min(this.viewport.height, Math.ceil(box.y + box.height + pad));
    const curDirtyRect = {
      x: curDirtyX,
      y: curDirtyY,
      w: Math.max(0, curDirtyRight - curDirtyX),
      h: Math.max(0, curDirtyBottom - curDirtyY),
    };

    const needsFullClear =
      this.fullClearRequired ||
      hasToys ||
      this.lastHadToys ||
      hasParticles ||
      this.lastHadParticles ||
      hasSpinFx ||
      this.lastHadSpinFx ||
      this.spinTrail.length > 0 ||
      hasSpinDust ||
      this.lastHadSpinDust ||
      debugHitboxes ||
      !this.lastDirtyRect;

    if (needsFullClear) {
      ctx.clearRect(0, 0, this.viewport.width, this.viewport.height);
      this.fullClearRequired = hasToys || hasParticles || hasSpinFx || hasSpinDust || debugHitboxes;
    } else if (this.lastDirtyRect) {
      const ux = Math.min(this.lastDirtyRect.x, curDirtyRect.x);
      const uy = Math.min(this.lastDirtyRect.y, curDirtyRect.y);
      const ur = Math.max(this.lastDirtyRect.x + this.lastDirtyRect.w, curDirtyRect.x + curDirtyRect.w);
      const ub = Math.max(this.lastDirtyRect.y + this.lastDirtyRect.h, curDirtyRect.y + curDirtyRect.h);
      ctx.clearRect(ux, uy, Math.max(0, ur - ux), Math.max(0, ub - uy));
    }
    this.lastDirtyRect = curDirtyRect;
    this.lastHadParticles = hasParticles;
    this.lastHadToys = hasToys;
    this.lastHadDynamicOverlay = hasDynamicOverlay;
    if (!hasSpinFx && this.spinTrail.length > 0) {
      this.spinTrail.length = 0;
    }
    const wasSpinning = this.lastHadSpinFx;
    this.lastHadSpinFx = hasSpinFx;
    this.lastHadSpinDust = hasSpinDust;

    // Spawn anime foot dust clouds on both sides during 2.5D spin (5-7 concurrent cartoon puffs)
    if (hasSpinFx && !this.reducedMotion && effectsEnabled && (deform.spinIntensity ?? 0) >= 0.2) {
      this.maybeEmitSpinDust(box, deform.spinIntensity ?? 0, !wasSpinning);
      this.lastHadSpinDust = this.spinDust.length > 0;
      if (this.spinDust.length > 0) {
        this.fullClearRequired = true;
      }
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const isPeeking = this.activePoseId === 'peek_edge' && peekEdge !== null;

    // Subtle grounding shadow when not peeking on screen edge
    if (active && !isPeeking) {
      const totalHop = physics.spring.hopOffsetY + physics.gait.hopY + deform.hopY;
      const shadowScale = Math.max(0.5, 1 + totalHop / 115);
      const shadowOrbitX = hasSpinFx ? (deform.orbitOffsetX ?? 0) * 0.7 : 0;
      ctx.save();
      ctx.globalAlpha = 0.2 * shadowScale * baseOpacity;
      ctx.fillStyle = '#090714';
      ctx.beginPath();
      ctx.ellipse(
        box.x + box.width * 0.5 + shadowOrbitX,
        box.y + box.height - 4,
        box.width * 0.29 * shadowScale,
        box.height * 0.052 * shadowScale,
        0,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      ctx.restore();
    }

    // Back-half horizontal elliptical airflow arcs around waist for 2.5D depth
    if (hasSpinFx && !isPeeking && effectsEnabled && (deform.spinIntensity ?? 0) >= 0.25) {
      this.drawSpinWindLines(ctx, box, physics, deform, baseOpacity, 'back');
    }

    // 3-4 horizontally-offset translucent silhouette afterimages (alpha 0.38 -> 0.08)
    if (hasSpinFx && !isPeeking && this.spinTrail.length > 0) {
      this.drawSpinAfterimages(ctx, deform.spinIntensity ?? 0, baseOpacity);
    }

    // Cross-fade outgoing pose cleanly during 120ms transition
    if (this.prevPoseId && this.transitionProgress < 1 && !hasSpinFx) {
      const prev = this.opts.poseAssets.get(this.prevPoseId);
      if (prev) {
        this.drawWarpedPose(ctx, prev, this.prevPlayer, box, rc, deform, (1 - this.transitionProgress) * baseOpacity, isPeeking);
      }
    }

    if (active) {
      this.drawWarpedPose(ctx, active, this.activePlayer, box, rc, deform, (hasSpinFx ? 1 : this.transitionProgress) * baseOpacity, isPeeking);
      if (hasSpinFx && !isPeeking) {
        this.recordSpinSample(active, box, rc, deform);
      }
    }

    // Front-half horizontal elliptical airflow lines across waist
    if (hasSpinFx && !isPeeking && effectsEnabled && (deform.spinIntensity ?? 0) >= 0.25) {
      this.drawSpinWindLines(ctx, box, physics, deform, baseOpacity, 'front');
    }

    // Cartoon light gray-white foot dust clouds billowing outward & slightly upward
    if (effectsEnabled && this.spinDust.length > 0 && !isPeeking) {
      this.drawSpinDust(ctx, baseOpacity);
    }

    // Expressive overlays (blush when rubbing, orbiting dizzy stars, alert sparks)
    if (overlayKind !== 'none' && !isPeeking) {
      this.drawExpressiveOverlay(ctx, box, physics, deform, overlayKind);
    }

    if (toys) {
      toys.render(ctx);
    }

    if (debugHitboxes) {
      this.drawDebugHitboxes(ctx, box);
    }

    if (effectsEnabled) {
      if (lateNightDim) {
        ctx.save();
        ctx.globalAlpha = 0.68;
        this.particles.render(ctx);
        ctx.restore();
      } else {
        this.particles.render(ctx);
      }
    }

    ctx.restore();
    return true;
  }

  private drawWarpedPose(
    ctx: CanvasRenderingContext2D,
    asset: LoadedPoseAsset,
    player: SpriteSheetPlayer,
    box: { x: number; y: number; width: number; height: number },
    rc: StageRenderContext,
    deform: MotionDeformState,
    alpha: number,
    isPeeking: boolean,
  ): void {
    const { source, spec, naturalWidth, naturalHeight } = asset;
    if (naturalWidth === 0 || naturalHeight === 0) return;

    const cell = player.getCellRect(naturalWidth, naturalHeight, spec);
    const isAnimatedSheet = spec.type === 'spritesheet' && cell.totalFrames > 1;
    const { physics } = rc;
    const motion = spec.motion ?? {};
    // Keep breathing super subtle on hand-animated Flow sheets so real animation shines cleanly
    const breatheAmp = this.reducedMotion ? 0 : (motion.breatheAmp ?? (isAnimatedSheet ? 0.006 : 0.024));
    const breatheFreq = motion.breatheFreq ?? 0.45;
    const swayDeg = this.reducedMotion ? 0 : (motion.swayDeg ?? 0);
    const swayFreq = motion.swayFreq ?? 1.1;

    const breathWave = Math.sin(this.elapsedSec * Math.PI * 2 * breatheFreq);
    const breathSY = 1 + breathWave * breatheAmp;
    const breathSX = 1 - breathWave * breatheAmp * 0.42;
    const swayAngle = swayDeg !== 0 ? Math.sin(this.elapsedSec * Math.PI * 2 * swayFreq) * swayDeg : 0;

    // Fit per-cell aspect inside box (never distort multi-column spritesheets!)
    const aspect = cell.aspect;
    let drawW = box.width;
    let drawH = box.height;
    if (aspect > 1) drawH = box.width / aspect;
    else drawW = box.height * aspect;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

    if (isPeeking && rc.peekEdge) {
      // 4-Edge Animated Peek Orientation: paws grip top / bottom / left / right edges cleanly!
      const cx = box.x + box.width * 0.5;
      const cy = box.y + box.height * 0.5;
      const edgeRotDeg =
        rc.peekEdge === 'top' ? 180 : rc.peekEdge === 'left' ? 90 : rc.peekEdge === 'right' ? -90 : 0;

      ctx.translate(cx, cy);
      ctx.rotate((edgeRotDeg * Math.PI) / 180);
      const peekBob = this.reducedMotion || isAnimatedSheet ? 0 : Math.sin(this.elapsedSec * 2.2) * 2.0;
      ctx.translate(0, peekBob);
      ctx.scale(physics.spring.scaleX * breathSX, physics.spring.scaleY * breathSY);
      ctx.drawImage(source, cell.sx, cell.sy, cell.sw, cell.sh, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
      ctx.restore();
      return;
    }

    // Anime 2.5D horizontal turnaround mode: scaleX = Math.cos(phase) + silhouette ghosting (NO upside-down ctx.rotate!)
    const spinIntensity = this.reducedMotion ? 0 : (deform.spinIntensity ?? 0);
    if (spinIntensity > 0.02) {
      const [pivX, pivY] = spec.pivot ?? [0.5, 1.0];
      const gaitHop = isAnimatedSheet ? physics.gait.hopY * 0.32 : physics.gait.hopY;
      const totalHopY = physics.spring.hopOffsetY + gaitHop + deform.hopY;
      const anchorX = box.x + box.width * pivX + (deform.orbitOffsetX ?? 0);
      const anchorY = box.y + box.height * pivY + totalHopY + (deform.orbitOffsetY ?? 0);
      const totalScaleX = physics.spring.scaleX * deform.scaleX * breathSX;
      const totalScaleY = physics.spring.scaleY * deform.scaleY * breathSY;
      const naturalInvert = spec.type === 'spritesheet' && spec.naturalFacing === 'left' ? -1 : 1;
      const baseFaceSign = Math.sign(physics.spring.facingScaleX || 1) * naturalInvert;

      const phaseRad = deform.spinAngleRad ?? 0;
      const rawCos = Math.cos(phaseRad);
      const turnScaleX = Math.abs(rawCos) < 0.08 ? (rawCos >= 0 ? 0.08 : -0.08) : rawCos;

      // Peak-speed body silhouette obscures facial features; smoothly fades back to crisp sprite on decel
      const rawSil = Math.max(0, Math.min(1, (spinIntensity - 0.32) / 0.48));
      const silhouetteMix = rawSil * rawSil * (3 - 2 * rawSil);

      const baseX = -drawW * pivX;
      const baseY = -drawH * pivY;

      ctx.translate(anchorX, anchorY);
      ctx.scale(baseFaceSign * turnScaleX * totalScaleX, totalScaleY);

      if (silhouetteMix > 0.02) {
        const silBuf = this.renderSilhouetteBuffer(asset, cell, drawW, drawH, 3 + silhouetteMix * 5);
        if (silBuf) {
          const origAlpha = Math.max(0, 1 - silhouetteMix * 0.94) * alpha;
          if (origAlpha > 0.015) {
            ctx.globalAlpha = Math.max(0, Math.min(1, origAlpha));
            ctx.drawImage(source, cell.sx, cell.sy, cell.sw, cell.sh, baseX, baseY, drawW, drawH);
          }

          const silAlpha = Math.max(0, Math.min(1, silhouetteMix * 0.94 * alpha));
          ctx.globalAlpha = silAlpha * 0.32;
          ctx.drawImage(silBuf.canvas, baseX - silBuf.padX - 5, baseY - silBuf.padY);
          ctx.drawImage(silBuf.canvas, baseX - silBuf.padX + 5, baseY - silBuf.padY);
          ctx.globalAlpha = silAlpha;
          ctx.drawImage(silBuf.canvas, baseX - silBuf.padX, baseY - silBuf.padY);
          ctx.restore();
          return;
        }
      }

      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.drawImage(source, cell.sx, cell.sy, cell.sw, cell.sh, baseX, baseY, drawW, drawH);
      ctx.restore();
      return;
    }

    const [pivX, pivY] = spec.pivot ?? [0.5, 1.0];
    // On hand-animated sheets (e.g. walk/jump), tone down redundant procedural hop so strides feel natural
    const gaitHop = isAnimatedSheet ? physics.gait.hopY * 0.32 : physics.gait.hopY;
    const totalHopY = physics.spring.hopOffsetY + gaitHop + deform.hopY;
    const anchorX = box.x + box.width * pivX;
    const anchorY = box.y + box.height * pivY + totalHopY;

    const struggleDeg = rc.isShakingDrag ? Math.sin(this.elapsedSec * 36) * 6 : 0;
    const gaitLean = isAnimatedSheet ? physics.gait.leanDeg * 0.45 : physics.gait.leanDeg;
    const totalTiltDeg = physics.spring.tiltDeg + gaitLean + swayAngle + deform.tiltDeg + struggleDeg;

    const gaitSquashX = isAnimatedSheet ? 1 + (physics.gait.squashX - 1) * 0.35 : physics.gait.squashX;
    const gaitSquashY = isAnimatedSheet ? 1 + (physics.gait.squashY - 1) * 0.35 : physics.gait.squashY;
    const totalScaleX = physics.spring.scaleX * gaitSquashX * deform.scaleX * breathSX;
    const totalScaleY = physics.spring.scaleY * gaitSquashY * deform.scaleY * breathSY;

    // Respect spritesheet naturalFacing ('right' = flip when facingLeft; 'left' = flip when facingRight)
    const naturalInvert = spec.type === 'spritesheet' && spec.naturalFacing === 'left' ? -1 : 1;
    const smoothFlipX = physics.spring.facingScaleX * naturalInvert * deform.spinFlip;

    ctx.translate(anchorX, anchorY);
    ctx.rotate((totalTiltDeg * Math.PI) / 180);
    ctx.scale(smoothFlipX * totalScaleX, totalScaleY);

    const srcX = cell.sx;
    const srcY = cell.sy;
    const srcW = cell.sw;
    const srcH = cell.sh;

    // For real multi-frame Flow sheets, keep mesh warping ultra-gentle (drag/rub only) to preserve crisp lineart
    const warpGain = isAnimatedSheet ? 0.35 : 1.0;
    const earTwitchX =
      !this.reducedMotion && !isAnimatedSheet && this.twitchProgress < 1
        ? Math.sin(this.twitchProgress * Math.PI * 2) * 3.4
        : 0;
    const gazeBend = (rc.gazeLeanX ?? 0) * Math.sign(smoothFlipX || 1) * warpGain;
    const rubBend = (rc.rubLeanX ?? 0) * Math.sign(smoothFlipX || 1);
    const totalHeadBend = (physics.spring.headBendX + deform.headBendX) * warpGain + gazeBend + rubBend + earTwitchX;
    const totalShear = (deform.shearX + Math.max(-6, Math.min(6, -physics.moveDirX * physics.moveSpeed * 0.015))) * warpGain;
    const struggleWiggle = rc.isShakingDrag ? Math.sin(this.elapsedSec * 42) * 3.5 : 0;
    const totalWiggle = deform.wiggleX * warpGain + struggleWiggle;

    const useWarp =
      !this.reducedMotion &&
      (Math.abs(totalHeadBend) > 0.35 ||
        Math.abs(totalShear) > 0.35 ||
        Math.abs(totalWiggle) > 0.3 ||
        (!isAnimatedSheet && Math.abs(deform.arch) > 0.05));

    const baseX = -drawW * pivX;
    const baseY = -drawH * pivY;

    if (!useWarp) {
      ctx.drawImage(source, srcX, srcY, srcW, srcH, baseX, baseY, drawW, drawH);
    } else {
      const stripSrcH = srcH / MESH_STRIPS;
      const stripDstH = drawH / MESH_STRIPS;
      for (let i = 0; i < MESH_STRIPS; i++) {
        const vMid = (i + 0.5) / MESH_STRIPS;
        const topFactor = Math.pow(1 - vMid, 1.85);
        const midFactor = Math.sin(vMid * Math.PI);
        const lowFactor = Math.pow(Math.max(0, vMid - 0.35) / 0.65, 1.5);

        const stripDx =
          topFactor * totalHeadBend +
          midFactor * totalWiggle +
          (isAnimatedSheet ? 0 : midFactor * deform.arch * 7.5) +
          lowFactor * totalShear;

        const padSrc = i < MESH_STRIPS - 1 ? 0.8 : 0;
        const padDst = i < MESH_STRIPS - 1 ? 0.7 : 0;
        ctx.drawImage(
          source,
          srcX,
          srcY + i * stripSrcH,
          srcW,
          stripSrcH + padSrc,
          baseX + stripDx,
          baseY + i * stripDstH,
          drawW,
          stripDstH + padDst,
        );
      }
    }

    ctx.restore();
  }

  private getCellRectForFrame(
    asset: LoadedPoseAsset,
    frameIndex: number,
  ): { sx: number; sy: number; sw: number; sh: number; aspect: number } {
    const { spec, naturalWidth, naturalHeight } = asset;
    if (spec.type !== 'spritesheet') {
      return {
        sx: 0,
        sy: 0,
        sw: naturalWidth,
        sh: naturalHeight,
        aspect: naturalHeight > 0 ? naturalWidth / naturalHeight : 1,
      };
    }
    const cols = Math.max(1, spec.cols);
    const rows = Math.max(1, spec.rows);
    const total = Math.max(1, spec.frames ?? cols * rows);
    const idx = ((frameIndex % total) + total) % total;
    const sw = naturalWidth / cols;
    const sh = naturalHeight / rows;
    return {
      sx: (idx % cols) * sw,
      sy: Math.floor(idx / cols) * sh,
      sw,
      sh,
      aspect: sh > 0 ? sw / sh : 1,
    };
  }

  /**
   * Render a softened, horizontally motion-blurred cat silhouette using offscreen `source-in`
   * compositing so peak-speed turns show only the swirling cat contour and hide facial details.
   */
  private renderSilhouetteBuffer(
    asset: LoadedPoseAsset,
    cell: { sx: number; sy: number; sw: number; sh: number },
    drawW: number,
    drawH: number,
    blurSpreadPx: number,
  ): { canvas: HTMLCanvasElement; padX: number; padY: number } | null {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    if (!this.spinSilCanvas) {
      this.spinSilCanvas = document.createElement('canvas');
      this.spinSilCtx = this.spinSilCanvas.getContext?.('2d') ?? null;
    }
    const sctx = this.spinSilCtx;
    const scanvas = this.spinSilCanvas;
    if (!sctx || !scanvas) return null;

    const padX = Math.ceil(blurSpreadPx + 10);
    const padY = 8;
    const bufW = Math.max(16, Math.ceil(drawW + padX * 2));
    const bufH = Math.max(16, Math.ceil(drawH + padY * 2));
    if (scanvas.width !== bufW || scanvas.height !== bufH) {
      scanvas.width = bufW;
      scanvas.height = bufH;
    }

    sctx.save();
    sctx.globalCompositeOperation = 'source-over';
    sctx.clearRect(0, 0, bufW, bufH);
    sctx.imageSmoothingEnabled = true;

    const spread = Math.max(2, blurSpreadPx);
    const taps: ReadonlyArray<readonly [number, number]> = [
      [-spread, 0.52],
      [0, 0.92],
      [spread, 0.52],
    ];
    for (const [dx, a] of taps) {
      sctx.globalAlpha = a;
      sctx.drawImage(asset.source, cell.sx, cell.sy, cell.sw, cell.sh, padX + dx, padY, drawW, drawH);
    }

    // Softened body silhouette color via `source-in` (completely obscures eyes/mouth lineart)
    sctx.globalCompositeOperation = 'source-in';
    sctx.globalAlpha = 1;
    if (typeof sctx.createLinearGradient === 'function') {
      const grad = sctx.createLinearGradient(0, padY, 0, padY + drawH);
      grad.addColorStop(0, '#ede9fe');
      grad.addColorStop(0.5, '#c4b5fd');
      grad.addColorStop(1, '#9d8be8');
      sctx.fillStyle = grad;
    } else {
      sctx.fillStyle = '#c4b5fd';
    }
    sctx.fillRect(0, 0, bufW, bufH);
    sctx.restore();

    return { canvas: scanvas, padX, padY };
  }

  private recordSpinSample(
    asset: LoadedPoseAsset,
    box: { x: number; y: number; width: number; height: number },
    rc: StageRenderContext,
    deform: MotionDeformState,
  ): void {
    const cell = this.activePlayer.getCellRect(asset.naturalWidth, asset.naturalHeight, asset.spec);
    let drawW = box.width;
    let drawH = box.height;
    if (cell.aspect > 1) drawH = box.width / cell.aspect;
    else drawW = box.height * cell.aspect;

    const [pivX, pivY] = asset.spec.pivot ?? [0.5, 1.0];
    const isAnimatedSheet = asset.spec.type === 'spritesheet' && cell.totalFrames > 1;
    const gaitHop = isAnimatedSheet ? rc.physics.gait.hopY * 0.32 : rc.physics.gait.hopY;
    const totalHopY = rc.physics.spring.hopOffsetY + gaitHop + deform.hopY;
    const naturalInvert = asset.spec.type === 'spritesheet' && asset.spec.naturalFacing === 'left' ? -1 : 1;
    const baseFaceSign = Math.sign(rc.physics.spring.facingScaleX || 1) * naturalInvert;
    const phaseRad = deform.spinAngleRad ?? 0;
    const rawCos = Math.cos(phaseRad);
    const turnScaleX = Math.abs(rawCos) < 0.08 ? (rawCos >= 0 ? 0.08 : -0.08) : rawCos;
    const rawSil = Math.max(0, Math.min(1, ((deform.spinIntensity ?? 0) - 0.32) / 0.48));
    const silhouetteMix = rawSil * rawSil * (3 - 2 * rawSil);

    this.spinTrail.unshift({
      anchorX: box.x + box.width * pivX + (deform.orbitOffsetX ?? 0),
      anchorY: box.y + box.height * pivY + totalHopY + (deform.orbitOffsetY ?? 0),
      pivX,
      pivY,
      phaseRad,
      turnScaleX: baseFaceSign * turnScaleX,
      scaleX: rc.physics.spring.scaleX * deform.scaleX,
      scaleY: rc.physics.spring.scaleY * deform.scaleY,
      drawW,
      drawH,
      poseId: this.activePoseId,
      frameIndex: this.activePlayer.currentFrameIndex,
      silhouetteMix,
    });
    if (this.spinTrail.length > SPIN_TRAIL_MAX_LAYERS) {
      this.spinTrail.length = SPIN_TRAIL_MAX_LAYERS;
    }
  }

  private drawSpinAfterimages(
    ctx: CanvasRenderingContext2D,
    spinIntensity: number,
    baseOpacity: number,
  ): void {
    const gain = Math.max(0, Math.min(1, spinIntensity * 1.12)) * baseOpacity;
    if (gain <= 0.01) return;

    // Draw oldest (0.08) -> newest (0.38) horizontally-offset silhouette ghost layers (NO ctx.rotate)
    for (let i = this.spinTrail.length - 1; i >= 0; i--) {
      const sample = this.spinTrail[i]!;
      const asset = this.opts.poseAssets.get(sample.poseId);
      if (!asset || asset.naturalWidth === 0 || asset.naturalHeight === 0) continue;
      const cell = this.getCellRectForFrame(asset, sample.frameIndex);
      const layerAlpha = (SPIN_TRAIL_ALPHAS[i] ?? 0.08) * gain;
      const sweepDir = Math.sin(sample.phaseRad) >= 0 ? -1 : 1;
      const sideSign = i % 2 === 0 ? sweepDir : -sweepDir;
      const shiftX = sideSign * (SPIN_TRAIL_OFFSET_X[i] ?? 24) * (0.45 + 0.55 * spinIntensity);
      const smearStretchX = 1 + (i + 1) * 0.045 * spinIntensity;
      const baseX = -sample.drawW * sample.pivX;
      const baseY = -sample.drawH * sample.pivY;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, layerAlpha));
      ctx.translate(sample.anchorX + shiftX, sample.anchorY);
      ctx.scale(sample.turnScaleX * sample.scaleX * smearStretchX, sample.scaleY * (1 - i * 0.015));

      const silBuf =
        sample.silhouetteMix > 0.12
          ? this.renderSilhouetteBuffer(asset, cell, sample.drawW, sample.drawH, 4 + i * 2)
          : null;
      if (silBuf) {
        ctx.drawImage(silBuf.canvas, baseX - silBuf.padX, baseY - silBuf.padY);
      } else {
        ctx.drawImage(
          asset.source,
          cell.sx,
          cell.sy,
          cell.sw,
          cell.sh,
          baseX,
          baseY,
          sample.drawW,
          sample.drawH,
        );
      }
      ctx.restore();
    }
  }

  private maybeEmitSpinDust(
    box: { x: number; y: number; width: number; height: number },
    spinIntensity: number,
    isInitialBurst: boolean,
  ): void {
    const emitOne = (side: -1 | 1) => {
      if (this.spinDust.length >= SPIN_DUST_MAX_PUFFS) {
        this.spinDust.shift();
      }
      const spreadX = 0.18 + Math.random() * 0.18;
      const startRadius = 5.2 + Math.random() * 2.4;
      this.spinDust.push({
        x: box.x + box.width * (0.5 + side * spreadX),
        y: box.y + box.height - 6 - Math.random() * 7,
        vx: side * (44 + Math.random() * 40),
        vy: -(16 + Math.random() * 22),
        startRadius,
        targetRadius: startRadius + 7.5 + Math.random() * 5.5,
        radius: startRadius,
        age: 0,
        maxAge: 0.48 + Math.random() * 0.24,
        side,
        rotation: (Math.random() - 0.5) * 0.9,
        vRot: side * (1.8 + Math.random() * 1.8),
      });
    };

    if (isInitialBurst && this.spinDust.length < 5) {
      // Initial bilateral burst: 6 cartoon puffs (3 left + 3 right)
      for (let i = 0; i < 3; i++) {
        emitOne(-1);
        emitOne(1);
      }
      this.lastSpinDustEmitSec = this.elapsedSec;
      return;
    }

    if (spinIntensity >= 0.35 && this.elapsedSec - this.lastSpinDustEmitSec >= 0.085) {
      this.lastSpinDustEmitSec = this.elapsedSec;
      emitOne(this.spinDustSideToggle);
      this.spinDustSideToggle = this.spinDustSideToggle === 1 ? -1 : 1;
      if (this.spinDust.length < 5) {
        emitOne(this.spinDustSideToggle);
        this.spinDustSideToggle = this.spinDustSideToggle === 1 ? -1 : 1;
      }
    }
  }

  private drawSpinDust(ctx: CanvasRenderingContext2D, baseOpacity: number): void {
    ctx.save();
    for (const p of this.spinDust) {
      const u = Math.max(0, Math.min(1, p.age / p.maxAge));
      const fade = u < 0.16 ? u / 0.16 : Math.max(0, 1 - (u - 0.16) / 0.84);
      const alpha = fade * 0.84 * baseOpacity;
      if (alpha <= 0.01) continue;

      const r = p.radius;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);

      // Multi-lobe anime cartoon cloud puff in soft light gray-white
      ctx.fillStyle = '#eef2f6';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.arc(-r * 0.58, r * 0.12, r * 0.72, 0, Math.PI * 2);
      ctx.arc(r * 0.56, r * 0.16, r * 0.68, 0, Math.PI * 2);
      ctx.fill();

      // Subtle bright top rim for fluffy cel-shaded read
      ctx.globalAlpha = alpha * 0.65;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-r * 0.15, -r * 0.25, r * 0.52, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = alpha * 0.42;
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();
    }
    ctx.restore();
  }

  private drawSpinWindLines(
    ctx: CanvasRenderingContext2D,
    box: { x: number; y: number; width: number; height: number },
    physics: PetPhysicsState,
    deform: MotionDeformState,
    baseOpacity: number,
    pass: 'back' | 'front',
  ): void {
    const intensity = Math.max(0, Math.min(1, ((deform.spinIntensity ?? 0) - 0.25) / 0.75));
    if (intensity <= 0.01) return;

    const totalHop = physics.spring.hopOffsetY + physics.gait.hopY * 0.32 + deform.hopY;
    const cx = box.x + box.width * 0.5 + (deform.orbitOffsetX ?? 0) * 0.55;
    const waistY = box.y + box.height * 0.58 + totalHop + (deform.orbitOffsetY ?? 0) * 0.4;
    const phase = deform.spinAngleRad ?? 0;

    ctx.save();
    ctx.lineCap = 'round';

    const ringColors = ['#f8fafc', '#e0f2fe', '#ede9fe'] as const;
    const ringOffsetsY = [-11, 0, 10] as const;
    const ringTilts = [-0.06, 0.04, -0.04] as const;

    // 3 horizontal elliptical airflow rings swirling around the waist
    for (let i = 0; i < 3; i++) {
      const rx = box.width * (0.43 + i * 0.085);
      const ry = box.height * (0.085 + i * 0.022);
      const cy = waistY + ringOffsetsY[i]!;
      const tilt = ringTilts[i]!;
      // Back pass covers upper half [π..2π]; front pass covers lower half [0..π]
      const baseStart = pass === 'back' ? Math.PI + 0.15 : 0.12;
      const baseSpan = Math.PI - 0.28;
      const phaseShift = ((phase * (0.9 + i * 0.14) + i * 1.1) % (Math.PI * 2)) * 0.18;
      const segments = 3;
      const segSpan = (baseSpan * 0.84) / segments;
      ctx.strokeStyle = ringColors[i]!;

      for (let s = 0; s < segments; s++) {
        const taper = (s + 1) / segments;
        const passGain = pass === 'front' ? 0.68 : 0.36;
        ctx.globalAlpha = taper * passGain * intensity * baseOpacity;
        ctx.lineWidth = (1.2 + taper * 1.5) * (pass === 'front' ? 1 : 0.82);
        const a0 = baseStart + phaseShift + s * segSpan;
        const a1 = a0 + segSpan + 0.05;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, tilt, a0, a1);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private drawExpressiveOverlay(
    ctx: CanvasRenderingContext2D,
    box: { x: number; y: number; width: number; height: number },
    physics: PetPhysicsState,
    deform: MotionDeformState,
    kind: MotionDeformState['overlay'],
  ): void {
    const hop = physics.spring.hopOffsetY + physics.gait.hopY + deform.hopY;
    const cx = box.x + box.width * 0.5;
    const topY = box.y + hop;

    ctx.save();
    if (kind === 'blush') {
      // Soft rosy cheek glow while being stroked/petted
      const pulse = 0.26 + Math.sin(this.elapsedSec * 7) * 0.06;
      const cheekY = topY + box.height * 0.44;
      for (const side of [-1, 1]) {
        const gx = cx + side * box.width * 0.14;
        const grad = ctx.createRadialGradient(gx, cheekY, 1, gx, cheekY, box.width * 0.1);
        grad.addColorStop(0, `rgba(244, 114, 182, ${pulse})`);
        grad.addColorStop(1, 'rgba(244, 114, 182, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(gx, cheekY, box.width * 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (kind === 'dizzy') {
      // 3 golden-lavender stars orbiting in a tilted 3D ellipse above Gemini's ears!
      const orbitCx = cx;
      const orbitCy = topY + box.height * 0.08;
      const rx = box.width * 0.34;
      const ry = box.height * 0.085;
      for (let i = 0; i < 3; i++) {
        const a = this.elapsedSec * 5.2 + (i * Math.PI * 2) / 3;
        const sx = orbitCx + Math.cos(a) * rx;
        const sy = orbitCy + Math.sin(a) * ry;
        const depth = 0.72 + 0.28 * Math.sin(a);
        ctx.save();
        ctx.translate(sx, sy);
        ctx.scale(depth, depth);
        ctx.fillStyle = i % 2 === 0 ? '#fef08a' : '#d8b4fe';
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const rad = k % 2 === 0 ? 7.5 : 2.3;
          const ang = (k * Math.PI) / 4;
          if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    } else if (kind === 'spark_alert') {
      // Crisp twin anime exclamation bars near top-right ear
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      const ax = cx + box.width * 0.28;
      const ay = topY + box.height * 0.1;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax + 4, ay - 12);
      ctx.moveTo(ax + 7, ay + 4);
      ctx.lineTo(ax + 14, ay - 6);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawDebugHitboxes(
    ctx: CanvasRenderingContext2D,
    box: { x: number; y: number; width: number; height: number },
  ): void {
    const colors: Record<HitArea, string> = {
      head: '#c4b5fd',
      body: '#38bdf8',
      tail: '#f472b6',
    };
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(box.x, box.y, box.width, box.height);
    ctx.setLineDash([]);

    for (const area of ['head', 'body', 'tail'] as const) {
      const r = this.opts.pack.hitboxes[area];
      const rx = box.x + r.x * box.width;
      const ry = box.y + r.y * box.height;
      const rw = r.w * box.width;
      const rh = r.h * box.height;
      ctx.strokeStyle = colors[area];
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.fillStyle = colors[area];
      ctx.font = '600 10px ui-monospace, monospace';
      ctx.fillText(area.toUpperCase(), rx + 4, ry + 12);
    }
    ctx.restore();
  }
}

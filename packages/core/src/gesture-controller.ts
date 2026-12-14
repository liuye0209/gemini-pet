import type { HitArea, NormalizedRect, Vec2 } from './types.js';

export interface GestureCallbacks {
  onTap(area: HitArea, escalation: number): void;
  onDoubleTap(area: HitArea): void;
  onCombo(stage: 'cuddle' | 'tsundere' | 'runaway', count: number, area: HitArea): void;
  onRubTick(area: HitArea, dirX: number): void;
  onRubEnd(): void;
  onDragStart(pointer: Vec2): void;
  onDragMove(pointer: Vec2, delta: Vec2, shaking: boolean): void;
  onDragEnd(pointer: Vec2, wasShaken: boolean): void;
}

export interface GestureOptions {
  /** Pixel displacement required before a press becomes a drag (default 6px). */
  dragThresholdPx?: number;
  /** Window to disambiguate single tap vs double tap (default 220ms). */
  doubleTapWindowMs?: number;
  /** Sliding time window for rapid combo counting (default 2200ms). */
  comboWindowMs?: number;
  comboCuddleCount?: number;
  comboTsundereCount?: number;
  comboRunawayCount?: number;
  /** Custom clock for deterministic unit tests. */
  now?: () => number;
}

export function classifyHitArea(
  normX: number,
  normY: number,
  hitboxes: Record<HitArea, NormalizedRect>,
): HitArea {
  const inRect = (r: NormalizedRect) =>
    normX >= r.x && normX <= r.x + r.w && normY >= r.y && normY <= r.y + r.h;

  if (inRect(hitboxes.head)) return 'head';
  if (inRect(hitboxes.tail)) return 'tail';
  return 'body';
}

/**
 * Rich cat-aware pointer gesture controller:
 * - Single tap (head/body/tail) with mood escalation counter
 * - Double tap (220ms disambiguation)
 * - Multi-stage combo (3-4 cuddle -> 5-6 tsundere -> 7+ mock-angry runaway!)
 * - Hover Rub / Petting detection (back-and-forth strokes on head/body without holding button!)
 * - Drag & Rapid Shake detection (>= 4 horizontal reversals -> dizzy on drop!)
 */
export class GestureController {
  private readonly dragThresholdPx: number;
  private readonly doubleTapWindowMs: number;
  private readonly comboWindowMs: number;
  private readonly comboCuddleCount: number;
  private readonly comboTsundereCount: number;
  private readonly comboRunawayCount: number;
  private readonly now: () => number;

  private isDown = false;
  private isDragging = false;
  private downPos: Vec2 = { x: 0, y: 0 };
  private lastPos: Vec2 = { x: 0, y: 0 };
  private activeArea: HitArea = 'body';

  // Tap / combo / escalation
  private pendingTapTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTapTime = 0;
  private comboTimestamps: number[] = [];
  private escalationLevel = 0;
  private lastPokeTime = 0;

  // Drag shake detector (horizontal direction reversals)
  private lastDragDirX = 0;
  private shakeReversals: number[] = [];

  // Continuous hover rub detector (stroke distance + direction reversals while hovering head/body)
  private lastHoverPos: Vec2 | null = null;
  private lastRubDirX = 0;
  private rubTravelPx = 0;
  private rubReversals = 0;
  private rubActive = false;
  private lastRubEventMs = 0;
  private lastRubEmitMs = 0;
  private rubSuppressUntilMs = 0;

  constructor(
    private readonly callbacks: GestureCallbacks,
    opts: GestureOptions = {},
  ) {
    this.dragThresholdPx = opts.dragThresholdPx ?? 8;
    this.doubleTapWindowMs = opts.doubleTapWindowMs ?? 200;
    this.comboWindowMs = opts.comboWindowMs ?? 2200;
    this.comboCuddleCount = opts.comboCuddleCount ?? 3;
    this.comboTsundereCount = opts.comboTsundereCount ?? 5;
    this.comboRunawayCount = opts.comboRunawayCount ?? 7;
    this.now = opts.now ?? (() => Date.now());
  }

  get dragging(): boolean {
    return this.isDragging;
  }

  get rubbing(): boolean {
    return this.rubActive;
  }

  get pressed(): boolean {
    return this.isDown;
  }

  get hasPendingTap(): boolean {
    return this.pendingTapTimer !== null;
  }

  pointerDown(pos: Vec2, area: HitArea): void {
    this.endRubIfActive();
    this.isDown = true;
    this.isDragging = false;
    this.downPos = { ...pos };
    this.lastPos = { ...pos };
    this.activeArea = area;
    this.lastDragDirX = 0;
    this.shakeReversals = [];
  }

  pointerMove(pos: Vec2): void {
    if (!this.isDown) return;

    const dxFromDown = pos.x - this.downPos.x;
    const dyFromDown = pos.y - this.downPos.y;
    const dist = Math.hypot(dxFromDown, dyFromDown);

    if (!this.isDragging && dist >= this.dragThresholdPx) {
      this.isDragging = true;
      this.cancelPendingTap();
      this.callbacks.onDragStart({ ...pos });
    }

    if (this.isDragging) {
      const delta = { x: pos.x - this.lastPos.x, y: pos.y - this.lastPos.y };
      this.lastPos = { ...pos };

      // Track vigorous horizontal shake reversals inside 1100ms window
      const t = this.now();
      this.shakeReversals = this.shakeReversals.filter((ts) => t - ts <= 1100);
      if (Math.abs(delta.x) >= 6) {
        const dir = Math.sign(delta.x);
        if (this.lastDragDirX !== 0 && dir !== this.lastDragDirX) {
          this.shakeReversals.push(t);
        }
        this.lastDragDirX = dir;
      }

      const shaking = this.shakeReversals.length >= 3;
      this.callbacks.onDragMove({ ...pos }, delta, shaking);
    }
  }

  pointerUp(pos: Vec2): void {
    if (!this.isDown) return;
    this.isDown = false;

    if (this.isDragging) {
      this.isDragging = false;
      const t = this.now();
      const recentReversals = this.shakeReversals.filter((ts) => t - ts <= 1100).length;
      const wasShaken = recentReversals >= 4;
      this.shakeReversals = [];
      this.callbacks.onDragEnd({ ...pos }, wasShaken);
      return;
    }

    const t = this.now();
    this.comboTimestamps = this.comboTimestamps.filter((ts) => t - ts <= this.comboWindowMs);
    this.comboTimestamps.push(t);
    const comboCount = this.comboTimestamps.length;

    if (t - this.lastPokeTime > 7000) {
      this.escalationLevel = 0;
    }
    this.lastPokeTime = t;
    this.escalationLevel += 1;

    if (comboCount >= this.comboRunawayCount) {
      this.cancelPendingTap();
      this.comboTimestamps = [];
      this.escalationLevel = 0;
      this.lastTapTime = 0;
      this.callbacks.onCombo('runaway', comboCount, this.activeArea);
      return;
    }

    if (comboCount >= this.comboTsundereCount) {
      this.cancelPendingTap();
      this.lastTapTime = t;
      this.callbacks.onCombo('tsundere', comboCount, this.activeArea);
      return;
    }

    if (comboCount >= this.comboCuddleCount) {
      this.cancelPendingTap();
      this.lastTapTime = t;
      this.callbacks.onCombo('cuddle', comboCount, this.activeArea);
      return;
    }

    if (this.lastTapTime > 0 && t - this.lastTapTime <= this.doubleTapWindowMs) {
      this.cancelPendingTap();
      this.lastTapTime = 0;
      this.callbacks.onDoubleTap(this.activeArea);
      return;
    }

    this.lastTapTime = t;
    const area = this.activeArea;
    const esc = this.escalationLevel;
    this.cancelPendingTap();
    this.pendingTapTimer = setTimeout(() => {
      this.pendingTapTimer = null;
      this.callbacks.onTap(area, esc);
    }, this.doubleTapWindowMs);
  }

  /**
   * Call with cursor coordinates while hovering (works seamlessly from both DOM pointermove
   * and macOS 30Hz native cursor stream!). Detects gentle head/back rubbing strokes.
   */
  hoverMove(pos: Vec2, hitArea: HitArea | null): void {
    if (this.isDown || this.isDragging) return;
    const t = this.now();
    if (t < this.rubSuppressUntilMs) {
      this.lastHoverPos = null;
      return;
    }

    if (hitArea !== 'head' && hitArea !== 'body') {
      this.lastHoverPos = null;
      this.rubTravelPx = 0;
      this.rubReversals = 0;
      this.lastRubDirX = 0;
      this.endRubIfActive();
      return;
    }

    if (this.lastHoverPos) {
      const dx = pos.x - this.lastHoverPos.x;
      const dy = pos.y - this.lastHoverPos.y;
      const step = Math.hypot(dx, dy);

      if (t - this.lastRubEventMs > 850) {
        this.rubTravelPx = 0;
        this.rubReversals = 0;
        this.lastRubDirX = 0;
      }

      if (step >= 2 && step <= 95) {
        this.rubTravelPx += step;
        this.lastRubEventMs = t;
        if (Math.abs(dx) >= 4) {
          const dir = Math.sign(dx);
          if (this.lastRubDirX !== 0 && dir !== this.lastRubDirX) {
            this.rubReversals += 1;
          }
          this.lastRubDirX = dir;
        }

        if (this.rubTravelPx >= 85 && this.rubReversals >= 2) {
          this.rubActive = true;
          if (t - this.lastRubEmitMs >= 135) {
            this.lastRubEmitMs = t;
            this.callbacks.onRubTick(hitArea, this.lastRubDirX || 1);
          }
        }
      }
    }
    this.lastHoverPos = { ...pos };
  }

  /** Call periodically from main loop so rubbing ends smoothly after 450ms pause. */
  tickHover(): void {
    if (this.rubActive && this.now() - this.lastRubEventMs > 460) {
      this.rubTravelPx = 0;
      this.rubReversals = 0;
      this.lastRubDirX = 0;
      this.endRubIfActive();
    }
  }

  /** Immediately abort any active press, drag, rub, or pending tap timer (e.g. on right-click preemption). */
  cancel(opts: { suppressRubMs?: number; silent?: boolean } = {}): void {
    this.isDown = false;
    this.isDragging = false;
    this.lastDragDirX = 0;
    this.shakeReversals = [];
    this.lastTapTime = 0;
    this.comboTimestamps = [];
    this.lastHoverPos = null;
    this.lastRubDirX = 0;
    this.rubTravelPx = 0;
    this.rubReversals = 0;
    if (opts.suppressRubMs && opts.suppressRubMs > 0) {
      this.rubSuppressUntilMs = this.now() + opts.suppressRubMs;
    }
    if (opts.silent) {
      this.rubActive = false;
    } else {
      this.endRubIfActive();
    }
    this.cancelPendingTap();
  }

  private endRubIfActive(): void {
    if (this.rubActive) {
      this.rubActive = false;
      this.callbacks.onRubEnd();
    }
  }

  private cancelPendingTap(): void {
    if (this.pendingTapTimer !== null) {
      clearTimeout(this.pendingTapTimer);
      this.pendingTapTimer = null;
    }
  }
}

import type { PoseSpec, SpritesheetPoseSpec } from '../types.js';

export interface SpriteCellRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  aspect: number;
  frameIndex: number;
  totalFrames: number;
}

const DEFAULT_WATCHDOG_MS = 1200;

/**
 * Multi-frame sprite sheet & sequence clock ported from dsh-pet
 * (`frames2d.ts` + `spritesheet.ts` + `sequences.ts`) and `AsahiMoon/dsh-desktop-pet`.
 *
 * Features:
 * - Deterministic per-track elapsed clock (resets cleanly to frame 0 on pose switch)
 * - Supports `loop`, `once`, and `pingpong` playback modes
 * - Supports per-frame custom `durations[]` (ms) or uniform `fps`
 * - Background-throttle watchdog (`WATCHDOG_MS = 1200`) to recover smoothly after OS sleep
 */
export class SpriteSheetPlayer {
  private trackId = '';
  private frameIndex = 0;
  private frameElapsedMs = 0;
  private dir: 1 | -1 = 1;
  private completed = false;
  private lastWallMs = 0;

  get currentTrackId(): string {
    return this.trackId;
  }

  get currentFrameIndex(): number {
    return this.frameIndex;
  }

  get isCompleted(): boolean {
    return this.completed;
  }

  reset(trackId: string): void {
    this.trackId = trackId;
    this.frameIndex = 0;
    this.frameElapsedMs = 0;
    this.dir = 1;
    this.completed = false;
    this.lastWallMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  advance(dtSec: number, spec: PoseSpec | undefined, reducedMotion = false): boolean {
    if (!spec || spec.type !== 'spritesheet') return false;
    const total = this.getTotalFrames(spec);
    const prevFrame = this.frameIndex;
    if (total <= 1 || reducedMotion) {
      this.frameIndex = 0;
      return this.frameIndex !== prevFrame;
    }

    const nowWall = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // Watchdog recovery (ported from dsh-pet frames2d.ts WATCHDOG_MS)
    if (this.lastWallMs > 0 && nowWall - this.lastWallMs > DEFAULT_WATCHDOG_MS) {
      this.frameElapsedMs = 0;
    }
    this.lastWallMs = nowWall;

    if (this.completed) return false;

    const dtMs = Math.max(0, Math.min(dtSec * 1000, 150));
    this.frameElapsedMs += dtMs;

    const playback = spec.playback ?? 'loop';
    let guard = 0;
    while (guard < 8) {
      guard += 1;
      const dur = this.frameDurationMs(spec, this.frameIndex);
      if (this.frameElapsedMs < dur) break;
      this.frameElapsedMs -= dur;

      if (playback === 'pingpong') {
        const next = this.frameIndex + this.dir;
        if (next >= total - 1) {
          this.frameIndex = total - 1;
          this.dir = -1;
        } else if (next <= 0) {
          this.frameIndex = 0;
          this.dir = 1;
        } else {
          this.frameIndex = next;
        }
      } else if (playback === 'once') {
        if (this.frameIndex < total - 1) {
          this.frameIndex += 1;
        } else {
          this.frameIndex = total - 1;
          this.completed = true;
          this.frameElapsedMs = 0;
          break;
        }
      } else {
        this.frameIndex = (this.frameIndex + 1) % total;
      }
    }

    return this.frameIndex !== prevFrame;
  }

  /** Milliseconds remaining until the next frame transition, or Infinity if static/completed. */
  msUntilNextFrame(spec: PoseSpec | undefined, reducedMotion = false): number {
    if (!spec || spec.type !== 'spritesheet' || reducedMotion || this.completed) {
      return Number.POSITIVE_INFINITY;
    }
    const total = this.getTotalFrames(spec);
    if (total <= 1) return Number.POSITIVE_INFINITY;
    const dur = this.frameDurationMs(spec, this.frameIndex);
    return Math.max(1, dur - this.frameElapsedMs);
  }

  getCellRect(naturalWidth: number, naturalHeight: number, spec: PoseSpec): SpriteCellRect {
    if (spec.type !== 'spritesheet') {
      return {
        sx: 0,
        sy: 0,
        sw: naturalWidth,
        sh: naturalHeight,
        aspect: naturalWidth / Math.max(1, naturalHeight),
        frameIndex: 0,
        totalFrames: 1,
      };
    }

    const cols = Math.max(1, spec.cols);
    const rows = Math.max(1, spec.rows);
    const total = this.getTotalFrames(spec);
    const idx = Math.max(0, Math.min(total - 1, this.frameIndex));
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const sw = naturalWidth / cols;
    const sh = naturalHeight / rows;

    return {
      sx: col * sw,
      sy: row * sh,
      sw,
      sh,
      aspect: sw / Math.max(1, sh),
      frameIndex: idx,
      totalFrames: total,
    };
  }

  private getTotalFrames(spec: SpritesheetPoseSpec): number {
    return Math.max(1, spec.frames ?? spec.cols * spec.rows);
  }

  private frameDurationMs(spec: SpritesheetPoseSpec, index: number): number {
    const custom = spec.durations?.[index];
    if (typeof custom === 'number' && Number.isFinite(custom) && custom >= 16) {
      return custom;
    }
    return 1000 / Math.max(1, spec.fps);
  }
}

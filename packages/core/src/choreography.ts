import type { ParticleKind } from './types.js';

export type ChoreographyPhase = 'anticipation' | 'action' | 'follow_through' | 'settle';

export interface MotionDeformState {
  scaleX: number;
  scaleY: number;
  tiltDeg: number;
  /** Top-of-body horizontal bend in px (head/ears/ahoge secondary lag). */
  headBendX: number;
  /** Lower-body shear/trail in px (skirt & hair trailing motion). */
  shearX: number;
  /** Vertical local bounce offset in px (negative = up). */
  hopY: number;
  /** Mid-lower body wiggle amplitude in px (cat stalk butt-wiggle / rub purr). */
  wiggleX: number;
  /** Arch / stretch curvature factor. */
  arch: number;
  /** Optional smooth flip modulation (-1..1 multiplier for tail-chase spins). */
  spinFlip: number;
  /** Continuous 2D spin rotation angle in radians (0 when inactive). */
  spinAngleRad: number;
  /** Normalized high-speed spin intensity 0..1 (drives 5-layer afterimages + speed arcs). */
  spinIntensity: number;
  /** Circular orbit displacement X/Y in px (8..14px during high-speed spin). */
  orbitOffsetX: number;
  orbitOffsetY: number;
  /** Visual overlay hints rendered crisply in Canvas. */
  overlay: 'none' | 'blush' | 'dizzy' | 'spark_alert' | 'yawn';
}

export interface ChoreographyKeyframe {
  phase: ChoreographyPhase;
  durationMs: number;
  poseId?: string;
  scaleX?: number;
  scaleY?: number;
  tiltDeg?: number;
  headBendX?: number;
  shearX?: number;
  hopY?: number;
  wiggleFreq?: number;
  wiggleAmp?: number;
  arch?: number;
  spinRate?: number;
  /** Variable-speed spin curve segment: windup acceleration -> sprint -> rebound decel. */
  spinCurve?: 'windup' | 'sprint' | 'decel';
  /** Circular orbit radius in px during spin (8..14px). */
  orbitRadius?: number;
  overlay?: MotionDeformState['overlay'];
  emitParticles?: { kind: ParticleKind; count: number };
}

export interface ChoreographyClip {
  id: string;
  frames: readonly ChoreographyKeyframe[];
}

export function neutralDeform(): MotionDeformState {
  return {
    scaleX: 1,
    scaleY: 1,
    tiltDeg: 0,
    headBendX: 0,
    shearX: 0,
    hopY: 0,
    wiggleX: 0,
    arch: 0,
    spinFlip: 1,
    spinAngleRad: 0,
    spinIntensity: 0,
    orbitOffsetX: 0,
    orbitOffsetY: 0,
    overlay: 'none',
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smooth cubic ease-in-out for organic follow-through without mechanical snaps. */
function smoothStep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Built-in multi-phase choreography clips.
 * Every clip follows Anticipation -> Action -> Follow-through -> Settle.
 */
export const CHOREOGRAPHY_CLIPS: Record<string, ChoreographyClip> = {
  settle_pin: {
    id: 'settle_pin',
    frames: [
      { phase: 'anticipation', durationMs: 85, poseId: 'idle_sit', scaleX: 1.09, scaleY: 0.91, headBendX: 2 },
      { phase: 'follow_through', durationMs: 130, poseId: 'idle_sit', scaleX: 0.96, scaleY: 1.04, tiltDeg: -2.5, headBendX: -2 },
      { phase: 'settle', durationMs: 170, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0, headBendX: 0 },
    ],
  },
  stretch_yawn: {
    id: 'stretch_yawn',
    frames: [
      { phase: 'anticipation', durationMs: 180, poseId: 'stretch', scaleX: 1.03, scaleY: 0.97 },
      { phase: 'action', durationMs: 2150, poseId: 'stretch', scaleX: 1, scaleY: 1, overlay: 'yawn', emitParticles: { kind: 'zzz', count: 1 } },
      { phase: 'settle', durationMs: 320, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0, headBendX: 0 },
    ],
  },
  zoom_launch: {
    id: 'zoom_launch',
    frames: [
      {
        phase: 'anticipation',
        durationMs: 140,
        poseId: 'walk',
        scaleX: 1.12,
        scaleY: 0.88,
        tiltDeg: -6,
        emitParticles: { kind: 'dust', count: 4 },
      },
    ],
  },
  tail_chase: {
    id: 'tail_chase',
    frames: [
      {
        phase: 'anticipation',
        durationMs: 340,
        poseId: 'jump_excited',
        scaleX: 1.08,
        scaleY: 0.92,
        hopY: -3,
        spinRate: 1.0,
        spinCurve: 'windup',
        orbitRadius: 9,
      },
      {
        phase: 'action',
        durationMs: 1480,
        poseId: 'jump_excited',
        scaleX: 1.06,
        scaleY: 0.95,
        hopY: -8,
        spinRate: 6.0,
        spinCurve: 'sprint',
        orbitRadius: 12,
      },
      {
        phase: 'follow_through',
        durationMs: 580,
        poseId: 'dizzy',
        scaleX: 0.96,
        scaleY: 1.05,
        hopY: -2,
        spinRate: 1.0,
        spinCurve: 'decel',
        orbitRadius: 7,
        overlay: 'dizzy',
        emitParticles: { kind: 'starlight', count: 3 },
      },
      { phase: 'settle', durationMs: 260, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0, hopY: 0 },
    ],
  },
  hum_dance: {
    id: 'hum_dance',
    frames: [
      { phase: 'anticipation', durationMs: 140, poseId: 'pet_happy', scaleX: 1.05, scaleY: 0.95 },
      { phase: 'action', durationMs: 1050, poseId: 'pet_happy', scaleX: 1, scaleY: 1, tiltDeg: 4, hopY: -4, emitParticles: { kind: 'music', count: 2 } },
      { phase: 'action', durationMs: 1050, poseId: 'pet_happy', scaleX: 1, scaleY: 1, tiltDeg: -4, hopY: -4, emitParticles: { kind: 'music', count: 2 } },
      { phase: 'action', durationMs: 1200, poseId: 'jump_excited', scaleX: 1, scaleY: 1, emitParticles: { kind: 'starlight', count: 3 } },
      { phase: 'settle', durationMs: 260, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0 },
    ],
  },
  dizzy: {
    id: 'dizzy',
    frames: [
      { phase: 'anticipation', durationMs: 160, poseId: 'dizzy', scaleX: 1.06, scaleY: 0.94, tiltDeg: 5, overlay: 'dizzy' },
      { phase: 'action', durationMs: 2250, poseId: 'dizzy', scaleX: 1, scaleY: 1, tiltDeg: -3, overlay: 'dizzy', emitParticles: { kind: 'starlight', count: 3 } },
      { phase: 'settle', durationMs: 260, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0 },
    ],
  },
  belly_roll: {
    id: 'belly_roll',
    frames: [
      { phase: 'anticipation', durationMs: 100, poseId: 'pet_happy', scaleX: 1.08, scaleY: 0.92 },
      { phase: 'action', durationMs: 1250, poseId: 'pet_happy', scaleX: 1, scaleY: 1, tiltDeg: -4, overlay: 'blush', emitParticles: { kind: 'heart', count: 3 } },
      { phase: 'settle', durationMs: 240, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0 },
    ],
  },
  tail_protest: {
    id: 'tail_protest',
    frames: [
      { phase: 'anticipation', durationMs: 80, poseId: 'angry', scaleX: 1.08, scaleY: 0.92, overlay: 'spark_alert' },
      { phase: 'action', durationMs: 1950, poseId: 'angry', scaleX: 1, scaleY: 1, overlay: 'spark_alert', emitParticles: { kind: 'spark', count: 5 } },
      { phase: 'settle', durationMs: 260, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0 },
    ],
  },
  cursor_stalk: {
    id: 'cursor_stalk',
    frames: [
      { phase: 'anticipation', durationMs: 160, poseId: 'pounce', scaleX: 1.05, scaleY: 0.95 },
      { phase: 'action', durationMs: 720, poseId: 'pounce', scaleX: 1.03, scaleY: 0.97, overlay: 'spark_alert' },
    ],
  },
  cursor_pounce: {
    id: 'cursor_pounce',
    frames: [
      { phase: 'action', durationMs: 950, poseId: 'pounce', scaleX: 1, scaleY: 1, hopY: -14, emitParticles: { kind: 'starlight', count: 5 } },
      { phase: 'follow_through', durationMs: 240, poseId: 'pet_happy', scaleX: 1.07, scaleY: 0.93, emitParticles: { kind: 'dust', count: 4 } },
      { phase: 'settle', durationMs: 260, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0 },
    ],
  },
  brake_skid: {
    id: 'brake_skid',
    frames: [
      { phase: 'action', durationMs: 160, poseId: 'idle_sit', scaleX: 1.09, scaleY: 0.91, tiltDeg: -7, shearX: 5, emitParticles: { kind: 'dust', count: 5 } },
      { phase: 'follow_through', durationMs: 160, poseId: 'idle_sit', scaleX: 0.96, scaleY: 1.04, tiltDeg: 2, shearX: -1 },
      { phase: 'settle', durationMs: 180, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0, shearX: 0 },
    ],
  },
  peek_pop: {
    id: 'peek_pop',
    frames: [
      { phase: 'anticipation', durationMs: 90, poseId: 'jump_excited', scaleX: 0.94, scaleY: 1.08, overlay: 'spark_alert', emitParticles: { kind: 'spark', count: 5 } },
      { phase: 'action', durationMs: 1350, poseId: 'jump_excited', scaleX: 1, scaleY: 1, hopY: -10 },
      { phase: 'settle', durationMs: 240, poseId: 'idle_sit', scaleX: 1, scaleY: 1, tiltDeg: 0 },
    ],
  },
};

export interface ChoreographyCallbacks {
  onPoseChange(poseId: string): void;
  onEmitParticles(kind: ParticleKind, count: number): void;
  onComplete(clipId: string): void;
}

/**
 * Deterministic multi-phase choreography player inspired by dsh-pet's sequence timelines,
 * upgraded with continuous cubic easing between Anticipation / Action / Follow-through / Settle.
 */
export class ChoreographyPlayer {
  private activeClip: ChoreographyClip | null = null;
  private frameIndex = 0;
  private frameElapsedMs = 0;
  private clipElapsedSec = 0;
  private spinBaseAngleRad = 0;
  private fromState: MotionDeformState = neutralDeform();
  private current: MotionDeformState = neutralDeform();

  get playing(): boolean {
    return this.activeClip !== null;
  }

  get activeClipId(): string | null {
    return this.activeClip?.id ?? null;
  }

  get deform(): Readonly<MotionDeformState> {
    return this.current;
  }

  play(clip: ChoreographyClip, callbacks: ChoreographyCallbacks): void {
    this.activeClip = clip;
    this.frameIndex = 0;
    this.frameElapsedMs = 0;
    this.clipElapsedSec = 0;
    this.spinBaseAngleRad = 0;
    this.fromState = { ...this.current };
    this.enterFrame(0, callbacks);
  }

  stop(): void {
    this.activeClip = null;
    this.frameIndex = 0;
    this.frameElapsedMs = 0;
    this.spinBaseAngleRad = 0;
    this.current = neutralDeform();
  }

  update(dtMs: number, callbacks: ChoreographyCallbacks): MotionDeformState {
    if (!this.activeClip) {
      // Smoothly decay back to neutral when idle
      const alpha = Math.min(1, dtMs / 160);
      this.current.scaleX = lerp(this.current.scaleX, 1, alpha);
      this.current.scaleY = lerp(this.current.scaleY, 1, alpha);
      this.current.tiltDeg = lerp(this.current.tiltDeg, 0, alpha);
      this.current.headBendX = lerp(this.current.headBendX, 0, alpha);
      this.current.shearX = lerp(this.current.shearX, 0, alpha);
      this.current.hopY = lerp(this.current.hopY, 0, alpha);
      this.current.wiggleX = lerp(this.current.wiggleX, 0, alpha);
      this.current.arch = lerp(this.current.arch, 0, alpha);
      this.current.spinFlip = lerp(this.current.spinFlip, 1, alpha);
      this.current.spinAngleRad = 0;
      this.current.spinIntensity = 0;
      this.current.orbitOffsetX = 0;
      this.current.orbitOffsetY = 0;
      this.current.overlay = 'none';
      return this.current;
    }

    this.frameElapsedMs += dtMs;
    this.clipElapsedSec += dtMs / 1000;

    let frame = this.activeClip.frames[this.frameIndex];
    while (frame && this.frameElapsedMs >= frame.durationMs) {
      if (frame.spinCurve && frame.spinRate) {
        this.spinBaseAngleRad += Math.PI * 2 * frame.spinRate;
      }
      this.frameElapsedMs -= frame.durationMs;
      this.fromState = { ...this.current };
      this.frameIndex += 1;
      if (this.frameIndex >= this.activeClip.frames.length) {
        const finishedId = this.activeClip.id;
        this.activeClip = null;
        this.spinBaseAngleRad = 0;
        this.current = neutralDeform();
        callbacks.onComplete(finishedId);
        return this.current;
      }
      this.enterFrame(this.frameIndex, callbacks);
      frame = this.activeClip.frames[this.frameIndex];
    }

    if (!frame) return this.current;
    const rawU = frame.durationMs > 0 ? Math.max(0, Math.min(1, this.frameElapsedMs / frame.durationMs)) : 1;
    const t = smoothStep(rawU);

    this.current.scaleX = lerp(this.fromState.scaleX, frame.scaleX ?? 1, t);
    this.current.scaleY = lerp(this.fromState.scaleY, frame.scaleY ?? 1, t);
    this.current.tiltDeg = lerp(this.fromState.tiltDeg, frame.tiltDeg ?? 0, t);
    this.current.headBendX = lerp(this.fromState.headBendX, frame.headBendX ?? 0, t);
    this.current.shearX = lerp(this.fromState.shearX, frame.shearX ?? 0, t);
    this.current.hopY = lerp(this.fromState.hopY, frame.hopY ?? 0, t);
    this.current.arch = lerp(this.fromState.arch, frame.arch ?? 0, t);
    this.current.overlay = frame.overlay ?? 'none';

    if (frame.wiggleAmp && frame.wiggleFreq) {
      this.current.wiggleX = Math.sin(this.clipElapsedSec * frame.wiggleFreq) * frame.wiggleAmp;
    } else {
      this.current.wiggleX = lerp(this.fromState.wiggleX, 0, t);
    }

    if (frame.spinCurve && frame.spinRate) {
      const totalRad = Math.PI * 2 * frame.spinRate;
      const baseOrbitR = frame.orbitRadius ?? 11;
      let phaseRad = this.spinBaseAngleRad;
      let intensity = 0;
      let orbitR = 0;

      if (frame.spinCurve === 'windup') {
        // Quadratic wind-up acceleration: 0 -> 1 horizontal turn, ramp up intensity & horizontal sway
        const eased = rawU * rawU;
        phaseRad = this.spinBaseAngleRad + totalRad * eased;
        intensity = 0.14 + 0.78 * eased;
        orbitR = baseOrbitR * smoothStep(rawU);
      } else if (frame.spinCurve === 'sprint') {
        // Peak-speed multi-turn horizontal spin with subtle left-right sway
        const surge = rawU + 0.03 * Math.sin(rawU * Math.PI * 2);
        phaseRad = this.spinBaseAngleRad + totalRad * surge;
        intensity = 0.92 + 0.08 * Math.sin(rawU * Math.PI);
        orbitR = Math.max(8, Math.min(13, baseOrbitR + Math.sin(this.clipElapsedSec * 12) * 1.5));
      } else {
        // Cubic ease-out deceleration smoothly returning upright front-facing (cos(phase) -> +1)
        const rem = 1 - rawU;
        const decelProgress = 1 - rem * rem * rem;
        phaseRad = this.spinBaseAngleRad + totalRad * decelProgress;
        intensity = rem * rem * 0.85;
        orbitR = baseOrbitR * rem * rem;
      }

      const cosPhase = Math.cos(phaseRad);
      const elasticPulse = Math.abs(Math.sin(phaseRad)) * 0.055 * intensity;
      this.current.scaleX += elasticPulse;
      this.current.scaleY -= elasticPulse * 0.7;
      // 2.5D horizontal turnaround via scaleX = Math.cos(phase); never upside-down 2D rotation
      this.current.spinFlip = cosPhase;
      this.current.spinAngleRad = phaseRad;
      this.current.spinIntensity = intensity;
      this.current.orbitOffsetX = Math.sin(phaseRad) * orbitR;
      this.current.orbitOffsetY = -Math.abs(Math.sin(phaseRad)) * orbitR * 0.22;
      this.current.tiltDeg = 0;
    } else if (frame.spinRate) {
      const wave = Math.cos(this.clipElapsedSec * Math.PI * 2 * frame.spinRate);
      this.current.spinFlip = Math.abs(wave) < 0.14 ? Math.sign(wave || 1) * 0.14 : wave;
      this.current.spinAngleRad = 0;
      this.current.spinIntensity = 0;
      this.current.orbitOffsetX = 0;
      this.current.orbitOffsetY = 0;
    } else {
      this.current.spinFlip = lerp(this.fromState.spinFlip, 1, t);
      this.current.spinAngleRad = 0;
      this.current.spinIntensity = 0;
      this.current.orbitOffsetX = 0;
      this.current.orbitOffsetY = 0;
    }

    return this.current;
  }

  private enterFrame(idx: number, callbacks: ChoreographyCallbacks): void {
    const frame = this.activeClip?.frames[idx];
    if (!frame) return;
    if (frame.poseId) {
      callbacks.onPoseChange(frame.poseId);
    }
    if (frame.emitParticles) {
      callbacks.onEmitParticles(frame.emitParticles.kind, frame.emitParticles.count);
    }
  }
}

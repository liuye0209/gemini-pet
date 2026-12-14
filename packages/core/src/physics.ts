import type { EdgeSide, PhysicsMode, Vec2, ViewportSize } from './types.js';

export interface ElasticSpringState {
  scaleX: number;
  scaleY: number;
  velX: number;
  velY: number;
  hopOffsetY: number;
  hopVelY: number;
  tiltDeg: number;
  tiltVel: number;
  /** Secondary spring-lagged top/head horizontal bend in px. */
  headBendX: number;
  headBendVel: number;
  /** Smooth animated horizontal facing scale (-1 = left, +1 = right). */
  facingScaleX: number;
}

export interface GaitKinematics {
  phase: number;
  hopY: number;
  leanDeg: number;
  squashX: number;
  squashY: number;
  strideStepFired: boolean;
}

export interface PetPhysicsState {
  position: Vec2;
  velocity: Vec2;
  /** True during post-release glide/settle (free mode) or gravity drop (gravity mode). */
  isSettling: boolean;
  /** Backwards-compatible alias indicating active drop/glide motion. */
  isFalling: boolean;
  /** Active locomotion speed (px/s) for bouncy gait computation. */
  moveSpeed: number;
  moveDirX: number;
  gait: GaitKinematics;
  spring: ElasticSpringState;
}

export const FLOOR_MARGIN = 14;
export const SIDE_MARGIN = 14;
export const TOP_BUBBLE_CLEARANCE = 14;

export function createPhysicsState(
  viewport: ViewportSize,
  petWidth: number,
  petHeight: number,
  initialPos?: Vec2 | null,
): PetPhysicsState {
  const pos = initialPos
    ? clampPosition(initialPos, viewport, petWidth, petHeight)
    : getDefaultCornerPosition(viewport, petWidth, petHeight);
  return {
    position: pos,
    velocity: { x: 0, y: 0 },
    isSettling: false,
    isFalling: false,
    moveSpeed: 0,
    moveDirX: 0,
    gait: {
      phase: 0,
      hopY: 0,
      leanDeg: 0,
      squashX: 1,
      squashY: 1,
      strideStepFired: false,
    },
    spring: {
      scaleX: 1,
      scaleY: 1,
      velX: 0,
      velY: 0,
      hopOffsetY: 0,
      hopVelY: 0,
      tiltDeg: 0,
      tiltVel: 0,
      headBendX: 0,
      headBendVel: 0,
      facingScaleX: 1,
    },
  };
}

export function getDefaultCornerPosition(
  viewport: ViewportSize,
  petWidth: number,
  petHeight: number,
): Vec2 {
  return {
    x: Math.max(SIDE_MARGIN, viewport.width - petWidth - 48),
    y: Math.max(TOP_BUBBLE_CLEARANCE, viewport.height - petHeight - FLOOR_MARGIN),
  };
}

export function getCenterPosition(
  viewport: ViewportSize,
  petWidth: number,
  petHeight: number,
): Vec2 {
  return clampPosition(
    {
      x: Math.round((viewport.width - petWidth) * 0.5),
      y: Math.round((viewport.height - petHeight) * 0.5),
    },
    viewport,
    petWidth,
    petHeight,
  );
}

/** True when all linear velocities, spring oscillators, and gait kinematics have settled to exact rest. */
export function isPhysicsSettled(phys: PetPhysicsState, facingLeft = false): boolean {
  const targetFace = facingLeft ? -1 : 1;
  return (
    !phys.isSettling &&
    !phys.isFalling &&
    phys.moveSpeed === 0 &&
    phys.velocity.x === 0 &&
    phys.velocity.y === 0 &&
    phys.spring.scaleX === 1 &&
    phys.spring.scaleY === 1 &&
    phys.spring.velX === 0 &&
    phys.spring.velY === 0 &&
    phys.spring.hopOffsetY === 0 &&
    phys.spring.hopVelY === 0 &&
    phys.spring.tiltDeg === 0 &&
    phys.spring.tiltVel === 0 &&
    phys.spring.headBendX === 0 &&
    phys.spring.headBendVel === 0 &&
    phys.spring.facingScaleX === targetFace &&
    phys.gait.hopY === 0 &&
    phys.gait.leanDeg === 0 &&
    phys.gait.squashX === 1 &&
    phys.gait.squashY === 1
  );
}

export function clampPosition(
  pos: Vec2,
  viewport: ViewportSize,
  petWidth: number,
  petHeight: number,
): Vec2 {
  const maxX = Math.max(SIDE_MARGIN, viewport.width - petWidth - SIDE_MARGIN);
  const maxY = Math.max(TOP_BUBBLE_CLEARANCE, viewport.height - petHeight - FLOOR_MARGIN);
  return {
    x: Math.min(maxX, Math.max(SIDE_MARGIN, pos.x)),
    y: Math.min(maxY, Math.max(TOP_BUBBLE_CLEARANCE, pos.y)),
  };
}

/** Detect if the pet is close enough to any of the 4 screen edges to snap into peek_edge. */
export function detectNearestEdge(
  pos: Vec2,
  viewport: ViewportSize,
  petW: number,
  petH: number,
  thresholdPx = 28,
): EdgeSide | null {
  const distLeft = pos.x;
  const distRight = viewport.width - (pos.x + petW);
  const distTop = pos.y;
  const distBottom = viewport.height - (pos.y + petH);

  const candidates: Array<{ edge: EdgeSide; d: number }> = [
    { edge: 'left', d: distLeft },
    { edge: 'right', d: distRight },
    { edge: 'top', d: distTop },
    { edge: 'bottom', d: distBottom },
  ];
  candidates.sort((a, b) => a.d - b.d);
  return candidates[0] && candidates[0].d <= thresholdPx ? candidates[0].edge : null;
}

/** Compute exact snapped (x, y) coordinates and inward pop vector for each of the 4 screen edges. */
export function getEdgeAnchorPosition(
  edge: EdgeSide,
  currentPos: Vec2,
  viewport: ViewportSize,
  petW: number,
  petH: number,
): { pos: Vec2; inwardNormal: Vec2 } {
  const clampedX = Math.max(SIDE_MARGIN + 24, Math.min(viewport.width - petW - SIDE_MARGIN - 24, currentPos.x));
  const clampedY = Math.max(TOP_BUBBLE_CLEARANCE + 24, Math.min(viewport.height - petH - FLOOR_MARGIN - 24, currentPos.y));

  switch (edge) {
    case 'bottom':
      return {
        pos: { x: clampedX, y: Math.max(0, viewport.height - petH + 6) },
        inwardNormal: { x: 0, y: -1 },
      };
    case 'top':
      return {
        pos: { x: clampedX, y: -6 },
        inwardNormal: { x: 0, y: 1 },
      };
    case 'left':
      return {
        pos: { x: -6, y: clampedY },
        inwardNormal: { x: 1, y: 0 },
      };
    case 'right':
      return {
        pos: { x: Math.max(0, viewport.width - petW + 6), y: clampedY },
        inwardNormal: { x: -1, y: 0 },
      };
  }
}

export function applySquashImpulse(spring: ElasticSpringState, amount = 0.14): void {
  spring.scaleX = 1 + amount;
  spring.scaleY = 1 - amount;
  spring.velX = 0;
  spring.velY = 0;
}

export function applyHopImpulse(spring: ElasticSpringState, strength = 240): void {
  spring.hopVelY = -Math.abs(strength);
  spring.scaleX = 0.9;
  spring.scaleY = 1.12;
}

/**
 * Step spring-damper deformation, smooth facing turnaround, bouncy 2D gait cycle,
 * secondary head-bend inertia, and either Free-Roam Pin-Anywhere glide OR Gravity fall.
 */
export function stepPhysics(
  phys: PetPhysicsState,
  dtSec: number,
  viewport: ViewportSize,
  petWidth: number,
  petHeight: number,
  isDragging: boolean,
  mode: PhysicsMode = 'free',
  facingLeft = false,
): { landed: boolean; strideStep: boolean } {
  const dt = Math.min(dtSec, 0.05);
  let landed = false;

  // 1. Scale spring back toward (1, 1)
  const kScale = 220;
  const dScale = 16.5;
  const ax = (1 - phys.spring.scaleX) * kScale - phys.spring.velX * dScale;
  const ay = (1 - phys.spring.scaleY) * kScale - phys.spring.velY * dScale;
  phys.spring.velX += ax * dt;
  phys.spring.velY += ay * dt;
  phys.spring.scaleX += phys.spring.velX * dt;
  phys.spring.scaleY += phys.spring.velY * dt;

  // 2. Smooth animated horizontal turnaround (strictly enforces movement facing sign while running)
  const targetFace = facingLeft ? -1 : 1;
  if (phys.moveSpeed > 2 && Math.sign(phys.spring.facingScaleX || targetFace) !== targetFace) {
    // Crossing immediately into target sign avoids any backwards-facing frames during sprints/bounces
    phys.spring.facingScaleX = targetFace * 0.78;
  } else {
    phys.spring.facingScaleX += (targetFace - phys.spring.facingScaleX) * Math.min(1, dt * 22);
    if (Math.abs(phys.spring.facingScaleX) < 0.12) {
      phys.spring.facingScaleX = targetFace * 0.12;
    }
  }

  // 3. Local hop arc
  if (phys.spring.hopOffsetY < 0 || phys.spring.hopVelY < 0) {
    phys.spring.hopVelY += 1180 * dt;
    phys.spring.hopOffsetY += phys.spring.hopVelY * dt;
    if (phys.spring.hopOffsetY >= 0) {
      phys.spring.hopOffsetY = 0;
      phys.spring.hopVelY = 0;
      applySquashImpulse(phys.spring, 0.14);
    }
  }

  // 4. Bouncy cat gait kinematics while moving across 2D space
  let strideStep = false;
  if (!isDragging && phys.moveSpeed > 22) {
    const prevCycle = Math.floor(phys.gait.phase / Math.PI);
    const freq = Math.min(18, 8.5 + phys.moveSpeed * 0.025);
    phys.gait.phase += dt * freq;
    const nextCycle = Math.floor(phys.gait.phase / Math.PI);
    strideStep = nextCycle > prevCycle;

    const bounce = Math.abs(Math.sin(phys.gait.phase));
    const maxHop = Math.min(20, 7 + phys.moveSpeed * 0.035);
    phys.gait.hopY = -bounce * maxHop;
    // Stretch at peak of stride, squash slightly at contact
    phys.gait.squashY = 0.94 + bounce * 0.13;
    phys.gait.squashX = 1.07 - bounce * 0.12;
    const targetLean = Math.max(-13, Math.min(13, phys.moveDirX * (5 + phys.moveSpeed * 0.022)));
    phys.gait.leanDeg += (targetLean - phys.gait.leanDeg) * Math.min(1, dt * 12);
  } else {
    phys.gait.phase = 0;
    phys.gait.hopY += (0 - phys.gait.hopY) * Math.min(1, dt * 14);
    phys.gait.leanDeg += (0 - phys.gait.leanDeg) * Math.min(1, dt * 12);
    phys.gait.squashX += (1 - phys.gait.squashX) * Math.min(1, dt * 14);
    phys.gait.squashY += (1 - phys.gait.squashY) * Math.min(1, dt * 14);
  }
  phys.gait.strideStepFired = strideStep;

  // 5. Tilt pendulum & secondary top/head follow-through bend
  const targetTilt = isDragging
    ? Math.max(-22, Math.min(22, -phys.velocity.x * 0.032))
    : 0;
  const kTilt = isDragging ? 145 : 175;
  const dTilt = isDragging ? 12.5 : 13.5;
  const aTilt = (targetTilt - phys.spring.tiltDeg) * kTilt - phys.spring.tiltVel * dTilt;
  phys.spring.tiltVel += aTilt * dt;
  phys.spring.tiltDeg += phys.spring.tiltVel * dt;

  const targetHeadBend = isDragging
    ? Math.max(-14, Math.min(14, -phys.velocity.x * 0.018))
    : Math.max(-8, Math.min(8, -phys.moveDirX * Math.min(7, phys.moveSpeed * 0.02)));
  const aBend = (targetHeadBend - phys.spring.headBendX) * 140 - phys.spring.headBendVel * 12;
  phys.spring.headBendVel += aBend * dt;
  phys.spring.headBendX += phys.spring.headBendVel * dt;

  // 6. Post-drag settling: FREE mode stays pinned anywhere; GRAVITY mode falls to floor
  const settling = phys.isSettling || phys.isFalling;
  if (settling && !isDragging) {
    if (mode === 'free') {
      // Short elastic inertial glide with ZERO downward gravity pull -> stays pinned wherever dropped!
      phys.position.x += phys.velocity.x * dt;
      phys.position.y += phys.velocity.y * dt;
      const damp = Math.pow(0.0025, dt);
      phys.velocity.x *= damp;
      phys.velocity.y *= damp;

      const clamped = clampPosition(phys.position, viewport, petWidth, petHeight);
      if (clamped.x !== phys.position.x) phys.velocity.x *= -0.35;
      if (clamped.y !== phys.position.y) phys.velocity.y *= -0.35;
      phys.position = clamped;

      if (Math.hypot(phys.velocity.x, phys.velocity.y) < 18) {
        phys.velocity.x = 0;
        phys.velocity.y = 0;
        phys.isSettling = false;
        phys.isFalling = false;
        applySquashImpulse(phys.spring, 0.12);
        landed = true;
      }
    } else {
      // Optional bottom-floor gravity mode
      const floorY = Math.max(TOP_BUBBLE_CLEARANCE, viewport.height - petHeight - FLOOR_MARGIN);
      phys.velocity.x *= Math.pow(0.06, dt);
      phys.velocity.y += 1450 * dt;

      phys.position.x += phys.velocity.x * dt;
      phys.position.y += phys.velocity.y * dt;

      const minX = SIDE_MARGIN;
      const maxX = Math.max(SIDE_MARGIN, viewport.width - petWidth - SIDE_MARGIN);
      if (phys.position.x < minX) {
        phys.position.x = minX;
        phys.velocity.x *= -0.35;
      } else if (phys.position.x > maxX) {
        phys.position.x = maxX;
        phys.velocity.x *= -0.35;
      }

      if (phys.position.y >= floorY) {
        phys.position.y = floorY;
        const impact = Math.min(0.2, Math.max(0.08, phys.velocity.y / 2800));
        phys.velocity.x = 0;
        phys.velocity.y = 0;
        phys.isSettling = false;
        phys.isFalling = false;
        applySquashImpulse(phys.spring, impact);
        landed = true;
      }
    }
  } else if (!isDragging && phys.moveSpeed === 0) {
    // Only bleed residual velocity at rest; active locomotion (moveSpeed > 0) owns velocity every frame
    phys.velocity.x *= Math.pow(0.01, dt);
    phys.velocity.y *= Math.pow(0.01, dt);
    if (Math.abs(phys.velocity.x) < 0.1) phys.velocity.x = 0;
    if (Math.abs(phys.velocity.y) < 0.1) phys.velocity.y = 0;
  }

  // 7. Snap asymptotic micro-epsilons to exact equilibrium so idle dirty-flag rendering skips cleanly
  if (!isDragging && !phys.isSettling && !phys.isFalling && phys.moveSpeed === 0) {
    if (Math.abs(phys.spring.scaleX - 1) < 0.0006 && Math.abs(phys.spring.velX) < 0.003) {
      phys.spring.scaleX = 1;
      phys.spring.velX = 0;
    }
    if (Math.abs(phys.spring.scaleY - 1) < 0.0006 && Math.abs(phys.spring.velY) < 0.003) {
      phys.spring.scaleY = 1;
      phys.spring.velY = 0;
    }
    if (Math.abs(phys.spring.tiltDeg) < 0.02 && Math.abs(phys.spring.tiltVel) < 0.05) {
      phys.spring.tiltDeg = 0;
      phys.spring.tiltVel = 0;
    }
    if (Math.abs(phys.spring.headBendX) < 0.02 && Math.abs(phys.spring.headBendVel) < 0.05) {
      phys.spring.headBendX = 0;
      phys.spring.headBendVel = 0;
    }
    if (Math.abs(targetFace - phys.spring.facingScaleX) < 0.002) {
      phys.spring.facingScaleX = targetFace;
    }
    if (Math.abs(phys.gait.hopY) < 0.02) phys.gait.hopY = 0;
    if (Math.abs(phys.gait.leanDeg) < 0.02) phys.gait.leanDeg = 0;
    if (Math.abs(phys.gait.squashX - 1) < 0.0006) phys.gait.squashX = 1;
    if (Math.abs(phys.gait.squashY - 1) < 0.0006) phys.gait.squashY = 1;
  }

  return { landed, strideStep };
}

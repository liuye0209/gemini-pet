import type { PhysicsMode, Vec2, ViewportSize } from '../types.js';
import { FLOOR_MARGIN, SIDE_MARGIN, TOP_BUBBLE_CLEARANCE } from '../physics.js';

export type SnackKind = 'fish' | 'cookie';

export interface ActiveSnack {
  kind: SnackKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Target resting Y plane (near pet's elevation in free mode, or screen floor in gravity mode). */
  restY: number;
  onFloor: boolean;
  bobPhase: number;
  rotation: number;
}

export interface LaserState {
  active: boolean;
  x: number;
  y: number;
  trail: Array<{ x: number; y: number; alpha: number }>;
  pulse: number;
}

export interface YarnBallState {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  angle: number;
  dragging: boolean;
  idleSec: number;
}

/**
 * Full-screen 2D interactive toys:
 * 1. Parabolic arc flying snack (cat leaps to catch mid-air or eats on landing!)
 * 2. Full-screen 2D laser pointer dot with glowing motion trail
 * 3. Full-screen 2D bouncing elastic yarn ball (4-wall rebound in free mode, user-draggable & swat-able)
 */
export class ToysSystem {
  snack: ActiveSnack | null = null;
  laser: LaserState = { active: false, x: 0, y: 0, trail: [], pulse: 0 };
  yarn: YarnBallState = {
    active: false,
    x: 240,
    y: 240,
    vx: 0,
    vy: 0,
    radius: 20,
    angle: 0,
    dragging: false,
    idleSec: 0,
  };

  spawnSnack(
    kind: SnackKind,
    petPos: Vec2,
    petW: number,
    petH: number,
    viewport: ViewportSize,
    physicsMode: PhysicsMode = 'free',
  ): void {
    const dir = petPos.x > viewport.width * 0.5 ? -1 : 1;
    const landX = Math.max(
      SIDE_MARGIN + 40,
      Math.min(viewport.width - SIDE_MARGIN - 40, petPos.x + petW * 0.5 + dir * (petW * 1.05)),
    );
    const floorPlane = viewport.height - FLOOR_MARGIN - 14;
    const restY =
      physicsMode === 'free'
        ? Math.max(TOP_BUBBLE_CLEARANCE + 60, Math.min(floorPlane, petPos.y + petH - 16))
        : floorPlane;

    // Launch in a lively parabolic arc from above!
    const startX = Math.max(36, Math.min(viewport.width - 36, landX - dir * 110));
    const startY = Math.max(24, restY - 220);
    this.snack = {
      kind,
      x: startX,
      y: startY,
      vx: dir * 165,
      vy: -140,
      restY,
      onFloor: false,
      bobPhase: 0,
      rotation: 0,
    };
  }

  consumeSnack(): SnackKind | null {
    if (!this.snack) return null;
    const kind = this.snack.kind;
    this.snack = null;
    return kind;
  }

  setLaserActive(active: boolean, initialPos?: Vec2): void {
    this.laser.active = active;
    if (active && initialPos) {
      this.laser.x = initialPos.x;
      this.laser.y = initialPos.y;
    }
    if (!active) {
      this.laser.trail = [];
    }
  }

  updateLaserTarget(pos: Vec2): void {
    if (!this.laser.active) return;
    this.laser.x = pos.x;
    this.laser.y = pos.y;
    this.laser.trail.push({ x: pos.x, y: pos.y, alpha: 0.8 });
    if (this.laser.trail.length > 16) {
      this.laser.trail.shift();
    }
  }

  spawnYarnBall(petPos: Vec2, petW: number, petH: number, viewport: ViewportSize): void {
    const dir = petPos.x > viewport.width * 0.5 ? -1 : 1;
    this.yarn = {
      active: true,
      x: Math.max(48, Math.min(viewport.width - 48, petPos.x + petW * 0.5 + dir * 130)),
      y: Math.max(64, Math.min(viewport.height - 64, petPos.y + petH * 0.35)),
      vx: dir * 280,
      vy: -240,
      radius: 20,
      angle: 0,
      dragging: false,
      idleSec: 0,
    };
  }

  dismissYarnBall(): void {
    this.yarn.active = false;
    this.yarn.dragging = false;
  }

  hitTestYarn(x: number, y: number): boolean {
    if (!this.yarn.active) return false;
    return Math.hypot(x - this.yarn.x, y - this.yarn.y) <= this.yarn.radius + 12;
  }

  swatYarn(fromX: number, fromY: number, power = 410, freeMode = true): void {
    if (!this.yarn.active || this.yarn.dragging) return;
    const dx = this.yarn.x - fromX;
    const dy = freeMode ? (this.yarn.y - fromY) + (Math.random() - 0.5) * 140 : -240;
    const len = Math.max(1, Math.hypot(dx, dy));
    const mag = power * (0.85 + Math.random() * 0.35);
    this.yarn.vx = (dx / len) * mag;
    this.yarn.vy = freeMode ? (dy / len) * mag : -(240 + Math.random() * 140);
    this.yarn.idleSec = 0;
  }

  update(dtSec: number, viewport: ViewportSize, physicsMode: PhysicsMode = 'free'): void {
    const dt = Math.min(dtSec, 0.05);
    const floorY = viewport.height - FLOOR_MARGIN;

    // 1. Parabolic snack flight & soft bounce on landing plane
    if (this.snack) {
      this.snack.bobPhase += dt * 4.5;
      if (!this.snack.onFloor) {
        this.snack.vy += 1050 * dt;
        this.snack.x += this.snack.vx * dt;
        this.snack.y += this.snack.vy * dt;
        this.snack.vx *= Math.pow(0.55, dt);
        this.snack.rotation += this.snack.vx * 0.02 * dt;

        this.snack.x = Math.max(SIDE_MARGIN + 22, Math.min(viewport.width - SIDE_MARGIN - 22, this.snack.x));
        if (this.snack.y >= this.snack.restY) {
          this.snack.y = this.snack.restY;
          if (Math.abs(this.snack.vy) > 125) {
            this.snack.vy = -this.snack.vy * 0.38;
          } else {
            this.snack.vy = 0;
            this.snack.vx = 0;
            this.snack.rotation = 0;
            this.snack.onFloor = true;
          }
        }
      }
    }

    // 2. Laser trail fade
    if (this.laser.active) {
      this.laser.pulse += dt * 7;
      for (let i = this.laser.trail.length - 1; i >= 0; i--) {
        this.laser.trail[i].alpha -= dt * 3.4;
        if (this.laser.trail[i].alpha <= 0) {
          this.laser.trail.splice(i, 1);
        }
      }
    }

    // 3. Yarn ball physics (4-wall 2D bounce in free mode; floor gravity in gravity mode)
    if (this.yarn.active && !this.yarn.dragging) {
      const y = this.yarn;
      if (physicsMode === 'gravity') {
        y.vy += 1120 * dt;
      } else {
        // Light air-glide resistance so yarn floats & bounces playfully across the entire 2D desktop!
        y.vx *= Math.pow(0.62, dt);
        y.vy *= Math.pow(0.62, dt);
      }

      y.x += y.vx * dt;
      y.y += y.vy * dt;

      const minX = SIDE_MARGIN + y.radius;
      const maxX = Math.max(minX, viewport.width - SIDE_MARGIN - y.radius);
      const minY = TOP_BUBBLE_CLEARANCE + y.radius;
      const maxY = Math.max(minY, floorY - y.radius);

      if (y.x < minX) {
        y.x = minX;
        y.vx = Math.abs(y.vx) * 0.84;
      } else if (y.x > maxX) {
        y.x = maxX;
        y.vx = -Math.abs(y.vx) * 0.84;
      }

      if (y.y < minY) {
        y.y = minY;
        y.vy = Math.abs(y.vy) * 0.84;
      } else if (y.y >= maxY) {
        y.y = maxY;
        if (physicsMode === 'gravity') {
          if (Math.abs(y.vy) > 85) y.vy = -Math.abs(y.vy) * 0.68;
          else y.vy = 0;
          y.vx *= Math.pow(0.28, dt);
        } else {
          y.vy = -Math.abs(y.vy) * 0.84;
        }
      }

      const speed = Math.hypot(y.vx, y.vy);
      y.angle += ((y.vx >= 0 ? 1 : -1) * speed * dt) / (y.radius * 1.4);
      y.idleSec = speed < 14 ? y.idleSec + dt : 0;
    }
  }

  render(ctx: CanvasRenderingContext2D): void {
    if (this.snack) this.drawSnack(ctx, this.snack);
    if (this.yarn.active) this.drawYarnBall(ctx, this.yarn);
    if (this.laser.active) this.drawLaser(ctx, this.laser);
  }

  private drawSnack(ctx: CanvasRenderingContext2D, s: ActiveSnack): void {
    const bob = s.onFloor ? Math.sin(s.bobPhase) * 1.8 : 0;
    ctx.save();
    ctx.translate(s.x, s.y + bob);
    ctx.rotate(s.rotation);

    if (s.onFloor) {
      ctx.fillStyle = 'rgba(10, 8, 20, 0.24)';
      ctx.beginPath();
      ctx.ellipse(0, 12 - bob, 14, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (s.kind === 'fish') {
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(-2, 0, 12, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(16, -6);
      ctx.lineTo(15, 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#451a03';
      ctx.beginPath();
      ctx.arc(-7, -1.5, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath();
      ctx.ellipse(-1, -2.5, 4, 1.5, -0.15, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#ddd6fe';
      ctx.strokeStyle = '#5b21b6';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 === 0 ? 12 : 6;
        const a = (i * Math.PI) / 4 - Math.PI / 8;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawYarnBall(ctx: CanvasRenderingContext2D, y: YarnBallState): void {
    ctx.save();
    ctx.strokeStyle = '#c4b5fd';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(y.x, y.y + y.radius * 0.7);
    ctx.quadraticCurveTo(
      y.x - y.vx * 0.04 - 14,
      y.y + y.radius + 4,
      y.x - y.vx * 0.06 - 24,
      y.y + y.radius - 2,
    );
    ctx.stroke();

    ctx.translate(y.x, y.y);
    ctx.rotate(y.angle);

    const grad = ctx.createRadialGradient(-5, -6, 3, 0, 0, y.radius);
    grad.addColorStop(0, '#ede9fe');
    grad.addColorStop(0.55, '#a78bfa');
    grad.addColorStop(1, '#5b21b6');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, y.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, y.radius - 1, 0, Math.PI * 2);
    ctx.clip();

    ctx.strokeStyle = 'rgba(245, 243, 255, 0.55)';
    ctx.lineWidth = 1.6;
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * 6, -4, y.radius * 0.85, 0.2, Math.PI - 0.2);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(46, 16, 101, 0.45)';
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.arc(4, i * 7, y.radius * 0.9, -Math.PI * 0.4, Math.PI * 0.4);
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, y.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawLaser(ctx: CanvasRenderingContext2D, l: LaserState): void {
    ctx.save();
    for (const pt of l.trail) {
      ctx.fillStyle = `rgba(251, 113, 133, ${Math.max(0, pt.alpha * 0.48)})`;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.8 * pt.alpha, 0, Math.PI * 2);
      ctx.fill();
    }

    const r = 6.2 + Math.sin(l.pulse) * 1.1;
    const glow = ctx.createRadialGradient(l.x, l.y, 1, l.x, l.y, r * 2.6);
    glow.addColorStop(0, 'rgba(255, 241, 242, 0.96)');
    glow.addColorStop(0.32, 'rgba(244, 63, 94, 0.9)');
    glow.addColorStop(1, 'rgba(244, 63, 94, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(l.x, l.y, r * 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

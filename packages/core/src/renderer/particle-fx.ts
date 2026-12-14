import type { ParticleKind, Vec2 } from '../types.js';

interface Particle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  age: number;
  maxAge: number;
  rotation: number;
  vRot: number;
  color: string;
}

interface FloatingLabel {
  text: string;
  x: number;
  y: number;
  vy: number;
  age: number;
  maxAge: number;
  color: string;
}

const MAX_PARTICLES = 76;
const MAX_LABELS = 8;

/**
 * Lightweight pooled Canvas 2D starlight particle + floating micro-feedback system
 * (floating popups inspired by dsh-pet's pushFloat).
 */
export class ParticleFxSystem {
  private particles: Particle[] = [];
  private labels: FloatingLabel[] = [];

  clear(): void {
    this.particles = [];
    this.labels = [];
  }

  get count(): number {
    return this.particles.length + this.labels.length;
  }

  spawnLabel(text: string, origin: Vec2, color = '#e9d5ff'): void {
    if (this.labels.length >= MAX_LABELS) {
      this.labels.shift();
    }
    this.labels.push({
      text,
      x: origin.x + (Math.random() - 0.5) * 18,
      y: origin.y,
      vy: -32,
      age: 0,
      maxAge: 1.05,
      color,
    });
  }

  spawn(kind: ParticleKind, origin: Vec2, count = 4): void {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) {
        this.particles.shift();
      }
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.45;
      const speed = kind === 'zzz' || kind === 'purr' ? 16 + Math.random() * 12 : 30 + Math.random() * 48;

      const palette: Record<ParticleKind, string[]> = {
        starlight: ['#e9d5ff', '#c4b5fd', '#fef08a'],
        heart: ['#f0abfc', '#f9a8d4', '#d8b4fe'],
        music: ['#c4b5fd', '#ddd6fe', '#a78bfa'],
        zzz: ['#c4b5fd', '#a5b4fc'],
        dust: ['#d4d4d8', '#e4e4e7'],
        spark: ['#fde68a', '#f9a8d4'],
        purr: ['#f5d0fe', '#fbcfe8', '#ddd6fe'],
      };
      const colors = palette[kind];
      const color = colors[Math.floor(Math.random() * colors.length)] ?? '#c4b5fd';

      this.particles.push({
        kind,
        x: origin.x + (Math.random() - 0.5) * 32,
        y: origin.y + (Math.random() - 0.5) * 16,
        vx: kind === 'dust' ? (Math.random() - 0.5) * 68 : Math.cos(angle) * speed,
        vy: kind === 'dust' ? -12 - Math.random() * 20 : Math.sin(angle) * speed,
        size: kind === 'dust' ? 3 + Math.random() * 2.5 : 7 + Math.random() * 5,
        alpha: 1,
        age: 0,
        maxAge: kind === 'zzz' ? 1.8 + Math.random() * 0.4 : 0.9 + Math.random() * 0.45,
        rotation: (Math.random() - 0.5) * 0.6,
        vRot: (Math.random() - 0.5) * 1.8,
        color,
      });
    }
  }

  update(dtSec: number): void {
    const dt = Math.min(dtSec, 0.05);
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rotation += p.vRot * dt;
      if (p.kind === 'starlight' || p.kind === 'spark') {
        p.vy += 24 * dt;
      } else if (p.kind === 'zzz' || p.kind === 'purr') {
        p.x += Math.sin(p.age * 4.5) * 14 * dt;
      }
      const progress = p.age / p.maxAge;
      p.alpha = progress < 0.15 ? progress / 0.15 : Math.max(0, 1 - (progress - 0.15) / 0.85);
    }

    for (let i = this.labels.length - 1; i >= 0; i--) {
      const l = this.labels[i];
      l.age += dt;
      if (l.age >= l.maxAge) {
        this.labels.splice(i, 1);
        continue;
      }
      l.y += l.vy * dt;
      l.vy *= Math.pow(0.35, dt);
    }
  }

  render(ctx: CanvasRenderingContext2D): void {
    if (this.particles.length === 0 && this.labels.length === 0) return;
    ctx.save();
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;

      switch (p.kind) {
        case 'starlight':
        case 'spark':
          this.drawFourPointStar(ctx, p.size);
          break;
        case 'heart':
          this.drawHeart(ctx, p.size * 0.75);
          break;
        case 'music':
          ctx.font = `600 ${Math.round(p.size * 1.5)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('♪', 0, 0);
          break;
        case 'zzz':
          ctx.font = `700 ${Math.round(p.size * 1.25)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('Z', 0, 0);
          break;
        case 'purr':
          ctx.font = `600 ${Math.round(p.size * 1.35)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('~', 0, 0);
          break;
        case 'dust':
          ctx.beginPath();
          ctx.arc(0, 0, p.size, 0, Math.PI * 2);
          ctx.fill();
          break;
      }
      ctx.restore();
    }

    // Crisp floating micro-feedback labels
    for (const l of this.labels) {
      const progress = l.age / l.maxAge;
      const alpha = progress < 0.15 ? progress / 0.15 : Math.max(0, 1 - (progress - 0.15) / 0.85);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(12, 10, 22, 0.78)';
      ctx.strokeText(l.text, l.x, l.y);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, l.x, l.y);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawFourPointStar(ctx: CanvasRenderingContext2D, r: number): void {
    const inner = r * 0.28;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rad = i % 2 === 0 ? r : inner;
      const a = (i * Math.PI) / 4;
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }

  private drawHeart(ctx: CanvasRenderingContext2D, s: number): void {
    ctx.beginPath();
    ctx.moveTo(0, s * 0.35);
    ctx.bezierCurveTo(-s, -s * 0.4, -s * 0.55, -s * 1.15, 0, -s * 0.45);
    ctx.bezierCurveTo(s * 0.55, -s * 1.15, s, -s * 0.4, 0, s * 0.35);
    ctx.closePath();
    ctx.fill();
  }
}

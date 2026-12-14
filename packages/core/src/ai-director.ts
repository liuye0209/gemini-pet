import type { EdgeSide, Vec2, ViewportSize } from './types.js';
import type { PetStatsView } from './stats-system.js';
import { SIDE_MARGIN } from './physics.js';

export type RoutineStep =
  | { kind: 'clip'; clipId: string; bubble?: { text: string; expression?: string } }
  | { kind: 'move_to'; target: Vec2; speed: number; style: 'trot' | 'zoom' }
  | { kind: 'pause'; durationSec: number; poseId?: string }
  | { kind: 'peek_edge'; edge: EdgeSide; durationSec: number }
  | { kind: 'doze'; durationSec: number };

export interface RoutinePlan {
  id: string;
  steps: RoutineStep[];
}

export interface DirectorContext {
  viewport: ViewportSize;
  petSize: { width: number; height: number };
  currentPos: Vec2;
  stats: PetStatsView;
  isLateNight: boolean;
  edgeSnapEnabled: boolean;
  freeMovement: boolean;
}

function randomPointInViewport(
  viewport: ViewportSize,
  petSize: { width: number; height: number },
  freeMovement: boolean,
): Vec2 {
  const minX = SIDE_MARGIN + 24;
  const maxX = Math.max(minX, viewport.width - petSize.width - SIDE_MARGIN - 24);
  const minY = SIDE_MARGIN + 36;
  const maxY = Math.max(minY, viewport.height - petSize.height - SIDE_MARGIN - 12);

  return {
    x: minX + Math.random() * (maxX - minX),
    y: freeMovement ? minY + Math.random() * (maxY - minY) : maxY,
  };
}

function pickRandomEdge(freeMovement: boolean): EdgeSide {
  const edges: EdgeSide[] = freeMovement ? ['left', 'right', 'top', 'bottom'] : ['bottom', 'left', 'right'];
  return edges[Math.floor(Math.random() * edges.length)] ?? 'bottom';
}

/**
 * Coherent multi-step AI Behavior Director (inspired by dsh-pet's idleDirector with maxMiss guard).
 * Plans natural cat story arcs instead of disjoint single-frame random switches.
 */
export class AiBehaviorDirector {
  private activeSteps: RoutineStep[] = [];
  private activeRoutineId: string | null = null;
  private cooldownSec = 7;
  private missCount = 0;

  get hasPlan(): boolean {
    return this.activeSteps.length > 0;
  }

  get currentRoutineId(): string | null {
    return this.activeRoutineId;
  }

  clear(): void {
    this.activeSteps = [];
    this.activeRoutineId = null;
    this.cooldownSec = 5 + Math.random() * 5;
  }

  enqueuePlan(plan: RoutinePlan): void {
    this.activeRoutineId = plan.id;
    this.activeSteps = [...plan.steps];
  }

  nextStep(): RoutineStep | null {
    const step = this.activeSteps.shift() ?? null;
    if (this.activeSteps.length === 0) {
      this.activeRoutineId = null;
    }
    return step;
  }

  /** Build specific playable mini-shows on demand (for right-click menu or autonomous AI). */
  buildRoutine(
    name: 'patrol' | 'zoomies' | 'stretch_yawn' | 'tail_chase' | 'hum_dance' | 'hide_and_seek' | 'cozy_nap',
    ctx: DirectorContext,
  ): RoutinePlan {
    switch (name) {
      case 'zoomies': {
        const minX = SIDE_MARGIN + 20;
        const maxX = Math.max(minX, ctx.viewport.width - ctx.petSize.width - SIDE_MARGIN - 20);
        const midX = (minX + maxX) * 0.5;
        const goRightFirst = ctx.currentPos.x <= midX;
        const minY = SIDE_MARGIN + 36;
        const maxY = Math.max(minY, ctx.viewport.height - ctx.petSize.height - SIDE_MARGIN - 12);
        const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
        const legY = (offset: number) => (ctx.freeMovement ? clampY(ctx.currentPos.y + offset) : maxY);
        const p1: Vec2 = {
          x: goRightFirst ? maxX : minX,
          y: legY((Math.random() - 0.5) * 90),
        };
        const p2: Vec2 = {
          x: goRightFirst ? minX : maxX,
          y: legY((Math.random() - 0.5) * 110),
        };
        const p3: Vec2 = {
          x: Math.max(minX, Math.min(maxX, midX + (goRightFirst ? 1 : -1) * (maxX - minX) * 0.24)),
          y: legY(0),
        };
        return {
          id: 'zoomies',
          steps: [
            { kind: 'clip', clipId: 'zoom_launch', bubble: { text: '冲鸭！蹦蹦跳跳，猫猫速度全开咯！', expression: 'happy' } },
            { kind: 'move_to', target: p1, speed: 350, style: 'zoom' },
            { kind: 'clip', clipId: 'brake_skid' },
            { kind: 'move_to', target: p2, speed: 380, style: 'zoom' },
            { kind: 'clip', clipId: 'brake_skid' },
            { kind: 'move_to', target: p3, speed: 310, style: 'zoom' },
            { kind: 'clip', clipId: 'brake_skid', bubble: { text: '呼…呼…刚才跑得是不是超快！', expression: 'happy' } },
            { kind: 'pause', durationSec: 1.2, poseId: 'idle_sit' },
          ],
        };
      }
      case 'stretch_yawn':
        return {
          id: 'stretch_yawn',
          steps: [
            { kind: 'clip', clipId: 'stretch_yawn', bubble: { text: '唔——伸个大懒腰…哈欠~', expression: 'sleepy' } },
            { kind: 'pause', durationSec: 1.5, poseId: 'idle_sit' },
          ],
        };
      case 'tail_chase':
        return {
          id: 'tail_chase',
          steps: [
            { kind: 'clip', clipId: 'tail_chase', bubble: { text: '哎呀呀，尾巴你别跑呀！转得我都晕乎乎啦！', expression: 'shocked' } },
            { kind: 'pause', durationSec: 1.2, poseId: 'idle_sit' },
          ],
        };
      case 'hum_dance':
        return {
          id: 'hum_dance',
          steps: [
            { kind: 'clip', clipId: 'hum_dance', bubble: { text: '啦啦啦，一起来跳舞转圈圈吧，喵呜！', expression: 'happy' } },
            { kind: 'pause', durationSec: 1.2, poseId: 'idle_sit' },
          ],
        };
      case 'hide_and_seek': {
        const edge = pickRandomEdge(ctx.freeMovement);
        return {
          id: 'hide_and_seek',
          steps: [
            { kind: 'peek_edge', edge, durationSec: 14 },
          ],
        };
      }
      case 'cozy_nap': {
        const spot = randomPointInViewport(ctx.viewport, ctx.petSize, ctx.freeMovement);
        return {
          id: 'cozy_nap',
          steps: [
            { kind: 'clip', clipId: 'stretch_yawn', bubble: { text: '有点困了…找个舒服的地方眯一会', expression: 'sleepy' } },
            { kind: 'move_to', target: spot, speed: 120, style: 'trot' },
            { kind: 'clip', clipId: 'settle_pin' },
            { kind: 'doze', durationSec: 25 },
          ],
        };
      }
      case 'patrol':
      default: {
        const target = randomPointInViewport(ctx.viewport, ctx.petSize, ctx.freeMovement);
        const followUp: RoutineStep =
          ctx.stats.mood >= 72
            ? { kind: 'clip', clipId: 'hum_dance' }
            : { kind: 'pause', durationSec: 2.5, poseId: 'idle_sit' };
        return {
          id: 'patrol',
          steps: [
            { kind: 'clip', clipId: 'stretch_yawn' },
            { kind: 'move_to', target, speed: 155, style: 'trot' },
            { kind: 'clip', clipId: 'brake_skid' },
            followUp,
          ],
        };
      }
    }
  }

  /** Autonomous weighted director tick (called only when pet is freely idle). */
  tickIdle(dtSec: number, ctx: DirectorContext): RoutinePlan | null {
    if (this.activeSteps.length > 0) return null;
    this.cooldownSec -= dtSec;
    if (this.cooldownSec > 0) return null;

    this.cooldownSec = 9 + Math.random() * 10;

    // Guaranteed liveliness via maxMiss cap (from dsh-pet idleDirector design)
    if (this.missCount < 2 && Math.random() < 0.22) {
      this.missCount += 1;
      return null;
    }
    this.missCount = 0;

    const weights: Array<{ name: Parameters<AiBehaviorDirector['buildRoutine']>[0]; w: number }> = [
      { name: 'patrol', w: 32 },
      { name: 'stretch_yawn', w: 18 },
      { name: 'hum_dance', w: ctx.stats.mood >= 70 ? 22 : 10 },
      { name: 'tail_chase', w: ctx.stats.energy >= 45 ? 14 : 4 },
      { name: 'zoomies', w: ctx.stats.mood >= 72 && ctx.stats.energy >= 55 && !ctx.isLateNight ? 12 : 2 },
      { name: 'hide_and_seek', w: ctx.edgeSnapEnabled ? 20 : 0 },
      { name: 'cozy_nap', w: ctx.stats.energy < 40 || ctx.isLateNight ? 36 : 10 },
    ];

    const total = weights.reduce((acc, item) => acc + item.w, 0);
    let roll = Math.random() * total;
    for (const item of weights) {
      roll -= item.w;
      if (roll <= 0) {
        const plan = this.buildRoutine(item.name, ctx);
        this.enqueuePlan(plan);
        return plan;
      }
    }
    const fallback = this.buildRoutine('patrol', ctx);
    this.enqueuePlan(fallback);
    return fallback;
  }
}

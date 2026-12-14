import type { PetPriorityLayer, PetState, PetStateChangeEvent } from './types.js';

const LAYER_RANK: Record<PetPriorityLayer, number> = {
  auto: 1,
  interact: 2,
  preempt: 3,
};

export const STATE_LAYER_MAP: Record<PetState, PetPriorityLayer> = {
  idle_sit: 'auto',
  roam: 'auto',
  follow: 'auto',
  doze: 'auto',
  hum_sway: 'auto',
  hum_dance: 'auto',
  stretch_yawn: 'auto',
  tail_chase: 'auto',
  zoomies: 'auto',
  peek_edge: 'auto',
  tap_head: 'interact',
  tap_body: 'interact',
  tap_tail: 'interact',
  rub_purr: 'interact',
  jump_excited: 'interact',
  cuddle_lean: 'interact',
  tsundere_puff: 'interact',
  runaway: 'interact',
  dizzy: 'interact',
  cursor_stalk: 'interact',
  cursor_pounce: 'interact',
  eat_snack: 'interact',
  laser_chase: 'interact',
  yarn_play: 'interact',
  drag: 'preempt',
  drop: 'preempt',
};

export const STATE_POSE_MAP: Record<PetState, string> = {
  idle_sit: 'idle_sit',
  roam: 'walk',
  follow: 'walk',
  doze: 'doze',
  hum_sway: 'pet_happy',
  hum_dance: 'pet_happy',
  stretch_yawn: 'stretch',
  tail_chase: 'jump_excited',
  zoomies: 'walk',
  peek_edge: 'peek_edge',
  tap_head: 'pet_happy',
  tap_body: 'pet_happy',
  tap_tail: 'angry',
  rub_purr: 'pet_happy',
  jump_excited: 'jump_excited',
  cuddle_lean: 'pet_happy',
  tsundere_puff: 'angry',
  runaway: 'walk',
  dizzy: 'dizzy',
  cursor_stalk: 'pounce',
  cursor_pounce: 'pounce',
  eat_snack: 'pounce',
  laser_chase: 'walk',
  yarn_play: 'walk',
  drag: 'drag',
  drop: 'idle_sit',
};

export type StateChangeListener = (event: PetStateChangeEvent) => void;

export interface TransitionOptions {
  force?: boolean;
  durationMs?: number;
  poseId?: string;
}

export class PetStateMachine {
  private currentState: PetState = 'idle_sit';
  private currentPoseId: string = STATE_POSE_MAP.idle_sit;
  private revertRemainingMs: number | null = null;
  private readonly listeners = new Set<StateChangeListener>();

  get state(): PetState {
    return this.currentState;
  }

  get layer(): PetPriorityLayer {
    return STATE_LAYER_MAP[this.currentState];
  }

  get poseId(): string {
    return this.currentPoseId;
  }

  onChange(listener: StateChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  canTransition(next: PetState, force = false): boolean {
    if (force) return true;
    return LAYER_RANK[STATE_LAYER_MAP[next]] >= LAYER_RANK[this.layer];
  }

  transition(next: PetState, opts: TransitionOptions = {}): boolean {
    if (!this.canTransition(next, opts.force)) {
      return false;
    }

    const from = this.currentState;
    const nextPose = opts.poseId ?? STATE_POSE_MAP[next];
    this.currentState = next;
    this.currentPoseId = nextPose;
    this.revertRemainingMs = opts.durationMs != null && opts.durationMs > 0 ? opts.durationMs : null;

    const event: PetStateChangeEvent = {
      from,
      to: next,
      layer: STATE_LAYER_MAP[next],
      poseId: nextPose,
    };
    for (const listener of this.listeners) {
      listener(event);
    }
    return true;
  }

  tick(dtMs: number): void {
    if (this.revertRemainingMs === null) return;
    this.revertRemainingMs -= dtMs;
    if (this.revertRemainingMs <= 0) {
      this.revertRemainingMs = null;
      this.transition('idle_sit', { force: true });
    }
  }
}

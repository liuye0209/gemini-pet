import type { HitArea, ParticleKind, PetState, PetStateChangeEvent } from '@gemini-pet/core';

export interface PetStatsSnapshot {
  mood: number;
  energy: number;
  affinity: number;
  affinityLevel: number;
}

export interface PluginMenuItem {
  id: string;
  label: string;
  section?: 'actions' | 'toys' | 'plugins';
  onClick: () => void;
}

export interface WindowBounds {
  appName: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PluginContext {
  events: {
    on(event: 'state:change', cb: (e: PetStateChangeEvent) => void): () => void;
    on(event: 'user:interact', cb: (e: { type: string; area?: HitArea }) => void): () => void;
    on(event: 'stats:change', cb: (stats: PetStatsSnapshot) => void): () => void;
    on(event: 'input:rhythm', cb: (e: { typingCpm: number; idleSeconds: number }) => void): () => void;
    on(event: 'circadian:slot', cb: (slot: 'morning' | 'afternoon' | 'evening' | 'late_night') => void): () => void;
    on(event: 'window:active', cb: (bounds: WindowBounds | null) => void): () => void;
  };
  pet: {
    triggerAction(actionId: string, opts?: { state?: PetState; durationMs?: number }): void;
    say(text: string, opts?: { expression?: string; durationMs?: number }): void;
    spawnParticles(kind: ParticleKind, count?: number): void;
    adjustStats?(delta: Partial<{ mood: number; energy: number; affinity: number }>): void;
  };
  ui: {
    registerMenuItem(item: PluginMenuItem): () => void;
  };
  storage: {
    get<T>(key: string, fallback: T): Promise<T>;
    set<T>(key: string, value: T): Promise<void>;
  };
}

export interface GeminiPetPlugin {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  onMount(ctx: PluginContext): void | Promise<void>;
  onUnmount?(): void | Promise<void>;
}

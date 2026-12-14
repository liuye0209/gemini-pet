export interface PetStats {
  /** 0..100, drifts gently toward comfortable baseline (~65). */
  mood: number;
  /** 0..100, spent slightly by active play/roam, recovers while dozing. */
  energy: number;
  /** 0..100, decays slowly over hours, restored by snacks (never punishing). */
  fullness: number;
  /** 0..500, monotonically increasing bond score mapped to Lv.1..Lv.5. */
  affinity: number;
  /** Timestamp (ms) of last persisted update for cozy offline decay catch-up. */
  updatedAt: number;
}

export interface PetStatsView extends PetStats {
  affinityLevel: number;
  nextLevelAt: number;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'gemini-pet:v1:stats';
const LEVEL_THRESHOLDS = [0, 60, 160, 300, 500] as const;

export function computeAffinityLevel(affinity: number): { level: number; nextLevelAt: number } {
  let level = 1;
  let nextLevelAt: number = LEVEL_THRESHOLDS[1];
  for (let i = 1; i < LEVEL_THRESHOLDS.length; i++) {
    if (affinity >= LEVEL_THRESHOLDS[i]) {
      level = i + 1;
      nextLevelAt = LEVEL_THRESHOLDS[Math.min(i + 1, LEVEL_THRESHOLDS.length - 1)];
    } else {
      nextLevelAt = LEVEL_THRESHOLDS[i];
      break;
    }
  }
  return { level, nextLevelAt };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function getDefaultStorage(): KeyValueStorage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted webviews
  }
  return null;
}

export class PetStatsSystem {
  private stats: PetStats;
  private readonly storage: KeyValueStorage | null;
  private readonly now: () => number;
  private persistAccumSec = 0;
  private readonly listeners = new Set<(view: PetStatsView) => void>();

  constructor(opts: { storage?: KeyValueStorage | null; now?: () => number } = {}) {
    this.storage = opts.storage === undefined ? getDefaultStorage() : opts.storage;
    this.now = opts.now ?? (() => Date.now());
    this.stats = this.load();
  }

  get view(): PetStatsView {
    const { level, nextLevelAt } = computeAffinityLevel(this.stats.affinity);
    return {
      ...this.stats,
      mood: Math.round(this.stats.mood),
      energy: Math.round(this.stats.energy),
      fullness: Math.round(this.stats.fullness),
      affinity: Math.round(this.stats.affinity),
      affinityLevel: level,
      nextLevelAt,
    };
  }

  onChange(cb: (view: PetStatsView) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  adjust(delta: Partial<Pick<PetStats, 'mood' | 'energy' | 'fullness' | 'affinity'>>): PetStatsView {
    if (delta.mood !== undefined) {
      this.stats.mood = clamp(this.stats.mood + delta.mood, 0, 100);
    }
    if (delta.energy !== undefined) {
      this.stats.energy = clamp(this.stats.energy + delta.energy, 0, 100);
    }
    if (delta.fullness !== undefined) {
      this.stats.fullness = clamp(this.stats.fullness + delta.fullness, 0, 100);
    }
    if (delta.affinity !== undefined && delta.affinity > 0) {
      // Affinity never drops (cozy cyber-cat guarantee)
      this.stats.affinity = clamp(this.stats.affinity + delta.affinity, 0, 500);
    }
    this.stats.updatedAt = this.now();
    this.save();
    this.emit();
    return this.view;
  }

  /** Natural gentle drift called every frame; saves every 15s to minimize disk writes. */
  tick(dtSec: number, context: { isDozing: boolean; isPlaying: boolean; isLateNight: boolean }): void {
    const dtMin = dtSec / 60;

    // 1. Mood drifts softly toward comfortable 65 baseline
    const targetMood = context.isLateNight ? 62 : 66;
    const moodDiff = targetMood - this.stats.mood;
    this.stats.mood = clamp(this.stats.mood + moodDiff * 0.015 * dtMin, 0, 100);

    // 2. Energy recovers while dozing, slowly drains during play or late-night awake time
    if (context.isDozing) {
      this.stats.energy = clamp(this.stats.energy + 6.5 * dtMin, 0, 100);
    } else if (context.isPlaying) {
      this.stats.energy = clamp(this.stats.energy - 3.2 * dtMin, 0, 100);
    } else {
      const drain = context.isLateNight ? 0.65 : 0.22;
      this.stats.energy = clamp(this.stats.energy - drain * dtMin, 0, 100);
    }

    // 3. Fullness decays very gently (~2.5/hr) and floors softly at 20 when unattended
    this.stats.fullness = clamp(this.stats.fullness - 0.045 * dtMin, 15, 100);

    // 4. Passive companionship affinity (+0.2/min)
    this.stats.affinity = clamp(this.stats.affinity + 0.2 * dtMin, 0, 500);

    this.persistAccumSec += dtSec;
    if (this.persistAccumSec >= 15) {
      this.persistAccumSec = 0;
      this.stats.updatedAt = this.now();
      this.save();
      this.emit();
    }
  }

  save(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify(this.stats));
    } catch {
      // Ignore quota errors
    }
  }

  private load(): PetStats {
    const defaults: PetStats = {
      mood: 80,
      energy: 86,
      fullness: 76,
      affinity: 20,
      updatedAt: this.now(),
    };
    if (!this.storage) return defaults;

    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<PetStats>;
      const loaded: PetStats = {
        mood: typeof parsed.mood === 'number' ? clamp(parsed.mood, 0, 100) : defaults.mood,
        energy: typeof parsed.energy === 'number' ? clamp(parsed.energy, 0, 100) : defaults.energy,
        fullness: typeof parsed.fullness === 'number' ? clamp(parsed.fullness, 0, 100) : defaults.fullness,
        affinity: typeof parsed.affinity === 'number' ? clamp(parsed.affinity, 0, 500) : defaults.affinity,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : this.now(),
      };

      // Gentle offline catch-up (capped at 12 hours, cozy floors so pet is never miserable)
      const elapsedHrs = Math.min(12, Math.max(0, (this.now() - loaded.updatedAt) / 3_600_000));
      if (elapsedHrs > 0.05) {
        loaded.energy = clamp(loaded.energy + elapsedHrs * 14, 0, 100);
        loaded.fullness = clamp(loaded.fullness - elapsedHrs * 2.4, 30, 100);
        loaded.mood = clamp(loaded.mood + (68 - loaded.mood) * Math.min(1, elapsedHrs * 0.15), 40, 100);
        loaded.updatedAt = this.now();
      }
      return loaded;
    } catch {
      return defaults;
    }
  }

  private emit(): void {
    const snapshot = this.view;
    for (const cb of this.listeners) cb(snapshot);
  }
}

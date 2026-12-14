export type CircadianSlot = 'morning' | 'afternoon' | 'evening' | 'late_night';

export interface InputActivitySample {
  /** Seconds since last keyboard or mouse input across OS (or local viewport fallback). */
  idleSeconds: number;
  /** True when recent keyboard activity occurred within the last ~3 seconds. */
  isTyping: boolean;
}

export interface CompanionReaction {
  kind: 'greeting' | 'late_night_nudge' | 'auto_doze' | 'welcome_back' | 'typing_cheer';
  text?: string;
  expression?: string;
}

export function getCircadianSlot(date: Date = new Date()): CircadianSlot {
  const hour = date.getHours() + date.getMinutes() / 60;
  if (hour >= 6.5 && hour < 9.5) return 'morning';
  if (hour >= 13.5 && hour < 15.75) return 'afternoon';
  if (hour >= 18 && hour < 23) return 'evening';
  if (hour >= 23 || hour < 6.5) return 'late_night';
  return 'afternoon';
}

export class CompanionSensing {
  private lastSlot: CircadianSlot | null = null;
  private wasDeepIdle = false;
  private typingStreakSec = 0;
  private lastCheerAtMs = 0;
  private lastLateNudgeAtMs = 0;
  private readonly afkThresholdSec: number;
  private readonly welcomeBackThresholdSec: number;

  constructor(opts: { afkThresholdSec?: number; welcomeBackThresholdSec?: number } = {}) {
    this.afkThresholdSec = opts.afkThresholdSec ?? 90;
    this.welcomeBackThresholdSec = opts.welcomeBackThresholdSec ?? 240;
  }

  evaluate(
    dtSec: number,
    nowDate: Date,
    sample: InputActivitySample,
    isDozing: boolean,
  ): CompanionReaction | null {
    const nowMs = nowDate.getTime();
    const slot = getCircadianSlot(nowDate);

    // 1. Circadian slot transition greeting / late-night cozy nudge
    if (this.lastSlot !== slot) {
      const prev = this.lastSlot;
      this.lastSlot = slot;
      if (prev !== null) {
        if (slot === 'morning') {
          return { kind: 'greeting', text: '早安呀…今天也慢慢来好不好 ✦', expression: 'happy' };
        }
        if (slot === 'late_night' && nowMs - this.lastLateNudgeAtMs > 45 * 60_000) {
          this.lastLateNudgeAtMs = nowMs;
          return {
            kind: 'late_night_nudge',
            text: '星星都要睡着啦，再写完这一段就去休息吧？',
            expression: 'sleepy',
          };
        }
      }
    }

    // 2. AFK / Idle -> gentle auto-doze (faster at late night)
    const effectiveAfk = slot === 'late_night' ? this.afkThresholdSec * 0.7 : this.afkThresholdSec;
    if (sample.idleSeconds >= this.welcomeBackThresholdSec) {
      this.wasDeepIdle = true;
    }
    if (!isDozing && sample.idleSeconds >= effectiveAfk) {
      return { kind: 'auto_doze' };
    }

    // 3. Returning after extended AFK -> warm welcome back
    if (this.wasDeepIdle && sample.idleSeconds < 3) {
      this.wasDeepIdle = false;
      return {
        kind: 'welcome_back',
        text: '你回来啦！刚才我可没有偷偷打瞌睡…大概',
        expression: 'happy',
      };
    }

    // 4. Sustained typing rhythm -> subtle unobtrusive cheer (cooldown 90s)
    if (sample.isTyping) {
      this.typingStreakSec += dtSec;
      if (this.typingStreakSec >= 10 && nowMs - this.lastCheerAtMs >= 90_000) {
        this.typingStreakSec = 0;
        this.lastCheerAtMs = nowMs;
        return { kind: 'typing_cheer' };
      }
    } else {
      this.typingStreakSec = Math.max(0, this.typingStreakSec - dtSec * 0.5);
    }

    return null;
  }
}

/**
 * Story run limits (A4 / §8.4).
 *
 * Rules, all pure functions so they are easy to test:
 * - 每日 2 次（settings.dailyLimit）
 * - 同日同骨架第 2 次收益减半，第 3 次只演出不结算
 * - 同角色同骨架 `cooldownDays` 内不再出现
 * - 跨天：dailyCount 归零；清档：runtime 重建后自然归零
 *
 * "每次推进一个时段" is a world-clock rule and stays in the page layer.
 */
import type { RuntimeState } from '../core/types.js';

export interface RunPlan {
  allowed: boolean;
  /** 1 / 0.5 / 0 — multiply every accepted effect. */
  multiplier: number;
  /** True when the story may play but must not settle numbers. */
  narrationOnly: boolean;
  reason: string;
}

export function runKey(dayKey: string, castId: string, skeletonId: string): string {
  return `${dayKey}|${castId}|${skeletonId}`;
}

export function cooldownKey(castId: string, skeletonId: string): string {
  return `${castId}::${skeletonId}`;
}

export function planRun(
  runtime: Pick<RuntimeState, 'dayKey' | 'dailyCount' | 'storyRuns' | 'cooldowns'>,
  castId: string,
  skeletonId: string,
  cooldownDays: number,
  dailyLimit: number,
  todayIndex: number,
): RunPlan {
  const lastDay = runtime.cooldowns?.[cooldownKey(castId, skeletonId)];
  if (cooldownDays > 0 && typeof lastDay === 'number' && lastDay + cooldownDays > todayIndex) {
    return {
      allowed: false,
      multiplier: 0,
      narrationOnly: false,
      reason: `冷却中：同一骨架还要 ${lastDay + cooldownDays - todayIndex} 天`,
    };
  }

  const repeats = runtime.storyRuns?.[runKey(runtime.dayKey, castId, skeletonId)] ?? 0;

  if (runtime.dailyCount >= dailyLimit) {
    // Over the daily budget: repeating a skeleton may still be watched, but it
    // settles nothing. A brand-new skeleton is refused outright.
    if (repeats > 0) {
      return { allowed: true, multiplier: 0, narrationOnly: true, reason: '今日次数已用完，本次只演出、不结算数值' };
    }
    return { allowed: false, multiplier: 0, narrationOnly: false, reason: `今日次数已用完（上限 ${dailyLimit} 次）` };
  }

  if (repeats >= 2) {
    return { allowed: true, multiplier: 0, narrationOnly: true, reason: '同一骨架今日第三次，只给叙事' };
  }
  if (repeats === 1) {
    return { allowed: true, multiplier: 0.5, narrationOnly: false, reason: '同一骨架今日第二次，收益减半' };
  }
  return { allowed: true, multiplier: 1, narrationOnly: false, reason: '' };
}

/** Pure state patch after a run actually starts. */
export function commitRun(
  runtime: Pick<RuntimeState, 'dayKey' | 'dailyCount' | 'storyRuns' | 'cooldowns'>,
  castId: string,
  skeletonId: string,
  todayIndex: number,
): Pick<RuntimeState, 'dailyCount' | 'storyRuns' | 'cooldowns'> {
  const key = runKey(runtime.dayKey, castId, skeletonId);
  return {
    dailyCount: runtime.dailyCount + 1,
    storyRuns: { ...(runtime.storyRuns ?? {}), [key]: ((runtime.storyRuns ?? {})[key] ?? 0) + 1 },
    cooldowns: { ...(runtime.cooldowns ?? {}), [cooldownKey(castId, skeletonId)]: todayIndex },
  };
}

/** Day index used by cooldowns (same anchor as `lastMeet`). */
export function todayIndex(now = Date.now()): number {
  return Math.floor(now / 86400000);
}

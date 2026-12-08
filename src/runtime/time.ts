/**
 * One-slot time advance (A4, §8.5 / §9 "推时段").
 *
 * The mod never writes date/time variables itself (§9 forbids that). It asks the
 * game's own clock to move to the next slot boundary, and no-ops when the clock
 * entry point is missing (older builds, test harness).
 */
import { Logger } from '../utils/logger.js';

const logger = new Logger('Time');

/** Slot boundaries in hours: dawn 4, morning 8, afternoon 12, evening 17, night 21. */
export const SLOT_STARTS = [4, 8, 12, 17, 21] as const;

/** Minutes from `hour:minute` to the next slot start (always ≥ 1). */
export function minutesToNextSlot(hour: number, minute = 0): number {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  const m = Math.max(0, Math.min(59, Math.floor(minute)));
  const now = h * 60 + m;
  for (const start of SLOT_STARTS) {
    const at = start * 60;
    if (at > now) return at - now;
  }
  return 24 * 60 - now + SLOT_STARTS[0] * 60; // wrap to tomorrow's dawn
}

export interface SlotAdvance {
  advanced: boolean;
  minutes: number;
  reason: string;
}

/** Advance the in-game clock by exactly one slot. Never throws. */
export function advanceOneSlot(): SlotAdvance {
  const w = (window as any) ?? {};
  const time = w.Time ?? w.setup?.Time;
  const passTime = w.passTime ?? w.setup?.passTime;
  if (!time || typeof time.hour !== 'number') {
    return { advanced: false, minutes: 0, reason: '取不到原版时钟（Time.hour）' };
  }
  if (typeof passTime !== 'function') {
    return { advanced: false, minutes: 0, reason: '原版没有可用的 passTime 入口' };
  }
  const minutes = minutesToNextSlot(Number(time.hour), Number(time.minute ?? 0));
  try {
    passTime(minutes, 'min');
    logger.info(`advanced one slot: +${minutes} min`);
    return { advanced: true, minutes, reason: `已推进 ${minutes} 分钟` };
  } catch (e) {
    logger.error('passTime failed, slot not advanced', e);
    return { advanced: false, minutes, reason: 'passTime 调用失败，时段未推进' };
  }
}

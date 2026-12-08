/** Read-only world snapshot (§7 输入: 世界快照). Chat must never write through here. */

import type { TimeSlot } from '../core/types.js';

export interface PlayerSummary {
  name: string;
  gender: string;
  hair: string;
  eyes: string;
  skin: string;
  /** Vanilla "naked"/"topless"/"bottomless" flags if present. */
  exposure: string;
}

export interface WorldSnapshot {
  passage: string;
  location: string;
  /** Vanilla day state string, e.g. "day"/"dusk"/"night". */
  dayState: string;
  hour: number;
  slot: TimeSlot;
  weather: string;
  season: string;
  outside: boolean;
  player: PlayerSummary;
  /** Named NPCs currently in the scene. */
  present: string[];
  combat: boolean;
  /** Day key used for cooldown / daily caps. */
  dayKey: string;
}

function safeRead<T>(fn: () => T, fallback: T): T {
  try {
    const v = fn();
    if (typeof v === 'function') return fallback;
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

export function getV(): Record<string, any> | null {
  try { return (window as any).SugarCube?.State?.variables ?? null; } catch { return null; }
}

function getTime(): any {
  try { return (window as any).Time ?? null; } catch { return null; }
}

function getWeather(): any {
  try { return (window as any).Weather ?? null; } catch { return null; }
}

export function dayKeyOf(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Map hours to the five slots used by encounter rules. */
export function slotOfHour(hour: number): TimeSlot {
  if (hour >= 5 && hour < 8) return 'dawn';
  if (hour >= 8 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

export function collectSnapshot(): WorldSnapshot {
  const V = getV();
  const T = getTime();
  const W = getWeather();
  const player = safeRead<any>(() => V?.player, {}) ?? {};
  const hour = safeRead<number>(() => T?.hour, 12);

  const present: string[] = [];
  const list = safeRead<any[]>(() => V?.NPCList, []);
  for (const npc of Array.isArray(list) ? list : []) {
    const name = safeRead<string>(() => npc?.fullDescription ?? npc?.name, '');
    if (name) present.push(name);
  }

  return {
    passage: safeRead<string>(() => (window as any).SugarCube?.State?.passage, 'unknown'),
    location: safeRead<string>(() => V?.location, 'unknown'),
    dayState: safeRead<string>(() => T?.dayState, ''),
    hour,
    slot: slotOfHour(hour),
    weather: safeRead<string>(() => W?.name ?? V?.weather, 'unknown'),
    season: safeRead<string>(() => T?.season, 'unknown'),
    outside: safeRead<boolean>(() => V?.outside, false),
    player: {
      name: safeRead<string>(() => player?.fullDescription ?? player?.name ?? 'You', 'You'),
      gender: safeRead<string>(() => player?.gender, 'unknown'),
      hair: safeRead<string>(() => player?.hairColour, 'unknown'),
      eyes: safeRead<string>(() => player?.eyeColour, 'unknown'),
      skin: safeRead<string>(() => player?.skincolour ?? player?.skinColour, 'unknown'),
      exposure: safeRead<string>(() => (V?.naked ? 'naked' : V?.topless ? 'topless' : ''), ''),
    },
    present,
    combat: safeRead<number>(() => V?.combat, 0) === 1,
    dayKey: dayKeyOf(),
  };
}

/** Compact one-paragraph description for the prompt. */
export function describeSnapshot(s: WorldSnapshot): string {
  return snapshotLines(s).join('；');
}

/**
 * Same facts as describeSnapshot but one item per line, for UIs that need a
 * compact vertical list instead of one long wrapped paragraph.
 */
export function snapshotLines(s: WorldSnapshot): string[] {
  const lines = [
    `时间：第${s.dayKey}天 ${String(s.hour).padStart(2, '0')}点（${s.dayState || s.slot}）`,
    `地点：${s.location}${s.outside ? '（户外）' : '（室内）'}`,
    `天气：${s.weather}`,
    `季节：${s.season}`,
    `玩家：${s.player.name} · ${s.player.gender} · 发色 ${s.player.hair} · 瞳色 ${s.player.eyes}`,
  ];
  if (s.player.exposure) lines.push(`玩家状态：${s.player.exposure}`);
  if (s.present.length) lines.push(`在场：${s.present.slice(0, 6).join('、')}`);
  return lines;
}

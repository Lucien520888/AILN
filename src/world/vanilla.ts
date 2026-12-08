/**
 * Vanilla access layer — love/lust reads, the threshold guardrail (§9 门槛护栏),
 * and the per-NPC progression markers used for state continuity (§5 状态承接).
 *
 * Everything here is read-only in phase 1. `applyLoveDelta` exists but is
 * gated behind `settings.allowStatWrite` (phase 2).
 */
import { Logger } from '../utils/logger.js';
import { TAKEOVER_ALLOWLIST } from '../core/constants.js';
import type { TakeoverBinding, VanillaProgress, VanillaNpcName } from '../core/types.js';

export type { VanillaNpcName };

const logger = new Logger('Vanilla');

/**
 * Love thresholds extracted from `assets/www/index.html` conditions
 * (`C.npc.<Name>.love gte|gt|is N`), sorted ascending. Used only as the upper
 * guard rail; the real unlock still happens through vanilla events.
 */
export const LOVE_THRESHOLDS: Record<VanillaNpcName, number[]> = {
  Robin: [10, 20, 25, 40, 49, 50, 60, 80],
  Whitney: [10, 12, 15, 16, 18, 20, 21, 25],
  Kylar: [30, 40, 49, 50, 60, 75, 90],
  Sydney: [5, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100, 125],
  Alex: [10, 20, 40, 50, 60, 80],
};

/** Lust thresholds, same source. Sydney only gates on 10 in the vanilla text. */
export const LUST_THRESHOLDS: Record<VanillaNpcName, number[]> = {
  Robin: [10, 19, 20, 40, 50, 60, 80],
  Whitney: [10, 20, 40, 50, 60, 80],
  Kylar: [15, 20, 25, 60, 100],
  Sydney: [10],
  Alex: [10, 20, 60],
};

/** Variables captured per NPC before each conversation (§5 状态承接). */
const PROGRESS_KEYS: Record<VanillaNpcName, string[]> = {
  Robin: ['robinromance', 'roidism', 'robinpaid', 'robindebtevent', 'robinmissing', 'robindebt', 'robinseparate', 'robinTrauma'],
  Whitney: ['whitneyromance', 'whitney_home_stage', 'bullytimer', 'bullytimeroutside', 'whitneyskirtcheck'],
  Kylar: ['kylarromance', 'kylarabduction', 'kylar_parents_trust', 'kyouko', 'kylarrope'],
  Sydney: ['sydneyromance', 'sydneyConfession', 'sydneyChastityKnown'],
  Alex: ['farm_stage', 'farm_phase', 'farm_work', 'farm_relationship'],
};

function getV(): Record<string, any> | null {
  try { return (window as any).SugarCube?.State?.variables ?? null; } catch { return null; }
}

function getC(): Record<string, any> | null {
  try { return (window as any).C ?? null; } catch { return null; }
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

/** Any live named NPC counts; the static allowlist is only a legacy fallback. */
export function isVanillaNpc(name: string): name is VanillaNpcName {
  if (!name || typeof name !== 'string') return false;
  if ((TAKEOVER_ALLOWLIST as readonly string[]).includes(name)) return true;
  try {
    const setup = (window as any)?.SugarCube?.setup ?? (window as any)?.setup;
    const list = setup?.NPCNameList;
    if (Array.isArray(list) && list.includes(name)) return true;
  } catch { /* no game state — fall through */ }
  return false;
}

/** Whether a name has extracted unlock thresholds; unknown NPCs get no guardrail. */
export function hasThresholdTable(name: string, kind: 'love' | 'lust'): boolean {
  const table = kind === 'love' ? LOVE_THRESHOLDS : LUST_THRESHOLDS;
  return Array.isArray((table as Record<string, number[]>)[name]);
}

export function getLove(name: string): number | null {
  const v = safeRead<number | null>(() => getC()?.npc?.[name]?.love ?? null, null);
  return typeof v === 'number' ? v : null;
}

export function getLust(name: string): number | null {
  const v = safeRead<number | null>(() => getC()?.npc?.[name]?.lust ?? null, null);
  return typeof v === 'number' ? v : null;
}

/** Next vanilla threshold strictly above `current`; null when already at the top. */
export function nextThreshold(name: VanillaNpcName, kind: 'love' | 'lust', current: number): number | null {
  const table = kind === 'love' ? LOVE_THRESHOLDS : LUST_THRESHOLDS;
  const list = table[name] ?? [];
  for (const t of list) if (t > current) return t;
  return null;
}

/**
 * How far a delta may push the value without jumping a vanilla unlock.
 * Stops one point below the next threshold (§9 门槛护栏).
 */
export function capByThreshold(name: VanillaNpcName, kind: 'love' | 'lust', current: number, delta: number): number {
  if (delta === 0) return 0;
  // NPCs without an extracted threshold table have no guardrail here;
  // the vanilla relationshipclamp() keeps values in range.
  if (!hasThresholdTable(name, kind)) return delta;
  const limit = nextThreshold(name, kind, current);
  if (delta > 0) {
    // At the top threshold there is no next unlock; growth stops there (NU-04).
    if (limit == null) return 0;
    const room = limit - 1 - current;
    return Math.max(0, Math.min(delta, room));
  }
  // Negative deltas never cross a *lower* threshold either — keep one point above it.
  const lower = [...(kind === 'love' ? LOVE_THRESHOLDS[name] : LUST_THRESHOLDS[name])]
    .filter((t) => t <= current)
    .sort((a, b) => b - a)[0];
  if (lower == null) return delta;
  const roomDown = current - (lower + 1);
  const v = Math.min(0, Math.max(delta, -Math.max(0, roomDown)));
  return v === 0 ? 0 : v;
}

/** Takeover binding → extra progress snapshot merged into memory.vanilla. */
export function readVanillaProgress(binding?: TakeoverBinding): VanillaProgress | null {
  const V = getV();
  if (!V || !binding || !isVanillaNpc(binding.vanillaName)) return null;

  const out: VanillaProgress = {};
  for (const key of PROGRESS_KEYS[binding.vanillaName] ?? []) {
    const v = safeRead<any>(() => V[key], undefined);
    if (v === undefined || typeof v === 'function') continue;
    if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') out[key] = v;
  }

  // Sydney's purity/corruption live on the NPC entry, indexed by NPCNameList.
  if (binding.vanillaName === 'Sydney') {
    const list = safeRead<string[]>(() => (window as any).SugarCube?.setup?.NPCNameList, []);
    const idx = Array.isArray(list) ? list.indexOf('Sydney') : -1;
    if (idx >= 0) {
      const npc = safeRead<any>(() => V.NPCName?.[idx], null);
      if (npc) {
        out.purity = typeof npc.purity === 'number' ? npc.purity : null;
        out.corruption = typeof npc.corruption === 'number' ? npc.corruption : null;
      }
    }
  }

  const love = getLove(binding.vanillaName);
  const lust = getLust(binding.vanillaName);
  if (love != null) out.love = love;
  if (lust != null) out.lust = lust;
  out.capturedAt = Date.now();
  return out;
}

/**
 * Phase-2 write path. Always returns a log string so the settlement card can
 * show why a value was clamped.
 */
export interface WriteResult {
  accepted: number;
  clamped: boolean;
  detail: string;
}

export function applyLoveDelta(name: VanillaNpcName, kind: 'love' | 'lust', delta: number, allowed: boolean): WriteResult {
  if (!allowed) {
    return { accepted: 0, clamped: false, detail: '数值写入未开放（一期）' };
  }
  const current = kind === 'love' ? getLove(name) : getLust(name);
  if (current == null) {
    logger.warn(`write skipped: ${name}.${kind} unavailable`);
    return { accepted: 0, clamped: false, detail: `${name} 数值不可读，跳过` };
  }
  const capped = capByThreshold(name, kind, current, delta);
  if (capped === 0) {
    return { accepted: 0, clamped: delta !== 0, detail: `已到原版阈值下方，${delta} 被裁为 0` };
  }
  try {
    const wikifier = (window as any)?.wikifier;
    if (typeof wikifier === 'function') wikifier('npcincr', name, kind, capped);
    else return { accepted: 0, clamped: false, detail: 'wikifier 不可用，跳过' };
  } catch (e) {
    logger.error(`write failed ${name}.${kind}`, e);
    return { accepted: 0, clamped: false, detail: '写入异常，跳过' };
  }
  return { accepted: capped, clamped: capped !== delta, detail: capped !== delta ? `被阈值护栏裁到 ${capped}` : '' };
}

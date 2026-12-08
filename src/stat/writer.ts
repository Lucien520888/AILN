/**
 * Stat writer (A3 / B3).
 *
 * Story effects → §9 adjudication → rows carrying **before / after / applied**.
 * With `allowStatWrite=false` the rows are a dry run: nothing is written, not
 * even a single stat. Player stat keys come from `data/original-vars.json` (A6);
 * a key that is not verified there is skipped with a reason instead of guessed.
 */
import { Logger } from '../utils/logger.js';
import { STAT_CAPS } from '../core/constants.js';
import { clamp, computeStage } from '../core/cast.js';
import { adjudicate } from '../ai/adjudicate.js';
import type { ProposedDelta, Verdict } from '../ai/adjudicate.js';
import { applyLoveDelta, getLove, getLust, isVanillaNpc } from '../world/vanilla.js';
import { ORIGINAL_VARS } from '../generated/original-vars.js';
import { isReadOnly } from '../core/namespace.js';
import type { AiliRoot, CastCard, Settings } from '../core/types.js';
import type { EffectKey, Effects } from '../validate/skeleton.js';

const logger = new Logger('StatWriter');

export interface StatRow {
  target: string;
  label: string;
  before: number | null;
  after: number | null;
  requested: number;
  accepted: number;
  action: Verdict['action'];
  /** True only when the value really went into the save. */
  applied: boolean;
  bottleneck: boolean;
  reason: string;
}

export interface StorySettlementData {
  rows: StatRow[];
  bottleneck: boolean;
  bottleneckText: string;
  /** True when at least one row was actually written. */
  wrote: boolean;
}

const TARGET_MAP: Record<EffectKey, string> = {
  bond: 'custom_favor',
  trust: 'custom_trust',
  friction: 'custom_friction',
  mental: 'player_mental',
  tiredness: 'player_mental',
  money: 'player_money',
  fame: 'player_fame',
  love: 'npc_love',
  lust: 'npc_lust',
};

const LABEL_MAP: Record<string, string> = {
  custom_favor: '好感',
  custom_trust: '信任',
  custom_friction: '摩擦',
  player_mental: '精神/疲惫',
  player_money: '金钱',
  player_fame: '名声（聚合）',
};

function labelFor(target: string, key: EffectKey | null, card: CastCard): string {
  if (target === 'npc_love' || target === 'npc_lust') {
    return `${card.takeover?.vanillaName ?? '原版'} ${target === 'npc_love' ? 'love' : 'lust'}`;
  }
  if (key === 'tiredness') return '疲惫';
  if (key === 'mental') return '精神';
  return LABEL_MAP[target] ?? target;
}

function readV(): Record<string, any> | null {
  try { return (window as any).SugarCube?.State?.variables ?? null; } catch { return null; }
}

function fameTotal(): number | null {
  const fn = (window as any)?.fameTotal;
  if (typeof fn === 'function') {
    try { return Number(fn()); } catch { return null; }
  }
  return null;
}

function verifiedVars(): Record<string, { key: string; type: string; verified: boolean }> {
  const out: Record<string, { key: string; type: string; verified: boolean }> = {};
  for (const v of ORIGINAL_VARS.vars) out[v.name] = v;
  return out;
}

/** Current value of a target, or null when it cannot be read safely. */
export function currentValue(target: string, card: CastCard): number | null {
  const V = readV();
  switch (target) {
    case 'custom_favor': return card.relation.favor;
    case 'custom_trust': return card.relation.trust;
    case 'custom_friction': return card.relation.friction;
    case 'player_money': return typeof V?.money === 'number' ? V.money : null;
    case 'player_mental': return typeof V?.stress === 'number' ? V.stress : null;
    case 'player_fame': return fameTotal();
    case 'npc_love': return card.takeover ? getLove(card.takeover.vanillaName) : null;
    case 'npc_lust': return card.takeover ? getLust(card.takeover.vanillaName) : null;
    default: return null;
  }
}

/** Build one proposed delta per effect, applying the repeat multiplier first. */
export function toDeltas(effects: Effects, multiplier: number): ProposedDelta[] {
  const deltas: ProposedDelta[] = [];
  for (const [key, raw] of Object.entries(effects ?? {})) {
    if (!Number.isFinite(Number(raw))) continue;
    const amount = Math.trunc(Number(raw) * multiplier);
    if (amount === 0) continue;
    const target = TARGET_MAP[key as EffectKey];
    if (!target) continue;
    deltas.push({ target, amount, reason: `剧情选项效果（${key}）` });
  }
  return deltas;
}

function afterFor(target: string, before: number | null, accepted: number): number | null {
  if (before == null) return null;
  const min = target === 'custom_favor' ? -100 : 0;
  const max = target === 'custom_favor' || target === 'custom_trust' || target === 'custom_friction' ? 100 : null;
  return clamp(before + accepted, min, max ?? Number.MAX_SAFE_INTEGER);
}

export interface PlanOptions {
  /** 1 / 0.5 / 0 — from the limits module. */
  multiplier: number;
  /** When true, force dry run even if settings allow writes. */
  forceDryRun?: boolean;
}

/**
 * Plan the settlement. Pure with respect to the save: reads only.
 * `settings.allowStatWrite=false` guarantees `applied=false` on every row.
 */
export function planStoryEffects(
  card: CastCard,
  root: AiliRoot,
  settings: Settings,
  effects: Effects,
  options: PlanOptions,
): StorySettlementData {
  const deltas = toDeltas(effects, options.multiplier);
  const verdicts = adjudicate(deltas, { cast: card, root, settings });
  const allowWrite = settings.allowStatWrite && !options.forceDryRun && !isReadOnly();

  const rows: StatRow[] = verdicts.map((v) => {
    const key = (Object.keys(TARGET_MAP) as EffectKey[]).find((k) => TARGET_MAP[k] === v.target) ?? null;
    const before = currentValue(v.target, card);
    const after = v.action === 'drop' ? before : afterFor(v.target, before, v.accepted);
    return {
      target: v.target,
      label: labelFor(v.target, key, card),
      before,
      after,
      requested: v.requested,
      accepted: v.accepted,
      action: v.action,
      applied: allowWrite && v.action !== 'drop' && v.accepted !== 0,
      bottleneck: !!v.bottleneck,
      reason: v.reason,
    };
  });

  const bottleneckRows = rows.filter((r) => r.bottleneck);
  return {
    rows,
    bottleneck: bottleneckRows.length > 0,
    bottleneckText: bottleneckRows.map((r) => r.reason).join('；'),
    wrote: false,
  };
}

export interface WriteContext {
  card: CastCard;
  root: AiliRoot;
  settings: Settings;
}

/**
 * Commit rows that were planned with `allowStatWrite=true` (B3).
 * A failing field is skipped; the rest still apply (§9 fail-soft rule).
 */
export function writeStoryRows(rows: StatRow[], ctx: WriteContext): { applied: string[]; skipped: string[] } {
  const applied: string[] = [];
  const skipped: string[] = [];
  // Read-only safe mode is a hard rail: schema mismatch means no save mutation at all.
  if (isReadOnly()) {
    logger.warn('read-only safe mode — story settlement refused');
    return { applied, skipped: rows.map((r) => `${r.target}(只读模式)`) };
  }
  if (!ctx.settings.allowStatWrite) {
    logger.info('stat writes disabled — story settlement stays dry');
    return { applied, skipped: rows.map((r) => r.target) };
  }

  const vars = verifiedVars();
  const V = readV();
  const dayKey = ctx.root.runtime.dayKey;

  for (const row of rows) {
    // Planning may have marked it applied; only a real write may keep that true.
    row.applied = false;
    if (row.action === 'drop' || row.accepted === 0) { skipped.push(row.target); continue; }
    let wrote = 0;
    try {
      switch (row.target) {
        case 'custom_favor':
        case 'custom_trust':
        case 'custom_friction': {
          const key = row.target.replace('custom_', '') as 'favor' | 'trust' | 'friction';
          const min = key === 'favor' ? -100 : 0;
          ctx.card.relation[key] = clamp(ctx.card.relation[key] + row.accepted, min, 100);
          wrote = row.accepted;
          break;
        }
        case 'npc_love':
        case 'npc_lust': {
          const name = ctx.card.takeover?.vanillaName;
          if (!name || !isVanillaNpc(name)) break;
          const binding = ctx.card.takeover;
          const kind = row.target === 'npc_love' ? 'love' : 'lust';
          const allowed = kind === 'love' ? binding?.bindLove !== false : binding?.bindLust !== false;
          const r = applyLoveDelta(name, kind, row.accepted, allowed);
          wrote = r.accepted;
          break;
        }
        case 'player_money':
        case 'player_mental': {
          if (!V) break;
          if (row.target === 'player_money') {
            if (!vars.money?.verified) { skipped.push(`${row.target}(未验证变量)`); continue; }
            if (typeof V.money !== 'number') break;
            V.money = Math.max(0, V.money + row.accepted);
            wrote = row.accepted;
          } else {
            // 精神/疲惫 share one cap; both land on $stress in this build.
            const meta = row.label === '疲惫' ? vars.tiredness : vars.stress;
            if (!meta?.verified) { skipped.push(`${row.target}(未验证变量)`); continue; }
            const key = meta.key.replace(/^\$/, '');
            if (typeof V[key] !== 'number') break;
            V[key] = clamp(V[key] + row.accepted, 0, 1000);
            wrote = row.accepted;
          }
          break;
        }
        case 'player_fame': {
          // Aggregated fame is derived (`fameTotal()`); no single field to bump.
          skipped.push('player_fame(聚合值暂不支持写入)');
          continue;
        }
        default:
          logger.warn(`refused non-whitelisted write target: ${row.target}`);
          skipped.push(`${row.target}(非白名单)`);
          continue;
      }

      if (wrote !== 0) {
        applied.push(row.target);
        row.applied = true;
        const statKey = `${dayKey}|${ctx.card.id}|${row.target}`;
        const used = ctx.root.runtime.dailyStats[statKey] ?? 0;
        ctx.root.runtime.dailyStats[statKey] = used + Math.abs(wrote);
      } else {
        skipped.push(row.target);
      }
    } catch (e) {
      logger.error(`write failed for ${row.target}, skipped`, e);
      skipped.push(row.target);
      row.applied = false;
    }
  }

  ctx.card.relation.stage = computeStage(ctx.card.relation);
  return { applied, skipped };
}

/** True when a target is known enough to write (used by UI hints). */
export function isWritable(target: string): boolean {
  const vars = verifiedVars();
  switch (target) {
    case 'custom_favor':
    case 'custom_trust':
    case 'custom_friction':
    case 'npc_love':
    case 'npc_lust':
      return true;
    case 'player_money': return !!vars.money?.verified;
    case 'player_mental': return !!(vars.stress?.verified || vars.tiredness?.verified);
    default: return false;
  }
}

export function capsOf(target: string) { return STAT_CAPS[target]; }

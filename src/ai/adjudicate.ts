/**
 * Numeric adjudication (§9 数值裁决表).
 *
 * The model only proposes "intent". This module decides how much of it survives:
 * per-turn cap → daily cap → reason requirement → threshold guard.
 * In phase 1 `settings.allowStatWrite` is false, so every proposal is recorded
 * and *shown* on the settlement card but nothing is written (§18).
 */
import { Logger } from '../utils/logger.js';
import { STAT_CAPS, FORBIDDEN_TARGETS } from '../core/constants.js';
import { clamp, computeStage } from '../core/cast.js';
import type { AiliRoot, CastCard, Settings, DryRunRecord } from '../core/types.js';
import { isVanillaNpc, applyLoveDelta, getLove, getLust, nextThreshold, hasThresholdTable } from '../world/vanilla.js';
import { isReadOnly } from '../core/namespace.js';

const logger = new Logger('Adjudicate');

export interface ProposedDelta {
  target: string;
  amount: number;
  reason: string;
}

export type VerdictAction = 'apply' | 'clamp' | 'drop';

export interface Verdict {
  target: string;
  requested: number;
  accepted: number;
  action: VerdictAction;
  reason: string;
  /** True when the guardrail window is already closed (§9.1 关系已到瓶颈). */
  bottleneck?: boolean;
}

export interface AdjudicationContext {
  cast: CastCard;
  root: AiliRoot;
  settings: Settings;
}

export function adjudicate(deltas: ProposedDelta[], ctx: AdjudicationContext): Verdict[] {
  const dayKey = ctx.root.runtime.dayKey;
  const verdicts: Verdict[] = [];

  for (const d of deltas ?? []) {
    const target = String(d.target ?? '');
    const requested = Number(d.amount);

    if (!Number.isFinite(requested) || requested === 0) {
      verdicts.push({ target, requested, accepted: 0, action: 'drop', reason: '数值无效' });
      continue;
    }
    if ((FORBIDDEN_TARGETS as readonly string[]).includes(target)) {
      verdicts.push({ target, requested, accepted: 0, action: 'drop', reason: '禁止写入项' });
      continue;
    }
    const cap = STAT_CAPS[target];
    if (!cap) {
      verdicts.push({ target, requested, accepted: 0, action: 'drop', reason: '不在白名单' });
      continue;
    }
    if (cap.needsReason && !String(d.reason ?? '').trim()) {
      verdicts.push({ target, requested, accepted: 0, action: 'drop', reason: '缺少剧情内理由' });
      continue;
    }

    const sign = requested > 0 ? 1 : -1;
    let accepted = sign * Math.min(Math.abs(requested), cap.perTurn);
    let note = '';

    // Daily cap accounting lives in `runtime.dailyStats`.
    const statKey = `${dayKey}|${ctx.cast.id}|${target}`;
    const used = Math.abs(ctx.root.runtime.dailyStats[statKey] ?? 0);
    const remaining = Math.max(0, cap.perDay - used);
    if (Math.abs(accepted) > remaining) {
      accepted = sign * remaining;
      note = note || `日上限剩 ${remaining}`;
    }

    // Custom favor is our own number; at 100 the only way forward is a story beat.
    if (target === 'custom_favor' && requested > 0 && ctx.cast.relation.favor >= 100) {
      verdicts.push({
        target, requested, accepted: 0, action: 'drop', bottleneck: true,
        reason: '关系已到瓶颈：自定义好感已满 100，需要剧情或阶段事件推进',
      });
      continue;
    }

    // Vanilla love/lust: 实际增量 = min(方案上限, 下一阈值 - 当前值 - 1) (§9.1)
    if (target === 'npc_love' || target === 'npc_lust') {
      const name = ctx.cast.takeover?.vanillaName;
      const kind = target === 'npc_love' ? 'love' : 'lust';
      if (!name || !isVanillaNpc(name)) {
        verdicts.push({ target, requested, accepted: 0, action: 'drop', reason: '该角色没有原版映射' });
        continue;
      }
      const current = (kind === 'love' ? getLove(name) : getLust(name)) ?? 0;
      // NPCs with no extracted threshold table fall back to the vanilla clamp —
      // they must not be mistaken for "topped out" (limit == null).
      if (!hasThresholdTable(name, kind)) {
        verdicts.push({ target, requested, accepted, action: accepted === requested ? 'apply' : 'clamp', reason: note || '由原版关系上限护栏约束', bottleneck: false });
        continue;
      }
      const limit = nextThreshold(name, kind, current);
      // No next threshold means we are at the character's top value (e.g. Whitney
      // love 25). Growth there is closed, not unlimited — that was the NU-04 bug.
      const window = limit == null ? 0 : limit - 1 - current;

      if (window <= 0) {
        // Not a silent zero: the settlement card must say why (§9.1).
        verdicts.push({
          target, requested, accepted: 0, action: 'drop',
          reason: limit == null
            ? `关系已到上限：${name} ${kind} 已在最高阈值 ${current}，不再增长`
            : `关系已到瓶颈：${name} ${kind} 卡在 ${current}，下一阈值 ${limit}，需要触发原版事件推进`,
          bottleneck: true,
        });
        continue;
      }
      if (Math.abs(accepted) > window) {
        accepted = sign * window;
        note = note ? `${note}；阈值窗口只剩 ${window}` : `阈值窗口只剩 ${window}`;
      }
    }

    const action: VerdictAction = accepted === 0 ? 'drop' : accepted === requested ? 'apply' : 'clamp';
    verdicts.push({ target, requested, accepted, action, reason: [d.reason, note].filter(Boolean).join('；') });
  }

  return verdicts;
}

/** Record what *would* have changed — the settlement card reads this (§9.2). */
export function buildDryRun(castId: string, verdicts: Verdict[]): DryRunRecord {
  return {
    at: Date.now(),
    castId,
    rows: verdicts.map((v) => ({
      target: v.target, requested: v.requested, accepted: v.accepted, action: v.action, reason: v.reason,
    })),
    bottleneck: verdicts.some((v) => !!v.bottleneck) || anyClosedWindow(verdicts),
  };
}

/** A clamp that yields 0 because the window is closed also counts as a bottleneck. */
function anyClosedWindow(verdicts: Verdict[]): boolean {
  return verdicts.some((v) => v.action === 'drop' && /瓶颈|窗口/.test(v.reason));
}

/**
 * Commit verdicts. No-op in phase 1; kept here so phase 2 only flips the flag.
 * Failures (missing field / wrong type) skip that field and keep the rest (§9).
 */
export function applyVerdicts(verdicts: Verdict[], ctx: AdjudicationContext): { applied: number; skipped: string[] } {
  if (isReadOnly()) {
    logger.warn('read-only safe mode — stat write refused');
    return { applied: 0, skipped: verdicts.map((v) => `${v.target}(只读模式)`) };
  }
  if (!ctx.settings.allowStatWrite) {
    logger.info('stat writes disabled (phase 1) — verdicts recorded only');
    return { applied: 0, skipped: verdicts.map((v) => v.target) };
  }

  const skipped: string[] = [];
  let applied = 0;
  const dayKey = ctx.root.runtime.dayKey;

  for (const v of verdicts) {
    if (v.action === 'drop' || v.accepted === 0) { skipped.push(v.target); continue; }
    let wrote = v.accepted;
    try {
      switch (v.target) {
        case 'custom_favor':
        case 'custom_trust':
        case 'custom_friction': {
          const key = v.target.replace('custom_', '') as 'favor' | 'trust' | 'friction';
          const min = key === 'favor' ? -100 : 0;
          const max = 100;
          ctx.cast.relation[key] = clamp(ctx.cast.relation[key] + v.accepted, min, max);
          applied++;
          break;
        }
        case 'player_mental':
        case 'player_money':
        case 'player_fame':
        case 'npc_love':
        case 'npc_lust': {
          // Vanilla numbers: only love/lust have an entry point in this build.
          const name = ctx.cast.takeover?.vanillaName;
          if ((v.target === 'npc_love' || v.target === 'npc_lust') && name && isVanillaNpc(name)) {
            const binding = ctx.cast.takeover;
            const kind = v.target === 'npc_love' ? 'love' : 'lust';
            const allowed = kind === 'love' ? binding?.bindLove !== false : binding?.bindLust !== false;
            const r = applyLoveDelta(name, kind, v.accepted, allowed);
            if (r.accepted === 0) { skipped.push(v.target); wrote = 0; } else { applied++; wrote = r.accepted; }
          } else {
            // Stat changes go through the vanilla statChange helper in phase 2.
            skipped.push(v.target);
            wrote = 0;
          }
          break;
        }
        default:
          skipped.push(v.target);
          wrote = 0;
      }

      if (wrote !== 0) {
        const statKey = `${dayKey}|${ctx.cast.id}|${v.target}`;
        const used = ctx.root.runtime.dailyStats[statKey] ?? 0;
        ctx.root.runtime.dailyStats[statKey] = used + Math.abs(wrote);
      }
    } catch (e) {
      logger.error(`write failed for ${v.target}, skipped`, e);
      skipped.push(v.target);
    }
  }

  ctx.cast.relation.stage = computeStage(ctx.cast.relation);
  return { applied, skipped };
}

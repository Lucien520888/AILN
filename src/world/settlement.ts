/**
 * Settlement card data (§8.6 / §9.2 / §10).
 *
 * Builds the *display* model only — writing stays in `applyVerdicts`.
 * Two rules from v0.2 are enforced here:
 * - a closed guardrail window must say "关系已到瓶颈", never a silent zero
 * - custom characters never show a pregnancy prompt, only "暂不参与受孕"
 */
import { STAGE_LABEL } from '../core/cast.js';
import { STAT_CAPS } from '../core/constants.js';
import type { CastCard, RelationStage, Settings } from '../core/types.js';
import type { Verdict } from '../ai/adjudicate.js';
import type { StatRow } from '../stat/writer.js';
import type { PregnancyOutcome } from './pregnancy.js';
import { detectPregnancyIntent } from './pregnancy.js';

export interface SettlementRow {
  target: string;
  label: string;
  requested: number;
  accepted: number;
  action: Verdict['action'];
  reason: string;
  /** Pre-write value, when the row came from the story writer (A3). */
  before?: number | null;
  /** Post-write value (dry-run: "would be"). */
  after?: number | null;
  /** True only when the change really hit the save. */
  applied?: boolean;
}

export interface Settlement {
  rows: SettlementRow[];
  /** True when at least one row hit a closed window. */
  bottleneck: boolean;
  bottleneckText: string;
  /** `null` = do not show a pregnancy line at all. */
  pregnancy: string | null;
  /** Present only after the player confirmed and the vanilla entry point ran. */
  pregnancyOutcome?: PregnancyOutcome | null;
  /** True when `allowStatWrite` is off: the rows are a dry run (§9.2). */
  dryRun: boolean;
  stage: RelationStage;
  stageLabel: string;
  /** Human-readable summary lines: "本段本应变化：精神 +2 / 惠特尼 love +1" */
  summary: string;
  /** True after the player confirmed and the writer ran (post-write card). */
  finalized?: boolean;
}

const TARGET_LABEL: Record<string, string> = {
  custom_favor: '好感',
  custom_trust: '信任',
  custom_friction: '摩擦',
  player_mental: '精神/疲惫',
  player_money: '金钱',
  player_fame: '名声',
  npc_love: 'love',
  npc_lust: 'lust',
};

function labelFor(target: string, card: CastCard): string {
  if (target === 'npc_love' || target === 'npc_lust') {
    const name = card.takeover?.vanillaName ?? '原版';
    return `${name} ${TARGET_LABEL[target]}`;
  }
  return TARGET_LABEL[target] ?? target;
}

function signed(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

/**
 * §10: pregnancy line policy.
 * - the line is only a *risk* signal; conception is decided by the vanilla
 *   entry points, never by this mod or the model
 * - custom characters now have a vanilla NPC mapping, so they use the same line
 * - no risk line when the feature is off or the scene says protection/outside
 */
export function pregnancyNote(_card: CastCard, settings: Settings, risk = false): string | null {
  if (!settings.pregnancyWarning) return null;
  if (!risk) return null;
  if (!settings.allowStatWrite) {
    return '存在受孕可能（干跑：本次不会写入原版受孕记录；打开“允许写入数值”后由原版判定）';
  }
  return '存在受孕可能（由原版受精入口判定，不剧透；确认后按原版规则记录）';
}

export function buildSettlement(verdicts: Verdict[], card: CastCard, settings: Settings, risk = false): Settlement {  const rows: SettlementRow[] = verdicts.map((v) => ({
    target: v.target,
    label: labelFor(v.target, card),
    requested: v.requested,
    accepted: v.accepted,
    action: v.action,
    reason: v.reason,
  }));

  const bottleneckVerdicts = verdicts.filter((v) => v.bottleneck);
  const bottleneck = bottleneckVerdicts.length > 0;
  const bottleneckText = bottleneck
    ? bottleneckVerdicts.map((v) => v.reason).join('；')
    : '';

  const applied = rows.filter((r) => r.action !== 'drop' && r.accepted !== 0);
  const summary = applied.length
    ? `本段本应变化：${applied.map((r) => `${r.label} ${signed(r.accepted)}`).join(' / ')}`
    : '本段没有产生数值变化';

  return {
    rows,
    bottleneck,
    bottleneckText,
    pregnancy: pregnancyNote(card, settings, risk),
    dryRun: !settings.allowStatWrite,
    stage: card.relation.stage,
    stageLabel: STAGE_LABEL[card.relation.stage],
    summary,
  };
}

/** Build a settlement from story-writer rows (A3: before/after/applied). */
export function settlementFromStatRows(rows: StatRow[], card: CastCard, settings: Settings, risk = false): Settlement {
  const mapped: SettlementRow[] = rows.map((r) => ({
    target: r.target,
    label: r.label,
    requested: r.requested,
    accepted: r.accepted,
    action: r.action,
    reason: r.reason,
    before: r.before,
    after: r.after,
    applied: r.applied,
  }));

  const changed = rows.filter((r) => r.action !== 'drop' && r.accepted !== 0);
  const headline = settings.allowStatWrite ? '本段已写入：' : '本段本应变化：';
  const summary = changed.length
    ? `${headline}${changed.map((r) => `${r.label} ${signed(r.accepted)}`).join(' / ')}`
    : '本段没有产生数值变化';

  const bottleneckRows = rows.filter((r) => r.bottleneck);
  return {
    rows: mapped,
    bottleneck: bottleneckRows.length > 0,
    bottleneckText: bottleneckRows.map((r) => r.reason).join('；'),
    pregnancy: pregnancyNote(card, settings, risk),
    dryRun: !settings.allowStatWrite,
    stage: card.relation.stage,
    stageLabel: STAGE_LABEL[card.relation.stage],
    summary,
  };
}

/** Cap table as display text, used by the settings page. */export function describeCaps(): Array<{ target: string; text: string }> {
  return Object.entries(STAT_CAPS).map(([target, cap]) => ({
    target,
    text: `单次 ±${cap.perTurn} / 每日 ±${cap.perDay}${cap.needsReason ? ' / 需理由' : ''}`,
  }));
}

/**
 * Cheap pregnancy-risk signal (§10): only used to decide whether the
 * settlement card carries a risk line. Conception itself is never decided here;
 * `applyPregnancyIntent` hands the intent to the vanilla entry points.
 */
export function detectPregnancyRisk(text: string): boolean {
  return detectPregnancyIntent(text).detected;
}

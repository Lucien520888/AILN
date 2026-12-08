/**
 * Pregnancy bridge — custom cast ↔ vanilla pregnancy system (§10 / phase 3).
 *
 * The AI only produces narrative intent (a risky line). It never decides that
 * someone is pregnant. This module:
 *  1. turns a custom/takeover card into a real pulsable NPC entry in the vanilla
 *     NPC arrays (the phase-3 "mapping layer" from the tech report);
 *  2. gives that entry the vanilla pregnancy fields the daily cycle expects;
 *  3. registers it in `setup.pregnancy.canBePregnant` / `canImpregnatePlayer`
 *     so the unfinished-content gates do not reject a custom name;
 *  4. calls the vanilla entry points (`sceneInseminate` / `npcPregnancyRoll`)
 *     and reports what the original game decided.
 *
 * The mod never writes `V.pregnancies` directly: every record is created by the
 * vanilla functions, and every result (including "no conception") comes back
 * from them.
 */
import type { CastCard, Settings } from '../core/types.js';
import { Logger } from '../utils/logger.js';
import { injectCard, indexOfCard, vanillaNameOf } from './vanilla-inject.js';

const logger = new Logger('Pregnancy');

export type PregnancyOrifice = 'vagina' | 'anus';
export type PregnancyCarrier = 'player' | 'npc';

export interface PregnancyIntent {
  /** A risky line exists in the scene transcript. */
  detected: boolean;
  /** The scene explicitly says protection / outside / washing, so no risk. */
  protected: boolean;
  orifice: PregnancyOrifice;
  /** Short diagnostic phrase, never shown verbatim to the player. */
  reason: string;
}

export interface PregnancyOutcome {
  status:
    | 'disabled'
    | 'no-risk'
    | 'protected'
    | 'dry-run'
    | 'ineligible'
    | 'stored'
    | 'conceived'
    | 'not-conceived'
    | 'error';
  carrier?: PregnancyCarrier;
  pregnancyId?: number | null;
  /** Player-facing line for the settlement card. */
  message: string;
  intent: PregnancyIntent;
}

/** Risk phrases that imply semen reached a fertile orifice. */
const RISK_HINTS = [
  '内射', '射在里面', '射在里', '射进', '中出', '灌满',
  '留在里面', '留在体内', '没戴', '不戴套', '没有戴', '无套',
  '没有防护', '无防护', '受精', '受孕', '怀孕', '体内',
];

/** Explicit protection / outside / cleanup phrases. */
const PROTECT_HINTS = [
  '戴套', '戴着套', '避孕套', '安全套', '避孕药', '吃了药',
  '体外', '射在外面', '射在体外', '拔出来', '没射在里面',
  '没有射在里面', '清洗', '洗掉', '洗过',
];

/** Protection that is explicitly broken/absent must not suppress the risk. */
const BROKEN_PROTECTION = [
  '套破了', '避孕套破了', '安全套破了', '没戴', '没有戴', '不戴',
  '没套', '无套', '没有防护', '无防护',
];

/** Denials such as "不会怀孕/没怀孕" must not create a risk line. */
const NEGATED_PREGNANCY = [
  '不会怀孕', '不会受孕', '没怀孕', '没有怀孕', '不可能怀孕',
  '没受孕', '没有受孕', '不可能受孕',
];

/** Text that points at the NPC as the carrier ("I came inside her"). */
const NPC_CARRIER_HINTS = [
  '射进她', '射在她', '射进他', '射在他', '内射她', '内射他',
  '中出她', '中出他', '灌满她', '灌满他', '留在她体内',
  '留在她里面', '留在她身体里', '留在他的体内', '留在他的里面',
];

/** Text that points at the player as the carrier ("she came inside me"). */
const PLAYER_CARRIER_HINTS = [
  '射进我', '射在我', '内射我', '中出我', '灌满我',
  '留在我体内', '留在我里面', '我体内', '我里面',
];

function game(): any {
  try { return window as any; } catch { return null; }
}

function getV(): Record<string, any> | null {
  try { return game()?.SugarCube?.State?.variables ?? null; } catch { return null; }
}

function getSetup(): Record<string, any> | null {
  try { return game()?.SugarCube?.setup ?? game()?.setup ?? null; } catch { return null; }
}

function includesAny(text: string, needles: string[]): boolean {
  return needles.some((n) => text.includes(n));
}

/**
 * Pure: read the narrative for a conception-risk signal.
 * No game state is touched, so it is safe to call in dry-run and tests.
 */
export function detectPregnancyIntent(text: string): PregnancyIntent {
  const t = String(text ?? '').toLowerCase();
  const orifice: PregnancyOrifice = /肛门|后穴|后庭|肛|屁股|anal/.test(t) ? 'anus' : 'vagina';

  if (!t.trim()) return { detected: false, protected: false, orifice, reason: 'empty-text' };
  if (includesAny(t, NEGATED_PREGNANCY)) {
    return { detected: false, protected: false, orifice, reason: 'negated' };
  }

  const broken = includesAny(t, BROKEN_PROTECTION);
  const protectedScene = !broken && includesAny(t, PROTECT_HINTS);
  const risk = includesAny(t, RISK_HINTS);

  if (protectedScene && !risk) {
    return { detected: false, protected: true, orifice, reason: 'protected' };
  }
  if (!risk) return { detected: false, protected: false, orifice, reason: 'no-risk-phrase' };
  return {
    detected: true,
    protected: false,
    orifice,
    reason: broken ? 'risk (protection broken/absent)' : 'risk phrase',
  };
}

/**
 * The vanilla name used for the cast's pregnancy *carrier* entry. Takeover
 * cards keep their canon name; custom cards use the injected `AILN_` entry so
 * the vanilla daily NPC cycle can find them in `V.NPCNameList`.
 */
export function pregnancyNpcName(card: CastCard): string {
  return vanillaNameOf(card);
}

/**
 * The donor name written into vanilla pregnancy records. Custom cards use the
 * display name (no `AILN_` prefix) so the pregnancy/child UI shows the name the
 * player knows; takeover cards use their canon name.
 */
export function pregnancyDonorName(card: CastCard): string {
  return card.takeover?.vanillaName ?? card.name;
}

/** Default fields the vanilla `npcPregnancyCycle`/`endNpcPregnancy` read. */
function defaultPregnancyState(): Record<string, any> {
  return {
    enabled: true,
    analEnabled: true,
    pills: 'none',
    cycleDay: 1,
    cycleDaysTotal: 28,
    cycleDangerousDay: 14,
    missedBirthCount: 0,
    missedBirth: false,
    nursery: false,
  };
}

function ensureFields(npc: Record<string, any>): void {
  const base = defaultPregnancyState();
  if (!npc.pregnancy || typeof npc.pregnancy !== 'object') {
    npc.pregnancy = base;
    return;
  }
  for (const [k, v] of Object.entries(base)) {
    if (npc.pregnancy[k] === undefined) npc.pregnancy[k] = v;
  }
}

/**
 * Expose the custom NPC under its human-readable name as well as its injected
 * `AILN_*` key. Vanilla child generation resolves a parent by `C.npc[name]`;
 * without this alias a player pregnancy whose donor is "测试角色" would lose
 * the father's traits. We never overwrite a canon entry.
 */
function ensureDonorAlias(card: CastCard, npc: Record<string, any>): string | null {
  if (card.takeover || !card.name) return null;
  const C = game()?.C;
  if (!C?.npc || typeof C.npc !== 'object') return null;
  if (C.npc[card.name]) return null;
  try {
    Object.defineProperty(C.npc, card.name, {
      get() { return npc; },
      configurable: true,
    });
    return card.name;
  } catch {
    return null;
  }
}

/**
 * Ensure the card has a vanilla NPC object with pregnancy state, and register
 * the name in the two setup lists that gate custom names.
 *
 * These are in-memory `setup` mutations, not save writes: they are rebuilt on
 * every load and only widen the vanilla check for the names this mod owns.
 */
export function ensurePregnancyNpc(card: CastCard): Record<string, any> | null {
  const V = getV();
  if (!V) return null;
  const name = pregnancyNpcName(card);

  let index = indexOfCard(card);
  if (index < 0) {
    const injected = injectCard(card);
    if (!injected.ok) return null;
    index = injected.index;
  }
  const npc = V.NPCName?.[index];
  if (!npc) return null;

  ensureFields(npc);
  const alias = ensureDonorAlias(card, npc);

  const setup = getSetup();
  const pregnancySetup = setup?.pregnancy;
  if (pregnancySetup) {
    const addTo = (key: string, value: string): void => {
      const arr = pregnancySetup[key];
      if (Array.isArray(arr) && !arr.includes(value)) arr.push(value);
    };
    // A custom NPC has no hand-written vanilla pregnancy content; these lists
    // are the mapping layer that lets it use the normal system instead.
    if (!card.takeover) {
      addTo('canBePregnant', name);
      addTo('canImpregnatePlayer', name);
      // The player-side donor string is the display name, not AILN_*; when
      // the alias above exists, the vanilla `C.npc[donor]` gate also needs it.
      if (alias) addTo('canImpregnatePlayer', alias);
    }
  }
  return npc;
}

export interface PregnancyPossibility {
  player: boolean;
  npc: boolean;
  playerReason: string;
  npcReason: string;
}

function boolReason(value: boolean, reason: string): string {
  return value ? '' : reason;
}

/** Ask vanilla whether either side can conceive in this pairing. */
export function pregnancyPossibility(card: CastCard): PregnancyPossibility {
  const w = game();
  const name = pregnancyNpcName(card);
  const npc = ensurePregnancyNpc(card);
  if (!npc) {
    return {
      player: false,
      npc: false,
      playerReason: '自定义角色还没有进入原版 NPC 表',
      npcReason: '自定义角色还没有进入原版 NPC 表',
    };
  }

  // `resolvePregnancyNpc` treats a string as a *named* NPC and resolves its
  // display name via fullDescription; for an injected custom entry that name is
  // not the `AILN_*` key, so the named-only checks look up the wrong entry. Pass
  // a probe object (no `pregnancy` field) instead: it exercises the same
  // generated/synthetic path the vanilla compatibility functions support, while
  // the real carrier entry keeps its `AILN_*` key for `npcPregnancyRoll`.
  const probe = card.takeover ? name : { ...npc, pregnancy: undefined };

  let player = false;
  let playerReason = '原版玩家受孕入口不可用';
  try {
    if (typeof w?.playerPregnancyPossibleWith === 'function') {
      player = !!w.playerPregnancyPossibleWith(probe);
      playerReason = boolReason(player, '玩家当前不能从该角色受孕（性别/身体/防护/设置）');
    }
  } catch (e) {
    playerReason = `原版检查失败：${(e as Error)?.message ?? e}`;
  }

  let npcCan = false;
  let npcReason = '原版 NPC 受孕入口不可用';
  try {
    if (typeof w?.NPCPregnancyPossibleWithPlayer === 'function') {
      npcCan = !!w.NPCPregnancyPossibleWithPlayer(probe);
      npcReason = boolReason(npcCan, '原版判定该角色当前不能受孕（性别/设置/已有孕期）');
    }
  } catch (e) {
    npcReason = `原版检查失败：${(e as Error)?.message ?? e}`;
  }

  return { player, npc: npcCan, playerReason, npcReason };
}

/** Pure-ish: choose who carries the pregnancy from the wording and availability. */
export function inferPregnancyCarrier(
  text: string,
  playerPossible: boolean,
  npcPossible: boolean,
): PregnancyCarrier | null {
  if (!playerPossible && !npcPossible) return null;
  if (playerPossible && !npcPossible) return 'player';
  if (!playerPossible && npcPossible) return 'npc';

  const t = String(text ?? '').toLowerCase();
  const npcHint = includesAny(t, NPC_CARRIER_HINTS);
  const playerHint = includesAny(t, PLAYER_CARRIER_HINTS);
  if (npcHint && !playerHint) return 'npc';
  if (playerHint && !npcHint) return 'player';
  // Ambiguous mutual wording: default to the player carrier, the common case
  // for this mod (an NPC lover impregnating the player).
  return 'player';
}

function makeOutcome(
  status: PregnancyOutcome['status'],
  intent: PregnancyIntent,
  message: string,
  extra: Partial<PregnancyOutcome> = {},
): PregnancyOutcome {
  return { status, intent, message, ...extra };
}

/**
 * Apply a detected intent through the vanilla system.
 *
 * `allowWrite` must be decided by the caller (settings + read-only + dry-run).
 * With it false this returns a risk-only result and touches nothing.
 */
export function applyPregnancyIntent(
  card: CastCard,
  text: string,
  settings: Settings,
  allowWrite: boolean,
): PregnancyOutcome {
  const intent = detectPregnancyIntent(text);
  if (!settings.pregnancyWarning) {
    return makeOutcome('disabled', intent, '受孕提示已在设置中关闭；本段不触碰原版受孕入口。');
  }
  if (!intent.detected) {
    if (intent.protected) return makeOutcome('protected', intent, '本段有防护/体外描写，不触发原版受孕入口。');
    return makeOutcome('no-risk', intent, '');
  }
  if (!allowWrite) {
    return makeOutcome(
      'dry-run',
      intent,
      '存在受孕可能（干跑：不会写入原版受孕记录；打开“允许写入数值”后由原版判定）。',
    );
  }

  const w = game();
  if (!w) return makeOutcome('error', intent, '当前没有可用的游戏状态，未触发受孕判定。');

  const possibility = pregnancyPossibility(card);
  if (!possibility.player && !possibility.npc) {
    return makeOutcome(
      'ineligible',
      intent,
      `未触发原版受孕入口：${possibility.playerReason || possibility.npcReason || '双方当前都不满足条件'}`,
    );
  }

  const carrier = inferPregnancyCarrier(text, possibility.player, possibility.npc);
  if (!carrier) {
    return makeOutcome('ineligible', intent, '原版判定双方当前都不满足受孕条件。');
  }

  const name = pregnancyNpcName(card);
  const donorName = pregnancyDonorName(card);
  const V = getV();
  if (!V) return makeOutcome('error', intent, '当前没有可用的存档变量，未触发受孕判定。');

  try {
    if (carrier === 'player') {
      const fn = w.sceneInseminate;
      if (typeof fn !== 'function') {
        return makeOutcome('error', intent, '原版受精入口 sceneInseminate 不可用，未写入任何记录。');
      }
      const load = fn(intent.orifice, donorName, 'human', 'deep');
      const active = typeof w.getActivePregnancies === 'function'
        ? w.getActivePregnancies('pc')
        : [];
      if (!load) {
        return makeOutcome(
          'not-conceived',
          intent,
          '已按原版规则尝试，但原版判定本次不能受孕（可能已怀孕、防护、周期或设置关闭）。',
          { carrier: 'player' },
        );
      }
      if (Array.isArray(active) && active.length) {
        return makeOutcome('conceived', intent, '已受孕：原版受精入口当场判定成功（孕期由原版系统推进）。', {
          carrier: 'player',
          pregnancyId: active[0]?.pregnancyId,
        });
      }
      return makeOutcome(
        'stored',
        intent,
        '已记录到原版受孕入口；是否成立由原版按周期、概率与防护规则判定，稍后可在原版孕期界面查看。',
        { carrier: 'player' },
      );
    }

    const fn = w.npcPregnancyRoll;
    if (typeof fn !== 'function') {
      return makeOutcome('error', intent, '原版 NPC 受孕入口 npcPregnancyRoll 不可用，未写入任何记录。');
    }
    // Card gender is the reliable signal here: baseNNPC stores `vagina` as a
    // numeric 0/1 depending on the template, not as "none"/"vagina".
    const npcOrifice: PregnancyOrifice = (card.gender === 'male') ? 'anus' : 'vagina';
    const id = fn(name, 'human', 'pc', 'human', npcOrifice, 'deep', V.location, 1, null);
    if (id === null || id === undefined) {
      return makeOutcome(
        'not-conceived',
        intent,
        '已按原版规则尝试，但原版判定该角色本次未受孕（概率、周期、防护或设置）。',
        { carrier: 'npc' },
      );
    }
    return makeOutcome('conceived', intent, '已受孕：原版 NPC 受孕入口判定成功（孕期由原版系统推进）。', {
      carrier: 'npc',
      pregnancyId: id,
    });
  } catch (e) {
    logger.warn(`pregnancy bridge failed: ${(e as Error)?.message ?? e}`);
    return makeOutcome('error', intent, `原版受孕入口报错：${(e as Error)?.message ?? e}`);
  }
}

/**
 * Read-only status for the archive page. Never creates a record.
 * Returns null when the game or the NPC entry is unavailable.
 */
export function describePregnancy(card: CastCard): string | null {
  const w = game();
  if (!w) return null;
  const name = pregnancyNpcName(card);
  try {
    const active = typeof w.getActivePregnancies === 'function' ? w.getActivePregnancies(name) : [];
    if (!Array.isArray(active) || !active.length) return '当前未怀孕';
    const record = active[0];
    const progress = typeof w.npcPregnancyProgress === 'function'
      ? Number(w.npcPregnancyProgress(name) ?? 0)
      : null;
    const percent = progress == null || !Number.isFinite(progress)
      ? ''
      : `（孕期 ${Math.max(0, Math.min(100, Math.round(progress * 100)))}%）`;
    const due = record?.deliveredDate == null ? '孕期进行中' : '已分娩';
    return `${due}${percent}`;
  } catch {
    return null;
  }
}

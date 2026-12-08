/**
 * Same-bed encounter bridge.
 *
 * Hands the encounter entirely to the vanilla engine: the AILN-injected named
 * NPC is loaded via the vanilla `<<npc>>` widget inside the `AILN Intimacy`
 * passage (twee/ailn-intimacy.twee), which then runs `<<maninit>>` +
 * `<<actionsman>>`. Every stat change during combat is applied by the game —
 * the mod writes no gameplay numbers here.
 *
 * From JS we only: ensure the target is injected into the vanilla NPC arrays,
 * set the two hand-off variables, and navigate to the passage.
 */
import { Logger } from '../utils/logger.js';
import type { CastCard } from '../core/types.js';
import { injectCard, vanillaNameOf, indexOfCard } from './vanilla-inject.js';
import { ensurePregnancyNpc } from './pregnancy.js';

const logger = new Logger('Intimacy');

let penetrationGuardPatched = false;
let combatPregnancyProbePatched = false;

// Mirror of vanilla `depthFromPenisState` (not exported on window). Used only
// for diagnostics; the actual vanilla function still decides the load.
const AILN_DEPTH_FROM_PENIS: Record<string, [string, string]> = {
  vaginaentrance: ['vagina', 'outside'],
  vaginaentrancedouble: ['vagina', 'outside'],
  vaginaimminent: ['vagina', 'imminent'],
  vaginaimminentdouble: ['vagina', 'imminent'],
  vagina: ['vagina', 'deep'],
  vaginadouble: ['vagina', 'deep'],
  anusentrance: ['anus', 'outside'],
  anusentrancedouble: ['anus', 'outside'],
  anusimminent: ['anus', 'imminent'],
  anusimminentdouble: ['anus', 'imminent'],
  anus: ['anus', 'deep'],
  anusdouble: ['anus', 'deep'],
  cheeks: ['anus', 'outside'],
};

/**
 * Vanilla `penisinit` has a double-penetration branch that assumes a second
 * NPC exists. With one NPC, `$vaginatarget` and `_n` are both 0, so the branch
 * reports “penis has escaped” even though the scene is valid single penetration.
 *
 * Disable the double branches only for the duration of the vanilla handler when
 * `$enemyno` is 0/1. Restoring in finally keeps the player's global setting.
 */
export function patchVanillaPenetrationGuard(): void {
  if (penetrationGuardPatched) return;
  const w = game();
  const Macro = w?.SugarCube?.Macro;
  if (!Macro || typeof Macro.get !== 'function') return;
  let macro: any;
  try { macro = Macro.get('penisinit'); } catch { return; }
  const orig = macro?.handler;
  if (typeof orig !== 'function') return;

  try {
    macro.handler = function (this: any, ...args: any[]): unknown {
      const V = getV();
      const settings = V?.settings;
      const enemies = Number(V?.enemyno ?? 0);
      if (!settings || enemies > 1) return orig.apply(this, args);
      const oldVagina = settings.vaginalDoubleEnabled;
      const oldAnal = settings.analDoubleEnabled;
      settings.vaginalDoubleEnabled = false;
      settings.analDoubleEnabled = false;
      try {
        return orig.apply(this, args);
      } finally {
        settings.vaginalDoubleEnabled = oldVagina;
        settings.analDoubleEnabled = oldAnal;
      }
    };
    penetrationGuardPatched = true;
    logger.info('vanilla penisinit single-NPC guard patched');
  } catch (err) {
    logger.warn(`penisinit guard patch failed: ${(err as Error)?.message ?? err}`);
  }
}

/**
 * Wrap the vanilla `combatInseminate` macro so the AILN finish page can tell
 * whether ejaculation was ever checked, what the state was at the moment of
 * the check, and whether a load was actually stored. The wrap also re-adds a
 * male/herm donor to `canImpregnatePlayer` at the exact call site; the
 * preflight covers the normal path, this covers a save/scene where the
 * preflight was skipped or the list was reset.
 */
function installCombatPregnancyProbe(): void {
  if (combatPregnancyProbePatched) return;
  const w = game();
  const Macro = w?.SugarCube?.Macro;
  if (!Macro || typeof Macro.get !== 'function') return;
  let macro: any;
  try { macro = Macro.get('combatInseminate'); } catch { return; }
  if (typeof macro?.handler !== 'function') return;
  const vanilla = w?.combatInseminate;
  if (typeof vanilla !== 'function') return;

  try {
    macro.handler = function (this: any, ..._ignored: any[]): unknown {
      const args: any[] = Array.isArray(this?.args) ? this.args.slice() : [];
      const V = getV();
      const slot = Number(args[0] ?? 0);
      const npc = V?.NPCList?.[slot];
      const info: Record<string, any> = {
        donor: String(npc?.fullDescription ?? ''),
        penis: String(npc?.penis ?? ''),
        condom: '',
        strapon: false,
        chastity: false,
        orifice: '',
        eligible: null,
        load: false,
      };
      try {
        info.condom = String(w?.condomState?.(slot) ?? '');
        info.strapon = typeof w?.npcHasStrapon === 'function' ? !!w.npcHasStrapon(slot) : false;
        const landing = AILN_DEPTH_FROM_PENIS[info.penis as string];
        if (Array.isArray(landing)) {
          info.orifice = String(landing[0]);
          info.chastity = typeof w?.playerChastity === 'function' ? !!w.playerChastity(info.orifice) : false;
        }
      } catch { /* diagnostics only */ }

      // Safety net at the exact vanilla call site.
      try {
        const list = w?.SugarCube?.setup?.pregnancy?.canImpregnatePlayer;
        if (npc && Array.isArray(list) && (npc.gender === 'm' || npc.gender === 'h')) {
          if (!list.includes(npc.fullDescription)) list.push(npc.fullDescription);
        }
      } catch { /* diagnostics only */ }

      try {
        const species = V?.enemytype === 'man' ? 'human' : npc?.type;
        if (info.orifice && typeof w?.canPlayerConceive === 'function') {
          info.eligible = !!w.canPlayerConceive(info.orifice, info.donor, species);
        }
      } catch { info.eligible = false; }

      let load: unknown = null;
      try {
        // Call the function itself, not `orig`: DefineMacro's wrapper discards
        // the macro function's return value, so `orig` would hide the load.
        load = vanilla.apply(this, args);
      } catch (err) {
        console.warn('AILN combatInseminate probe call failed', err);
      }
      info.load = !!load;
      try {
        if (V?.ailnIntimacyEntered && V?.ailnIntimacyNpc) {
          if (!Array.isArray(V.ailnIntimacyDiag)) V.ailnIntimacyDiag = [];
          V.ailnIntimacyDiag.push(info);
        }
      } catch { /* diagnostics only */ }
      return load;
    };
    combatPregnancyProbePatched = true;
    logger.info('vanilla combatInseminate probe installed');
  } catch (err) {
    logger.warn(`combatInseminate probe failed: ${(err as Error)?.message ?? err}`);
  }
}

export interface IntimacyResult {
  ok: boolean;
  reason?: string;
  npcName?: string;
  passage?: string;
}

function game(): any {
  try { return window as any; } catch { return null; }
}

function getV(): Record<string, any> | null {
  try { return game()?.SugarCube?.State?.variables ?? null; } catch { return null; }
}

/** Can the vanilla intimacy engine be started right now? */
export function canStartIntimacy(): { ok: boolean; reason?: string } {
  const V = getV();
  if (!V) return { ok: false, reason: '当前不在游戏中' };
  if (Number(V.combat) === 1) return { ok: false, reason: '已在战斗中' };
  const w = game();
  const engine = w?.SugarCube?.Engine;
  if (!engine || typeof engine.play !== 'function') {
    return { ok: false, reason: '无法访问游戏导航接口' };
  }
  return { ok: true };
}

/**
 * On entering the shared bed, register both directions of pregnancy that the
 * vanilla engine would otherwise refuse:
 *
 * - male/herm partner → `canImpregnatePlayer` (partner can impregnate the PC);
 * - PC male/herm + female/herm partner → `canBePregnant` (the PC can impregnate
 *   the partner).
 *
 * `combatInseminate` / `npcPregnancyRoll` silently drop the load when
 * `incompletePregnancyEnabled` is off and a named NPC is missing from the
 * corresponding list. Custom cards are registered at injection, but takeover
 * cards are deliberately skipped there, and an older/late-injected custom card
 * can miss the registration too.
 */
function ensureIntimacyPregnancy(card: CastCard): void {
  try {
    const npc = ensurePregnancyNpc(card);
    if (!npc) {
      logger.warn(`pregnancy registration skipped: ${card.name} is not in the vanilla NPC table`);
      return;
    }

    const npcGender = String((npc as any).gender ?? '');
    const npcCanImpregnatePlayer = npcGender === 'm' || npcGender === 'h'
      || (npcGender === '' && (card.gender === 'male' || card.gender === 'herm'));
    const npcCanCarry = npcGender === 'f' || npcGender === 'h'
      || (npcGender === '' && (card.gender === 'female' || card.gender === 'herm'));
    const V = getV();
    const playerGender = String(V?.player?.gender ?? '');
    const playerCanImpregnate = playerGender === 'm' || playerGender === 'h';

    if (!npcCanImpregnatePlayer && !(playerCanImpregnate && npcCanCarry)) {
      logger.info(`intimacy pregnancy preflight: ${vanillaNameOf(card)} has no compatible pregnancy direction`);
      return;
    }

    const setup = (game()?.SugarCube?.setup ?? game()?.setup) as any;
    const pregnancy = setup?.pregnancy;
    if (!pregnancy) {
      logger.warn('pregnancy registration skipped: setup.pregnancy is unavailable');
      return;
    }
    const names = [vanillaNameOf(card), card.takeover?.vanillaName, card.name]
      .filter((n): n is string => typeof n === 'string' && n.trim() !== '');

    // Vanilla explicitly marks some named characters as infertile (the stock
    // list contains Bailey and Leighton). That gate runs before the
    // canImpregnatePlayer/canBePregnant lists, so adding the name to those
    // lists alone still makes the encounter produce no load. The AILN bed
    // scene is opt-in romance content: clear the partner's infertility mark
    // for the session so the gender rules above are the only gate.
    if (Array.isArray(pregnancy.infertile)) {
      for (const name of names) {
        const at = pregnancy.infertile.indexOf(name);
        if (at >= 0) pregnancy.infertile.splice(at, 1);
      }
    }

    if (npcCanImpregnatePlayer) {
      const list = pregnancy.canImpregnatePlayer;
      if (Array.isArray(list)) {
        for (const name of names) {
          if (!list.includes(name)) list.push(name);
        }
      }
    }

    // The player can only make someone pregnant when the PC is male/herm and
    // the partner is female/herm; vanilla decides the roll in `npcPregnancyRoll`.
    if (playerCanImpregnate && npcCanCarry) {
      const list = pregnancy.canBePregnant;
      if (Array.isArray(list)) {
        for (const name of names) {
          if (!list.includes(name)) list.push(name);
        }
      }
      if (!npc.pregnancy || typeof npc.pregnancy !== 'object') {
        npc.pregnancy = {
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
      } else if (npc.pregnancy.enabled === undefined) {
        npc.pregnancy.enabled = true;
      }
    }

    const w = game();
    const name = vanillaNameOf(card);
    const playerPossible = typeof w?.playerPregnancyPossibleWith === 'function'
      ? !!w.playerPregnancyPossibleWith(name)
      : null;
    const npcPossible = typeof w?.NPCPregnancyPossibleWithPlayer === 'function'
      ? !!w.NPCPregnancyPossibleWithPlayer(name)
      : null;
    logger.info(
      `intimacy pregnancy preflight: ${name}, gender=${npcGender}, playerGender=${playerGender}, ` +
      `donorEligible=${String(playerPossible)}, carrierEligible=${String(npcPossible)}, ` +
      `vagina=${!!V?.player?.vaginaExist}, analSetting=${String(V?.settings?.analPregnancy)}, ` +
      `incompletePregnancy=${String(V?.settings?.incompletePregnancyEnabled)}`,
    );
  } catch (err) {
    logger.warn(`intimacy pregnancy preflight failed: ${(err as Error)?.message ?? err}`);
  }
}

/**
 * Short player-facing result shown on the return page. It never writes state:
 * it reads the loads the vanilla engine already stored and explains which
 * vanilla gate decided the outcome.
 */
export function intimacyReport(): string {
  try {
    const V = getV();
    const w = game();
    if (!V) return '';
    const name = String(V.ailnIntimacyNpc ?? '');
    if (!name) return '';

    const active = typeof w?.getActivePregnancies === 'function' ? w.getActivePregnancies('pc') : null;
    if (Array.isArray(active) && active.length > 0) {
      return '本次共寝结束：主控已经处于怀孕状态，原版不会叠加新的孕期。';
    }

    // The settings slider is a base value; vanilla multiplies it by cycle,
    // contraception, boosters, tattoos and ear-slime focus before rolling.
    // Report the actual value and its factors so a 100% setting does not look
    // like it silently became 42%.
    const chanceInfo = (depthWeight = 1): { base: number; factor: number; actual: number; text: string } => {
      const base = Number(V.settings?.basePlayerPregnancyChance ?? 0);
      let modifier = 1;
      let cycle = 1;
      try {
        if (typeof w?.playerConceptionModifier === 'function') {
          modifier = Number(w.playerConceptionModifier() ?? 1);
        }
      } catch { /* keep 1 */ }
      try {
        if (typeof w?.menstrualFertility === 'function') {
          cycle = Number(w.menstrualFertility() ?? 1);
        }
      } catch { /* keep 1 */ }
      const factor = Math.max(0, modifier * cycle * depthWeight);
      const actual = Math.max(0, Math.min(100, base * factor));
      return {
        base,
        factor,
        actual,
        text: `基础设置 ${base.toFixed(1)}% × 周期/防护修正 ${(modifier * cycle).toFixed(2)} × 深度修正 ${depthWeight.toFixed(2)} = 当前 ${actual.toFixed(1)}%`,
      };
    };

    const isLive = (load: any): boolean => {
      try { return typeof w?.loadIsLive === 'function' ? !!w.loadIsLive(load) : true; } catch { return true; }
    };
    const vagina = Array.isArray(V.cumLoads?.vagina) ? V.cumLoads.vagina : [];
    const anus = Array.isArray(V.cumLoads?.anus) ? V.cumLoads.anus : [];
    const startedAt = Number(V.ailnIntimacyStartedAt ?? 0);
    // Only loads produced after this encounter began are relevant. Do not
    // filter by donor name: a takeover card can store its display name
    // ("贝利") while `$ailnIntimacyNpc` is the canon table key ("Bailey"), and
    // old saves may contain either form. The time window is the reliable
    // boundary for a single-partner AILN scene.
    const mine = [...vagina.map((l: any) => ['阴道', l]), ...anus.map((l: any) => ['肛门', l])]
      .filter(([, l]: any) => l && isLive(l) && (!startedAt || Number(l.time) >= startedAt)) as [string, any][];
    // The finish passage snapshots the two cum-load array lengths around
    // <<ejaculation>>. Their difference is the ground truth for "stored this
    // encounter", independent of donor naming, load timestamps, or save data
    // from before the scene.
    const beforeV = Number(V.ailnIntimacyVaginaBefore ?? NaN);
    const afterV = Number(V.ailnIntimacyVaginaAfter ?? NaN);
    const beforeA = Number(V.ailnIntimacyAnusBefore ?? NaN);
    const afterA = Number(V.ailnIntimacyAnusAfter ?? NaN);
    const countedV = Number.isFinite(beforeV) && Number.isFinite(afterV)
      ? Math.max(0, afterV - beforeV) : 0;
    const countedA = Number.isFinite(beforeA) && Number.isFinite(afterA)
      ? Math.max(0, afterA - beforeA) : 0;
    const storedCount = countedV + countedA;
    const diag: any[] = Array.isArray(V.ailnIntimacyDiag) ? V.ailnIntimacyDiag : [];
    const last = diag.length ? diag[diag.length - 1] : null;
    const lastPenisForChance = String(
      V.ailnIntimacyLastPenis ?? V.NPCList?.[0]?.penis ?? last?.penis ?? '',
    );
    const depthForChance = AILN_DEPTH_FROM_PENIS[lastPenisForChance]?.[1];
    const depthWeight = depthForChance === 'deep' ? 1 : depthForChance === 'imminent' ? 0.15 : depthForChance === 'outside' ? 0.05 : 1;

    if (mine.length > 0 || storedCount > 0) {
      const newParts: string[] = [];
      if (countedV > 0) newParts.push('阴道');
      if (countedA > 0) newParts.push('肛门');
      const parts = newParts.length
        ? newParts.join('、')
        : Array.from(new Set(mine.map(([orifice]) => orifice))).join('、');
      const count = storedCount > 0 ? storedCount : mine.length;
      const ci = chanceInfo(depthWeight);
      if (V.settings?.pregnancyType === 'realistic') {
        return `本次共寝已在${parts}内留下 ${count} 份可受孕精液。原版为真实受孕模式：不会当场怀孕，` +
          `${ci.text}；着床还需要约 2 天，清洗只能洗掉浅层精液。`;
      }
      return `本次共寝已在${parts}内留下 ${count} 份精液，原版为即时判定模式；` +
        `${ci.text}，本次没有触发受孕。`;
    }

    // Fetish mode stores no loads; a successful internal ejaculation is rolled
    // immediately, so "no load" here means the roll simply did not conceive.
    if (V.settings?.pregnancyType !== 'realistic' && diag.some(d => d.load)) {
      const ci = chanceInfo(depthWeight);
      return `本次共寝对方已在体内射精，原版即时受孕判定已完成；${ci.text}，本次没有受孕。`;
    }

    const reasons: string[] = [];
    // The snapshot is written at the end of the last combat turn. If it was
    // missing (older passage state or a cleared slot), fall back to the live
    // combat NPC and then to the probe's recorded penis state.
    const lastPenis = String(
      V.ailnIntimacyLastPenis ?? V.NPCList?.[0]?.penis ?? last?.penis ?? '',
    );
    const lastCondom = !!V.ailnIntimacyLastCondom;
    const inBody = [
      'vagina', 'vaginadouble', 'anus', 'anusdouble',
      'vaginaentrance', 'anusentrance', 'vaginaimminent', 'anusimminent',
    ].includes(lastPenis);
    if (lastCondom) reasons.push('对方最后戴着避孕套');
    if (lastPenis && !inBody) reasons.push('对方最后没有留在体内（体外或已拔出）');

    if (diag.length > 0 && !last?.load) {
      let detail = '原版判定未通过，精液没有写入';
      if (!last?.orifice) detail = `射精时不在阴道/肛门内（${String(last?.penis ?? '未知')}）`;
      else if (last?.strapon) detail = '对方使用的是穿戴道具';
      else if (last?.condom === 'worn') detail = '对方戴着避孕套';
      else if (last?.chastity) detail = '主控穿着贞操装备';
      else if (last?.eligible === false) {
        const blockers: string[] = [];
        const setup = w?.SugarCube?.setup;
        if (V.disableImpregnation) blockers.push('全局怀孕开关已关闭');
        if (V.disableNormalImpregnation) blockers.push('普通受孕开关已关闭');
        if (V.settings?.playerPregnancyHumanEnabled === false) blockers.push('玩家人类怀孕已关闭');
        if (V.activeNightmare) blockers.push('梦境场景不存储精液');
        if (setup?.pregnancy?.infertile?.includes?.(name)) blockers.push('该角色被标记为不孕');
        const list = setup?.pregnancy?.canImpregnatePlayer;
        if (Array.isArray(list) && !list.includes(name)) blockers.push('该角色未进入可受孕名单');
        detail = blockers.length ? blockers.join('、') : '原版受孕资格未通过';
      }
      else detail = '原版判定未通过，精液没有写入';
      reasons.push(detail);
    } else if (diag.length > 0 && last?.load) {
      // Probe says a load was returned, but it is not in the live pool. This
      // should not happen in realistic mode; report the stored pool and names
      // instead of falsely claiming there was no internal ejaculation.
      const pool = [...vagina, ...anus];
      const poolDesc = pool.length
        ? pool.slice(-2).map((l: any) => `${String(l?.donor ?? '?')}@${String(l?.time ?? '?')}`).join('，')
        : '空';
      reasons.push(`原版已判定内射，但精液池没有本次记录（池内 ${pool.length} 份：${poolDesc}；本次起点 ${startedAt}）`);
    } else if (diag.length === 0 && inBody) {
      reasons.unshift('对方在本次共寝中没有在体内高潮，未触发原版射精判定');
    }

    const vaginaExist = !!V.player?.vaginaExist;
    const analAllowed = typeof w?.playerCanCarryAnally === 'function'
      ? !!w.playerCanCarryAnally()
      : V.settings?.analPregnancy === 'always';
    if (!vaginaExist && !analAllowed) reasons.push('主控没有可受孕的阴道，且肛门受孕未开启');
    if (V.settings?.pregnancyType === 'realistic' && typeof w?.readyToCarry === 'function' && !w.readyToCarry()) {
      reasons.push('主控当前生理状态不适合受孕（经期等）');
    }
    if (!reasons.length) reasons.push('原版没有记录到可受孕的内射');
    return `本次共寝未记录到可受孕精液：${reasons.join('；')}。`;
  } catch (err) {
    logger.warn(`intimacy report failed: ${(err as Error)?.message ?? err}`);
    return '';
  }
}

try {
  (window as any).ailnIntimacyReport = intimacyReport;
  (window as any).ailnInstallCombatProbe = installCombatPregnancyProbe;
} catch { /* non-browser build */ }

/**
 * Start a same-bed encounter with a cast card, using the vanilla engine.
 * `returnPassage` is where the "返回" link goes after settlement.
 */
function isUsablePassage(name: unknown): boolean {
  if (typeof name !== 'string' || name.trim() === '') return false;
  const Story = game()?.SugarCube?.Story;
  return !!Story && typeof Story.has === 'function' && Story.has(name);
}

export function startIntimacy(card: CastCard, returnPassage?: string): IntimacyResult {
  const gate = canStartIntimacy();
  if (!gate.ok) return { ok: false, reason: gate.reason };
  patchVanillaPenetrationGuard();
  installCombatPregnancyProbe();

  const V = getV();
  if (!V) return { ok: false, reason: 'no-state' };

  // Ensure the target exists in the vanilla named-NPC arrays. This is a no-op
  // for canon-takeover cards that are already present.
  const inj = injectCard(card);
  if (!inj.ok) return { ok: false, reason: inj.reason ?? '注入原版角色失败' };
  // The vanilla fight can only store a load if this name passes the vanilla
  // pregnancy gate; do that before the first turn instead of after.
  ensureIntimacyPregnancy(card);

  const name = vanillaNameOf(card);
  // Defensive: confirm it is really addressable by C.npc before handing off.
  if (indexOfCard(card) < 0) {
    return { ok: false, reason: '角色未进入原版 NPC 体系' };
  }

  const w = game();
  const engine = w.SugarCube.Engine;
  const rawBack = returnPassage || String(w.SugarCube?.State?.passage ?? 'Bedroom');
  const back = isUsablePassage(rawBack) ? rawBack : 'Bedroom';

  try {
    V.ailnIntimacyNpc = name;
    V.ailnIntimacyReturn = back;
    V.ailnIntimacyStart = 1;
    V.ailnIntimacyInited = 0;
    V.ailnIntimacyDiag = [];
    V.ailnIntimacyStartedAt = Number(w?.Time?.date?.timeStamp ?? 0);
    V.sexstart = 0;
    logger.info(`starting intimacy with ${name}, return=${back}`);
    engine.play('AILN Intimacy');
    return { ok: true, npcName: name, passage: 'AILN Intimacy' };
  } catch (err) {
    logger.warn(`start failed: ${(err as Error)?.message ?? err}`);
    return { ok: false, reason: '导航到战斗场景失败' };
  }
}

/** Debug helper: report the hand-off state currently in the save. */
export function intimacyState(): Record<string, unknown> {
  const V = getV();
  if (!V) return {};
  return {
    npc: V.ailnIntimacyNpc ?? null,
    return: V.ailnIntimacyReturn ?? null,
    start: V.ailnIntimacyStart ?? 0,
    sexstart: V.sexstart ?? 0,
    combat: V.combat ?? 0,
    passage: game()?.SugarCube?.State?.passage ?? null,
  };
}

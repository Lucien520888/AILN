/**
 * Vanilla NPC-system injection bridge.
 *
 * DoL stores named NPCs as two parallel arrays in the save: `V.NPCNameList`
 * (names) and `V.NPCName` (objects). `C.npc[name]` is a getter that maps a name
 * to `V.NPCName[setup.NPCNameList.indexOf(name)]`. The vanilla game itself uses
 * this exact mechanism to add NPCs at runtime (`<<newNamedNpc>>` in
 * `Widgets Persistent NPCs`), so the mod can register its own cast cards the
 * same way — making them visible to the vanilla renderer and to any vanilla
 * scene that expects a named NPC.
 *
 * Design constraints:
 *  - Idempotent: calling inject twice for the same card is a no-op.
 *  - Ownership: every injected entry is tagged with a marker on the NPC object
 *    and a name prefix, so `clearInjected()` only removes our own entries and
 *    never touches canon NPCs or other mods' additions.
 *  - Save-safe: nothing is written until `injectAll()` is called from a live
 *    game state; clearing is explicit (mod disable / re-sync).
 *  - No writes on read-only saves: `isReadOnly` is checked by the caller in
 *    init; this module also re-checks the namespace marker defensively.
 */
import { Logger } from '../utils/logger.js';
import type { CastCard } from '../core/types.js';
import { normalizeBreastSize } from '../core/cast.js';

const logger = new Logger('Inject');

/** Name prefix marking an AILN-injected vanilla NPC. Kept short/unique. */
export const INJECT_PREFIX = 'AILN_';
/** Marker stored on the injected NPC object itself. */
export const INJECT_MARKER = '__ailnInject';
/** Field on the marker holding the source cast id. */
export const MARKER_CAST_ID = 'castId';

export interface InjectResult {
  ok: boolean;
  name: string;
  index: number;
  reason?: string;
}

function game(): any {
  try { return window as any; } catch { return null; }
}

function getV(): Record<string, any> | null {
  try { return game()?.SugarCube?.State?.variables ?? null; } catch { return null; }
}

function getSetup(): Record<string, any> | null {
  try { return game()?.SugarCube?.setup ?? game()?.setup ?? null; } catch { return null; }
}

/**
 * Rebuild the `C.npc[name]` accessor table.
 *
 * `C.npc[name]` is defined by the vanilla `initCNPC()` as a getter over
 * `V.NPCName[setup.NPCNameList.indexOf(name)]`. Note the *setup* list, not the
 * save-array list: after a save load these are different array objects, so a
 * name appended only to the save's `NPCNameList` would still be invisible via
 * `C.npc`. We point setup's list at the save array (same order) and re-run the
 * vanilla initialiser so injected names resolve everywhere.
 */
function rebuildAccessor(): void {
  const V = getV();
  const setup = getSetup();
  if (!V || !setup || !Array.isArray(V.NPCNameList)) return;
  try {
    setup.NPCNameList = V.NPCNameList;
    const w = game();
    if (typeof w?.initCNPC === 'function') {
      w.initCNPC();
    } else if (typeof w?.SugarCube?.setup?.initCNPC === 'function') {
      w.SugarCube.setup.initCNPC();
    }
  } catch (err) {
    logger.warn(`C.npc accessor rebuild failed: ${(err as Error)?.message ?? err}`);
  }
}

/** The vanilla name for a given cast card. Canon-takeover cards keep their name.
 *
 * Custom cards use their display name directly when it is free. The old
 * `AILN_` prefix leaked into every vanilla screen because `<<npc>>` copies the
 * key into `fullDescription`; only fall back to the prefix when the display
 * name is already owned by another NPC.
 */
export function vanillaNameOf(card: CastCard): string {
  if (card.takeover?.vanillaName) return card.takeover.vanillaName;
  const clean = String(card.name ?? '').trim();
  if (!clean) return `${INJECT_PREFIX}${card.id}`;
  const V = getV();
  const names = Array.isArray(V?.NPCNameList) ? V.NPCNameList : null;
  const npcs = Array.isArray(V?.NPCName) ? V.NPCName : null;
  if (!names || !npcs) return clean;
  const index = names.indexOf(clean);
  if (index === -1) return clean;
  // The name is ours (same cast marker): keep it clean.
  const marker = npcs[index]?.[INJECT_MARKER];
  if (marker?.[MARKER_CAST_ID] === card.id) return clean;
  // A canon NPC or another custom card already owns this name; prefix only in
  // this collision case so display names never silently point at two people.
  return `${INJECT_PREFIX}${clean}`;
}

/** Is this name one of ours (by prefix)? */
function isInjectedName(name: unknown): name is string {
  return typeof name === 'string' && name.startsWith(INJECT_PREFIX);
}

/** True when the object carries our ownership marker. */
function hasMarker(npc: unknown): boolean {
  return !!npc && typeof npc === 'object' && !!(npc as any)[INJECT_MARKER];
}

/**
 * Build a vanilla NNPC object from a cast card, based on `setup.baseNNPC`.
 * We clone the base template when available so future vanilla fields are
 * inherited automatically; unknown fields on the template are preserved.
 */
export function buildNpcObject(card: CastCard): Record<string, any> {
  const setup = getSetup();
  const base = setup?.baseNNPC;
  const npc: Record<string, any> = (base && typeof base === 'object')
    ? clone(base)
    : {
        penis: 0, vagina: 0, gender: 'none', description: 0, title: 0,
        insecurity: 0, pronoun: 'none', penissize: 0, penisdesc: 'none',
        bottomsize: 0, ballssize: 0, breastsize: 0, breastdesc: 0,
        breastsdesc: 0, skincolour: 0, teen: 0, adult: 0, init: 0, intro: 0,
        type: 'human', trust: 0, love: 0, dom: 0, lust: 0, rage: 0,
        state: '', trauma: 0, eyeColour: 0, hairColour: 0,
        chastity: { penis: '', vagina: '', anus: '' },
      };

  const a = card.appearance ?? ({} as any);
  npc.nam = vanillaNameOf(card);
  npc.description = card.name;
  npc.fullDescription = card.name;
  npc.title = card.occupation ?? '';
  npc.type = 'human';
  npc.hairColour = a.hairColour || 'brown';
  npc.eyeColour = a.eyeColour || 'blue';
  npc.skincolour = a.skinColour || 'light';
  npc.breastsize = normalizeBreastSize(a.breastSize, card.gender, a.build);
  npc.penissize = Number.isFinite(a.penisSize) ? a.penisSize : 0;

  // Pronoun / gender from the card (DoL uses "m"/"f"/"h").
  const pronoun = card.gender === 'male' ? 'm' : card.gender === 'herm' ? 'h' : 'f';
  npc.pronoun = pronoun;
  npc.gender = pronoun;
  // Set genital existence before the vanilla init widgets run. The widgets
  // normally do this, but at :storyready the wikifier/macro path is not always
  // available; a 0 here later trips `penisinit` ("penis has escaped") during
  // same-bed combat. For human NPCs vanilla uses "clothed"/"none", not 0/1.
  npc.penis = pronoun !== 'f' ? 'clothed' : 'none';
  npc.vagina = pronoun !== 'm' ? 'clothed' : 'none';
  // Adult by default — the mod only ships adult content.
  npc.adult = 1;
  npc.teen = 0;

  // Initial relationship numbers from the card's own values.
  npc.love = card.relation?.favor ?? 0;
  npc.lust = card.relation?.trust ?? 0;

  // Ownership marker — must survive clone()/save round-trips.
  npc[INJECT_MARKER] = { [MARKER_CAST_ID]: card.id, at: Date.now() };
  // Newly created NPCs get the same pregnancy state a vanilla named NPC has.
  // This is creation-time registration, not a lazy add only when a risky
  // scene happens: the vanilla pregnancy cycle can see them immediately.
  if (!card.takeover) npc.pregnancy = defaultNpcPregnancyState();
  return npc;
}

/** Minimal `npc.pregnancy` fields read by npcPregnancyCycle/endNpcPregnancy. */
function defaultNpcPregnancyState(): Record<string, any> {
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

function ensureNpcPregnancyFields(npc: Record<string, any>): void {
  if (!npc.pregnancy || typeof npc.pregnancy !== 'object') {
    npc.pregnancy = defaultNpcPregnancyState();
    return;
  }
  for (const [k, v] of Object.entries(defaultNpcPregnancyState())) {
    if (npc.pregnancy[k] === undefined) npc.pregnancy[k] = v;
  }
}

/**
 * Repair custom NPCs created before the genital fields were written, and any
 * object whose genitals were left at numeric 0 by a failed init-widget call.
 * Do not touch an active state string such as "vaginaentrance" during combat.
 */
function repairCustomGenitals(card: CastCard, npc: Record<string, any>): void {
  if (card.takeover) return;
  const pronoun = card.gender === 'male' ? 'm' : card.gender === 'herm' ? 'h' : 'f';
  if (npc.penis === undefined || npc.penis === null || npc.penis === 0 || npc.penis === '0' || npc.penis === '') {
    npc.penis = pronoun !== 'f' ? 'clothed' : 'none';
  }
  if (npc.vagina === undefined || npc.vagina === null || npc.vagina === 0 || npc.vagina === '0' || npc.vagina === '') {
    npc.vagina = pronoun !== 'm' ? 'clothed' : 'none';
  }
}

/**
 * Register a newly created custom NPC in the vanilla pregnancy lists and give
 * it a display-name alias for child-parent resolution. Canon takeover cards
 * already have their own pregnancy content and are never touched.
 */
function registerCreatedNpcPregnancy(card: CastCard, npc: Record<string, any>, name: string): void {
  if (card.takeover) return;
  repairCustomGenitals(card, npc);
  ensureNpcPregnancyFields(npc);

  const setup = getSetup();
  const C = game()?.C;
  const aliasOccupied = !!(C?.npc && typeof C.npc === 'object' && C.npc[card.name] && C.npc[card.name] !== npc);
  const pregnancy = setup?.pregnancy;
  if (pregnancy) {
    for (const key of ['canBePregnant', 'canImpregnatePlayer']) {
      const arr = pregnancy[key];
      if (Array.isArray(arr) && !arr.includes(name)) arr.push(name);
    }
    // The player-side donor is the display name; vanilla child generation
    // resolves `C.npc[donor]`, so expose that alias too. If a canon NPC owns
    // the display name, do not widen the canon name's eligibility.
    if (card.name && !aliasOccupied && Array.isArray(pregnancy.canImpregnatePlayer)
      && !pregnancy.canImpregnatePlayer.includes(card.name)) {
      pregnancy.canImpregnatePlayer.push(card.name);
    }
  }

  if (!card.name || aliasOccupied || !C?.npc || typeof C.npc !== 'object') return;
  if (C.npc[card.name] === npc) return;
  try {
    Object.defineProperty(C.npc, card.name, {
      get() { return npc; },
      configurable: true,
    });
  } catch {
    /* alias is best-effort; pregnancy still works via the AILN_* key */
  }
}

/**
 * Older builds used `AILN_<name>` as the actual NPC key. Vanilla copies that
 * key into `fullDescription` inside `<<npc>>`, so the prefix leaked into every
 * scene and NPC list. Rename the legacy entry in place when the clean display
 * name is free, and fix every save-side reference we know about. This is a
 * display/interop fix: the NPC object and its identity marker stay the same.
 */
function migrateLegacyInjectionName(card: CastCard): void {
  if (card.takeover?.vanillaName) return;
  const clean = String(card.name ?? '').trim();
  if (!clean) return;
  const V = getV();
  const names = Array.isArray(V?.NPCNameList) ? V.NPCNameList : null;
  const npcs = Array.isArray(V?.NPCName) ? V.NPCName : null;
  if (!V || !names || !npcs) return;

  const legacy = `${INJECT_PREFIX}${clean}`;
  const oldIndex = names.indexOf(legacy);
  if (oldIndex === -1 || names.indexOf(clean) !== -1) return;
  const npc = npcs[oldIndex];
  if (!hasMarker(npc)) return;
  const marker = (npc as any)[INJECT_MARKER];
  if (marker?.[MARKER_CAST_ID] && marker[MARKER_CAST_ID] !== card.id) return;

  names[oldIndex] = clean;
  if (npc && typeof npc === 'object') {
    npc.nam = clean;
    npc.fullDescription = clean;
    npc.description = clean;
    if (typeof npc.name === 'string' && npc.name === legacy) npc.name = clean;
  }

  // Runtime lists that can still hold the old key.
  const npcNames = V.npc;
  if (Array.isArray(npcNames)) {
    for (let i = 0; i < npcNames.length; i++) {
      if (npcNames[i] === legacy) npcNames[i] = clean;
    }
  }
  const active = V.NPCList;
  if (Array.isArray(active)) {
    for (const row of active) {
      if (!row || typeof row !== 'object') continue;
      if (row.fullDescription === legacy) row.fullDescription = clean;
      if (row.nam === legacy) row.nam = clean;
      if (row.description === legacy) row.description = clean;
    }
  }

  // Pregnancy eligibility lists and stored records are keyed by NPC name.
  const pregnancy = getSetup()?.pregnancy;
  if (pregnancy && typeof pregnancy === 'object') {
    for (const key of ['canBePregnant', 'canImpregnatePlayer']) {
      const arr = pregnancy[key];
      if (Array.isArray(arr)) {
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] === legacy) arr[i] = clean;
        }
      }
    }
  }
  const stored = V.storedNPCs;
  if (stored && typeof stored === 'object' && stored[legacy] && !stored[clean]) {
    stored[clean] = stored[legacy];
    delete stored[legacy];
  }
  if (V.loveInterest && typeof V.loveInterest === 'object') {
    for (const key of Object.keys(V.loveInterest)) {
      if (V.loveInterest[key] === legacy) V.loveInterest[key] = clean;
    }
  }

  logger.info(`renamed legacy injected NPC ${legacy} -> ${clean}`);
}

function clone<T>(value: T): T {
  try { return JSON.parse(JSON.stringify(value)); } catch { return value; }
}

/**
 * Ensure a single card exists in the vanilla arrays. Returns its index.
 * Canon-takeover cards that already exist are left untouched (index returned).
 */
export function injectCard(card: CastCard): InjectResult {
  const V = getV();
  if (!V) return { ok: false, name: '', index: -1, reason: 'no-game-state' };

  let names = Array.isArray(V.NPCNameList) ? V.NPCNameList : null;
  let npcs = Array.isArray(V.NPCName) ? V.NPCName : null;
  if (!names || !npcs) {
    // Mirror the vanilla Start passage initialisation shape if a save predates it.
    V.NPCNameList = names = [];
    V.NPCName = npcs = [];
  }

  migrateLegacyInjectionName(card);
  const name = vanillaNameOf(card);
  const existing = names.indexOf(name);
  if (existing !== -1) {
    // Already present. Only touch entries we own; canon names are never modified.
    if (isInjectedName(name) && !hasMarker(npcs[existing])) {
      npcs[existing] = buildNpcObject(card);
    }
    // After a save load, setup's list may not include this name yet.
    rebuildAccessor();
    const npc = npcs[existing];
    if (npc && typeof npc === 'object') registerCreatedNpcPregnancy(card, npc, name);
    return { ok: true, name, index: existing };
  }

  const npc = buildNpcObject(card);
  names.push(name);
  npcs.push(npc);
  const index = names.length - 1;

  // Virginity / gender initialisation mirrors <<newNamedNpc>>. Guarded so a
  // different game build that lacks these widgets never breaks injection.
  initInjectedNpc(index);
  // Make the new name addressable via C.npc[name] (vanilla getter table).
  rebuildAccessor();
  registerCreatedNpcPregnancy(card, npc, name);

  logger.info(`injected ${name} at #${index} (cast ${card.id})`);
  return { ok: true, name, index };
}

/** Re-run injection for every eligible card. Returns number injected/found. */
export function injectAll(cards: CastCard[]): { injected: number; skipped: number; failed: number } {
  let injected = 0, skipped = 0, failed = 0;
  for (const card of cards) {
    if (!card.meetable && !card.romanceable) { skipped++; continue; }
    const r = injectCard(card);
    if (!r.ok) failed++;
    else injected++;
  }
  return { injected, skipped, failed };
}

/**
 * Remove only NPCs injected by this mod. Canon NPCs and other mods' entries
 * are untouched. Called when the mod is disabled / save is re-synced.
 *
 * Both parallel arrays are spliced in lockstep to keep index alignment.
 */
export function clearInjected(): number {
  const V = getV();
  if (!V) return 0;
  const names = V.NPCNameList;
  const npcs = V.NPCName;
  if (!Array.isArray(names) || !Array.isArray(npcs)) return 0;

  let removed = 0;
  for (let i = names.length - 1; i >= 0; i--) {
    const name = names[i];
    const owned = isInjectedName(name) || hasMarker(npcs[i]);
    if (!owned) continue;
    names.splice(i, 1);
    npcs.splice(i, 1);
    removed++;
  }
  if (removed) {
    rebuildAccessor();
    logger.info(`cleared ${removed} injected NPC(s)`);
  }
  return removed;
}

/** List names currently injected by this mod, with their cast ids. */
export function listInjected(): Array<{ name: string; index: number; castId?: string }> {
  const V = getV();
  if (!V) return [];
  const names = V.NPCNameList;
  const npcs = V.NPCName;
  if (!Array.isArray(names) || !Array.isArray(npcs)) return [];
  const out: Array<{ name: string; index: number; castId?: string }> = [];
  names.forEach((name: unknown, i: number) => {
    if (isInjectedName(name) || hasMarker(npcs[i])) {
      const marker = npcs[i]?.[INJECT_MARKER];
      out.push({
        name: String(name),
        index: i,
        castId: typeof marker?.[MARKER_CAST_ID] === 'string' ? marker[MARKER_CAST_ID] : undefined,
      });
    }
  });
  return out;
}

/** Index of a card in the vanilla arrays, or -1 if not injected. */
export function indexOfCard(card: CastCard): number {
  const V = getV();
  if (!V || !Array.isArray(V.NPCNameList)) return -1;
  return V.NPCNameList.indexOf(vanillaNameOf(card));
}

/** Initialise virginity/gender of a freshly injected NPC using vanilla widgets. */
function initInjectedNpc(index: number): void {
  const w = game();
  try {
    const macros = w?.SugarCube?.Macro?.getHandlers
      ? w.SugarCube.Macro.getHandlers()
      : null;
    // Prefer the in-story widgets when SugarCube's macro API is reachable.
    const wiki = typeof w?.wikifier === 'function' ? w.wikifier : null;
    if (wiki) {
      wiki('initNNPCVirginity', index);
      wiki('initnpcgendersingle', index);
      return;
    }
    void macros;
  } catch (err) {
    logger.warn(`vanilla NPC init widgets unavailable: ${(err as Error)?.message ?? err}`);
  }
  // Fallback: set the minimum fields directly so combat/relationship code never
  // sees undefined on an injected NPC.
  try {
    const V = getV();
    const npc = V?.NPCName?.[index];
    if (!npc) return;
    if (!npc.virginity) npc.virginity = { anal: true, oral: true, penile: false, vaginal: false, kiss: true, handholding: true };
    if (!npc.purity) npc.purity = 0;
    if (!npc.corruption) npc.corruption = 0;
    if (!npc.chastity) npc.chastity = { penis: '', vagina: '', anus: '' };
  } catch { /* best effort */ }
}

/**
 * Vanilla takeover source — builds an AI cast card straight from the game's own
 * NPC data, so the player never has to type a name/look/voice for a canon
 * character. Everything is read-only against the game save.
 *
 * Sources (all inside the running DoL page):
 *  - `setup.NPCNameList`  : ordered NPC names
 *  - `C.npc[name]`        : alias of V.NPCName[index] — love/lust/appearance...
 *  - `setup.NPC_CN_NAME`  : Chinese display name (i18n mod)
 *  - `Widgets speech-X` passage : canon dialogue lines for voice samples
 */
import { newCastId, defaultAppearance, normalizeBreastSize } from '../core/cast.js';
import type { CastCard, FactEntry, VanillaNpcName } from '../core/types.js';

interface GameNpc {
  love?: number;
  lust?: number;
  hairColour?: string;
  eyeColour?: string;
  skincolour?: string;
  skinColour?: string;
  type?: string;
  description?: string;
  pronoun?: number | string;
  teen?: boolean;
  breastsize?: number;
  penissize?: number;
  bottomsize?: number;
  [key: string]: unknown;
}

export interface VanillaNpcInfo {
  name: VanillaNpcName;
  cnName: string;
  love: number | null;
  lust: number | null;
  hasAppearance: boolean;
  hasSpeech: boolean;
  writableLove: boolean;
  writableLust: boolean;
}

const LOVE_WRITABLE = [
  'Avery', 'Bailey', 'Briar', 'Charlie', 'Darryl', 'Doren', 'Eden', 'Gwylan',
  'Harper', 'Jordan', 'Kylar', 'Landry', 'Leighton', 'Mason', 'Morgan', 'River',
  'Robin', 'Sam', 'Sirris', 'Whitney', 'Winter', 'Black Wolf', 'Niki', 'Quinn',
  'Remy', 'Alex', 'Great Hawk', 'Wren', 'Sydney', 'Ivory Wraith', 'Zephyr',
];
const LUST_WRITABLE = [
  'Robin', 'Whitney', 'Eden', 'Kylar', 'Avery', 'Alex', 'Sydney', 'Gwylan',
  'Bailey', 'Leighton', 'Quinn', 'Ivory Wraith', 'Mason',
];

function game(): any {
  try { return window as any; } catch { return null; }
}

function getSetup(): Record<string, any> | null {
  try { return game()?.SugarCube?.setup ?? game()?.setup ?? null; } catch { return null; }
}

function getCNpc(): Record<string, any> | null {
  try { return game()?.C?.npc ?? null; } catch { return null; }
}

/** Passage text lookup that works with SugarCube 2's Story API and the raw DOM. */
export function getPassageText(name: string): string {
  const w = game();
  if (!w) return '';
  try {
    const story = w.SugarCube?.story ?? w.Story;
    const get = story?.get?.bind(story) ?? story?.passage?.bind(story);
    if (typeof get === 'function') {
      const p = get(name);
      if (p && typeof p.text === 'string') return p.text;
    }
  } catch { /* fall through */ }
  try {
    const node = w.document?.querySelector(`tw-passagedata[name="${CSS.escape ? CSS.escape(name) : name}"]`);
    if (node?.textContent) return node.textContent;
  } catch { /* ignore */ }
  return '';
}

export function cnName(name: string): string {
  const setup = getSetup();
  try {
    const fn = setup?.NPC_CN_NAME;
    if (typeof fn === 'function') {
      const value = fn(name);
      if (typeof value === 'string' && value && value !== name) return value;
    }
  } catch { /* ignore */ }
  return name;
}

function getNpc(name: string): GameNpc | null {
  const npcs = getCNpc();
  const n = npcs?.[name];
  return n && typeof n === 'object' ? (n as GameNpc) : null;
}

/** NPC names currently present in the running game. */
export function discoverNpcNames(): string[] {
  const setup = getSetup();
  const list = setup?.NPCNameList;
  if (Array.isArray(list)) return list.filter((n): n is string => typeof n === 'string' && !!n);
  // Fallback: C.npc exposes every NPC as a defined property.
  const npcs = getCNpc();
  return npcs && typeof npcs === 'object' ? Object.keys(npcs) : [];
}

export function describeNpc(name: string): VanillaNpcInfo | null {
  const npc = getNpc(name);
  if (!npc) return null;
  return {
    name: name as VanillaNpcName,
    cnName: cnName(name),
    love: typeof npc.love === 'number' ? npc.love : null,
    lust: typeof npc.lust === 'number' ? npc.lust : null,
    hasAppearance: !!(npc.hairColour || npc.eyeColour || npc.skincolour || npc.skinColour),
    hasSpeech: !!getPassageText(`Widgets speech-${name}`),
    writableLove: LOVE_WRITABLE.includes(name),
    writableLust: LUST_WRITABLE.includes(name),
  };
}

export function listTakeoverSources(): VanillaNpcInfo[] {
  const out: VanillaNpcInfo[] = [];
  for (const name of discoverNpcNames()) {
    const info = describeNpc(name);
    if (info && (info.love !== null || info.lust !== null)) out.push(info);
  }
  return out;
}

/** love → the mod's own initialRelation, derived from vanilla numbers only. */
export function relationFromLove(love: number | null): CastCard['initialRelation'] {
  if (love == null) return 'stranger';
  if (love >= 80) return 'together';
  if (love >= 40) return 'crush';
  if (love >= 10) return 'acquaintance';
  return 'stranger';
}

const COLOUR_WORDS: Record<string, string> = {
  blonde: 'blonde', black: 'black', brown: 'brown', red: 'red', white: 'white',
  pink: 'pink', blue: 'blue', green: 'green', grey: 'grey', silver: 'silver',
  auburn: 'auburn', light: 'light', dark: 'dark', tan: 'tan', pale: 'pale',
  olive: 'olive', gold: 'blonde', golden: 'blonde',
};

function normaliseColour(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const key = value.trim().toLowerCase();
  return COLOUR_WORDS[key] ?? fallback;
}

/**
 * Pull 2–3 short canon lines from the NPC's speech passage.
 * Strips SugarCube macros, keeps quoted dialogue, de-duplicates, ≤ 90 chars.
 */
export function extractVoiceSamples(name: string, limit = 3): string[] {
  const text = getPassageText(`Widgets speech-${name}`);
  if (!text) return [];
  const decoded = text
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&').replace(/<br\s*\/?>/gi, '\n');
  const lines: string[] = [];
  for (const raw of decoded.split('\n')) {
    let line = raw.trim();
    if (!line || line.startsWith('/*') || line.startsWith('<!--')) continue;
    // Keep only lines containing a quoted utterance.
    const quoted = line.match(/"([^"\n]{8,120})"/g);
    if (!quoted) continue;
    line = quoted.map((q) => q.slice(1, -1)).join(' ');
    line = line
      .replace(/<<[^>]*>>/g, '')
      .replace(/<\/?[^>]+>/g, '')
      .replace(/`+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (line.length < 8 || line.length > 90) continue;
    if (lines.some((x) => x === line || x.includes(line) || line.includes(x))) continue;
    lines.push(line);
    if (lines.length >= limit) break;
  }
  return lines;
}

function inferGender(npc: GameNpc): CastCard['gender'] {
  const pronoun = npc.pronoun;
  if (typeof pronoun === 'string') {
    const p = pronoun.toLowerCase();
    if (p === 'male' || p === 'm' || p === 'he') return 'male';
    if (p === 'female' || p === 'f' || p === 'she') return 'female';
  }
  const type = String(npc.type ?? '').toLowerCase();
  if (/wolf|hawk|monster|wraith|zephyr|night/.test(type)) return 'herm';
  return 'female';
}

function inferAge(npc: GameNpc): CastCard['ageBand'] {
  if (npc.teen === true) return 'teen';
  return 'adult';
}

function inferTraits(info: VanillaNpcInfo, npc: GameNpc, voice: string[]): CastCard['traits'] {
  const traits: CastCard['traits'] = [];
  const type = String(npc.type ?? '').trim();
  if (type) {
    traits.push({ tag: type, behavior: `按原版「${type}」身份行事，保持该类型在游戏中的举止与立场。` });
  }
  if (info.love !== null && info.love >= 60) {
    traits.push({ tag: '亲近', behavior: '对玩家已有原版高好感，语气自然亲近，但不越过原版剧情已发生的界限。' });
  } else {
    traits.push({ tag: '克制', behavior: '关系尚未深入，保持礼貌距离，不主动推进亲昵举动。' });
  }
  if (voice.length) {
    traits.push({ tag: '原版语感', behavior: '说话方式向抽取到的原版台词样本靠拢，不套用通用 AI 腔。' });
  }
  return traits.slice(0, 4);
}

function buildFacts(info: VanillaNpcInfo, npc: GameNpc): FactEntry[] {
  const now = Date.now();
  const facts: FactEntry[] = [];
  if (info.love !== null) facts.push({ key: '原版好感', value: String(info.love), at: now, source: 'manual' });
  if (info.lust !== null) facts.push({ key: '原版欲望', value: String(info.lust), at: now, source: 'manual' });
  if (typeof npc.description === 'string' && npc.description.trim()) {
    facts.push({ key: '原版身份描述', value: npc.description.trim().slice(0, 120), at: now, source: 'manual' });
  }
  return facts;
}

/**
 * Common vanilla locations per NPC, used only to make the card playable.
 *
 * Each entry may carry an optional `passage` keyword: the vanilla `$location`
 * is coarse (the whole school is just "school"), so without it a character
 * would show up in every room at that location. The keyword narrows presence
 * to the exact sub-scene, e.g. Sydney only at the school library.
 */
const SPOT_DEFAULTS: Record<string, Array<{ location: string; passage?: string }>> = {
  // Robin's bedroom passage sets $location to "home".
  Robin: [
    { location: 'home', passage: 'Robin Room' },
    { location: 'park' }, { location: 'cafe' },
    { location: 'school', passage: 'Library' },
  ],
  Whitney: [{ location: 'school' }, { location: 'alley' }, { location: 'cafe' }],
  Kylar: [{ location: 'school', passage: 'Library' }, { location: 'forest' }, { location: 'park' }],
  // Sydney works at the school library — not the pool/cafeteria/classrooms.
  Sydney: [
    { location: 'school', passage: 'Library' },
    { location: 'beach' }, { location: 'cafe' },
  ],
  Alex: [{ location: 'farm' }, { location: 'park' }, { location: 'forest' }],
  Eden: [{ location: 'school' }, { location: 'cafe' }],
  Avery: [{ location: 'school' }, { location: 'cafe' }, { location: 'park' }],
};

/**
 * Build a full CastCard from the live game NPC. No user input required.
 * `bindLove`/`bindLust` reflect what <<npcincr>> actually accepts for this NPC.
 */
/**
 * Exact sub-scene keyword for a canon NPC at a given location. Used to
 * backfill older takeover cards that were created before passage filters
 * existed, so e.g. Robin's "home" spot becomes "Robin Room" instead of the
 * whole orphanage. Returns undefined when no narrow scene is known.
 */
export function canonicalPassageFor(vanillaName: string, location: string): string | undefined {
  const defaults = SPOT_DEFAULTS[vanillaName];
  if (!defaults) return undefined;
  const hit = defaults.find((s) => s.location === location && s.passage);
  return hit?.passage;
}

export function buildTakeoverCard(name: string): CastCard | null {
  const info = describeNpc(name);
  const npc = getNpc(name);
  if (!info || !npc) return null;

  const voice = extractVoiceSamples(name);
  const appearance = defaultAppearance();
  appearance.hairColour = normaliseColour(npc.hairColour, appearance.hairColour);
  appearance.eyeColour = normaliseColour(npc.eyeColour, appearance.eyeColour);
  appearance.skinColour = normaliseColour(npc.skincolour ?? npc.skinColour, appearance.skinColour);
  appearance.bodyType = inferGender(npc) === 'male' ? 'male' : 'female';
  // Body numbers come straight from the canon NPC (same fields the game uses
  // for its own models). Missing values fall back to the build-derived default.
  appearance.breastSize = normalizeBreastSize(npc.breastsize, appearance.bodyType, appearance.build);
  if (Number.isFinite(Number(npc.penissize))) appearance.penisSize = Number(npc.penissize);

  const spots = (SPOT_DEFAULTS[name] ?? [{ location: 'park' }, { location: 'cafe' }]).map((s) => ({
    location: s.location,
    ...(s.passage ? { passage: s.passage } : {}),
    slots: ['afternoon' as const, 'evening' as const],
    weight: 5,
  }));

  return {
    id: newCastId(),
    name: info.cnName,
    gender: inferGender(npc),
    ageBand: inferAge(npc),
    occupation: String(npc.type ?? npc.description ?? '').trim() || undefined,
    home: undefined,
    spots,
    appearance,
    romanceable: true,
    meetable: true,
    traits: inferTraits(info, npc, voice),
    speech: {
      sentenceLength: voice.some((v) => v.length > 45) ? 'long' : 'medium',
      honorific: false,
      catchphrases: [],
      bannedWords: [],
    },
    voiceSamples: voice,
    hardLines: [],
    background: `原版角色「${info.cnName}」（${name}）。设定、数值与剧情状态直接承接游戏本体。`,
    initialRelation: relationFromLove(info.love),
    takeover: {
      vanillaName: name as VanillaNpcName,
      bindLove: info.writableLove,
      bindLust: info.writableLust,
    },
    relation: { favor: 0, trust: 0, friction: 0, stage: 'stranger' },
    bannedLocations: [],
    facts: buildFacts(info, npc),
    meta: { version: 1, createdBy: 'takeover', rating: 'mature', createdAt: Date.now() },
  };
}

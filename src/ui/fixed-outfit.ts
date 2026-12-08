/**
 * Fixed, per-character outfits for AILN portraits.
 *
 * Why this exists:
 *  - The vanilla renderer draws clothes from `options.worn`, which the vanilla
 *    `<<modelprepare-player-clothes>>` macro fills from `V.worn` — i.e. whatever
 *    the *player* happens to be wearing. That made every AI portrait change
 *    clothes whenever the player changed outfit, which is wrong.
 *  - Vanilla named NPCs do NOT carry clothing data at all (`setup.baseNNPC` has
 *    no `worn` field), so there is nothing on the canon NPC to inherit.
 *
 * Approach:
 *  - Pick a deterministic outfit from the vanilla wardrobe (`setup.clothes`),
 *    keyed off the card id/name so a given character always wears the same
 *    thing, regardless of the player's state.
 *  - Build the exact `worn[slot]` structures the CanvasModel expects, using the
 *    vanilla `getClothingOptionsItem` helper when available (falls back to a
 *    hand-built equivalent).
 *  - Both taken-over canon characters and newly created characters go through
 *    the same path, so they are treated identically.
 */
import type { CastAppearance } from '../core/types.js';
import { normalizeBreastSize, renderBreastSize } from '../core/cast.js';

function game(): any {
  try { return window as any; } catch { return null; }
}

/** All clothing slots the vanilla renderer reads (getClothingOptions order). */
const WORN_SLOTS = [
  'upper', 'over_upper', 'genitals', 'lower', 'over_lower', 'under_lower',
  'under_upper', 'hands', 'handheld', 'head', 'over_head', 'face', 'neck',
  'legs', 'feet',
] as const;

type Slot = (typeof WORN_SLOTS)[number];

/**
 * Curated outfit recipes keyed by perceived gender. Each entry lists the
 * vanilla `variable` names to look up in `setup.clothes[slot]`. Only slots that
 * are actually clothed are listed; every other slot defaults to `naked`
 * (index 0), which is exactly what a fresh `V.worn` looks like on new game.
 * All names below are confirmed present in the vanilla wardrobe.
 */
interface OutfitRecipe {
  id: string;
  upper: string;
  lower: string;
  under_upper: string;
  under_lower: string;
  feet: string;
  /** Optional extras. */
  legs?: string;
  neck?: string;
}

const FEMALE_OUTFITS: OutfitRecipe[] = [
  { id: 'casual-blouse', upper: 'blouse', lower: 'schoolskirt', under_upper: 'plainbra', under_lower: 'plainpanties', feet: 'schoolshoes' },
  { id: 'school-uniform', upper: 'schoolshirt', lower: 'schoolskirt', under_upper: 'plainbra', under_lower: 'plainpanties', feet: 'schoolshoes', legs: 'stockings' },
  { id: 'sweater', upper: 'sweater', lower: 'shorts', under_upper: 'plainbra', under_lower: 'plainpanties', feet: 'trainers' },
  { id: 'tshirt-jeans', upper: 'tshirt', lower: 'shorts', under_upper: 'plainbra', under_lower: 'plainpanties', feet: 'trainers' },
];

const MALE_OUTFITS: OutfitRecipe[] = [
  { id: 'school-uniform', upper: 'schoolshirt', lower: 'schoolshorts', under_upper: 'naked', under_lower: 'briefs', feet: 'schoolshoes' },
  { id: 'tshirt-shorts', upper: 'tshirt', lower: 'shorts', under_upper: 'naked', under_lower: 'briefs', feet: 'trainers' },
  { id: 'sweater', upper: 'sweater', lower: 'shorts', under_upper: 'naked', under_lower: 'briefs', feet: 'trainers' },
  { id: 'checkered', upper: 'checkered', lower: 'shorts', under_upper: 'naked', under_lower: 'briefs', feet: 'schoolshoes' },
];

/** Stable 32-bit hash (FNV-1a) so the same card always picks the same outfit. */
export function stableHash(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface ResolvedOutfit {
  recipeId: string;
  /** slot -> vanilla variable name */
  variables: Record<string, string>;
}

/**
 * Choose an outfit for a character. `seed` should be a stable id (card id or
 * name) so the choice never changes between renders. Gender comes from the
 * card's bodyType/gender; herm is treated as female-presenting for clothing.
 */
export function resolveOutfit(appearance: CastAppearance | undefined, seed: string, gender?: string): ResolvedOutfit {
  const a = appearance ?? ({} as CastAppearance);
  // Prefer the explicit card gender; fall back to bodyType. Treat herm as
  // female-presenting for clothing.
  const body = String(gender ?? a.bodyType ?? '').toLowerCase();
  const female = body !== 'male' && body !== 'm';
  const pool = female ? FEMALE_OUTFITS : MALE_OUTFITS;
  const hash = stableHash(`${seed}|${body}`);
  const recipe = pool[hash % pool.length];

  const variables: Record<string, string> = {};
  for (const slot of WORN_SLOTS) variables[slot] = 'naked';
  const apply = (slot: Slot, value: string | undefined): void => {
    if (value) variables[slot] = value;
  };
  apply('upper', recipe.upper);
  apply('lower', recipe.lower);
  apply('under_upper', recipe.under_upper);
  apply('under_lower', recipe.under_lower);
  apply('feet', recipe.feet);
  apply('legs', recipe.legs);
  apply('neck', recipe.neck);

  // A card may carry explicit overrides (e.g. imported from a vanilla NPC with
  // known clothing). They take priority over the deterministic default, unless
  // the item cannot be worn by this character's gender (a male NPC stored with
  // a skirt from an older save falls back to the recipe instead of glitching).
  if (a.outfit && typeof a.outfit === 'object') {
    const w = game();
    const setup = w?.SugarCube?.setup ?? w?.setup;
    const sex = clothingSex(body);
    for (const [slot, value] of Object.entries(a.outfit)) {
      if (!(WORN_SLOTS as readonly string[]).includes(slot) || typeof value !== 'string' || !value) continue;
      const list = setup?.clothes?.[slot];
      const item = Array.isArray(list) ? list.find((it: any) => it && it.variable === value) : null;
      if (item && !genderAllowed(item, sex)) continue;
      variables[slot] = value;
    }
  }

  return { recipeId: recipe.id, variables };
}

/**
 * Turn a template from `setup.clothes[slot]` into a fresh WORN item, exactly
 * like the game does on a new game / fresh equip: state 0, full integrity,
 * default exposure. The vanilla clothing macro reads these objects directly
 * (`V.worn[slot].type`, `.exposed`, `.hoodposition`, `.notuck`, ...), so they
 * must look like real worn items rather than raw wardrobe templates.
 */
function makeWornItem(template: any, index: number): Record<string, any> {
  const item: Record<string, any> = { ...template };
  item.index = index;
  // Vanilla fresh-equip state: numeric garments start at 0, string-state ones
  // (trousers "waist", panties "waist"/"thighs", ...) start at their state_base.
  const base = template.state_base ?? template.state;
  item.state = typeof base === 'number' ? base : (typeof base === 'string' && base) ? base : 0;
  item.integrity = Number(template.integrity_max) || Number(template.integrity) || 10;
  item.exposed = Number(template.exposed_base ?? template.exposed) || 0;
  return item;
}

/** All chest slots that draw a separate `breast_img[size]` piece. */
const CHEST_SLOTS = ['under_upper', 'upper', 'over_upper'] as const;

/**
 * Expand one-piece outfits (dresses, overalls, swimsuits, costumes...) the way
 * vanilla equips them: the primary item lists its missing halves in
 * `outfitPrimary`, while the secondary halves point back with `outfitSecondary`.
 * Without this a chosen dress would only fill one slot and the skirt/leg part
 * would stay naked → the garment looks cut in half.
 */
function expandOnePiece(clothes: any, variables: Record<string, string>): void {
  const findTemplate = (slot: string, variable: string | undefined): any => {
    const list = clothes[slot];
    if (!Array.isArray(list) || !variable) return null;
    return list.find((it: any) => it && it.variable === variable) ?? null;
  };
  const variableOfName = (slot: string, name: string): string | null => {
    const list = clothes[slot];
    if (!Array.isArray(list)) return null;
    const wanted = String(name).toLowerCase();
    const tpl = list.find((it: any) => it
      && (String(it.name ?? '').toLowerCase() === wanted || String(it.variable ?? '').toLowerCase() === wanted));
    return tpl?.variable ?? null;
  };

  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const slot of WORN_SLOTS) {
      const tpl = findTemplate(slot, variables[slot]);
      if (!tpl) continue;
      // A secondary half (e.g. "sundress skirt") only exists as part of its
      // primary outfit — promote it so the primary can fill every half.
      if (Array.isArray(tpl.outfitSecondary) && tpl.outfitSecondary.length >= 2) {
        const [pSlot, pName] = tpl.outfitSecondary;
        const pVar = variableOfName(String(pSlot), String(pName));
        if (pVar && variables[pSlot] !== pVar) {
          variables[pSlot] = pVar;
          changed = true;
        }
      }
      if (tpl.outfitPrimary && typeof tpl.outfitPrimary === 'object') {
        for (const [sSlot, sName] of Object.entries(tpl.outfitPrimary)) {
          if (!(WORN_SLOTS as readonly string[]).includes(sSlot)) continue;
          const sVar = variableOfName(sSlot, String(sName));
          if (sVar && variables[sSlot] !== sVar) {
            variables[sSlot] = sVar;
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }
}

/**
 * Build a complete `V.worn`-shaped object for a resolved outfit.
 *
 * This is the "vanilla dressing logic" path: instead of hand-building the
 * renderer's `options.worn`, we hand the game a real worn set and let
 * `<<modelprepare-player-clothes>>` derive everything (chest mode, tuck flags,
 * hood, face layer, wet alpha, custom-colour filters, accessory layers). The
 * hand-built version used to disagree with the macro on those fields, which is
 * what made clothes clip into the body.
 */
export function buildWornState(outfit: ResolvedOutfit): Record<string, any> | null {
  const w = game();
  const setup = w?.SugarCube?.setup ?? w?.setup;
  const clothes = setup?.clothes;
  if (!clothes) return null;

  const clothesIndex = typeof w?.clothesIndex === 'function' ? w.clothesIndex : null;

  const variables: Record<string, string> = { ...outfit.variables };
  expandOnePiece(clothes, variables);

  const worn: Record<string, any> = {};
  for (const slot of WORN_SLOTS) {
    const list = clothes[slot];
    if (!Array.isArray(list) || list.length === 0) continue;
    const variable = variables[slot] || 'naked';
    let template = list.find((it: any) => it && it.variable === variable);
    if (!template) template = list[0]; // wardrobe changed by another mod

    let index = list.indexOf(template);
    if (clothesIndex) {
      try {
        const ci = clothesIndex(slot, template);
        if (Number.isInteger(ci) && ci >= 0 && ci < list.length) index = ci;
      } catch { /* keep indexOf result */ }
    }
    if (!Number.isInteger(index) || index < 0 || index >= list.length) index = 0;
    worn[slot] = makeWornItem(template, index);
  }
  return Object.keys(worn).length ? worn : null;
}

/** Kept for callers/tests that only want the slot map. */
export function buildWornOptions(outfit: ResolvedOutfit): Record<string, any> | null {
  return buildWornState(outfit);
}

/** Human-friendly labels for the clothing slots we let users choose. */
export const OUTFIT_SLOT_LABELS: Record<string, string> = {
  upper: '上衣', over_upper: '外搭', lower: '下装', over_lower: '外裤/裙',
  under_upper: '内衣(上)', under_lower: '内衣(下)', head: '头饰', over_head: '头部外搭',
  face: '面部', neck: '颈部', hands: '手部', handheld: '手持', legs: '腿部', feet: '鞋履',
  genitals: '下体',
};

export interface WardrobeOption { variable: string; label: string; onePiece?: boolean; }

/** Card gender -> vanilla clothing `gender` code. Herm is treated as female-presenting. */
function clothingSex(gender?: string): 'm' | 'f' | null {
  const g = String(gender ?? '').toLowerCase();
  if (g === 'male' || g === 'm') return 'm';
  if (g === 'female' || g === 'f' || g === 'herm' || g === 'h') return 'f';
  return null;
}

/** Items marked `n` (neutral) are wearable by everyone; `m`/`f` are exclusive. */
function genderAllowed(item: any, sex: 'm' | 'f' | null): boolean {
  if (!sex) return true;
  const g = String(item?.gender ?? 'n').toLowerCase();
  return g === 'n' || g === sex;
}

/**
 * Can this chest garment draw anything at the given sprite size?
 * `mainImage !== 0` always has the flat base layer, so it stays visible;
 * `mainImage === 0` (bras, tube tops, pasties) exists ONLY in `breast_img[size]`,
 * so a null entry means the item disappears entirely — hide it from the picker.
 */
function chestPieceDrawable(item: any, spriteSize: number): boolean {
  const map = item?.breast_img;
  if (!map || typeof map !== 'object') return true;
  const art = (map as any)[spriteSize];
  if (art === null || art === undefined) return Number(item?.mainImage) !== 0;
  return true;
}

/**
 * Read the vanilla wardrobe (`setup.clothes`) for a slot and return choices,
 * including `naked` (不穿) as the first option.
 *
 * Mirrors vanilla's own selection rules:
 *  - only neutral items plus the character's own gender (male NPCs never get a
 *    bra or skirt; female NPCs never get a jockstrap),
 *  - secondary halves of a one-piece outfit are hidden (choosing the dress adds
 *    them automatically),
 *  - chest pieces with no sprite at the character's bust size are hidden.
 */
export function listWardrobe(slot: string, gender?: string, breastSize?: number): WardrobeOption[] {
  const w = game();
  const setup = w?.SugarCube?.setup ?? w?.setup;
  const list = setup?.clothes?.[slot];
  const sex = clothingSex(gender);
  const chestSlot = (CHEST_SLOTS as readonly string[]).includes(slot);
  const spriteSize = breastSize === undefined || breastSize === null
    ? null
    : renderBreastSize(normalizeBreastSize(breastSize));
  const out: WardrobeOption[] = [];
  if (!Array.isArray(list)) return [{ variable: 'naked', label: '不穿' }];
  for (const item of list) {
    if (!item || typeof item.variable !== 'string') continue;
    if (item.outfitSecondary) continue;
    if (!genderAllowed(item, sex)) continue;
    if (chestSlot && spriteSize !== null && !chestPieceDrawable(item, spriteSize)) continue;
    const variable = item.variable;
    const raw = String(item.name_cap ?? item.name ?? variable);
    const onePiece = Number(item.one_piece) === 1 || !!item.outfitPrimary;
    out.push({
      variable,
      label: variable === 'naked' ? '不穿' : (onePiece ? `${raw}（套装）` : raw),
      onePiece,
    });
  }
  return out.length ? out : [{ variable: 'naked', label: '不穿' }];
}

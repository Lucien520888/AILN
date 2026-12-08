/** Cast card helpers: id generation, defaults, validation, stage math. */

import { STAGE_THRESHOLDS } from './constants.js';
import type { CastCard, RelationStage, Settings, Acquaintance, MemoryEntry } from './types.js';

/** Permanent id; renaming must never change it (§4 世界层). */
export function newCastId(): string {
  return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export function defaultAppearance(): CastCard['appearance'] {
  return {
    hairStyle: 'default',
    hairColour: 'brown',
    eyeColour: 'brown',
    skinColour: 'light',
    bodyType: 'female',
    build: 'average',
    breastSize: 4,
    height: 165,
    outfit: {},
  };
}

/**
 * Vanilla breast size index (0–12, same scale as `V.player.breastsize` /
 * `setup.breastsizes`). Rendering maps it onto the 0–6 sprite index.
 */
export const BREAST_SIZE_LABELS: Record<string, string> = {
  0: '平胸',
  1: '萌芽',
  2: '微小',
  3: '偏小',
  4: '挺拔',
  5: '适中',
  6: '丰满',
  7: '大',
  8: '饱满',
  9: '巨大',
  10: '超大',
  11: '巨型',
  12: '极端',
};

/** 胸围选项的字符串值（0–12），给下拉框用。 */
export const BREAST_SIZE_VALUES: string[] = Array.from({ length: 13 }, (_, i) => String(i));

/** Default bust by gender/build, used for cards that never set one. */
export function defaultBreastSize(gender?: string, build?: string): number {
  const g = String(gender ?? '').toLowerCase();
  if (g === 'male' || g === 'm') return 0;
  switch (build) {
    case 'slim': return 2;
    case 'curvy': return 6;
    case 'heavy': return 8;
    default: return 4;
  }
}

/** Clamp an authored/NPC value onto the vanilla 0–12 scale, falling back to the build default. */
export function normalizeBreastSize(value: unknown, gender?: string, build?: string): number {
  const n = Number(value);
  if (Number.isFinite(n)) return Math.max(0, Math.min(12, Math.round(n)));
  return defaultBreastSize(gender, build);
}

/** Vanilla 0–12 breast size -> sprite index 0–6 (same table the body macro uses). */
const RENDER_BREAST_MAP = [0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 5, 5, 6];
export function renderBreastSize(vanilla: number): number {
  const i = Math.max(0, Math.min(12, Math.round(Number(vanilla) || 0)));
  return RENDER_BREAST_MAP[i];
}

/** A blank card with every required field at a safe default. */
export function createBlankCard(settings?: Settings): CastCard {
  return {
    id: newCastId(),
    name: '',
    gender: 'female',
    ageBand: 'young',
    occupation: '',
    home: '',
    spots: [],
    appearance: defaultAppearance(),
    romanceable: true,
    meetable: true,
    traits: [],
    speech: { sentenceLength: 'medium', honorific: false, catchphrases: [], bannedWords: [] },
    hardLines: [],
    initialRelation: 'stranger',
    relation: { favor: 0, trust: 0, friction: 0, stage: 'stranger' },
    bannedLocations: [],
    facts: [],
    meta: {
      version: 1,
      createdBy: 'manual',
      rating: settings?.defaultRating ?? 'mature',
      createdAt: Date.now(),
    },
  };
}

export interface ValidationResult {
  ok: boolean;
  missing: string[];
}

/**
 * Minimum playable card (§4): 姓名、性别、一个性格底色、说话风格、初见设定、常驻地点.
 * Everything else may be filled by the model.
 */
export function validateMinimal(card: Partial<CastCard>): ValidationResult {
  const missing: string[] = [];
  if (!card.name?.trim()) missing.push('姓名');
  if (!card.gender) missing.push('性别');
  if (!card.traits?.length || !card.traits[0]?.tag?.trim()) missing.push('性格底色');
  if (!card.speech?.sentenceLength) missing.push('说话风格');
  if (!card.initialRelation) missing.push('初见设定');
  if (!card.spots?.length) missing.push('常驻地点');
  return { ok: missing.length === 0, missing };
}

/** Fill gaps on a model-generated or imported card so downstream code never sees undefined. */
export function normalizeCard(input: Partial<CastCard>, settings?: Settings): CastCard {
  const base = createBlankCard(settings);
  const card: CastCard = {
    ...base,
    ...input,
    id: input.id || base.id,
    appearance: { ...base.appearance, ...(input.appearance ?? {}) },
    speech: { ...base.speech, ...(input.speech ?? {}) },
    relation: { ...base.relation, ...(input.relation ?? {}) },
    meta: { ...base.meta, ...(input.meta ?? {}) },
    traits: Array.isArray(input.traits) ? input.traits.filter((t) => t && t.tag) : [],
    hardLines: Array.isArray(input.hardLines) ? input.hardLines : [],
    spots: Array.isArray(input.spots) ? input.spots.filter((s) => s && s.location) : [],
    bannedLocations: Array.isArray(input.bannedLocations) ? input.bannedLocations : [],
    facts: Array.isArray(input.facts) ? input.facts.filter((f) => f && f.key) : [],
  };

  // Trim + clamp model output.
  card.name = String(card.name || '').trim().slice(0, 24);
  if (!['slim', 'average', 'curvy', 'heavy'].includes(card.appearance.build)) card.appearance.build = 'average';
  card.appearance.breastSize = normalizeBreastSize(card.appearance.breastSize, card.gender, card.appearance.build);
  card.traits = card.traits.slice(0, 4);
  card.speech.catchphrases = (card.speech.catchphrases ?? []).slice(0, 3);
  card.speech.bannedWords = (card.speech.bannedWords ?? []).slice(0, 12);
  card.hardLines = card.hardLines.slice(0, 8);
  card.relation.favor = clamp(card.relation.favor, -100, 100);
  card.relation.trust = clamp(card.relation.trust, 0, 100);
  card.relation.friction = clamp(card.relation.friction, 0, 100);
  card.relation.stage = computeStage(card.relation);
  if (!card.meta.createdAt) card.meta.createdAt = Date.now();
  if (!card.meta.rating) card.meta.rating = settings?.defaultRating ?? 'mature';
  return card;
}

export function clamp(v: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

/**
 * Stage is decided by code, never announced by the model (§9).
 * Broken wins over everything else.
 */
export function computeStage(rel: { favor: number; friction: number }): RelationStage {
  if (rel.friction >= 70 || rel.favor <= STAGE_THRESHOLDS.broken) return 'broken';
  if (rel.favor >= STAGE_THRESHOLDS.together && rel.friction < 40) return 'together';
  if (rel.favor >= STAGE_THRESHOLDS.ambiguous) return 'ambiguous';
  if (rel.favor >= STAGE_THRESHOLDS.familiar) return 'familiar';
  return 'stranger';
}

/** Three-state acquaintance (§6.1). */
export function computeAcquaintance(memory: MemoryEntry | null, favor: number): Acquaintance {
  const meets = memory?.vanilla?.['__meetCount'];
  const meetCount = typeof meets === 'number' ? meets : memory?.recent?.length ? 1 : 0;
  if (!memory || meetCount <= 0) return 'unmet';
  if (meetCount >= 3 && favor >= STAGE_THRESHOLDS.familiar) return 'known';
  return 'met';
}

export const STAGE_LABEL: Record<RelationStage, string> = {
  stranger: '陌生',
  familiar: '熟悉',
  ambiguous: '暧昧',
  together: '确定',
  broken: '破裂',
};

export const GENDER_LABEL: Record<string, string> = {
  male: '男',
  female: '女',
  herm: '双性',
};

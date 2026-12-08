/**
 * Share cards (§12).
 *
 * Two sizes:
 * - light: world identity + personality layer + appearance + 初见, enough to
 *   recreate the character anywhere, no private continuity
 * - full: light + milestones/summary + thumbnail, for moving one's own save
 *
 * Hard rule (§22-5): **no key material ever leaves the mod**. Model keys live
 * in IndexedDB, and the export walks the object stripping any suspicious field
 * anyway, so a bug elsewhere cannot leak one through a share card.
 */
import { newCastId, normalizeCard } from './cast.js';
import { nativeStringify } from '../utils/safe-json.js';
import type { CastAssets, CastCard, MemoryEntry, Milestone, Settings } from './types.js';

export type ShareFormat = 'light' | 'full';

export interface CardShare {
  kind: 'ailn-card';
  format: ShareFormat;
  exportedAt: number;
  card: Partial<CastCard>;
  /** Only in full cards. */
  memory?: { milestones: Milestone[]; summary: string };
  /** Only in full cards. */
  thumb?: string;
}

const SECRET_KEY_PATTERN = /(api[-_]?key|access[-_]?key|secret|token|password|bearer)/i;

/** Recursively drop key-like fields. Returns a new object; input is untouched. */
export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripSecrets(v)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(k)) continue;
      if (typeof v === 'string' && SECRET_KEY_PATTERN.test(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out as T;
  }
  return value;
}

function lightOf(card: CastCard): Partial<CastCard> {
  return {
    // Kept only for provenance (`meta.sourceId`); the importer regenerates it.
    id: card.id,
    name: card.name,
    gender: card.gender,
    ageBand: card.ageBand,
    occupation: card.occupation,
    home: card.home,
    spots: card.spots,
    appearance: card.appearance,
    romanceable: card.romanceable,
    meetable: card.meetable,
    traits: card.traits,
    speech: card.speech,
    emotion: card.emotion,
    hardLines: card.hardLines,
    background: card.background,
    voiceSamples: card.voiceSamples,
    initialRelation: card.initialRelation,
    takeover: card.takeover,
    // Facts travel with the character: they are her canon, not private history.
    facts: card.facts,
    meta: {
      version: card.meta.version,
      rating: card.meta.rating,
      createdBy: card.meta.createdBy,
      createdAt: card.meta.createdAt,
    },
  };
}

export function exportLight(card: CastCard): CardShare {
  return stripSecrets<CardShare>({
    kind: 'ailn-card',
    format: 'light',
    exportedAt: Date.now(),
    card: lightOf(card),
  });
}

export function exportFull(card: CastCard, memory: MemoryEntry | null, assets: CastAssets | null): CardShare {
  return stripSecrets<CardShare>({
    kind: 'ailn-card',
    format: 'full',
    exportedAt: Date.now(),
    card: { ...lightOf(card), id: card.id, relation: card.relation, bannedLocations: card.bannedLocations },
    memory: {
      milestones: (memory?.milestones ?? []).slice(-40),
      summary: memory?.summary ?? '',
    },
    thumb: assets?.thumb,
  });
}

export function serializeShare(share: CardShare): string {
  return nativeStringify(share);
}

export function parseShare(text: string): CardShare {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('不是有效的分享卡 JSON');
  }
  const share = data as CardShare;
  if (!share || share.kind !== 'ailn-card' || !share.card || typeof share.card.name !== 'string') {
    throw new Error('分享卡缺少 kind / 姓名');
  }
  return share;
}

export interface ImportResult {
  card: CastCard;
  memory?: MemoryEntry;
  thumb?: string;
  sourceId?: string;
}

/**
 * Import keeps the character but **regenerates the id** (§12), so a card can be
 * imported twice without overwriting the original. The old id is kept in
 * `meta.sourceId` for provenance only.
 */
export function importShare(share: CardShare, settings?: Settings): ImportResult {
  const sourceId = share.card.id;
  const card = normalizeCard({ ...share.card, id: newCastId() }, settings);
  card.meta.createdBy = 'import';
  card.meta.sourceId = sourceId;
  // A light card carries no history: start from a clean stranger state.
  if (share.format === 'light') {
    card.relation = { favor: 0, trust: 0, friction: 0, stage: 'stranger' };
  }

  return {
    card,
    memory: share.memory
      ? { milestones: share.memory.milestones ?? [], summary: share.memory.summary ?? '', recent: [] }
      : undefined,
    thumb: share.thumb,
    sourceId,
  };
}

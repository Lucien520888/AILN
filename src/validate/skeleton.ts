/**
 * Skeleton contract + validator (A1).
 *
 * The JSON in `data/skeletons/` is the source of truth; this module validates it
 * **at load time** and refuses to load a broken skeleton instead of letting a
 * half-defined story reach the player.
 */
import { Logger } from '../utils/logger.js';
import { SKELETON_DATA } from '../generated/skeleton-data.js';
import type { CastCard, RelationStage } from '../core/types.js';

const logger = new Logger('Skeleton');

export type SkeletonType = 'daily' | 'progress' | 'conflict' | 'care' | 'gift' | 'outsider';
export type Reusable = 'high' | 'limited' | 'once';

export const SKELETON_TYPES: SkeletonType[] = ['daily', 'progress', 'conflict', 'care', 'gift', 'outsider'];
export const REUSABLE_VALUES: Reusable[] = ['high', 'limited', 'once'];

/** Per-turn caps from §9. `bond/trust/friction` are our own numbers. */
export const EFFECT_CAPS: Record<string, number> = {
  bond: 5, trust: 3, friction: 4,
  mental: 2, tiredness: 2,
  money: 20, fame: 1,
  love: 3, lust: 3,
};

export const EFFECT_KEYS = Object.keys(EFFECT_CAPS) as EffectKey[];
export type EffectKey = 'bond' | 'trust' | 'friction' | 'mental' | 'tiredness' | 'money' | 'fame' | 'love' | 'lust';
export type Effects = Partial<Record<EffectKey, number>>;

export interface SkeletonOption {
  id: string;
  text: string;
  hint?: string;
  effects?: Effects;
  reason?: string;
}

export interface SkeletonNode {
  id: string;
  scene: string;
  /** Empty slot the model fills; template mode renders `fallbackText[nodeId]`. */
  npcSlot: string;
  options: SkeletonOption[];
}

export interface SkeletonGate {
  bond?: number;
  trust?: number;
  frictionMax?: number;
  stages?: RelationStage[];
}

export interface SkeletonDef {
  id: string;
  type: SkeletonType;
  title: string;
  reusable: Reusable;
  gate?: SkeletonGate;
  places?: string[];
  times?: string[];
  cooldownDays: number;
  nodes: SkeletonNode[];
  fallbackText: Record<string, string>;
}

const STAGES: RelationStage[] = ['stranger', 'familiar', 'ambiguous', 'together', 'broken'];

export interface SkeletonValidation {
  ok: boolean;
  problems: string[];
}

/** Validate one raw object. Never throws. */
export function validateSkeleton(raw: unknown): SkeletonValidation {
  const problems: string[] = [];
  const s = raw as SkeletonDef;
  if (!s || typeof s !== 'object') return { ok: false, problems: ['不是对象'] };

  if (!s.id || !/^skel_[a-z0-9_]+$/.test(s.id)) problems.push('id 必须形如 skel_xxx');
  if (!SKELETON_TYPES.includes(s.type)) problems.push(`type 非法：${s.type}`);
  if (!REUSABLE_VALUES.includes(s.reusable)) problems.push(`reusable 非法：${s.reusable}`);
  if (!s.title) problems.push('缺少 title');
  if (typeof s.cooldownDays !== 'number' || s.cooldownDays < 0) problems.push('cooldownDays 必须是非负数字');

  const nodes = Array.isArray(s.nodes) ? s.nodes : [];
  if (nodes.length < 1) problems.push('nodes 至少 1 个');
  const nodeIds = new Set<string>();
  for (const n of nodes) {
    if (!n?.id) { problems.push('节点缺少 id'); continue; }
    if (nodeIds.has(n.id)) problems.push(`节点 id 重复：${n.id}`);
    nodeIds.add(n.id);
    if (!n.scene) problems.push(`${n.id} 缺少 scene`);
    if (!n.npcSlot) problems.push(`${n.id} 缺少 npcSlot`);
    const opts = Array.isArray(n.options) ? n.options : [];
    if (opts.length < 2) problems.push(`${n.id} 选项少于 2 个`);
    const optIds = new Set<string>();
    for (const o of opts) {
      if (!o?.id) { problems.push(`${n.id} 选项缺少 id`); continue; }
      if (optIds.has(o.id)) problems.push(`${n.id} 选项 id 重复：${o.id}`);
      optIds.add(o.id);
      if (!o.text) problems.push(`${n.id}/${o.id} 缺少 text`);
      for (const [k, v] of Object.entries(o.effects ?? {})) {
        const cap = EFFECT_CAPS[k];
        if (cap == null) problems.push(`${n.id}/${o.id} effects 字段不在白名单：${k}`);
        else if (!Number.isFinite(Number(v)) || Math.abs(Number(v)) > cap) {
          problems.push(`${n.id}/${o.id} ${k}=${v} 超过单次上限 ±${cap}`);
        }
      }
    }
  }

  const fallback = s.fallbackText ?? {};
  for (const id of nodeIds) {
    if (typeof fallback[id] !== 'string' || !fallback[id]) problems.push(`${id} 缺少 fallbackText`);
  }
  for (const key of Object.keys(fallback)) {
    if (!nodeIds.has(key)) problems.push(`fallbackText 存在未知节点 ${key}`);
  }

  if (s.reusable === 'once') {
    if (!s.gate) problems.push('once 骨架必须有 gate');
    else if (s.gate.bond == null && s.gate.trust == null) problems.push('once 骨架的 gate 至少要有一个数值门槛');
  }
  if (s.gate?.stages && s.gate.stages.some((st) => !STAGES.includes(st))) problems.push('gate.stages 含非法阶段');
  if (s.gate?.frictionMax != null && !Number.isFinite(s.gate.frictionMax)) problems.push('gate.frictionMax 必须为数字');

  if (s.type === 'conflict') {
    const hasCooling = nodes.some((n) => (n.options ?? []).some((o) => (o.effects?.friction ?? 0) < 0));
    if (!hasCooling) problems.push('conflict 骨架必须带和好路径（至少一个降低 friction 的选项）');
  }

  return { ok: problems.length === 0, problems };
}

export interface LoadedSkeletons {
  valid: SkeletonDef[];
  rejected: Array<{ id: string; problems: string[] }>;
}

/** Startup load: invalid skeletons are logged and excluded. */
export function loadSkeletons(raw: unknown[] = SKELETON_DATA): LoadedSkeletons {
  const valid: SkeletonDef[] = [];
  const rejected: Array<{ id: string; problems: string[] }> = [];
  for (const item of raw) {
    const check = validateSkeleton(item);
    if (check.ok) {
      valid.push(item as SkeletonDef);
    } else {
      const id = String((item as any)?.id ?? '(no id)');
      rejected.push({ id, problems: check.problems });
      logger.warn(`skeleton rejected ${id}: ${check.problems.join('；')}`);
    }
  }
  if (valid.length !== raw.length) {
    logger.error(`skeleton load: ${valid.length}/${raw.length} valid, ${rejected.length} rejected`);
  }
  return { valid, rejected };
}

const LOADED = loadSkeletons();

export function allSkeletons(): SkeletonDef[] { return LOADED.valid; }
export function rejectedSkeletons() { return LOADED.rejected; }

/** Gate check only (bond/trust/friction/stage). */
export function passesGate(card: CastCard, s: SkeletonDef): boolean {
  const g = s.gate;
  if (!g) return true;
  if (g.bond != null && card.relation.favor < g.bond) return false;
  if (g.trust != null && card.relation.trust < g.trust) return false;
  if (g.frictionMax != null && card.relation.friction > g.frictionMax) return false;
  if (g.stages?.length && !g.stages.includes(card.relation.stage)) return false;
  return true;
}

/**
 * Scene gate for the in-scene "随机剧情" button: relationship gate PLUS the
 * skeleton's own `places` / `times` whitelists. The 30 shipped skeletons all
 * carry these fields but `passesGate` never used them; this is the missing
 * wiring that makes a story eligible only in the right location/time.
 *
 * An empty/missing whitelist means "any", so manual story browsing (which uses
 * passesGate alone) is unchanged. Case-insensitive to tolerate modded location
 * keys.
 */
export function passesSceneGate(
  card: CastCard,
  s: SkeletonDef,
  location: string,
  slot: string,
): boolean {
  if (!passesGate(card, s)) return false;
  const places = s.places;
  if (Array.isArray(places) && places.length > 0) {
    const here = String(location ?? '').toLowerCase();
    if (!places.some((p) => String(p).toLowerCase() === here)) return false;
  }
  const times = s.times;
  if (Array.isArray(times) && times.length > 0) {
    if (!times.some((t) => String(t).toLowerCase() === String(slot ?? '').toLowerCase())) return false;
  }
  return true;
}

/** Skeleton lookup for tests / UI selectors. */
export function getSkeleton(id: string): SkeletonDef | null {
  return LOADED.valid.find((s) => s.id === id) ?? null;
}

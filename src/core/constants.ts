/** Mod identity & shared constants. */

import type { TimeSlot } from './types.js';

export const MOD_NAME = 'AILN';
export const MOD_VERSION = '0.7.9';
export const MOD_ID = 'ailn';

/** CSS namespace — every injected class name starts with this. */
export const CSS_PREFIX = 'ailn-';

/** Current save schema version (§14 版本迁移). v2: channel on memory entries, facts table. */
export const SCHEMA_VERSION = 2;

/** IndexedDB (browser-only, never travels with the save). */
export const IDB_DB = 'ailn-db';
export const IDB_STORE = 'settings';
export const IDB_IMAGE_KEY = 'image-model';
/** Standalone text-model config (fallback when DOLI is absent). */
export const IDB_TEXT_KEY = 'text-model';
/** User override for the built-in chat system instruction. */
export const IDB_PROMPT_KEY = 'chat-system-prompt';

/** Story variable that holds our whole namespace. */
export const SV_KEY = 'aili';

/** Random story node count (§8.3). */
export const NODE_MIN = 3;
export const NODE_MAX = 8;
export const NODE_SEGMENT_THRESHOLD = 6;

/** Default daily limit (§8.4). */
export const DEFAULT_DAILY_LIMIT = 2;

/** Milestone compaction threshold (§4 记忆层). */
export const MILESTONE_MAX_LENGTH = 40;
export const MILESTONE_COMPACT_AT = 20;

/** Recent dialogue window kept verbatim (§4/§7). */
export const RECENT_TURNS = 8;

/** Dry-run records kept in `runtime` (§9.2). */
export const DRY_RUN_LIMIT = 20;

/** 自留事实表 cap — beyond this, oldest entries are dropped. */
export const FACTS_LIMIT = 40;

/**
 * Legacy allowlist kept for old saves / threshold tables only.
 * Takeover itself is dynamic: any named NPC exposed by `setup.NPCNameList`
 * can be taken over. See `world/takeover-source.ts`.
 */
export const TAKEOVER_ALLOWLIST = ['Robin', 'Whitney', 'Kylar', 'Sydney', 'Alex'] as const;

/**
 * Numeric adjudication caps (§9 数值裁决表).
 *
 * `perTurn` / `perDay` are absolute caps; a missing `perDay` means the target is
 * forbidden outright in this phase (see `forbidden`).
 */
export interface StatCap {
  perTurn: number;
  perDay: number;
  /** Requires an in-story reason, otherwise dropped. */
  needsReason?: boolean;
  note?: string;
}

export const STAT_CAPS: Record<string, StatCap> = {
  player_mental: { perTurn: 2, perDay: 6, note: '精神/疲惫 ±2 / ±6' },
  player_money: { perTurn: 20, perDay: 50, needsReason: true, note: '金钱必须有剧情内理由' },
  player_fame: { perTurn: 1, perDay: 3, note: '只动聚合值' },
  npc_love: { perTurn: 3, perDay: 5, note: '写入前查阈值护栏' },
  npc_lust: { perTurn: 3, perDay: 5, note: '写入前查阈值护栏' },
  custom_favor: { perTurn: 5, perDay: 10 },
  custom_trust: { perTurn: 3, perDay: 10 },
  custom_friction: { perTurn: 4, perDay: 10 },
};

/** Targets that must never be written by the AI (§9 禁止项). */
export const FORBIDDEN_TARGETS = [
  'disease',
  'infection',
  'quest_progress',
  'event_progress',
  'event_flags',
  'other_npc_stats',
  'inventory',
  'datetime',
] as const;

/** Relation stage thresholds (§4 关系层: 陌生→熟悉→暧昧→确定→破裂). */
export const STAGE_THRESHOLDS = {
  familiar: 25,
  ambiguous: 55,
  together: 80,
  broken: -20,
} as const;

/** Five in-world slots, used by encounter / appointment rules (§6.2/§6.3). */
export const TIME_SLOTS: TimeSlot[] = ['dawn', 'morning', 'afternoon', 'evening', 'night'];

export const SLOT_LABEL: Record<TimeSlot, string> = {
  dawn: '清晨',
  morning: '上午',
  afternoon: '下午',
  evening: '傍晚',
  night: '夜里',
};

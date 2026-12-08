/**
 * Version migration chain (§14 rule 3).
 *
 * Each step upgrades exactly one version. Never delete data blindly: unknown
 * fields are carried over, and an unknown schemaVersion triggers read-only safe
 * mode (handled by the namespace layer) instead of a rewrite.
 */
import { Logger } from '../utils/logger.js';
import { SCHEMA_VERSION } from './constants.js';
import type { AiliRoot } from './types.js';

const logger = new Logger('Migrate');

type MigrationStep = (root: any) => any;

/**
 * `MIGRATIONS[n]` upgrades a root with `schemaVersion === n` to `n + 1`.
 */
const MIGRATIONS: Record<number, MigrationStep> = {
  /**
   * v1 → v2 (§22 items 4 / 11 / 12):
   * - memory milestones become objects carrying `channel`
   * - recent turns gain `channel: 'meet'`
   * - cards gain `facts: []` and `appearance.build`
   * - runtime gains `appointments: []` and `dryRuns: []`
   */
  1: (root) => {
    const memory = { ...(root.memory ?? {}) };
    for (const [id, entry] of Object.entries<any>(memory)) {
      const milestones = Array.isArray(entry?.milestones)
        ? entry.milestones.map((m: any) =>
            typeof m === 'string'
              ? { text: String(m).slice(0, 40), channel: 'meet', at: 0 }
              : m,
          )
        : [];
      const recent = Array.isArray(entry?.recent)
        ? entry.recent.map((t: any) => ({ ...t, channel: t?.channel ?? 'meet' }))
        : [];
      memory[id] = { ...entry, milestones, recent, summary: entry?.summary ?? '' };
    }

    const cast = { ...(root.cast ?? {}) };
    for (const [id, card] of Object.entries<any>(cast)) {
      cast[id] = {
        ...card,
        facts: Array.isArray(card?.facts) ? card.facts : [],
        bannedLocations: Array.isArray(card?.bannedLocations) ? card.bannedLocations : [],
        appearance: { ...(card?.appearance ?? {}), build: card?.appearance?.build ?? 'average' },
      };
    }

    const runtime = {
      ...(root.runtime ?? {}),
      appointments: Array.isArray(root.runtime?.appointments) ? root.runtime.appointments : [],
      dryRuns: Array.isArray(root.runtime?.dryRuns) ? root.runtime.dryRuns : [],
    };

    return { ...root, schemaVersion: 2, cast, memory, runtime };
  },
};

export interface MigrationResult {
  root: AiliRoot;
  from: number;
  to: number;
  /** True when the stored version is ahead of this build — caller must go read-only. */
  unknownVersion: boolean;
}

export function migrateRoot(raw: AiliRoot): MigrationResult {
  const from = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 1;

  if (from > SCHEMA_VERSION) {
    logger.warn(`Stored schemaVersion ${from} > supported ${SCHEMA_VERSION} — entering read-only safe mode`);
    return { root: raw, from, to: from, unknownVersion: true };
  }

  let cursor: any = raw;
  let version = from;
  while (version < SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) {
      logger.error(`Missing migration step ${version} -> ${version + 1}; data kept as-is`);
      break;
    }
    cursor = step(cursor);
    version += 1;
    cursor.schemaVersion = version;
    logger.info(`Migrated schema ${version - 1} -> ${version}`);
  }

  return { root: cursor as AiliRoot, from, to: version, unknownVersion: false };
}

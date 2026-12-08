/**
 * Save namespace `$aili` — the single owner of persistent mod data (§14).
 *
 * Copy-on-write discipline (§14 v0.2: "拷贝只做要写的那支子树"):
 * - reads never clone; the UI must treat returned objects as read-only
 * - every writer clones exactly the subtree it changes, then swaps the key
 * - migration is itself copy-on-write, so reading a v1 save never rewrites it
 * - unknown `schemaVersion` → read-only safe mode: no write, no delete
 */
import { Logger } from '../utils/logger.js';
import { nativeParse, nativeStringify } from '../utils/safe-json.js';
import { SCHEMA_VERSION, SV_KEY, DEFAULT_DAILY_LIMIT, DRY_RUN_LIMIT } from './constants.js';
import { migrateRoot } from './migrate.js';
import type {
  AiliRoot, CastCard, Settings, MemoryEntry, RuntimeState, CastAssets, DryRunRecord,
} from './types.js';

const logger = new Logger('Namespace');

let readOnly = false;
let readOnlyReason = '';
let initialised = false;

export function isReadOnly(): boolean { return readOnly; }
export function getReadOnlyReason(): string { return readOnlyReason; }

function setReadOnly(reason: string): void {
  if (!readOnly) logger.warn(`Read-only safe mode: ${reason}`);
  readOnly = true;
  readOnlyReason = reason;
}

// ── SugarCube access ─────────────────────────────────────────

function getV(): Record<string, any> | null {
  try { return (window as any).SugarCube?.State?.variables ?? null; } catch { return null; }
}

function dayKey(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// ── Defaults ─────────────────────────────────────────────────

/**
 * Browser-level master switch (`localStorage`), so the mod can be turned on/off
 * from the title screen — before any save exists. New games seed `settings.enabled`
 * from this value; in-game toggles write it back to stay consistent.
 */
const GLOBAL_ENABLED_KEY = 'ailn.masterEnabled';

/**
 * Full settings mirror in `localStorage`, so preferences (允许写入数值、节点数、
 * 分级……) survive switching saves and restarting the game. The save copy still
 * exists for compatibility, but the global mirror wins when present.
 */
const GLOBAL_SETTINGS_KEY = 'ailn.settings';

export function getGlobalEnabled(): boolean {
  try {
    const raw = (window as any).localStorage?.getItem(GLOBAL_ENABLED_KEY);
    return raw === null || raw === undefined ? true : raw !== '0';
  } catch {
    return true;
  }
}

export function setGlobalEnabled(on: boolean): void {
  try {
    (window as any).localStorage?.setItem(GLOBAL_ENABLED_KEY, on ? '1' : '0');
  } catch {
    /* private mode / quota — the save-scoped flag still works in game */
  }
}

function readGlobalSettings(): Partial<Settings> | null {
  try {
    const raw = (window as any).localStorage?.getItem(GLOBAL_SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeGlobalSettings(settings: Settings): void {
  try {
    (window as any).localStorage?.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(settings));
    (window as any).localStorage?.setItem(GLOBAL_ENABLED_KEY, settings.enabled ? '1' : '0');
  } catch {
    /* private mode / quota — the save-scoped copy still works in game */
  }
}

export function defaultSettings(): Settings {
  return {
    enabled: getGlobalEnabled(),
    enableFloatButton: true,
    dailyLimit: DEFAULT_DAILY_LIMIT,
    defaultNodes: 3,
    defaultRating: 'mature',
    allowStatWrite: false,
    enablePortrait: false,
    pregnancyWarning: true,
  };
}

export function defaultRuntime(): RuntimeState {
  return {
    dayKey: dayKey(),
    dailyCount: 0,
    cooldowns: {},
    lastMeet: {},
    lastSettle: '',
    dailyStats: {},
    storyRuns: {},
    appointments: [],
    dryRuns: [],
    flags: {},
  };
}

export function emptyRoot(): AiliRoot {
  return {
    schemaVersion: SCHEMA_VERSION,
    // A brand-new save still inherits the player's global preferences.
    settings: { ...defaultSettings(), ...(readGlobalSettings() ?? {}) },
    cast: {},
    memory: {},
    runtime: defaultRuntime(),
    assets: {},
  };
}

/** Pure: returns the same root when the day has not changed. */
export function rollDay(root: AiliRoot): AiliRoot {
  const key = dayKey();
  if (root.runtime.dayKey === key) return root;
  return {
    ...root,
    runtime: { ...root.runtime, dayKey: key, dailyCount: 0 },
  };
}

// ── Read / write ─────────────────────────────────────────────

/** Deep clone using the *native* JSON methods (SugarCube patches the global ones). */
export function clone<T>(v: T): T {
  return nativeParse(nativeStringify(v)) as T;
}

/** RAW namespace object — never mutate it outside the writers below. */
function rawRoot(): any | null {
  return getV()?.[SV_KEY] ?? null;
}

/**
 * Assemble a usable root from the raw save. Defaults are filled in memory only;
 * persisting happens in `ensureInit()`, which runs once per page.
 */
export function readRoot(): AiliRoot | null {
  const V = getV();
  if (!V) {
    logger.debug('SugarCube state unavailable');
    return null;
  }

  const raw = rawRoot();
  if (!raw || typeof raw !== 'object') return emptyRoot();

  let root: AiliRoot;
  try {
    const result = migrateRoot(raw as AiliRoot); // copy-on-write inside
    root = result.root;
    if (result.unknownVersion) {
      setReadOnly(`save uses schemaVersion ${result.from}, build supports ${SCHEMA_VERSION}`);
    }
  } catch (e) {
    logger.error('Failed to parse $aili, falling back to defaults (data untouched)', e);
    setReadOnly('namespace failed to parse');
    return emptyRoot();
  }

  // Fill missing top-level sections without touching unknown ones (§14 rule 2).
  // Order: defaults → save copy → global mirror. The global mirror wins so a
  // preference set once applies to every save and survives a restart.
  const settings = { ...defaultSettings(), ...(root.settings ?? {}), ...(readGlobalSettings() ?? {}) };
  const runtime = { ...defaultRuntime(), ...(root.runtime ?? {}) };
  const filled: AiliRoot = {
    schemaVersion: SCHEMA_VERSION,
    settings,
    runtime,
    cast: root.cast && typeof root.cast === 'object' ? root.cast : {},
    memory: root.memory && typeof root.memory === 'object' ? root.memory : {},
    assets: root.assets && typeof root.assets === 'object' ? root.assets : {},
  };
  return rollDay(filled);
}

/** Persist the namespace. No-ops in read-only mode. */
export function commit(root: AiliRoot): boolean {
  if (readOnly) {
    logger.warn('commit() skipped — read-only safe mode');
    return false;
  }
  const V = getV();
  if (!V) return false;

  const next: AiliRoot = { ...root, schemaVersion: SCHEMA_VERSION };
  V[SV_KEY] = next;
  syncActiveHistoryFrame(next);
  persistSessionState();
  return true;
}

/**
 * Ensure the namespace exists, is migrated, and carries defaults.
 * Runs once per page by default; pass `force` after a save is loaded, because
 * `:storyready` only fires at page load — a mid-session load brings a save that
 * may have no `$aili` yet (or an older schema).
 */
export function ensureInit(force = false): void {
  const V = getV();
  if (!V || (initialised && !force)) return;
  initialised = true;

  const root = readRoot();
  if (!root) return;
  const ok = commit(root);
  if (!ok) return;

  logger.info(`namespace ready (schemaVersion=${root.schemaVersion})`);
}

// ── Copy-on-write writers ────────────────────────────────────

function write(next: AiliRoot): boolean {
  if (readOnly) {
    logger.warn('write skipped — read-only safe mode');
    return false;
  }
  return commit(next);
}

/** Settings patch — clones only `settings`, and mirrors the result globally. */
export function patchSettings(patch: Partial<Settings>): Settings | null {
  if (typeof patch.enabled === 'boolean') setGlobalEnabled(patch.enabled);
  // Global mirror first: preferences must stick even when the save write fails
  // (read-only mode, a save that predates the mod, switching saves…).
  const mirrored = { ...defaultSettings(), ...(readGlobalSettings() ?? {}), ...patch };
  writeGlobalSettings(mirrored);

  const root = readRoot();
  if (!root) return mirrored;
  const settings = { ...root.settings, ...patch };
  return write({ ...root, settings }) ? settings : mirrored;
}

/** Whole-root escape hatch: only for import / rare structural ops. */
export function update(mutator: (root: AiliRoot) => void): AiliRoot | null {
  const root = readRoot();
  if (!root) return null;
  const draft = clone(root);
  mutator(draft);
  return write(draft) ? draft : null;
}

/** Card write — clones only that card. */
export function mutateCast(id: string, mutator: (card: CastCard) => void): boolean {
  const root = readRoot();
  if (!root) return false;
  const card = root.cast[id];
  if (!card) return false;
  const next = clone(card);
  mutator(next);
  return write({ ...root, cast: { ...root.cast, [id]: next } });
}

/** Memory write — clones only that entry. */
export function mutateMemory(id: string, mutator: (entry: MemoryEntry) => void): boolean {
  const root = readRoot();
  if (!root) return false;
  const cur = root.memory[id] ?? { milestones: [], summary: '', recent: [] };
  const next = clone(cur);
  mutator(next);
  return write({ ...root, memory: { ...root.memory, [id]: next } });
}

/** Runtime write — the runtime object is small, so it is cloned wholesale. */
export function mutateRuntime(mutator: (runtime: RuntimeState) => void): boolean {
  const root = readRoot();
  if (!root) return false;
  const next = clone(root.runtime);
  mutator(next);
  return write({ ...root, runtime: next });
}

/** Assets write — clones only that entry. */
export function mutateAssets(id: string, mutator: (assets: CastAssets) => void): boolean {
  const root = readRoot();
  if (!root) return false;
  const next = clone(root.assets[id] ?? {});
  mutator(next);
  return write({ ...root, assets: { ...root.assets, [id]: next } });
}

// ── Convenience accessors (read-only) ────────────────────────

export function getSettings(): Settings {
  return readRoot()?.settings ?? defaultSettings();
}

export function listCasts(): CastCard[] {
  const root = readRoot();
  if (!root) return [];
  return Object.values(root.cast).filter((c): c is CastCard => !!c && typeof c === 'object');
}

export function getCast(id: string): CastCard | null {
  return readRoot()?.cast?.[id] ?? null;
}

/** Subscribers notified whenever the cast roster changes (add/remove). */
const castChangeListeners = new Set<() => void>();

/** Subscribe to cast add/remove. Returns an unsubscribe function. */
export function onCastChanged(listener: () => void): () => void {
  castChangeListeners.add(listener);
  return () => { castChangeListeners.delete(listener); };
}

function notifyCastChanged(): void {
  for (const listener of castChangeListeners) {
    try { listener(); } catch { /* one bad listener must not break the write */ }
  }
}

export function upsertCast(card: CastCard): boolean {
  if (!card?.id) return false;
  const root = readRoot();
  if (!root) return false;
  const memory = root.memory[card.id] ?? { milestones: [], summary: '', recent: [] };
  const ok = write({
    ...root,
    cast: { ...root.cast, [card.id]: card },
    memory: { ...root.memory, [card.id]: memory },
  });
  if (ok) notifyCastChanged();
  return ok;
}

export function removeCast(id: string): boolean {
  const root = readRoot();
  if (!root) return false;
  const cast = { ...root.cast };
  const memory = { ...root.memory };
  const assets = { ...root.assets };
  delete cast[id];
  delete memory[id];
  delete assets[id];
  const ok = write({ ...root, cast, memory, assets });
  if (ok) notifyCastChanged();
  return ok;
}

export function getMemory(id: string): MemoryEntry {
  const root = readRoot();
  return root?.memory?.[id] ?? { milestones: [], summary: '', recent: [] };
}

export function patchMemory(id: string, patch: Partial<MemoryEntry>): boolean {
  return mutateMemory(id, (entry) => { Object.assign(entry, patch); });
}

export function getRuntime(): RuntimeState {
  return readRoot()?.runtime ?? defaultRuntime();
}

export function patchRuntime(patch: Partial<RuntimeState>): boolean {
  return mutateRuntime((runtime) => { Object.assign(runtime, patch); });
}

export function getAssets(id: string): CastAssets {
  return readRoot()?.assets?.[id] ?? {};
}

export function patchAssets(id: string, patch: Partial<CastAssets>): boolean {
  return mutateAssets(id, (assets) => { Object.assign(assets, patch); });
}

/** Append a dry-run settlement record, keeping the newest N (§9.2). */
export function pushDryRun(record: DryRunRecord): boolean {
  return mutateRuntime((runtime) => {
    runtime.dryRuns = [...(runtime.dryRuns ?? []), record].slice(-DRY_RUN_LIMIT);
  });
}

// ── SugarCube plumbing ──────────────────────────────────────

/**
 * Keep the active history frame pointing at the same (immutable-by-discipline)
 * root. Writers always replace the mutated subtree, so frames sharing this
 * object never observe an in-place change.
 */
function syncActiveHistoryFrame(root: AiliRoot): void {
  const state = (window as any).SugarCube?.State;
  const history = Array.isArray(state?.history) ? state.history : null;
  const activeIndex = typeof state?.activeIndex === 'number' ? state.activeIndex : -1;
  if (!history || activeIndex < 0 || activeIndex >= history.length) return;
  const frame = history[activeIndex];
  if (!frame?.variables) return;
  frame.variables[SV_KEY] = root;
}

function persistSessionState(): void {
  const sugarCube = (window as any).SugarCube;
  const state = sugarCube?.State;
  const session = sugarCube?.session;
  if (!state || !session) return;
  if (typeof state.marshalForSave !== 'function' || typeof session.set !== 'function') return;
  try {
    const sessionState = state.marshalForSave(undefined, false);
    if (!sessionState) return;
    if (typeof state.qc !== 'undefined') sessionState.idx = state.qc;
    session.set('state', sessionState);
  } catch {
    logger.warn('Failed to persist SugarCube session state');
  }
}

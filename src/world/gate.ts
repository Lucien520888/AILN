/**
 * Event lock (§6.5 / §8.2) — when the floating button and random stories are
 * allowed to appear.
 *
 * Only signals verified against the game source / DOM are used here:
 *   - `$combat === 1`                        → combat
 *   - `.customOverlay` present               → menu overlay is open
 *   - passage-name blocklist                 → menus, mirrors, wardrobe, dreams
 * Anything that cannot be detected reliably must stay *off*; a hidden button is
 * a much cheaper bug than one that interrupts an event.
 */
import { getV } from './snapshot.js';

/**
 * Known free-roam locations, extracted from `$location to "…"` assignments in
 * the game build (69 distinct keys across 2,788 assignments). Used for
 * **fail-closed** gating (§6.5): an unknown location means "we cannot tell
 * whether this is a safe moment", so the entry stays hidden.
 */
export const KNOWN_LOCATIONS = [
  'town', 'school', 'home', 'temple', 'cabin', 'asylum', 'cafe', 'sewers',
  'hospital', 'adult_shop', 'park', 'lake', 'wolf_cave', 'strip_club', 'pub',
  'brothel', 'pool', 'underground', 'moor', 'landfill', 'forest_shop', 'forest',
  'museum', 'arcade', 'lake_ruin', 'alley', 'compound', 'avery_mansion', 'tower',
  'shopping_centre', 'flats', 'forest_shop_garden', 'old_temple', 'police_station',
  'farm', 'drain', 'alex_cottage', 'riding_school', 'docks', 'alex_farm',
  'avery_skyscraper', 'pirate_ship', 'dance_studio', 'estate', 'market', 'bog',
  'meadow', 'mer_pier', 'chalets', 'studio', 'prison', 'hotel', 'tentworld',
  'orphanage', 'sea', 'school_rear_courtyard', 'oak', 'banner', 'beach', 'promenade',
  // Rare/one-off maps that still assign $location: without these, fail-closed
  // would wrongly hide the entry on a legitimate page.
  'blitz', 'castle', 'dilapidated_shop', 'factory', 'farm_manors', 'industrial',
  'night_monster_lair', 'office', 'spa',
] as const;

const LOCATION_SET = new Set<string>(KNOWN_LOCATIONS);

export type GateReason =
  | 'ok'
  | 'disabled'
  | 'combat'
  | 'overlay'
  | 'blocked-passage'
  | 'unknown-location'
  | 'no-state';

export interface GateResult {
  allowed: boolean;
  reason: GateReason;
  detail: string;
  /** Read-only facts captured during the check; used by `ailn.debug.gate()`. */
  diagnostics?: {
    passage: string;
    location: string;
    combat: number;
    overlay: OverlaySnapshot;
  };
}

export interface OverlaySnapshot {
  /** True when the vanilla menu overlay is really open. */
  open: boolean;
  /** `T.currentOverlay` — authoritative "which overlay is open", undefined when closed. */
  currentOverlay?: string;
  elementPresent: boolean;
  elementHidden: boolean;
  containerHidden: boolean;
  width: number;
  height: number;
}

/**
 * Passages that must never host the button.
 * Names are vanilla passage keys; extend after device testing (§17 item 5).
 */
export const BLOCKED_PASSAGES = [
  'Options', 'Settings', 'Attitudes', 'Social', 'Journal', 'Wardrobe',
  'Mirror', 'ChangeClothes', 'Customise', 'Save', 'Load', 'Load Game',
  'Start', 'StoryMenu', 'Credits', 'Changelog',
];

const BLOCKED_PATTERNS: RegExp[] = [
  /^Options/i,
  /^Settings/i,
  /^Combat/i,
  /^Dream/i,
  /^Mirror/i,
  /^Wardrobe/i,
  /^Clothing/i,
  /^Customis/i,
  /^Save/i,
  /^Load/i,
  /^Overlay/i,
];

export function isBlockedPassage(passage: string | undefined): boolean {
  if (!passage) return false;
  if (BLOCKED_PASSAGES.includes(passage)) return true;
  return BLOCKED_PATTERNS.some((re) => re.test(passage));
}

/**
 * Menu-overlay probe.
 *
 * `.customOverlay` is a **permanent** element in the page (created on boot and
 * simply toggled with `.hidden`), so its mere presence — or an `offsetParent`
 * read on a fixed-position descendant — is not a reliable "open" signal. The
 * authoritative flag is `T.currentOverlay`, which vanilla sets in
 * `overlayReplace()` and deletes in `closeOverlay()`.
 */
export function overlayState(): OverlaySnapshot {
  let currentOverlay: string | undefined;
  try {
    const temp = (window as any).SugarCube?.State?.temporary;
    const cur = temp?.currentOverlay;
    if (typeof cur === 'string' && cur) currentOverlay = cur;
  } catch {
    /* ignore */
  }

  let elementPresent = false;
  let elementHidden = true;
  let containerHidden = true;
  let width = 0;
  let height = 0;
  try {
    const el = document.getElementById('customOverlay') as HTMLElement | null;
    const container = document.getElementById('customOverlayContainer') as HTMLElement | null;
    if (el) {
      elementPresent = true;
      elementHidden = el.classList.contains('hidden') || getComputedStyle(el).display === 'none';
      const rect = el.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
    }
    if (container) {
      containerHidden = container.classList.contains('hidden') || getComputedStyle(container).display === 'none';
    }
  } catch {
    /* ignore */
  }

  // `T.currentOverlay` wins. Only when the game has no such flag (e.g. boot
  // screen) fall back to the visible-DOM check.
  const domVisible = elementPresent && !elementHidden && !containerHidden && width > 1 && height > 1;
  const open = currentOverlay !== undefined || domVisible;
  return { open, currentOverlay, elementPresent, elementHidden, containerHidden, width, height };
}

export function checkGate(options: { enabled: boolean; checkOnly?: boolean }): GateResult {
  if (!options.enabled) return { allowed: false, reason: 'disabled', detail: '总闸已关闭' };

  const V = getV();
  if (!V) return { allowed: false, reason: 'no-state', detail: '游戏状态未就绪' };

  const overlay = overlayState();
  const diagnostics = {
    passage: String(V.passage ?? ''),
    location: String(V.location ?? ''),
    combat: Number(V.combat ?? 0),
    overlay,
  };

  if (Number(V.combat) === 1) {
    return { allowed: false, reason: 'combat', detail: '战斗中', diagnostics };
  }

  if (overlay.open) {
    return {
      allowed: false,
      reason: 'overlay',
      detail: `菜单元件已打开${overlay.currentOverlay ? `（${overlay.currentOverlay}）` : ''}`,
      diagnostics,
    };
  }

  const passage = String(V.passage ?? '');
  if (isBlockedPassage(passage)) {
    return { allowed: false, reason: 'blocked-passage', detail: `页面「${passage}」不开放入口`, diagnostics };
  }

  // Fail-closed (§6.5): only show at a location we can name.
  const location = String(V.location ?? '');
  if (!location || !LOCATION_SET.has(location)) {
    return { allowed: false, reason: 'unknown-location', detail: `未知地点「${location || '(空)'}」，默认不显示`, diagnostics };
  }

  return { allowed: true, reason: 'ok', detail: '', diagnostics };
}

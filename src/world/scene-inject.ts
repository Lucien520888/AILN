/**
 * In-scene interaction entry injection.
 *
 * A visual-novel style "与 XX 互动" button appears at the bottom of the current
 * vanilla passage whenever a named NPC is present in `$NPCList` (the vanilla
 * engine fills this via `<<npc Name>><<person1>>` when you enter their room).
 * This does NOT require the player to have taken over the character first —
 * clicking the button auto-creates the AI card if needed.
 *
 * Implementation is DOM-only and non-destructive: a block is appended to
 * `#passages` after `:passageend`, and removed on `:passagestart`.
 */
import { Logger } from '../utils/logger.js';
import { el } from '../ui/dom.js';
import type { Shell } from '../ui/shell.js';
import { listCasts, getSettings, getCast, readRoot } from '../core/namespace.js';
import { collectSnapshot } from './snapshot.js';
import { isBlockedPassage } from './gate.js';
import { SCENES_BY_LOCATION } from './scenes.generated.js';
import { pickSceneFocus } from './random-story.js';
import { planRun, todayIndex } from '../runtime/limits.js';
import type { CastCard } from '../core/types.js';

const logger = new Logger('SceneInject');
const BLOCK_CLASS = 'ailn-scene-interact';

function game(): any {
  try { return window as any; } catch { return null; }
}

export interface SceneTarget {
  npcName: string;
  label: string;
  card: CastCard | null;
}

/** Named NPCs currently in `$NPCList` — the strongest "in scene" signal. */
function npcListNames(): string[] {
  const out: string[] = [];
  try {
    const list = (window as any)?.SugarCube?.State?.variables?.NPCList;
    if (!Array.isArray(list)) return out;
    for (const npc of list) {
      const name = npc?.fullDescription ?? npc?.name;
      if (typeof name === 'string' && name && !out.includes(name)) out.push(name);
    }
  } catch { /* ignore */ }
  return out;
}

/** Canon names from the game's NPC catalogue, for filtering generic strangers. */
function canonNames(): string[] {
  try {
    const setup = (window as any)?.SugarCube?.setup ?? (window as any)?.setup;
    const list = setup?.NPCNameList;
    return Array.isArray(list) ? list.filter((n: unknown) => typeof n === 'string') : [];
  } catch { return []; }
}

/**
 * Does a spot rule match the current scene?
 *
 * The vanilla `$location` is coarse: the entire school (library, cafeteria,
 * pool, classrooms) is a single `school` key. An optional `passage` keyword on
 * the spot narrows it to the exact sub-scene, so Sydney only appears in the
 * library instead of every room at school.
 */
export function spotMatches(
  spot: { location: string; passage?: string; slots?: string[] },
  snap: { location: string; passage: string; slot?: string; hour?: number },
): boolean {
  // Time gate: a spot only applies during one of its configured time slots.
  const slots = spot.slots;
  if (Array.isArray(slots) && slots.length > 0 && snap.slot && !slots.includes(snap.slot)) return false;

  const passage = String(snap.passage ?? '').trim().toLowerCase();
  const p = String(spot.passage ?? '').trim().toLowerCase();
  // A selected sub-scene is authoritative. The game's $location is coarse
  // (Orphanage, Bedroom and Garden are all "home"; Library and Pool are all
  // "school"), so requiring location equality first made "orphanage + Orphanage"
  // spots impossible to reach.
  if (p) return passage.includes(p);

  if (spot.location === snap.location) return true;

  // The editor also offers scene-group keys backfilled from passage names
  // (orphanage / library / pool...). They are not real $location values; match
  // the current passage against that group's extracted scene list instead.
  const group = SCENES_BY_LOCATION[spot.location] ?? [];
  if (group.some((scene) => String(scene).toLowerCase() === passage)) return true;

  return false;
}

/**
 * Targets for the current scene.
 *
 * Rules that fixed the reported issues:
 *  - Deduplicate by CAST ID, not by name. The old code used the English NPC
 *    name in one pass and the Chinese card name in another, so the same card
 *    was offered twice (two "与 X 互动" buttons).
 *  - Only cards the player actually owns are offered. Merely meeting a canon
 *    NPC no longer silently creates a card — takeover is an explicit act.
 *  - A card's spot must match BOTH the location and (when set) the passage.
 */
export function sceneTargets(): SceneTarget[] {
  const snap = collectSnapshot();
  const casts = listCasts();
  const passageLower = snap.passage.toLowerCase();
  const out: SceneTarget[] = [];
  const seenIds = new Set<string>();

  // 1. Cards present in `$NPCList` (vanilla puts them there via <<npc Name>>).
  //    This is the strongest "in scene" signal and needs no name matching at
  //    all, so it works before any location/passage config exists.
  for (const name of npcListNames()) {
    const lower = name.toLowerCase();
    const card = casts.find((c) => (c.takeover?.vanillaName ?? c.name).toLowerCase() === lower);
    if (!card || seenIds.has(card.id)) continue;
    seenIds.add(card.id);
    out.push({ npcName: name, label: card.name, card });
  }

  // 2. Cards matched by spot (location + optional passage keyword) or by their
  //    name appearing in the passage. Covers custom characters that are not in
  //    the vanilla NPC system.
  for (const c of casts) {
    if (seenIds.has(c.id)) continue;
    const n = c.name.toLowerCase();
    const byPassage = n.length >= 2 && passageLower.includes(n);
    const bySpot = (c.spots ?? []).some((s) => spotMatches(s, snap));
    if (byPassage || bySpot) {
      seenIds.add(c.id);
      out.push({ npcName: c.takeover?.vanillaName ?? c.name, label: c.name, card: c });
    }
  }
  return out;
}

/** Back-compat helper used by init debug and tests. */
export function presentCastsHere(): CastCard[] {
  const targets = sceneTargets();
  return targets.map((t) => t.card).filter((c): c is CastCard => !!c);
}

/**
 * Minimal gate for the in-scene entry. Unlike the floating button (which must
 * stay hidden during menus/overlays so it never interrupts an event), the
 * scene block is inert text at the end of the passage — it cannot intercept
 * anything. Overlay/menu states are therefore NOT a reason to hide it; only
 * combat and an explicitly disabled mod are. This keeps the entry reliably
 * visible instead of disappearing on a stale `T.currentOverlay`.
 */
function sceneAllowed(): { ok: boolean; reason: string } {
  const settings = getSettings();
  if (!settings.enabled) return { ok: false, reason: 'disabled' };
  try {
    const V = (window as any)?.SugarCube?.State?.variables;
    if (!V) return { ok: false, reason: 'no-state' };
    if (Number(V.combat) === 1) return { ok: false, reason: 'combat' };
    const passage = String((window as any)?.SugarCube?.State?.passage ?? V.passage ?? '');
    if (isBlockedPassage(passage)) return { ok: false, reason: `blocked:${passage}` };
  } catch { /* ignore */ }
  return { ok: true, reason: 'ok' };
}

/** Virtual skeleton id shared by all live scene-story runs (limit bucket). */
const SCENE_STORY_LIMIT_ID = 'skel_scene_live';

/**
 * Pick the characters for the in-scene "随机剧情" button.
 *
 * The story is generated live from the snapshot. Crucially the draw pool is
 * EVERY owned character, not just those present in this scene — the button is
 * offered even in an empty scene, and clicking it decides at random WHO turns
 * up. Deterministic per (day, slot, location, dailyCount), so reopening the
 * passage never rerolls; a finished run advances the clock and bumps the
 * count, yielding a different visitor next time.
 *
 * Characters already present in the scene join the drawn visitor so a scene
 * that already has company keeps its full cast (多角色参与).
 */
export function computeSceneFocus(
  snap: ReturnType<typeof collectSnapshot>,
  sceneCards: CastCard[],
  allCasts: CastCard[],
): { focus: CastCard; casts: CastCard[] } | null {
  const root = readRoot();
  const settings = getSettings();
  if (!settings.enabled || !root) return null;

  // Draw the visitor from every owned character. Fall back to scene cards if
  // the store is momentarily unavailable.
  const pool = allCasts.length ? allCasts : sceneCards;
  // Drop characters whose shared daily budget is already spent BEFORE the draw,
  // otherwise a spent character could be drawn and silently yield no button
  // while other characters still have runs left.
  const eligible = pool.filter(
    (c) => c?.id && c.meetable !== false
      && planRun(root.runtime, c.id, SCENE_STORY_LIMIT_ID, 0, settings.dailyLimit, todayIndex()).allowed,
  );
  if (!eligible.length) return null;
  const focus = pickSceneFocus(eligible, snap.dayKey, snap.slot, snap.location, root.runtime.dailyCount ?? 0);
  if (!focus) return null;

  // Merge the drawn visitor with whoever is already in the scene, de-duped.
  const casts: CastCard[] = [];
  const seen = new Set<string>();
  for (const c of [focus, ...sceneCards]) {
    if (!c?.id || seen.has(c.id)) continue;
    seen.add(c.id);
    casts.push(c);
  }
  return { focus, casts };
}

/**
 * Cheap availability check for the button itself (no draw).
 *
 * Returns true when at least one owned character still has a story run left
 * today. Used at render time so the button can be shown WITHOUT revealing who
 * will turn up — the actual visitor is drawn only when the player clicks.
 */
export function hasSceneStory(allCasts: CastCard[]): boolean {
  const root = readRoot();
  const settings = getSettings();
  if (!settings.enabled || !root) return false;
  return allCasts.some(
    (c) => c?.id && c.meetable !== false
      && planRun(root.runtime, c.id, SCENE_STORY_LIMIT_ID, 0, settings.dailyLimit, todayIndex()).allowed,
  );
}

/**
 * Render the in-scene entry; returns the number of targets offered.
 *
 * Per design: once the mod is enabled the block is ALWAYS injected on a normal
 * passage, even with zero targets — an empty placeholder makes it obvious the
 * injection is alive. As soon as a character is taken over / created, the next
 * tick re-renders and their button appears without needing a passage change.
 */
export function renderSceneEntry(shell: Shell): number {
  removeSceneEntry();

  const allowed = sceneAllowed();
  if (!allowed.ok) {
    logger.info(`scene entry skipped: ${allowed.reason}`);
    return 0;
  }

  const targets = sceneTargets();
  const snap = collectSnapshot();
  logger.info(`scene probe: passage=${snap.passage} loc=${snap.location} npcList=[${snap.present.join(',')}] canon=${canonNames().length} targets=${targets.length}`);

  const container = document.getElementById('passages') ?? game()?.document?.body;
  if (!container) {
    logger.warn('scene entry: no #passages container');
    return 0;
  }

  const block = el('div', { class: BLOCK_CLASS });
  if (targets.length) {
    block.appendChild(el('div', { class: 'ailn-scene-title', text: '可与谁互动' }));
    for (const target of targets) {
      block.appendChild(el('button', {
        class: 'ailn-scene-btn',
        text: `与 ${target.label} 互动`,
        onclick: () => openTarget(target, shell, block),
      }));
    }
    logger.info(`scene entry rendered: ${targets.map((t) => t.label).join('、')}`);
  } else {
    // Empty placeholder: ONE line and no section title — the scene text already
    // explains where the player is, we only report that nobody is here.
    block.appendChild(el('div', {
      class: 'ailn-scene-empty',
      text: '暂无可互动角色',
    }));
    logger.info('scene entry rendered: empty placeholder');
  }

  // ── In-scene live story (AI-written from the current scene) ──
  // The button appears whenever ANY owned character still has a run left — even
  // in an empty scene — but it does NOT name who will show up. The visitor is
  // drawn only at click time, so the reveal happens after you press it.
  const allCasts = listCasts();
  if (hasSceneStory(allCasts)) {
    block.appendChild(el('button', {
      class: 'ailn-scene-btn ailn-scene-random',
      text: '随机剧情 · 不期而遇',
      onclick: () => {
        // Re-collect scene state at click time: the player may click a little
        // later, so the seed and the present cast must reflect NOW, not render
        // time.
        const freshCards = sceneTargets().map((t) => t.card).filter((c): c is CastCard => !!c);
        const offer = computeSceneFocus(collectSnapshot(), freshCards, listCasts());
        if (!offer) {
          // Budget ran out between render and click; re-render to drop the button.
          logger.info('live scene story click: no eligible cast, re-rendering');
          renderSceneEntry(shell);
          return;
        }
        block.remove();
        logger.info(`live scene story clicked: focus=${offer.focus.name} cast=[${offer.casts.map((c) => c.name).join(',')}]`);
        shell.open('scene-story', { castIds: offer.casts.map((c) => c.id), focusId: offer.focus.id });
      },
    }));
  }

  container.appendChild(block);
  return targets.length;
}

/** Open the interaction page for a card the player already owns. */
function openTarget(target: SceneTarget, shell: Shell, block: HTMLElement): void {
  const card = target.card;
  if (!card) return;
  const live = getCast(card.id) ?? card;
  block.remove();
  shell.open('interact', { id: live.id });
}

export function removeSceneEntry(): void {
  const nodes = document.querySelectorAll(`.${BLOCK_CLASS}`);
  nodes.forEach((n) => n.remove());
}

/**
 * Bind passage hooks so the entry follows the scene, plus a polling fallback.
 *
 * Some WebView/ModLoader builds do not surface SugarCube's custom `:passageend`
 * jQuery event reliably. A lightweight interval keeps the entry correct by
 * tracking the current passage name and re-rendering only when it changes.
 */
export function bindSceneHooks(shell: Shell): () => void {
  let boundJq = false;
  const jq = game()?.jQuery ?? game()?.$;
  if (typeof jq === 'function') {
    const $doc = jq(document);
    const onStart = () => removeSceneEntry();
    const onEnd = () => {
      for (const delay of [0, 80, 250, 600]) {
        setTimeout(() => { renderSceneEntry(shell); }, delay);
      }
    };
    $doc.on(':passagestart.ailnscene', onStart);
    $doc.on(':passageend.ailnscene', onEnd);
    boundJq = true;
  } else {
    logger.warn('jQuery unavailable — relying on polling for scene entry');
  }

  // Polling fallback. Re-render when EITHER the passage changes OR the cast
  // list changes. Watching the cast list is what makes a freshly taken-over or
  // newly created character appear immediately, without navigating away and
  // back. It also self-heals if another script removes our DOM block.
  let lastKey = '';
  const currentKey = (): string => {
    let passage = '';
    try { passage = String((window as any)?.SugarCube?.State?.passage ?? ''); } catch { /* ignore */ }
    let casts = '';
    try {
      casts = listCasts().map((c) => `${c.id}:${c.takeover?.vanillaName ?? c.name}`).sort().join('|');
    } catch { /* ignore */ }
    return `${passage}::${casts}`;
  };
  lastKey = currentKey();
  const timer = setInterval(() => {
    let stateReady = false;
    try { stateReady = !!(window as any)?.SugarCube?.State?.variables; } catch { /* ignore */ }
    if (!stateReady) return;

    const key = currentKey();
    if (key !== lastKey) {
      lastKey = key;
      setTimeout(() => { renderSceneEntry(shell); }, 80);
    } else if (!document.querySelector(`.${BLOCK_CLASS}`)) {
      // Someone removed the block (passage DOM rebuilt without an event).
      const allowed = sceneAllowed();
      if (allowed.ok) setTimeout(() => { renderSceneEntry(shell); }, 80);
    }
  }, 400);

  logger.info(`scene hooks bound (jquery=${boundJq}, polling=on)`);
  return () => {
    if (boundJq) {
      const j = game()?.jQuery ?? game()?.$;
      if (typeof j === 'function') j(document).off('.ailnscene');
    }
    clearInterval(timer);
    removeSceneEntry();
  };
}

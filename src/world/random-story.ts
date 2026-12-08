/**
 * In-scene "随机剧情" selection.
 *
 * Given the current scene snapshot and the mod's runtime, pick ONE story run
 * for ONE already-owned character (单角色). The choice is deterministic per
 * (day, slot, location, dailyCount) via `roll01`, so:
 *  - reopening the passage never rerolls the offer;
 *  - after a run finishes the clock advances and dailyCount increases, so the
 *    next scene naturally offers a different combination.
 *
 * Eligibility stacks three existing rules, nothing new:
 *  1. `passesSceneGate` — skeleton places/times + relationship gate;
 *  2. `planRun` — the SAME daily limit / cooldown / diminishing returns used by
 *     the character story page (限额共享);
 *  3. candidate cast must be present in the current scene (`sceneTargets`).
 */
import type { CastCard, RuntimeState, Settings } from '../core/types.js';
import type { SkeletonDef } from '../validate/skeleton.js';
import { passesSceneGate } from '../validate/skeleton.js';
import { planRun, type RunPlan } from '../runtime/limits.js';
import { roll01 } from '../logic/rng.js';

export interface RandomStoryOffer {
  cast: CastCard;
  skeleton: SkeletonDef;
  plan: RunPlan;
  /** Seed used for the draw — exposed for diagnostics. */
  seed: string;
}

export interface RandomStoryInput {
  casts: CastCard[];
  skeletons: SkeletonDef[];
  location: string;
  slot: string;
  dayKey: string;
  runtime: RuntimeState | null;
  settings: Settings;
  todayIndex: number;
}

/** Stable key for one offer, sorted before the draw so index mapping is stable. */
function offerKey(castId: string, skeletonId: string): string {
  return `${castId}::${skeletonId}`;
}

/**
 * Pick the focus character for a live, AI-written scene story (0.8.x).
 * Only the character is drawn here — the story itself is generated on the spot
 * from the world snapshot, not chosen from a skeleton. Deterministic per
 * (day, slot, location, dailyCount) so reopening the passage never rerolls.
 */
export function pickSceneFocus(
  casts: CastCard[],
  dayKey: string,
  slot: string,
  location: string,
  dailyCount: number,
): CastCard | null {
  const eligible = casts.filter((c) => c && c.id && c.meetable !== false);
  if (!eligible.length) return null;
  eligible.sort((a, b) => a.id.localeCompare(b.id));
  const seed = `${dayKey}|${slot}|${location}|${dailyCount}`;
  const roll = roll01(seed);
  const index = Math.min(eligible.length - 1, Math.max(0, Math.floor(roll * eligible.length)));
  return eligible[index];
}

/**
 * Choose a single (cast × skeleton) offer. Returns null when nothing is
 * eligible — the caller then hides the button entirely.
 */
export function pickRandomStory(input: RandomStoryInput): RandomStoryOffer | null {
  const { casts, skeletons, location, slot, dayKey, runtime, settings, todayIndex } = input;
  if (!settings.enabled) return null;

  const eligible: Array<{ cast: CastCard; skeleton: SkeletonDef; plan: RunPlan; key: string }> = [];
  for (const cast of casts) {
    if (!cast || !cast.id) continue;
    for (const skeleton of skeletons) {
      if (!passesSceneGate(cast, skeleton, location, slot)) continue;
      const plan = runtime
        ? planRun(runtime, cast.id, skeleton.id, skeleton.cooldownDays, settings.dailyLimit, todayIndex)
        : { allowed: true, multiplier: 1, narrationOnly: false, reason: '' };
      if (!plan.allowed) continue;
      eligible.push({ cast, skeleton, plan, key: offerKey(cast.id, skeleton.id) });
    }
  }
  if (!eligible.length) return null;

  // Deterministic draw. dailyCount is part of the seed so a finished run
  // (which increments it and advances the clock) offers a new scene next time.
  const count = runtime?.dailyCount ?? 0;
  const seed = `${dayKey}|${slot}|${location}|${count}`;
  eligible.sort((a, b) => a.key.localeCompare(b.key));
  const roll = roll01(seed);
  const index = Math.min(eligible.length - 1, Math.max(0, Math.floor(roll * eligible.length)));
  const chosen = eligible[index];
  return { cast: chosen.cast, skeleton: chosen.skeleton, plan: chosen.plan, seed };
}

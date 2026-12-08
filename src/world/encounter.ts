/**
 * Encounter resolution (§6.2–6.3).
 *
 * Rule of thumb: the code decides whether the character is *there*; the model
 * only decides how the meeting is *presented*. A deterministic hash per
 * (day, slot, castId) makes the result stable across passage reloads — re-opening
 * the list must not reroll the world.
 */
import type { CastCard, TimeSlot, Acquaintance, Appointment } from '../core/types.js';
import { computeAcquaintance } from '../core/cast.js';
import { appointmentPresence } from './appointment.js';
import type { MemoryEntry } from '../core/types.js';

export interface EncounterResult {
  castId: string;
  name: string;
  present: boolean;
  spot?: { location: string; weight: number };
  acquaintance: Acquaintance;
}

/** Draw in [0, 1), honouring the debug fixed-roll switch. Shared with the appointment rules. */
import { roll01 } from '../logic/rng.js';
export { roll01 };

export function rollEncounter(
  cast: CastCard,
  dayKey: string,
  slot: TimeSlot,
  location: string,
  appointments?: Appointment[],
): EncounterResult | null {
  if (!cast.meetable) return null;
  const memory = getMemorySafe(cast.id);
  const acquaintance = computeAcquaintance(memory, cast.relation.favor);
  // A banned location means she is not there, even if a spot entry says otherwise.
  // Return a normal "absent" result so callers can still render the list row.
  if ((cast.bannedLocations ?? []).includes(location)) {
    return { castId: cast.id, name: cast.name, present: false, acquaintance };
  }

  // A kept appointment overrides the dice: she promised to be here (§6.3).
  if (appointmentPresence(appointments, cast.id, dayKey, slot, location)) {
    return { castId: cast.id, name: cast.name, present: true, spot: { location, weight: 10 }, acquaintance };
  }

  const spot = (cast.spots ?? []).find((s) => s.location === location && (s.slots ?? []).includes(slot));
  if (!spot) {
    return { castId: cast.id, name: cast.name, present: false, acquaintance };
  }

  const chance = Math.max(0, Math.min(1, (spot.weight ?? 5) / 10));
  const roll = roll01(`${dayKey}|${slot}|${cast.id}|${location}`);
  const present = roll < chance;

  return {
    castId: cast.id,
    name: cast.name,
    present,
    spot: { location: spot.location, weight: spot.weight },
    acquaintance,
  };
}

/** Mood text for the list page when the character is not around (§6.1 hint). */
export function hintFor(cast: CastCard, slot: TimeSlot): string {
  const spots = (cast.spots ?? []).filter((s) => (s.slots ?? []).includes(slot));
  if (!spots.length) {
    const all = (cast.spots ?? []).map((s) => s.location);
    return all.length ? `多在${all.slice(0, 2).join('、')}一带` : '行踪不明';
  }
  return `常在${spots.slice(0, 2).map((s) => s.location).join('、')}`;
}

function getMemorySafe(id: string): MemoryEntry | null {
  try {
    const V = (window as any).SugarCube?.State?.variables;
    return V?.aili?.memory?.[id] ?? null;
  } catch {
    return null;
  }
}

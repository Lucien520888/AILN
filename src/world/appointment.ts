/**
 * Appointment adapter (§6.3).
 *
 * The rule table itself lives in `src/logic/appointment.ts` (pure, injectable
 * random source). This file only maps card + runtime records onto it and builds
 * the stored `Appointment` entries.
 */
import type { Appointment, CastCard, TimeSlot } from '../core/types.js';
import { evaluateAppointment as evaluatePure } from '../logic/appointment.js';
import type { AppointmentResult } from '../logic/appointment.js';

export interface AppointmentRequest {
  card: CastCard;
  dayKey: string;
  slot: TimeSlot;
  location: string;
  existing: Appointment[];
}

export type AppointmentDecision = Pick<AppointmentResult, 'acceptance' | 'willNoShow' | 'reason'>;

export function evaluateAppointment(req: AppointmentRequest): AppointmentDecision & { decision: AppointmentResult['decision'] } {
  const result = evaluatePure({
    castId: req.card.id,
    favor: req.card.relation.favor,
    trust: req.card.relation.trust,
    friction: req.card.relation.friction,
    bannedLocations: req.card.bannedLocations ?? [],
    dayKey: req.dayKey,
    slot: req.slot,
    location: req.location,
    existing: (req.existing ?? []).map((a) => ({ dayKey: a.dayKey, slot: a.slot, location: a.location })),
  });
  return {
    acceptance: result.acceptance,
    willNoShow: result.willNoShow,
    reason: result.reason,
    decision: result.decision,
  };
}

/** Build the stored record from a decision. */
export function toAppointment(req: AppointmentRequest, decision: AppointmentDecision): Appointment {
  return {
    id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    castId: req.card.id,
    dayKey: req.dayKey,
    slot: req.slot,
    location: req.location,
    acceptance: decision.acceptance,
    willNoShow: decision.willNoShow,
    reason: decision.reason,
    createdAt: Date.now(),
  };
}

/**
 * Presence check used by the encounter scheduler: an accepted, non-no-show
 * appointment pins the character at that place and slot for the whole slot.
 */
export function appointmentPresence(
  appointments: Appointment[] | undefined,
  castId: string,
  dayKey: string,
  slot: TimeSlot,
  location: string,
): Appointment | null {
  if (!appointments?.length) return null;
  return appointments.find((a) =>
    a.castId === castId
    && a.dayKey === dayKey
    && a.slot === slot
    && a.location === location
    && a.acceptance !== 'declined'
    && !a.willNoShow,
  ) ?? null;
}

/** Split "today" into the appointments still valid, for the list page hint. */
export function upcomingFor(appointments: Appointment[] | undefined, castId: string, dayKey: string): Appointment | undefined {
  return (appointments ?? []).find((a) => a.castId === castId && a.dayKey === dayKey && a.acceptance !== 'declined');
}

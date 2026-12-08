/**
 * Appointment rule table (A5 / §6.3) — pure, side-effect free.
 *
 * Inputs: the two parties' current numbers, the slot/location, existing
 * appointments. Output: `accept | decline | accept_flaky` plus the details the
 * model is allowed to write around. The random source is injectable so a tester
 * can pin the no-show outcome.
 */
import { roll01 } from './rng.js';

export type AppointmentDecision = 'accept' | 'decline' | 'accept_flaky';
export type Acceptance = 'accepted' | 'cold' | 'declined';

export interface ExistingAppointment {
  dayKey: string;
  slot: string;
  location: string;
}

export interface AppointmentInput {
  castId: string;
  favor: number;
  trust: number;
  friction: number;
  bannedLocations?: string[];
  dayKey: string;
  slot: string;
  location: string;
  existing?: ExistingAppointment[];
}

export interface AppointmentResult {
  decision: AppointmentDecision;
  /** Storage-facing value kept compatible with `Appointment.acceptance`. */
  acceptance: Acceptance;
  willNoShow: boolean;
  reason: string;
  /** The random draw actually used (0 when no roll was needed). */
  roll: number;
}

export type Rng = (seed: string) => number;

export const defaultRng: Rng = roll01;

const NO_SHOW = { high: 0.3, mild: 0.1 } as const;

/**
 * Rules, in order:
 * 1 favor<20 → decline
 * 2 trust<10 → accept_flaky (cold, may be late)
 * 3 friction>=60 → decline
 * 4 same slot already booked → decline
 * 5 location on the character's banned list → decline
 * 6 friction 40–59 → accept, 30% no-show
 * 7 friction 20–39 → accept, 10% no-show
 * 8 otherwise → accept
 */
export function evaluateAppointment(input: AppointmentInput, rng: Rng = defaultRng): AppointmentResult {
  const { favor, trust, friction } = input;
  const seed = `appt|${input.castId}|${input.dayKey}|${input.slot}|${input.location}`;
  const roll = rng(seed);

  if (favor < 20) {
    return { decision: 'decline', acceptance: 'declined', willNoShow: false, reason: '好感不足 20，对方没有答应', roll };
  }

  if (trust < 10) {
    return {
      decision: 'accept_flaky',
      acceptance: 'cold',
      willNoShow: false,
      reason: '信任不足 10：答应了，但语气冷淡，可能迟到',
      roll,
    };
  }

  if (friction >= 60) {
    return { decision: 'decline', acceptance: 'declined', willNoShow: false, reason: '摩擦 ≥ 60，对方直接拒绝', roll };
  }

  // Scheduling conflicts and banned places override the friction mood rules:
  // a "maybe" answer still cannot conjure a second body or enter a forbidden spot
  // (AP-01 / AP-04 at friction 20–59).
  const clash = (input.existing ?? []).find((a) => a.dayKey === input.dayKey && a.slot === input.slot);
  if (clash) {
    return {
      decision: 'decline',
      acceptance: 'declined',
      willNoShow: false,
      reason: `该时段已经有约（${clash.location}），对方拒绝并说明`,
      roll,
    };
  }

  if ((input.bannedLocations ?? []).includes(input.location)) {
    return { decision: 'decline', acceptance: 'declined', willNoShow: false, reason: '地点在对方的禁区，拒绝', roll };
  }

  if (friction >= 40) {
    const noShow = roll < NO_SHOW.high;
    return {
      decision: noShow ? 'accept_flaky' : 'accept',
      acceptance: 'accepted',
      willNoShow: noShow,
      reason: noShow ? '摩擦偏高：答应了，但大概率放鸽子' : '摩擦偏高：勉强答应了',
      roll,
    };
  }

  if (friction >= 20) {
    const noShow = roll < NO_SHOW.mild;
    return {
      decision: noShow ? 'accept_flaky' : 'accept',
      acceptance: 'accepted',
      willNoShow: noShow,
      reason: noShow ? '有点别扭：答应了，但可能不来' : '有点别扭，但还是答应了',
      roll,
    };
  }

  return { decision: 'accept', acceptance: 'accepted', willNoShow: false, reason: '对方爽快地答应了', roll };
}

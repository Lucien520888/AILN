/**
 * Random source for device verification.
 *
 * Gameplay rolls are deterministic per seed (`hash01`) so reloads never reroll.
 * A tester can still pin every roll to one value through `ailn.debug.setRng()`;
 * the value lives in `sessionStorage` so it survives a page reload within the
 * same WebView session, and is cleared by passing `null`.
 */
import { hash01 } from './hash.js';

const STORAGE_KEY = 'ailn.debug.fixedRoll';

let fixed: number | null = readStored();

function readStored(): number | null {
  try {
    const raw = window.sessionStorage?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : null;
  } catch {
    return null;
  }
}

/** Current fixed roll, or null when the normal hash source is in use. */
export function getFixedRoll(): number | null {
  return fixed;
}

/** Set (`0 <= value <= 1`) or clear (`null`) the fixed roll. Returns the new value. */
export function setFixedRoll(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) {
    fixed = null;
    try { window.sessionStorage?.removeItem(STORAGE_KEY); } catch { /* ignore */ }
    return null;
  }
  fixed = Math.max(0, Math.min(1, value));
  try { window.sessionStorage?.setItem(STORAGE_KEY, String(fixed)); } catch { /* ignore */ }
  return fixed;
}

/** One draw in [0, 1): the fixed value when set, otherwise the deterministic hash. */
export function roll01(seed: string): number {
  return fixed === null ? hash01(seed) : fixed;
}

/**
 * Phase-2 tests (A3 writer / A4 limits / A5 appointments / A6 var table / B1 degrade).
 * Runs in Node with the same minimal SugarCube stub as smoke.test.ts.
 *   npx tsc -p tsconfig.test.json && node build-test/tests/phase2.test.js
 */
import assert from 'node:assert';
import * as ns from '../src/core/namespace.js';
import * as cast from '../src/core/cast.js';
import * as writer from '../src/stat/writer.js';
import * as limits from '../src/runtime/limits.js';
import * as slotTime from '../src/runtime/time.js';
import * as appt from '../src/logic/appointment.js';
import * as enc from '../src/world/encounter.js';
import * as story from '../src/ai/story.js';
import * as skeletons from '../src/validate/skeleton.js';
import type { CastCard } from '../src/core/types.js';
import { ORIGINAL_VARS } from '../src/generated/original-vars.js';

const V: Record<string, any> = { money: 100, stress: 10, tiredness: 10 };
(globalThis as any).window = {
  SugarCube: { State: { variables: V, passage: 'Bedroom' } },
  jQuery: undefined,
};
(globalThis as any).document = { querySelector: () => null };

const results: string[] = [];
function ok(name: string, fn: () => void | Promise<void>): void {
  const record = (e?: unknown) => {
    if (e) results.push(`FAIL  ${name}: ${(e as Error).message}`);
    else results.push(`PASS  ${name}`);
  };
  try {
    const r = fn();
    if (r && typeof (r as Promise<void>).then === 'function') (r as Promise<void>).then(() => record(), record);
    else record();
  } catch (e) { record(e); }
}

function freshCard(over: Partial<CastCard['relation']> = {}) {
  const c = cast.normalizeCard({
    name: '测试角色', gender: 'female', ageBand: 'young',
    traits: [{ tag: '温和', behavior: '说话慢' }],
    speech: { sentenceLength: 'medium', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'park', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'acquaintance',
  });
  Object.assign(c.relation, over);
  c.relation.stage = cast.computeStage(c.relation);
  return c;
}

ns.ensureInit();
const root = ns.readRoot()!;
const drySettings = { ...ns.defaultSettings(), allowStatWrite: false };
const wetSettings = { ...ns.defaultSettings(), allowStatWrite: true };

// ── A3: dry run writes nothing ──
ok('A3 dry run leaves the save untouched', () => {
  const c = freshCard({ favor: 30, trust: 20, friction: 5 });
  const money0 = V.money;
  const plan = writer.planStoryEffects(c, root, drySettings, { bond: 4, money: 10, mental: 2 }, { multiplier: 1 });
  assert.strictEqual(plan.rows.length, 3);
  assert.ok(plan.rows.every((r) => r.applied === false), 'dry run must never mark applied');
  assert.strictEqual(c.relation.favor, 30);
  assert.strictEqual(V.money, money0);
  assert.strictEqual(V.stress, 10);
  // before/after are still shown so the player can read the projection.
  const money = plan.rows.find((r) => r.target === 'player_money')!;
  assert.strictEqual(money.before, money0);
  assert.strictEqual(money.after, money0 + 10);
});

// ── A3: over-cap effects are trimmed, not applied raw ──
ok('A3 per-turn cap trims an over-limit effect', () => {
  const c = freshCard({ favor: 30, trust: 20, friction: 5 });
  const plan = writer.planStoryEffects(c, root, drySettings, { bond: 12 }, { multiplier: 1 });
  assert.strictEqual(plan.rows[0].requested, 12);
  assert.strictEqual(plan.rows[0].accepted, 5, 'bond cap is 5');
  assert.strictEqual(plan.rows[0].after, 35);
});

// ── A3: zero accepted + bottleneck reporting ──
ok('A3 a saturated stat yields accepted=0 and a bottleneck note', () => {
  const c = freshCard({ favor: 100, trust: 20, friction: 5 });
  const plan = writer.planStoryEffects(c, root, drySettings, { bond: 3 }, { multiplier: 1 });
  assert.strictEqual(plan.rows[0].accepted, 0);
  assert.strictEqual(plan.bottleneck, true);
  assert.ok(plan.rows[0].reason.length > 0);
  assert.strictEqual(plan.rows[0].after, 100);
});

// ── B3/A3: real write path ──
ok('B3 writer applies verified fields and skips aggregated fame', () => {
  const c = freshCard({ favor: 30, trust: 20, friction: 5 });
  const money0 = V.money;
  const plan = writer.planStoryEffects(c, root, wetSettings, { bond: 5, money: 10, fame: 1 }, { multiplier: 1 });
  const res = writer.writeStoryRows(plan.rows, { card: c, root, settings: wetSettings });
  assert.ok(res.applied.includes('custom_favor'));
  assert.ok(res.applied.includes('player_money'));
  assert.ok(res.skipped.some((s) => s.startsWith('player_fame')), 'fame aggregate must be skipped with a reason');
  assert.strictEqual(c.relation.favor, 35);
  assert.strictEqual(V.money, money0 + 10);
});

ok('B3 writer refuses everything when the write switch is off', () => {
  const c = freshCard({ favor: 30, trust: 20, friction: 5 });
  const plan = writer.planStoryEffects(c, root, drySettings, { bond: 5, money: 10 }, { multiplier: 1 });
  const res = writer.writeStoryRows(plan.rows, { card: c, root, settings: drySettings });
  assert.deepStrictEqual(res.applied, []);
  assert.strictEqual(c.relation.favor, 30);
});

// ── A4: limits and cooldowns ──
ok('A4 first run is full, second halves, third is narration-only', () => {
  const rt = { dayKey: '2026-11-20', dailyCount: 0, storyRuns: {}, cooldowns: {} } as any;
  // cooldownDays=0 so the same-day repeat rules can be observed directly.
  const p1 = limits.planRun(rt, 'c1', 'skel_a', 0, 5, 100);
  assert.deepStrictEqual([p1.allowed, p1.multiplier, p1.narrationOnly], [true, 1, false]);

  Object.assign(rt, limits.commitRun(rt, 'c1', 'skel_a', 100));
  const p2 = limits.planRun(rt, 'c1', 'skel_a', 0, 5, 100);
  assert.deepStrictEqual([p2.allowed, p2.multiplier], [true, 0.5]);

  Object.assign(rt, limits.commitRun(rt, 'c1', 'skel_a', 100));
  const p3 = limits.planRun(rt, 'c1', 'skel_a', 0, 5, 100);
  assert.deepStrictEqual([p3.allowed, p3.multiplier, p3.narrationOnly], [true, 0, true]);
});

ok('A4 over budget: repeats may play silent, new skeletons are refused', () => {
  const rt = { dayKey: '2026-11-20', dailyCount: 2, storyRuns: { '2026-11-20|c1|skel_a': 1 }, cooldowns: {} } as any;
  assert.strictEqual(limits.planRun(rt, 'c1', 'skel_a', 3, 2, 100).narrationOnly, true);
  const denied = limits.planRun(rt, 'c1', 'skel_b', 3, 2, 100);
  assert.strictEqual(denied.allowed, false);
});

ok('A4 cooldown blocks the same skeleton inside the window', () => {
  const rt = { dayKey: '2026-11-20', dailyCount: 0, storyRuns: {}, cooldowns: { 'c1::skel_a': 100 } } as any;
  assert.strictEqual(limits.planRun(rt, 'c1', 'skel_a', 3, 2, 101).allowed, false);
  assert.strictEqual(limits.planRun(rt, 'c1', 'skel_a', 3, 2, 103).allowed, true);
});

ok('A4 clearing runtime resets counts', () => {
  const rt = ns.defaultRuntime();
  assert.deepStrictEqual(rt.storyRuns, {});
  assert.strictEqual(rt.dailyCount, 0);
});

ok('A4 time advance lands on the next slot boundary', () => {
  assert.strictEqual(slotTime.minutesToNextSlot(8, 0), 240, '08:00 → afternoon 12:00');
  assert.strictEqual(slotTime.minutesToNextSlot(12, 30), 270, '12:30 → evening 17:00');
  assert.strictEqual(slotTime.minutesToNextSlot(22, 0), 360, '22:00 → dawn 04:00 next day');
  assert.strictEqual(slotTime.minutesToNextSlot(3, 59), 1, 'boundary is exclusive');
});

ok('A4 advance no-ops without a game clock', () => {
  const res = slotTime.advanceOneSlot();
  assert.strictEqual(res.advanced, false);
  assert.ok(res.reason.length > 0);
});

// ── A5: appointment rule table ──
ok('A5 low favor declines', () => {
  const r = appt.evaluateAppointment({ castId: 'c1', favor: 10, trust: 50, friction: 0, dayKey: 'd', slot: 'night', location: 'lake' });
  assert.strictEqual(r.decision, 'decline');
});

ok('A5 low trust accepts but cold', () => {
  const r = appt.evaluateAppointment({ castId: 'c1', favor: 50, trust: 5, friction: 0, dayKey: 'd', slot: 'night', location: 'lake' });
  assert.strictEqual(r.decision, 'accept_flaky');
  assert.strictEqual(r.acceptance, 'cold');
});

ok('A5 high friction declines, mid friction is roll-dependent', () => {
  const high = appt.evaluateAppointment({ castId: 'c1', favor: 50, trust: 50, friction: 60, dayKey: 'd', slot: 'night', location: 'lake' });
  assert.strictEqual(high.decision, 'decline');

  const unlucky = appt.evaluateAppointment(
    { castId: 'c1', favor: 50, trust: 50, friction: 45, dayKey: 'd', slot: 'night', location: 'lake' },
    () => 0.1,
  );
  assert.strictEqual(unlucky.willNoShow, true);
  const lucky = appt.evaluateAppointment(
    { castId: 'c1', favor: 50, trust: 50, friction: 45, dayKey: 'd', slot: 'night', location: 'lake' },
    () => 0.9,
  );
  assert.strictEqual(lucky.willNoShow, false);
  assert.strictEqual(lucky.decision, 'accept');
});

ok('A5 slot clash and banned location both decline', () => {
  const clash = appt.evaluateAppointment({
    castId: 'c1', favor: 50, trust: 50, friction: 0, dayKey: 'd', slot: 'night', location: 'lake',
    existing: [{ dayKey: 'd', slot: 'night', location: 'park' }],
  });
  assert.strictEqual(clash.decision, 'decline');
  const banned = appt.evaluateAppointment({
    castId: 'c1', favor: 50, trust: 50, friction: 0, dayKey: 'd', slot: 'night', location: 'lake',
    bannedLocations: ['lake'],
  });
  assert.strictEqual(banned.decision, 'decline');
});

ok('A5 clash and banned location still win at friction 20–59 (AP-01/AP-04)', () => {
  const clash = appt.evaluateAppointment({
    castId: 'c1', favor: 50, trust: 50, friction: 30, dayKey: 'd', slot: 'night', location: 'lake',
    existing: [{ dayKey: 'd', slot: 'night', location: 'park' }],
  }, () => 0.9);
  assert.strictEqual(clash.decision, 'decline', 'a booked slot must not be accepted just because friction is "maybe"');

  const banned = appt.evaluateAppointment({
    castId: 'c1', favor: 50, trust: 50, friction: 30, dayKey: 'd', slot: 'night', location: 'lake',
    bannedLocations: ['lake'],
  }, () => 0.9);
  assert.strictEqual(banned.decision, 'decline', 'a banned spot must never be accepted');
});

ok('A5 encounter refuses a banned location even when it is a registered spot', () => {
  const c = freshCard();
  c.bannedLocations = ['park'];
  const res = enc.rollEncounter(c, '2026-11-20', 'afternoon', 'park');
  assert.ok(res, 'encounter should still return an absent result');
  assert.strictEqual(res!.present, false);
});

// ── A6: verified original variable table ──
ok('A6 original vars only contains verified keys with no guessed aliases', () => {
  const byName: Record<string, any> = {};
  for (const v of ORIGINAL_VARS.vars) byName[v.name] = v;
  assert.strictEqual(byName.money.key, '$money');
  assert.strictEqual(byName.money.verified, true);
  assert.strictEqual(byName.stress.key, '$stress');
  assert.strictEqual(byName.tiredness.key, '$tiredness');
  assert.strictEqual(byName.fame.write, 'unsupported', 'aggregated fame must stay unwritable');
  assert.ok(String(byName.stress.note ?? '').includes('$mental'), 'stress note must record that $mental does not exist');
  assert.strictEqual(byName.love.write, 'wikifier:npcincr');
  assert.strictEqual(byName.lust.write, 'wikifier:npcincr');
});

// ── B1: model fill degrades instead of throwing ──
ok('B1 story fill degrades when DOLI is missing', async () => {
  const c = freshCard();
  const skel = skeletons.allSkeletons()[0];
  const res = await story.fillStory(c, skel);
  assert.strictEqual(res.degraded, true);
  assert.ok(res.reason && res.reason.length > 0);
  assert.deepStrictEqual(res.lines, {}, 'no partial lines may leak into template mode');
});

// ── NU-04: top threshold is a hard cap ──
ok('NU-04 love cannot grow past the character top threshold', () => {
  (globalThis as any).window.C = { npc: { Whitney: { love: 25, lust: 0 } } };
  const c = freshCard();
  c.takeover = { vanillaName: 'Whitney' } as any;
  const plan = writer.planStoryEffects(c, root, drySettings, { love: 3 }, { multiplier: 1 });
  assert.strictEqual(plan.rows[0].accepted, 0, 'Whitney love 25 is the top threshold');
  assert.strictEqual(plan.bottleneck, true);
  assert.match(plan.rows[0].reason, /上限/);
  delete (globalThis as any).window.C;
});

// ── template mode always has a fallback for every node ──
ok('A2 every skeleton node has template fallback text', () => {
  for (const s of skeletons.allSkeletons()) {
    for (const n of s.nodes) {
      assert.ok(typeof s.fallbackText[n.id] === 'string' && s.fallbackText[n.id].length > 0, `${s.id}/${n.id} lacks fallback`);
    }
  }
});

// ── SV-03: read-only safe mode is a hard rail (keep this last) ──
ok('SV-03 read-only mode refuses story writes at both layers', () => {
  V.aili = { ...(V.aili ?? ns.readRoot() ?? {}), schemaVersion: 99 };
  ns.readRoot();
  assert.strictEqual(ns.isReadOnly(), true);

  const c = freshCard({ favor: 42, trust: 20, friction: 5 });
  const money0 = V.money;
  const stats0 = JSON.stringify(root.runtime.dailyStats);
  const plan = writer.planStoryEffects(c, root, wetSettings, { bond: 5, money: 10 }, { multiplier: 1 });
  assert.ok(plan.rows.every((r) => r.applied === false), 'planning must stay dry while read-only');

  const res = writer.writeStoryRows(plan.rows, { card: c, root, settings: wetSettings });
  assert.deepStrictEqual(res.applied, []);
  assert.strictEqual(c.relation.favor, 42, 'custom card must not be mutated');
  assert.strictEqual(V.money, money0, 'player money must not be mutated');
  assert.strictEqual(JSON.stringify(root.runtime.dailyStats), stats0, 'dailyStats must not be written');
});

setTimeout(() => {
  for (const line of results) console.log(line);
  const failed = results.filter((r) => r.startsWith('FAIL'));
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}, 50);

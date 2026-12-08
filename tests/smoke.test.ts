/**
 * Smoke tests for the non-UI core. Runs in Node with a minimal SugarCube stub.
 *   npx tsc -p tsconfig.test.json && node build-test/tests/smoke.test.js
 */
import assert from 'node:assert';
import * as ns from '../src/core/namespace.js';
import * as cast from '../src/core/cast.js';
import * as adj from '../src/ai/adjudicate.js';
import * as vanilla from '../src/world/vanilla.js';
import * as gate from '../src/world/gate.js';
import * as enc from '../src/world/encounter.js';
import * as prompts from '../src/ai/prompts.js';
import * as constants from '../src/core/constants.js';
import * as settle from '../src/world/settlement.js';
import * as pregnancy from '../src/world/pregnancy.js';
import * as appt from '../src/world/appointment.js';
import * as skeletons from '../src/validate/skeleton.js';
import * as share from '../src/core/share.js';
import * as migrate from '../src/core/migrate.js';
import * as doll from '../src/ui/doll.js';
import * as portrait from '../src/ui/vanilla-portrait.js';
import * as rng from '../src/logic/rng.js';
import * as llmConfig from '../src/ai/llm-config.js';
import * as bridge from '../src/bridge/doli.js';
import * as inject from '../src/world/vanilla-inject.js';
import * as sceneInject from '../src/world/scene-inject.js';
import * as randomStory from '../src/world/random-story.js';
import * as sceneStory from '../src/ai/scene-story.js';
import * as limits from '../src/runtime/limits.js';
import * as intimacy from '../src/world/intimacy.js';
import * as chatAi from '../src/ai/chat.js';

// ── Minimal browser/game stubs (set before any call) ──
const V: Record<string, any> = {};
const localStorageStub: Record<string, string> = {};
(globalThis as any).window = {
  SugarCube: { State: { variables: V, passage: 'Bedroom' } },
  localStorage: {
    getItem: (k: string) => localStorageStub[k] ?? null,
    setItem: (k: string, v: string) => { localStorageStub[k] = v; },
    removeItem: (k: string) => { delete localStorageStub[k]; },
  },
  jQuery: undefined,
};
(globalThis as any).document = { querySelector: () => null };

const results: string[] = [];
function ok(name: string, fn: () => void): void {
  try {
    fn();
    results.push(`PASS  ${name}`);
  } catch (e) {
    results.push(`FAIL  ${name}: ${(e as Error).message}`);
  }
}

// ── namespace ──
ok('namespace creates $aili on first run', () => {
  ns.ensureInit();
  assert.ok(V.aili, '$aili missing');
  assert.strictEqual(V.aili.schemaVersion, constants.SCHEMA_VERSION);
  assert.deepStrictEqual(V.aili.cast, {});
});

const card = cast.normalizeCard({
  name: '林夏', gender: 'female', ageBand: 'young',
  traits: [{ tag: '傲娇', behavior: '嘴上刻薄、行动让步' }],
  speech: { sentenceLength: 'short', honorific: false, catchphrases: ['哼'], bannedWords: [] },
  spots: [{ location: 'park', slots: ['afternoon'], weight: 8 }],
  initialRelation: 'acquaintance',
});

ok('upsert keeps id and stores memory slot', () => {
  assert.ok(ns.upsertCast(card));
  const all = ns.listCasts();
  assert.strictEqual(all.length, 1);
  assert.strictEqual(all[0].id, card.id);
  assert.deepStrictEqual(ns.getMemory(card.id).milestones, []);
});

ok('minimal card validation catches missing fields', () => {
  const bad = cast.createBlankCard();
  const r = cast.validateMinimal(bad);
  assert.strictEqual(r.ok, false);
  assert.ok(r.missing.includes('姓名'));
  assert.ok(r.missing.includes('常驻地点'));
});

// ── cast roster change notification ──
ok('cast add/remove notifies subscribers', () => {
  let calls = 0;
  const unsub = ns.onCastChanged(() => { calls++; });
  const card = cast.normalizeCard({
    name: '变更通知测试', gender: 'female', ageBand: 'young',
    traits: [], speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    initialRelation: 'stranger',
  });
  assert.ok(ns.upsertCast(card));
  assert.equal(calls, 1, 'add fires the listener');
  assert.ok(ns.removeCast(card.id));
  assert.equal(calls, 2, 'remove fires the listener');
  unsub();
  ns.upsertCast(card);
  assert.equal(calls, 2, 'unsubscribed listener is not called');
  ns.removeCast(card.id);
});

// ── in-scene interaction entry ── (before the read-only test below)
ok('scene entry matches casts by location AND configured time slot', () => {
  const sceneCard = cast.normalizeCard({
    name: '场景角色', gender: 'female', ageBand: 'young',
    traits: [{ tag: '安静', behavior: '不多话' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'home', slots: ['night'], weight: 5 }],
    initialRelation: 'stranger',
  });
  assert.ok(ns.upsertCast(sceneCard));
  (globalThis as any).window.Time = { hour: 22 }; // night — matches the spot
  V.location = 'home';
  const here = sceneInject.presentCastsHere().map((c) => c.id);
  assert.ok(here.includes(sceneCard.id), 'matches at home during the configured night slot');
  // Wrong time: afternoon must hide the character.
  (globalThis as any).window.Time = { hour: 13 }; // afternoon
  const wrongTime = sceneInject.presentCastsHere().map((c) => c.id);
  assert.ok(!wrongTime.includes(sceneCard.id), 'not offered outside the configured slot');
  (globalThis as any).window.Time = { hour: 12 }; // restore default-ish for later tests
  V.location = 'forest';
  const elsewhere = sceneInject.presentCastsHere().map((c) => c.id);
  assert.ok(!elsewhere.includes(sceneCard.id), 'not offered in a different location');
  ns.removeCast(sceneCard.id);
});

ok('scene entry matches a takeover cast present in $NPCList even without a home spot', () => {
  // Old takeover cards may not list "home" as a spot, but entering Robin's
  // room calls <<npc Robin>> so $NPCList[0].fullDescription === "Robin".
  const oldCard = cast.normalizeCard({
    name: '罗宾', gender: 'male', ageBand: 'young',
    traits: [{ tag: '别扭', behavior: '嘴硬心软' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'park', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'stranger',
  });
  oldCard.takeover = { vanillaName: 'Robin', bindLove: true, bindLust: true };
  assert.ok(ns.upsertCast(oldCard));
  V.location = 'home';
  V.passage = "Robin's Room Entrance";
  V.NPCList = [{ fullDescription: 'Robin' }];
  const here = sceneInject.presentCastsHere().map((c) => c.id);
  assert.ok(here.includes(oldCard.id), 'matched via $NPCList presence');
  // Clean up scene state so later tests are unaffected.
  V.NPCList = [];
  V.passage = 'Bedroom';
  ns.removeCast(oldCard.id);
});

ok('scene entry narrows school spot to the passage keyword', () => {
  const syd = cast.normalizeCard({
    name: '悉尼', gender: 'female', ageBand: 'young',
    traits: [], speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'school', passage: 'Library', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'stranger',
  });
  assert.ok(ns.upsertCast(syd));
  V.location = 'school';
  const sc = (window as any).SugarCube.State;
  sc.passage = 'School Library';
  assert.ok(sceneInject.presentCastsHere().map((c) => c.id).includes(syd.id), 'shown in the library');
  sc.passage = 'School Pool';
  assert.ok(!sceneInject.presentCastsHere().map((c) => c.id).includes(syd.id), 'not shown at the pool');
  sc.passage = 'Bedroom';
  V.location = 'home';
  ns.removeCast(syd.id);
});

ok('scene entry offers each cast only once', () => {
  const duo = cast.normalizeCard({
    name: '罗宾', gender: 'male', ageBand: 'young',
    traits: [], speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'home', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'stranger',
  });
  duo.takeover = { vanillaName: 'Robin', bindLove: true, bindLust: true };
  assert.ok(ns.upsertCast(duo));
  V.location = 'home';
  const sc = (window as any).SugarCube.State;
  sc.passage = "Robin's Room";
  V.NPCList = [{ fullDescription: 'Robin' }];
  const ids = sceneInject.presentCastsHere().map((c) => c.id);
  assert.equal(ids.filter((id) => id === duo.id).length, 1, 'one button even when NPCList + name + spot all match');
  V.NPCList = [];
  sc.passage = 'Bedroom';
  ns.removeCast(duo.id);
});

ok('unknown schemaVersion forces read-only', () => {
  const before = V.aili;
  const castCount = Object.keys(before.cast).length;
  V.aili = { ...before, schemaVersion: 99 };
  ns.readRoot();
  assert.strictEqual(ns.isReadOnly(), true);
  assert.strictEqual(V.aili.schemaVersion, 99, 'read must not rewrite the version');
  assert.strictEqual(Object.keys(V.aili.cast).length, castCount, 'read must not drop data');
  assert.strictEqual(ns.commit({ ...before }), false);
  V.aili = before;
});

ok('clone survives SugarCube JSON monkey-patching', () => {
  const saved = (JSON as any).stringify;
  try {
    (JSON as any).stringify = () => '"PATCHED"';
    const copy = ns.clone({ a: 1, b: 'x' });
    assert.deepStrictEqual(copy, { a: 1, b: 'x' });
  } finally {
    (JSON as any).stringify = saved;
  }
});

ok('day roll resets daily counters', () => {
  const root = ns.readRoot()!;
  root.runtime.dayKey = '1999-01-01';
  root.runtime.dailyCount = 2;
  const rolled = ns.rollDay(root);
  assert.strictEqual(rolled.runtime.dailyCount, 0);
  assert.notStrictEqual(rolled.runtime.dayKey, '1999-01-01');
});

// ── adjudication ──
ok('adjudicate drops forbidden / unexplained / off-whitelist targets', () => {
  const root = ns.readRoot()!;
  const s = ns.getSettings();
  const verdicts = adj.adjudicate([
    { target: 'inventory', amount: 3, reason: '捡到东西' },
    { target: 'player_money', amount: 25, reason: '' },
    { target: 'npc_trust', amount: 1, reason: '聊得不错' },
  ], { cast: card, root, settings: s });
  assert.strictEqual(verdicts.length, 3);
  assert.deepStrictEqual(verdicts.map((v) => v.action), ['drop', 'drop', 'drop']);
});

ok('adjudicate clamps per-turn and per-day caps', () => {
  const root = ns.readRoot()!;
  const s = ns.getSettings();
  const v1 = adj.adjudicate([{ target: 'custom_favor', amount: 9, reason: '一起散步' }], { cast: card, root, settings: s });
  assert.strictEqual(v1[0].accepted, 5);
  assert.strictEqual(v1[0].action, 'clamp');

  root.runtime.dailyStats[`${root.runtime.dayKey}|${card.id}|custom_favor`] = 10;
  const v2 = adj.adjudicate([{ target: 'custom_favor', amount: 3, reason: '又见了一面' }], { cast: card, root, settings: s });
  assert.strictEqual(v2[0].accepted, 0);
  assert.strictEqual(v2[0].action, 'drop');
});

ok('phase 1 never writes stats', () => {
  const root = ns.readRoot()!;
  const s = { ...ns.getSettings(), allowStatWrite: false };
  const verdicts = adj.adjudicate([{ target: 'custom_favor', amount: 4, reason: '看星星' }], { cast: card, root, settings: s });
  const out = adj.applyVerdicts(verdicts, { cast: card, root, settings: s });
  assert.strictEqual(out.applied, 0);
  assert.strictEqual(card.relation.favor, 0);
});

// ── vanilla guardrail ──
ok('love delta stops one point below the next vanilla threshold', () => {
  assert.strictEqual(vanilla.nextThreshold('Robin', 'love', 18), 20);
  assert.strictEqual(vanilla.capByThreshold('Robin', 'love', 18, 5), 1);
  assert.strictEqual(vanilla.capByThreshold('Robin', 'love', 40, 3), 3);
});

ok('negative delta does not cross the lower threshold', () => {
  // current 21, thresholds [10,20,25...] → floor is 21 (20+1)
  assert.strictEqual(vanilla.capByThreshold('Whitney', 'love', 21, -5), 0);
});

// ── gate ──
ok('combat locks every entry', () => {
  V.combat = 1;
  assert.strictEqual(gate.checkGate({ enabled: true }).reason, 'combat');
  V.combat = 0;
});

ok('blocked passages are detected', () => {
  assert.strictEqual(gate.isBlockedPassage('Options'), true);
  assert.strictEqual(gate.isBlockedPassage('Wardrobe'), true);
  assert.strictEqual(gate.isBlockedPassage('Bedroom'), false);
  V.location = 'park';
  assert.strictEqual(gate.checkGate({ enabled: true }).allowed, true);
});

ok('disabled master switch hides the button', () => {
  assert.strictEqual(gate.checkGate({ enabled: false }).reason, 'disabled');
});

ok('open vanilla overlay is detected from T.currentOverlay, closed one is not', () => {
  const S = (window as any).SugarCube.State;
  V.location = 'orphanage';
  S.temporary = { currentOverlay: 'journal' };
  const open = gate.checkGate({ enabled: true });
  assert.strictEqual(open.reason, 'overlay');
  assert.strictEqual(open.diagnostics?.overlay.currentOverlay, 'journal');
  S.temporary = {};
  const closed = gate.checkGate({ enabled: true });
  assert.strictEqual(closed.allowed, true, 'a hidden persistent overlay must not block the entry');
});

ok('fixed-roll switch pins appointment and encounter draws', () => {
  rng.setFixedRoll(0.05);
  assert.strictEqual(rng.roll01('any seed'), 0.05);
  assert.strictEqual(rng.getFixedRoll(), 0.05);
  rng.setFixedRoll(null);
  assert.strictEqual(rng.getFixedRoll(), null);
  assert.notStrictEqual(rng.roll01('any seed'), 0.05, 'clearing must restore the hash source');
});

// ── encounter ──
ok('encounter roll is stable for the same day/slot', () => {
  const a = enc.rollEncounter(card, '2026-11-20', 'afternoon', 'park');
  const b = enc.rollEncounter(card, '2026-11-20', 'afternoon', 'park');
  assert.strictEqual(a?.present, b?.present);
  // Over a week the weight 8/10 spot must actually produce meetings, otherwise
  // the scheduler is silently dead.
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];
  const hits = days.filter((d) => enc.rollEncounter(card, d, 'afternoon', 'park')?.present).length;
  assert.ok(hits >= 2, `expected >=2 meetings in 5 days, got ${hits}`);
});

ok('character is absent outside its spots', () => {
  const r = enc.rollEncounter(card, '2026-11-20', 'morning', 'park');
  assert.strictEqual(r?.present, false);
});

// ── parsing ──
ok('parseJsonLoose survives fenced / chatty answers', () => {
  const out = prompts.coerceChatOutput('```json\n{"reply":"嗯。","deltas":[{"target":"custom_favor","amount":2,"reason":"你来了"}],"milestone":null}\n```', 'fallback');
  assert.strictEqual(out.reply, '嗯。');
  assert.strictEqual(out.deltas?.length, 1);
});

ok('broken JSON falls back to template', () => {
  const out = prompts.coerceChatOutput('{ "reply": "半截', 'FALLBACK');
  assert.strictEqual(out.reply, 'FALLBACK');
});

ok('milestone is truncated to 40 chars', () => {
  const long = 'x'.repeat(80);
  const out = prompts.coerceChatOutput(JSON.stringify({ reply: '好', milestone: long }), 'f');
  assert.strictEqual(out.milestone?.length, 40);
});

// ── v0.2: per-character window + bottleneck (§9.1) ──
function takeoverCard(name: string, relation: { favor: number; trust: number; friction: number; stage?: any }) {
  return cast.normalizeCard({
    name, gender: 'female', ageBand: 'young',
    traits: [{ tag: '冷淡', behavior: '话少但会做到' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'park', slots: ['afternoon'], weight: 8 }],
    initialRelation: 'acquaintance',
    takeover: { vanillaName: name as any, bindLove: true, bindLust: true },
    relation: { ...relation, stage: relation.stage ?? 'stranger' },
  });
}

ok('Whitney window is 1 at love 23, so +3 clamps to +1', () => {
  (globalThis as any).window.C = { npc: { Whitney: { love: 23, lust: 0 } } };
  const w = takeoverCard('Whitney', { favor: 30, trust: 20, friction: 0 });
  const root = ns.readRoot()!;
  const s = ns.getSettings();
  const [v] = adj.adjudicate([{ target: 'npc_love', amount: 3, reason: '一起逃课' }], { cast: w, root, settings: s });
  assert.strictEqual(v.accepted, 1);
  assert.strictEqual(v.action, 'clamp');
  assert.ok(v.reason.includes('阈值窗口只剩 1'));
});

ok('closed Whitney window yields bottleneck, not a silent zero', () => {
  (globalThis as any).window.C = { npc: { Whitney: { love: 24, lust: 0 } } };
  const w = takeoverCard('Whitney', { favor: 40, trust: 20, friction: 10 });
  const root = ns.readRoot()!;
  const s = ns.getSettings();
  const [v] = adj.adjudicate([{ target: 'npc_love', amount: 5, reason: '又见面' }], { cast: w, root, settings: s });
  assert.strictEqual(v.accepted, 0);
  assert.strictEqual(v.action, 'drop');
  assert.strictEqual(v.bottleneck, true);
  assert.ok(v.reason.includes('关系已到瓶颈'));

  const settlement = settle.buildSettlement([v], w, s);
  assert.strictEqual(settlement.bottleneck, true);
  assert.ok(settlement.bottleneckText.includes('关系已到瓶颈'));
});

ok('Sydney has a much longer runway than Whitney', () => {
  (globalThis as any).window.C = { npc: { Sydney: { love: 100, lust: 0 } } };
  const sydney = takeoverCard('Sydney', { favor: 60, trust: 40, friction: 10 });
  const root = ns.readRoot()!;
  const s = ns.getSettings();
  const [v] = adj.adjudicate([{ target: 'npc_love', amount: 5, reason: '一起读书' }], { cast: sydney, root, settings: s });
  // Per-turn cap is 3, and Sydney's window (100 → 125) is wider than that, so the
  // role cap — not the window — is what limits the write here.
  assert.strictEqual(v.accepted, 3);
  assert.strictEqual(v.bottleneck, undefined);
});

ok('custom character settlement carries a pregnancy risk line', () => {
  const s = { ...ns.getSettings(), pregnancyWarning: true, allowStatWrite: true };
  assert.ok((settle.pregnancyNote(card, s, true) ?? '').includes('存在受孕可能'));
  assert.strictEqual(settle.pregnancyNote(card, s, false), null);
  const w = takeoverCard('Whitney', { favor: 30, trust: 20, friction: 0 });
  assert.strictEqual(settle.pregnancyNote(w, s, false), null);
  assert.ok((settle.pregnancyNote(w, s, true) ?? '').includes('存在受孕可能'));
  const off = { ...s, pregnancyWarning: false };
  assert.strictEqual(settle.pregnancyNote(w, off, true), null);
});

ok('pregnancy intent reads risk / protection without game state', () => {
  const risk = pregnancy.detectPregnancyIntent('他把她按在墙上，最后内射在里面。');
  assert.strictEqual(risk.detected, true);
  assert.strictEqual(risk.orifice, 'vagina');
  const anal = pregnancy.detectPregnancyIntent('射进了后穴，留在里面。');
  assert.strictEqual(anal.detected, true);
  assert.strictEqual(anal.orifice, 'anus');
  const outside = pregnancy.detectPregnancyIntent('他及时拔出来，射在外面。');
  assert.strictEqual(outside.detected, false);
  assert.strictEqual(outside.protected, true);
  const condom = pregnancy.detectPregnancyIntent('全程戴着避孕套。');
  assert.strictEqual(condom.detected, false);
  const denial = pregnancy.detectPregnancyIntent('别担心，这样子不会怀孕。');
  assert.strictEqual(denial.detected, false);
  const broken = pregnancy.detectPregnancyIntent('套破了，最后内射。');
  assert.strictEqual(broken.detected, true);
});

ok('pregnancy carrier follows wording when both sides are possible', () => {
  assert.strictEqual(pregnancy.inferPregnancyCarrier('我射进她里面', true, true), 'npc');
  assert.strictEqual(pregnancy.inferPregnancyCarrier('她射进我里面', true, true), 'player');
  assert.strictEqual(pregnancy.inferPregnancyCarrier('我们抱在一起', true, false), 'player');
  assert.strictEqual(pregnancy.inferPregnancyCarrier('我们抱在一起', false, true), 'npc');
  assert.strictEqual(pregnancy.inferPregnancyCarrier('我们抱在一起', false, false), null);
});

ok('dry run is labelled on the settlement card', () => {
  const root = ns.readRoot()!;
  const s = { ...ns.getSettings(), allowStatWrite: false };
  const fresh = cast.normalizeCard({
    name: '干跑卡', gender: 'female', ageBand: 'young',
    traits: [{ tag: '安静', behavior: '话说得少' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'park', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'stranger',
  });
  const verdicts = adj.adjudicate([{ target: 'custom_favor', amount: 3, reason: '一起吃饭' }], { cast: fresh, root, settings: s });
  const settlement = settle.buildSettlement(verdicts, fresh, s);
  assert.strictEqual(settlement.dryRun, true);
  assert.ok(settlement.summary.startsWith('本段本应变化'));
});

ok('buildDryRun marks closed windows as bottleneck', () => {
  const p = adj.buildDryRun(card.id, [{ target: 'npc_love', requested: 3, accepted: 0, action: 'drop', reason: '关系已到瓶颈：Whitney love 卡在 24' }]);
  assert.strictEqual(p.bottleneck, true);
  assert.strictEqual(p.rows.length, 1);
});

// ── v0.2: appointment rule table (§6.3) ──
ok('appointment table follows every row', () => {
  const base = { favor: 30, trust: 20, friction: 0 };
  const req = (rel: any, extra: any = {}) => ({
    card: takeoverCard('Whitney', rel),
    dayKey: '2026-11-20', slot: 'evening' as const, location: 'park',
    existing: [], ...extra,
  });

  assert.strictEqual(appt.evaluateAppointment(req({ favor: 10, trust: 20, friction: 0 })).acceptance, 'declined');
  assert.strictEqual(appt.evaluateAppointment(req({ favor: 30, trust: 5, friction: 0 })).acceptance, 'cold');
  assert.strictEqual(appt.evaluateAppointment(req({ favor: 30, trust: 20, friction: 70 })).acceptance, 'declined');
  assert.strictEqual(appt.evaluateAppointment(req({ favor: 30, trust: 20, friction: 45 })).acceptance, 'accepted');
  assert.strictEqual(appt.evaluateAppointment(req({ favor: 30, trust: 20, friction: 25 })).acceptance, 'accepted');
  assert.strictEqual(appt.evaluateAppointment(req(base)).acceptance, 'accepted');

  const clash = {
    id: 'a1', castId: 'x', dayKey: '2026-11-20', slot: 'evening' as any, location: 'cafe',
    acceptance: 'accepted' as const, willNoShow: false, reason: '', createdAt: 1,
  };
  assert.strictEqual(appt.evaluateAppointment(req(base, { existing: [clash] })).acceptance, 'declined');

  const banned = takeoverCard('Whitney', base);
  banned.bannedLocations = ['school'];
  assert.strictEqual(
    appt.evaluateAppointment({ card: banned, dayKey: '2026-11-20', slot: 'evening', location: 'school', existing: [] }).acceptance,
    'declined',
  );
});

ok('no-show decision is stable across reloads', () => {
  const c = takeoverCard('Whitney', { favor: 30, trust: 20, friction: 45 });
  const first = appt.evaluateAppointment({ card: c, dayKey: '2026-11-20', slot: 'evening', location: 'park', existing: [] });
  const again = appt.evaluateAppointment({ card: c, dayKey: '2026-11-20', slot: 'evening', location: 'park', existing: [] });
  assert.strictEqual(first.willNoShow, again.willNoShow);
});

ok('a kept appointment pins the character on the spot', () => {
  const c = takeoverCard('Whitney', { favor: 40, trust: 20, friction: 0 });
  const decision = appt.evaluateAppointment({ card: c, dayKey: '2026-11-20', slot: 'night', location: 'lake', existing: [] });
  const record = appt.toAppointment({ card: c, dayKey: '2026-11-20', slot: 'night', location: 'lake', existing: [] }, { ...decision, willNoShow: false });
  assert.strictEqual(appt.appointmentPresence([record], c.id, '2026-11-20', 'night', 'lake')?.id, record.id);
  const encRes = enc.rollEncounter(c, '2026-11-20', 'night', 'lake', [record]);
  assert.strictEqual(encRes?.present, true, 'appointment must override the dice and the spot table');
});

// ── v0.2: skeletons (§8.2, new JSON contract) ──
ok('30 skeletons pass the load-time contract', () => {
  assert.deepStrictEqual(skeletons.rejectedSkeletons(), [], 'no skeleton may be rejected at load');
  const all = skeletons.allSkeletons();
  assert.strictEqual(all.length, 30);
  const counts: Record<string, number> = {};
  for (const s of all) counts[s.type] = (counts[s.type] ?? 0) + 1;
  assert.deepStrictEqual(counts, { daily: 8, progress: 5, conflict: 7, care: 5, gift: 3, outsider: 2 });
});

ok('every conflict skeleton carries a makeup path', () => {
  const conflicts = skeletons.allSkeletons().filter((s) => s.type === 'conflict');
  assert.strictEqual(conflicts.length, 7);
  for (const s of conflicts) {
    assert.ok(
      s.nodes.some((n) => n.options.some((o) => (o.effects?.friction ?? 0) < 0)),
      `${s.id} has no friction-lowering option`,
    );
  }
});

ok('skeleton validator rejects the broken shapes it is meant to catch', () => {
  const base = skeletons.allSkeletons()[0];
  const tooStrong = JSON.parse(JSON.stringify(base));
  tooStrong.nodes[0].options[0].effects = { bond: 12 };
  assert.strictEqual(skeletons.validateSkeleton(tooStrong).ok, false, 'over-cap effect must be rejected');

  const noFallback = JSON.parse(JSON.stringify(base));
  delete noFallback.fallbackText[noFallback.nodes[0].id];
  assert.strictEqual(skeletons.validateSkeleton(noFallback).ok, false, 'missing fallbackText must be rejected');

  const singleOption = JSON.parse(JSON.stringify(base));
  singleOption.nodes[0].options = [singleOption.nodes[0].options[0]];
  assert.strictEqual(skeletons.validateSkeleton(singleOption).ok, false, 'dead-end node must be rejected');
});

// ── v0.2: share card never leaks keys (§22-5) ──
ok('exports never contain key material', () => {
  const leaky = cast.normalizeCard({ ...card, name: '带 Key 的卡' });
  (leaky as any).apiKey = 'sk-should-not-leave';
  (leaky as any).imageKey = 'sk-image';
  const light = share.serializeShare(share.exportLight(leaky));
  const full = share.serializeShare(share.exportFull(leaky, { milestones: [{ text: '第一次见面', channel: 'meet', at: 1 }], summary: '摘要', recent: [] }, { thumb: 'data:image/webp;base64,xx' }));
  assert.ok(!/api.?key|sk-should-not-leave|sk-image/i.test(light), 'light card leaked a key');
  assert.ok(!/api.?key|sk-should-not-leave|sk-image/i.test(full), 'full card leaked a key');
  assert.ok(full.includes('第一次见面'), 'full card should keep milestones');
});

ok('import regenerates the id and keeps provenance', () => {
  const light = share.exportLight(card);
  const first = share.importShare(light);
  const second = share.importShare(light);
  assert.notStrictEqual(first.card.id, card.id);
  assert.notStrictEqual(first.card.id, second.card.id, 'two imports must not collide');
  assert.strictEqual(first.card.meta.createdBy, 'import');
  assert.strictEqual(first.card.meta.sourceId, card.id);
  assert.strictEqual(first.card.relation.favor, 0, 'light import starts as a stranger');
});

// ── v0.2: migration v1 → v2 ──
ok('v1 milestones become channel-tagged objects', () => {
  const raw: any = {
    schemaVersion: 1,
    settings: {}, cast: { c1: { name: '旧卡', appearance: {} } }, assets: {},
    memory: { c1: { milestones: ['第一次见面', '一起躲雨'], summary: '', recent: [{ role: 'player', text: '嗨', at: 1 }] } },
    runtime: { dayKey: '2026-01-01', dailyCount: 0, cooldowns: {}, lastMeet: {}, lastSettle: '', dailyStats: {}, flags: {} },
  };
  const result = migrate.migrateRoot(raw);
  assert.strictEqual(result.to, 2);
  const mem = (result.root as any).memory.c1;
  assert.strictEqual(mem.milestones[0].text, '第一次见面');
  assert.strictEqual(mem.milestones[0].channel, 'meet');
  assert.strictEqual(mem.recent[0].channel, 'meet');
  assert.deepStrictEqual((result.root as any).runtime.appointments, []);
  assert.deepStrictEqual((result.root as any).runtime.dryRuns, []);
  assert.strictEqual((result.root as any).cast.c1.appearance.build, 'average');
  assert.deepStrictEqual((result.root as any).cast.c1.facts, []);
});

// ── v0.2: gate fail-closed (§6.5) ──
ok('location allowlist matches the extracted set', () => {
  assert.strictEqual(gate.KNOWN_LOCATIONS.length, 69);
  assert.ok(gate.KNOWN_LOCATIONS.includes('promenade'));
  assert.ok(gate.KNOWN_LOCATIONS.includes('castle'));
});

ok('unknown or empty location hides the entry', () => {
  V.location = '';
  assert.strictEqual(gate.checkGate({ enabled: true }).reason, 'unknown-location');
  V.location = 'nowhere_land';
  assert.strictEqual(gate.checkGate({ enabled: true }).reason, 'unknown-location');
  V.location = 'park';
  assert.strictEqual(gate.checkGate({ enabled: true }).allowed, true);
});

// ── v0.2: silhouette metrics (§11.2) ──
ok('silhouette reflects build, hair colour and height', () => {
  const slim = doll.dollMetrics({ ...cast.defaultAppearance(), build: 'slim', height: 150, hairColour: 'black' });
  const heavy = doll.dollMetrics({ ...cast.defaultAppearance(), build: 'heavy', height: 190, hairColour: 'blonde' });
  assert.ok(heavy.shoulderHalf > slim.shoulderHalf, 'build must change shoulder width');
  assert.ok(heavy.torsoHalf > slim.torsoHalf, 'build must change torso width');
  assert.ok(heavy.scale > slim.scale, 'height must change scale');
  assert.notStrictEqual(heavy.hair, slim.hair, 'hair colour must change the dominant fill');
});

// ── v0.2: newFacts contract (§5.3) ──
ok('newFacts survives parsing and is trimmed', () => {
  const out = prompts.coerceChatOutput(JSON.stringify({
    reply: '「甜的。」', milestone: null,
    newFacts: [{ key: '喜欢的食物', value: '甜的东西' }, { key: '', value: 'x' }],
  }), 'f');
  assert.strictEqual(out.newFacts?.length, 1);
  assert.strictEqual(out.newFacts?.[0].key, '喜欢的食物');
});


// ── 自定义内置指令 + 文字AI配置 ──
function fullSnapshot(): any {
  return {
    passage: 'park', location: 'park', dayState: 'day', hour: 12, slot: 'afternoon',
    weather: '晴天', season: '春', outside: true,
    player: { name: '玩家', gender: 'f', hair: 'brown', eyes: 'blue', skin: 'light', exposure: '' },
    present: [], combat: false, dayKey: '2026-01-01',
  };
}

ok('custom chat rules replace placeholders and survive reset', () => {
  const base = prompts.buildChatSystem(
    { ...cast.createBlankCard(), name: '凯拉尔' },
    { milestones: [], summary: '', recent: [] },
    fullSnapshot(),
  );
  assert.ok(base.includes('凯拉尔'), 'default rules inject character name');
  assert.ok(base.includes(prompts.CHAT_JSON_CONTRACT), 'JSON contract is always appended');

  prompts.setChatRules('只扮演 {{name}}。可选目标：{{targets}}。');
  const custom = prompts.buildChatSystem(
    { ...cast.createBlankCard(), name: '罗宾' },
    { milestones: [], summary: '', recent: [] },
    fullSnapshot(),
  );
  assert.ok(custom.includes('只扮演 罗宾。'), 'custom rules fill {{name}}');
  assert.ok(custom.includes(prompts.DELTA_TARGETS.join('、')), 'custom rules fill {{targets}}');
  assert.ok(custom.includes(prompts.CHAT_JSON_CONTRACT), 'contract still appended with custom rules');
  assert.ok(!custom.includes('## 行为准则'), 'custom rules replace the built-in block');
  assert.strictEqual(prompts.isChatRulesCustom(), true);

  const preview = prompts.previewChatSystem('自定义 {{name}}');
  assert.ok(preview.includes('自定义 {角色名}'), 'preview shows placeholder form');

  prompts.setChatRules(null);
  assert.strictEqual(prompts.isChatRulesCustom(), false);
});

ok('custom text config is visible synchronously after save', () => {
  (globalThis as any).window.doli = undefined;
  llmConfig.saveTextModelConfig({ mode: 'custom', apiUrl: 'https://api.test/v1', apiKey: 'sk-test', modelName: 'test-model', requestTimeoutMs: 12345 }).then(() => {});
  // saveTextModelConfig updates the in-memory cache synchronously after its
  // awaited IDB write; in Node IDB throws, so the sync mirror must carry it.
  const cached = llmConfig.getCachedTextConfig();
  assert.strictEqual(cached.mode, 'custom');
  assert.strictEqual(cached.modelName, 'test-model');
  const cfg = bridge.getTextConfig();
  assert.ok(cfg, 'custom config makes isConfigured true');
  assert.strictEqual(cfg!.source, 'custom');
  assert.strictEqual(bridge.describeStatus(), 'ok-custom');
  // reset to default so later tests see no model configured
  llmConfig.saveTextModelConfig(llmConfig.defaultTextModelConfig()).then(() => {});
});

ok('parseJsonLoose repairs fences, raw newlines and trailing commas', () => {
  const withFence = '```json\n{"nodes":[{"id":"n1","npcLine":"嗯。"}],"deltas":[]}\n```';
  const a = prompts.parseJsonLoose(withFence);
  assert.ok(a && Array.isArray(a.nodes) && a.nodes.length === 1, 'fenced JSON parses');

  // Raw newline inside a string is invalid JSON — must be repaired.
  const rawNewline = '{"nodes":[{"id":"n1","npcLine":"第一行\n第二行"}]}';
  const b = prompts.parseJsonLoose(rawNewline);
  assert.ok(b && b.nodes?.[0]?.npcLine?.includes('第一行'), 'raw newline inside string repaired');

  // Trailing comma before ] or }
  const trailing = '{"nodes":[{"id":"n1","npcLine":"x"},],"deltas":[],}';
  const c = prompts.parseJsonLoose(trailing);
  assert.ok(c && c.nodes?.length === 1, 'trailing commas repaired');

  // Smart quotes around keys
  const smart = '{\u201cnodes\u201d:[{\u201cid\u201d:\u201cn1\u201d,\u201cnpcLine\u201d:\u201cx\u201d}]}';
  const d = prompts.parseJsonLoose(smart);
  assert.ok(d && d.nodes?.length === 1, 'smart quotes repaired');
});

ok('candidate parser recovers prose, Chinese keys and a truncated array', () => {
  const prose = '先说明：{"error":0}\n然后结果：\n[{"name":"甲","gender":"female","ageBand":"young"},{"name":"乙","gender":"male","ageBand":"adult"}]';
  const a = chatAi.candidatesFromText(prose);
  assert.deepStrictEqual(a.map((x) => x.name), ['甲', '乙'], 'skips the preamble object and finds the array');

  const chinese = '[{"姓名":"阿蓝","性别":"女","年龄":"青年"}]';
  const b = chatAi.candidatesFromText(chinese);
  assert.strictEqual(b.length, 1);
  assert.strictEqual(b[0].name, '阿蓝');
  assert.strictEqual(b[0].gender, 'female');

  const truncated = '[{"name":"甲","traits":["冷静"]},{"name":"乙"},{"name":"丙","traits":[{"tag":"';
  const c = chatAi.candidatesFromText(truncated);
  assert.deepStrictEqual(c.map((x) => x.name), ['甲', '乙'], 'keeps complete objects before the cut');
});

ok('settings persist globally across saves (localStorage mirror wins)', () => {
  ns.patchSettings({ allowStatWrite: true, defaultNodes: 6, dailyLimit: 4 });
  // Simulate a different save that still carries the old defaults.
  V[constants.SV_KEY] = undefined;
  const fresh = ns.getSettings();
  assert.strictEqual(fresh.allowStatWrite, true, 'allowStatWrite survives a save switch');
  assert.strictEqual(fresh.defaultNodes, 6, 'defaultNodes survives a save switch');
  assert.strictEqual(fresh.dailyLimit, 4, 'dailyLimit survives a save switch');
  // Reset for later tests.
  ns.patchSettings({ allowStatWrite: false, defaultNodes: 3, dailyLimit: constants.DEFAULT_DAILY_LIMIT });
});

// ── vanilla NPC injection ──
const injectCard = cast.normalizeCard({
  name: '测试角色', gender: 'female', ageBand: 'young',
  traits: [{ tag: '温柔', behavior: '总是先让步' }],
  speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
  spots: [], initialRelation: 'stranger',
});

ok('inject adds a card into vanilla parallel arrays', () => {
  const r = inject.injectCard(injectCard);
  assert.ok(r.ok, 'inject ok');
  assert.ok(r.index >= 0, 'has index');
  assert.strictEqual(V.NPCNameList[r.index], inject.vanillaNameOf(injectCard));
  assert.ok((V.NPCName[r.index] as any)[inject.INJECT_MARKER], 'ownership marker set');
});

ok('inject is idempotent (no duplicate on second call)', () => {
  const before = V.NPCNameList.length;
  inject.injectCard(injectCard);
  assert.strictEqual(V.NPCNameList.length, before, 'no duplicate entry');
});

ok('inject builds npc object from base template fields', () => {
  const npc = inject.buildNpcObject(injectCard) as any;
  assert.strictEqual(npc.fullDescription, injectCard.name);
  assert.ok('love' in npc && 'lust' in npc, 'relationship fields present');
  assert.ok('chastity' in npc, 'chastity field present');
  assert.strictEqual(npc.pronoun, 'f', 'pronoun mapped from card gender');
  assert.strictEqual(npc.penis, 'none', 'female NPC has no penis, never numeric 0');
  assert.strictEqual(npc.vagina, 'clothed', 'female NPC has a vagina state');
  assert.ok(npc.pregnancy && npc.pregnancy.enabled, 'new NPC gets vanilla pregnancy state at creation');
});

ok('penisinit guard disables double branches for one opponent', () => {
  const settings = { vaginalDoubleEnabled: true, analDoubleEnabled: true };
  V.settings = settings;
  V.enemyno = 1;
  const seen: Array<{ vagina: boolean; anal: boolean }> = [];
  const macro = {
    handler(): number {
      seen.push({ vagina: settings.vaginalDoubleEnabled, anal: settings.analDoubleEnabled });
      return 7;
    },
  };
  (window as any).SugarCube.Macro = { get: (n: string) => (n === 'penisinit' ? macro : undefined) };
  intimacy.patchVanillaPenetrationGuard();
  assert.strictEqual(macro.handler(), 7, 'original handler ran');
  assert.deepStrictEqual(seen, [{ vagina: false, anal: false }], 'double branches off during single-NPC call');
  assert.strictEqual(settings.vaginalDoubleEnabled, true, 'setting restored after call');
  assert.strictEqual(settings.analDoubleEnabled, true, 'setting restored after call');
  V.enemyno = 2;
  macro.handler();
  assert.deepStrictEqual(seen[1], { vagina: true, anal: true }, 'multi-NPC scene keeps double branches');
  delete V.settings;
  delete V.enemyno;
});

ok('legacy AILN_ key is renamed to the clean display name', () => {
  const legacyCard = cast.normalizeCard({
    name: '旧前缀角色', gender: 'female', ageBand: 'young',
    traits: [], speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [], initialRelation: 'stranger',
  });
  const legacyName = `${inject.INJECT_PREFIX}${legacyCard.name}`;
  const legacyNpc = inject.buildNpcObject(legacyCard);
  V.NPCNameList.push(legacyName);
  V.NPCName.push(legacyNpc);
  const result = inject.injectCard(legacyCard);
  assert.ok(result.ok);
  assert.ok(!V.NPCNameList.includes(legacyName), 'old prefixed key removed');
  assert.ok(V.NPCNameList.includes(legacyCard.name), 'clean display name used as key');
  assert.strictEqual((V.NPCName[result.index] as any).fullDescription, legacyCard.name, 'vanilla display name is clean');
  const li = V.NPCNameList.indexOf(legacyCard.name);
  if (li >= 0) { V.NPCNameList.splice(li, 1); V.NPCName.splice(li, 1); }
});

ok('clearInjected removes only mod-owned entries, keeps canon NPCs', () => {
  // Add a fake canon NPC by directly writing the arrays.
  V.NPCNameList.push('CanonGuy');
  V.NPCName.push({ nam: 'CanonGuy', fullDescription: 'CanonGuy' });
  const r = inject.injectCard(injectCard);
  assert.ok(r.ok);
  inject.clearInjected();
  assert.ok(V.NPCNameList.includes('CanonGuy'), 'canon NPC survives clear');
  assert.ok(!V.NPCNameList.includes(inject.vanillaNameOf(injectCard)), 'injected NPC removed');
  // Clean up the fake canon entry so later state is tidy.
  const ci = V.NPCNameList.indexOf('CanonGuy');
  if (ci >= 0) { V.NPCNameList.splice(ci, 1); V.NPCName.splice(ci, 1); }
});

// ── fixed outfit (确定性固定着装，不沿用玩家穿着) ──
import * as outfit from '../src/ui/fixed-outfit.js';
import type { CastAppearance } from '../src/core/types.js';

const femaleApp = { bodyType: 'female', hairColour: 'brown', eyeColour: 'blue',
  skinColour: 'light', build: 'average', height: 165, outfit: {} } as CastAppearance;
const maleApp = { ...femaleApp, bodyType: 'male' } as CastAppearance;

ok('stableHash is deterministic', () => {
  assert.strictEqual(outfit.stableHash('abc'), outfit.stableHash('abc'));
  assert.notStrictEqual(outfit.stableHash('abc'), outfit.stableHash('abd'));
});

ok('resolveOutfit is stable for the same card seed', () => {
  const a = outfit.resolveOutfit(femaleApp, 'card-123', 'female');
  const b = outfit.resolveOutfit(femaleApp, 'card-123', 'female');
  assert.deepStrictEqual(a, b, 'same seed -> same outfit');
});

ok('resolveOutfit picks female vs male recipes', () => {
  const f = outfit.resolveOutfit(femaleApp, 'seed-1', 'female');
  const m = outfit.resolveOutfit(maleApp, 'seed-1', 'male');
  assert.ok(f.variables.upper, 'female has an upper');
  assert.ok(m.variables.upper, 'male has an upper');
  assert.notStrictEqual(f.recipeId, m.recipeId, 'different gender -> different recipe pool');
  assert.strictEqual(m.variables.under_upper, 'naked', 'male under_upper is naked');
  assert.notStrictEqual(f.variables.under_upper, 'naked', 'female has a bra');
});

ok('explicit appearance.out overrides the deterministic recipe', () => {
  const withOverride = { ...femaleApp, outfit: { upper: 'turtleneck' } } as CastAppearance;
  const r = outfit.resolveOutfit(withOverride, 'seed-9', 'female');
  assert.strictEqual(r.variables.upper, 'turtleneck', 'explicit override wins');
  assert.ok(r.variables.feet, 'other slots still filled from recipe');
});

ok('buildWornOptions builds worn slots from wardrobe stub', () => {
  const nakedItem = { variable: 'naked', colour: 0, altposition: 'none', pattern: 0, pattern_layer: 0, accessory_colour: 0 };
  const blouse = { variable: 'blouse', colour: 0, altposition: 'none', pattern: 0, pattern_layer: 0, accessory_colour: 0 };
  (globalThis as any).window.SugarCube.setup = {
    clothes: {
      upper: [nakedItem, blouse], lower: [nakedItem], over_upper: [nakedItem],
      genitals: [nakedItem], over_lower: [nakedItem], under_lower: [nakedItem],
      under_upper: [nakedItem], hands: [nakedItem], handheld: [nakedItem],
      head: [nakedItem], over_head: [nakedItem], face: [nakedItem], neck: [nakedItem],
      legs: [nakedItem], feet: [nakedItem],
    },
  };
  (globalThis as any).window.getClothingOptionsItem = (slot: string, item: any, stage: number) => ({
    [slot]: { index: item.variable === 'naked' ? 0 : 1, setup: item, integrity: 'full',
      colour: item.colour, alt: item.altposition, pattern: item.pattern,
      pattern_layer: item.pattern_layer, alpha: 1 - stage * 0.2, accColour: item.accessory_colour },
  });
  (globalThis as any).window.clothesIndex = (slot: string, item: any) => item.variable === 'naked' ? 0 : 1;
  const o = outfit.resolveOutfit({ ...femaleApp, outfit: { upper: 'blouse' } }, 'stub', 'female');
  const worn = outfit.buildWornOptions(o);
  assert.ok(worn, 'worn built');
  assert.strictEqual(worn!.upper.index, 1, 'upper slot uses blouse index');
  assert.strictEqual(worn!.lower.index, 0, 'lower slot stays naked');
  assert.ok('head' in worn! && 'feet' in worn!, 'all slots present');
});

ok('buildWornState clones a freshly equipped item (state/integrity/exposure)', () => {
  const nakedItem = { variable: 'naked', colour: 0, altposition: 'none', integrity: 10, integrity_max: 10, exposed: 0 };
  const shirt = { variable: 'tshirt', colour: 0, altposition: 'none', integrity: 20, integrity_max: 200, exposed: 1 };
  (globalThis as any).window.SugarCube.setup.clothes.upper = [nakedItem, shirt];
  (globalThis as any).window.clothesIndex = (slot: string, item: any) => item.variable === 'naked' ? 0 : 1;
  const o = outfit.resolveOutfit({ ...femaleApp, outfit: { upper: 'tshirt' } }, 'stub', 'female');
  const worn = outfit.buildWornOptions(o)!;
  assert.strictEqual(worn.upper.index, 1, 'upper uses the shirt index');
  assert.strictEqual(worn.upper.integrity, 200, 'fresh item is at integrity_max');
  assert.strictEqual(worn.upper.state, 0, 'fresh item is in base state');
  assert.strictEqual(worn.upper.exposed, 1, 'template exposure carried over');
  assert.notStrictEqual(worn.upper, shirt, 'clone, not the wardrobe template itself');
});

ok('renderBreastSize maps the vanilla 0–12 scale onto sprite 0–6', () => {
  assert.strictEqual(cast.renderBreastSize(0), 0, 'flat -> 0');
  assert.strictEqual(cast.renderBreastSize(2), 1, 'tiny -> 1');
  assert.strictEqual(cast.renderBreastSize(4), 3, 'modest -> 3');
  assert.strictEqual(cast.renderBreastSize(6), 4, 'full -> 4');
  assert.strictEqual(cast.renderBreastSize(12), 6, 'largest -> 6');
  assert.strictEqual(cast.defaultBreastSize('male', 'curvy'), 0, 'male defaults flat');
  assert.strictEqual(cast.defaultBreastSize('female', 'curvy'), 6, 'curvy female default');
});

ok('makeWornItem starts string-state garments at state_base', () => {
  const nakedItem = { variable: 'naked', colour: 0 };
  const trousers = { variable: 'trousers', name_cap: 'Trousers', state_base: 'waist', integrity_max: 10, exposed: 0 };
  (globalThis as any).window.SugarCube.setup.clothes.lower = [nakedItem, trousers];
  (globalThis as any).window.clothesIndex = (slot: string, item: any) => item.variable === 'naked' ? 0 : 1;
  const o = outfit.resolveOutfit({ ...femaleApp, outfit: { lower: 'trousers' } }, 'stub', 'female');
  const worn = outfit.buildWornState(o)!;
  assert.strictEqual(worn.lower.state, 'waist', 'fresh trousers sit at the waist, not state 0');
});

ok('buildWornState expands a one-piece dress into its skirt half', () => {
  const naked = { variable: 'naked', name_cap: 'Naked' };
  const sundress = { variable: 'sundress', name_cap: 'Sundress', one_piece: 1, outfitPrimary: { lower: 'sundress skirt' } };
  const skirt = { variable: 'sundress skirt', name_cap: 'Sundress skirt', one_piece: 1, outfitSecondary: ['upper', 'sundress'] };
  (globalThis as any).window.SugarCube.setup.clothes.upper = [naked, sundress];
  (globalThis as any).window.SugarCube.setup.clothes.lower = [naked, skirt];
  (globalThis as any).window.clothesIndex = (slot: string, item: any) => item.variable === 'naked' ? 0 : 1;
  const o = outfit.resolveOutfit({ ...femaleApp, outfit: { upper: 'sundress' } }, 'dress', 'female');
  const worn = outfit.buildWornState(o)!;
  assert.strictEqual(worn.upper.index, 1, 'dress top worn');
  assert.strictEqual(worn.lower.index, 1, 'skirt half auto-equipped');

  // Picking only the secondary half promotes the primary outfit.
  const o2 = outfit.resolveOutfit({ ...femaleApp, outfit: { lower: 'sundress skirt' } }, 'dress2', 'female');
  const worn2 = outfit.buildWornState(o2)!;
  assert.strictEqual(worn2.upper.index, 1, 'secondary half promotes its primary');
});

ok('listWardrobe filters by gender and hides chest pieces with no sprite', () => {
  (globalThis as any).window.SugarCube.setup.clothes.upper = [
    { variable: 'naked', name_cap: 'Naked' },
    { variable: 'blouse', name_cap: 'Blouse', gender: 'f' },
    { variable: 'jockstrap', name_cap: 'Jockstrap', gender: 'm' },
    { variable: 'tshirt', name_cap: 'T-shirt', gender: 'n' },
  ];
  const maleList = outfit.listWardrobe('upper', 'male', 0);
  assert.ok(!maleList.some((c) => c.variable === 'blouse'), 'male list has no female-only top');
  assert.ok(maleList.some((c) => c.variable === 'jockstrap'), 'male list keeps male-only item');
  assert.ok(maleList.some((c) => c.variable === 'tshirt'), 'neutral item stays');

  (globalThis as any).window.SugarCube.setup.clothes.under_upper = [
    { variable: 'naked', name_cap: 'Naked' },
    { variable: 'tubetop', name_cap: 'Tube top', mainImage: 0, breast_img: { 0: null, 1: null, 2: null, 3: 3, 4: 4, 5: 5, 6: 6 } },
  ];
  const flatList = outfit.listWardrobe('under_upper', 'female', 0);
  assert.ok(!flatList.some((c) => c.variable === 'tubetop'), 'no sprite at flat bust -> hidden');
  const bustyList = outfit.listWardrobe('under_upper', 'female', 8);
  assert.ok(bustyList.some((c) => c.variable === 'tubetop'), 'drawable at large bust -> shown');
});

ok('portrait hair is pinned to the card (style/fringe/length/position)', () => {
  (globalThis as any).window.SugarCube.setup.hairstyles = {
    sides: [{ variable: 'default' }, { variable: 'braid left' }, { variable: 'all down' }],
    fringe: [{ variable: 'default' }, { variable: 'braid left' }],
  };
  const same = portrait.resolvePortraitHair({ ...femaleApp, hairStyle: 'braid left' })!;
  assert.strictEqual(same.sidesType, 'braid left', 'uses the card side style');
  assert.strictEqual(same.fringeType, 'braid left', 'matching fringe kept');
  assert.strictEqual(same.sidesLength, 'chest', 'fixed readable length');
  assert.strictEqual(same.fringeLength, 'short', 'bangs stay short');
  assert.strictEqual(same.position, 'back', 'full style keeps vanilla back-hair position');

  const noFringe = portrait.resolvePortraitHair({ ...femaleApp, hairStyle: 'all down' })!;
  assert.strictEqual(noFringe.fringeType, 'default', 'falls back to natural bangs');
  assert.strictEqual(noFringe.position, 'back', 'back hair never covers face or clothes');
});

ok('scene spot matches passage scenes under coarse $location (孤儿院/图书馆别名)', () => {
  const orphan = { location: 'orphanage', passage: 'Orphanage', slots: ['night'] };
  assert.strictEqual(
    sceneInject.spotMatches(orphan, { location: 'home', passage: 'Orphanage', slot: 'night' }),
    true, 'selected Orphanage scene wins despite $location=home',
  );
  assert.strictEqual(
    sceneInject.spotMatches({ location: 'orphanage', slots: ['night'] }, { location: 'home', passage: 'Orphanage', slot: 'night' }),
    true, 'scene-group orphanage matches its passage without an explicit sub-scene',
  );
  assert.strictEqual(
    sceneInject.spotMatches({ location: 'orphanage', slots: ['night'] }, { location: 'home', passage: 'Bedroom', slot: 'night' }),
    false, 'orphanage group does not match Bedroom',
  );
  assert.strictEqual(
    sceneInject.spotMatches({ location: 'library', passage: 'Library' }, { location: 'school', passage: 'Library', slot: 'afternoon' }),
    true, 'selected Library scene wins despite $location=school',
  );
});

ok('scene spot respects time slots (新建角色按设置时段出现)', () => {
  const snap = { location: 'school', passage: 'Library', slot: 'evening', hour: 19 };
  assert.strictEqual(
    sceneInject.spotMatches({ location: 'school', slots: ['afternoon', 'evening'] }, snap),
    true, 'evening slot matches');
  assert.strictEqual(
    sceneInject.spotMatches({ location: 'school', slots: ['afternoon'] }, snap),
    false, 'evening does NOT match afternoon-only spot');
  assert.strictEqual(
    sceneInject.spotMatches({ location: 'school', slots: [] }, snap),
    true, 'empty slots = any time');
  assert.strictEqual(
    sceneInject.spotMatches({ location: 'school' }, snap),
    true, 'missing slots = any time');
  assert.strictEqual(
    sceneInject.spotMatches({ location: 'park', slots: ['evening'] }, snap),
    false, 'wrong location never matches');
});

// ── in-scene random story (单角色 / 限额共享 / 地点时段) ──
ok('passesSceneGate filters by skeleton places and times', () => {
  const c = cast.normalizeCard({
    name: '场景角色', gender: 'female', ageBand: 'young',
    traits: [{ tag: '静', behavior: '少言' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'school', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'stranger',
  });
  const s = {
    id: 'skel_test', type: 'daily' as const, title: '测试', reusable: 'high' as const,
    places: ['school', 'park'], times: ['afternoon', 'evening'], cooldownDays: 0,
    nodes: [], fallbackText: {},
  };
  assert.strictEqual(skeletons.passesSceneGate(c, s, 'school', 'afternoon'), true);
  assert.strictEqual(skeletons.passesSceneGate(c, s, 'school', 'morning'), false, 'wrong time');
  assert.strictEqual(skeletons.passesSceneGate(c, s, 'home', 'afternoon'), false, 'wrong place');
  const noWhitelist = { ...s, places: [], times: [] };
  assert.strictEqual(skeletons.passesSceneGate(c, noWhitelist, 'anywhere', 'night'), true, 'empty = any');
});

ok('pickRandomStory is deterministic and respects daily limit', () => {
  const c = cast.normalizeCard({
    name: '剧情角色', gender: 'female', ageBand: 'young',
    traits: [{ tag: '静', behavior: '少言' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'school', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'stranger',
  });
  const mk = (id: string): any => ({
    id, type: 'daily', title: id, reusable: 'high', places: ['school'], times: ['afternoon'],
    cooldownDays: 0, nodes: [{ id: 'n1', scene: 'x', npcSlot: 'y', options: [
      { id: 'o1', text: 'a' }, { id: 'o2', text: 'b' },
    ] }], fallbackText: { n1: 'z' },
  });
  const settings = { ...ns.getSettings(), enabled: true, dailyLimit: 2 };
  const runtime = {
    dayKey: '2026-01-01', dailyCount: 0, storyRuns: {}, cooldowns: {},
    lastMeet: {}, dailyStats: {}, storyRuns2: {}, appointments: [], dryRuns: [], flags: {}, lastSettle: '',
  } as any;
  const input = {
    casts: [c], skeletons: [mk('skel_a'), mk('skel_b'), mk('skel_c')],
    location: 'school', slot: 'afternoon', dayKey: '2026-01-01',
    runtime, settings, todayIndex: 100,
  };
  const a = randomStory.pickRandomStory(input);
  const b = randomStory.pickRandomStory(input);
  assert.ok(a, 'offer exists');
  assert.strictEqual(a!.cast.id, c.id, 'offered character is the present one');
  assert.strictEqual(a!.skeleton.id, b!.skeleton.id, 'same input -> same pick (no reroll)');
  // Wrong place -> no offer.
  assert.strictEqual(randomStory.pickRandomStory({ ...input, location: 'home' }), null, 'no eligible at wrong place');
  // Daily budget exhausted with no repeats -> no offer (限额共享).
  const capped = { ...runtime, dailyCount: settings.dailyLimit };
  assert.strictEqual(randomStory.pickRandomStory({ ...input, runtime: capped }), null, 'daily cap blocks new skeleton');
});

// ── live scene story (AI 现场生成，受设置节点数约束) ──
ok('sceneNodeCount follows settings defaultNodes within 3..8', () => {
  assert.strictEqual(sceneStory.sceneNodeCount({ ...ns.getSettings(), defaultNodes: 6 }), 6);
  assert.strictEqual(sceneStory.sceneNodeCount({ ...ns.getSettings(), defaultNodes: 99 }), 8);
  assert.strictEqual(sceneStory.sceneNodeCount({ ...ns.getSettings(), defaultNodes: 1 }), 3);
});

ok('templateSceneStory builds one node per setting and includes every present cast', () => {
  const a = cast.normalizeCard({
    name: '甲', gender: 'female', ageBand: 'young',
    traits: [{ tag: '静', behavior: '少言' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'school', slots: ['afternoon'], weight: 5 }], initialRelation: 'stranger',
  });
  const b = cast.normalizeCard({
    name: '乙', gender: 'male', ageBand: 'young',
    traits: [{ tag: '活性', behavior: '热情' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'school', slots: ['afternoon'], weight: 5 }], initialRelation: 'stranger',
  });
  const snap = {
    passage: 'Library', location: 'school', dayState: 'day', hour: 14, slot: 'afternoon' as const,
    weather: 'sunny', season: 'spring', outside: false,
    player: { name: 'You', gender: 'f', hair: 'brown', eyes: 'blue', skin: 'light', exposure: '' },
    present: ['甲', '乙'], combat: false, dayKey: '2026-01-01',
  };
  const story = sceneStory.templateSceneStory([a, b], snap, 'Library', 4, 'test');
  assert.strictEqual(story.nodes.length, 4, 'node count from settings');
  assert.strictEqual(story.degraded, true);
  const who = new Set(story.nodes[0].lines.map((l) => l.who));
  assert.ok(who.has('甲') && who.has('乙'), 'all present casts appear');
});

ok('scene story focus is drawn from ALL casts even in an empty scene', () => {
  const mk = (id: string) => cast.normalizeCard({
    id, name: '来客' + id, gender: 'female', ageBand: 'young',
    traits: [{ tag: '静', behavior: '少言' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'home', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'stranger',
  });
  const a = mk('visitorA');
  const b = mk('visitorB');
  const snap = {
    passage: 'Bedroom', location: 'home', dayState: 'day', hour: 14, slot: 'afternoon' as const,
    weather: 'sunny', season: 'spring', outside: false,
    player: { name: 'You', gender: 'f', hair: 'brown', eyes: 'blue', skin: 'light', exposure: '' },
    present: [], combat: false, dayKey: '2026-03-03',
  };
  // Empty scene: no interactable cards, but the draw still picks a visitor.
  const offer = sceneInject.computeSceneFocus(snap as any, [], [a, b]);
  assert.ok(offer, 'empty scene still offers a random story');
  assert.ok(offer!.casts.some((c) => c.id === a.id || c.id === b.id), 'drawn visitor is one of the owned casts');
  assert.strictEqual(offer!.casts.length, 1, 'only the drawn visitor in an empty scene');
  assert.strictEqual(offer!.focus.id, offer!.casts[0].id, 'focus is the drawn visitor');
  // Deterministic: same snapshot yields the same visitor.
  const again = sceneInject.computeSceneFocus(snap as any, [], [a, b]);
  assert.strictEqual(again!.focus.id, offer!.focus.id, 'same seed -> same visitor');
  // Present characters join the drawn visitor (deduplicated).
  const merged = sceneInject.computeSceneFocus(snap as any, [a], [a, b]);
  assert.ok(merged!.casts.some((c) => c.id === a.id), 'present character stays in the cast');
  assert.strictEqual(new Set(merged!.casts.map((c) => c.id)).size, merged!.casts.length, 'no duplicate casts');
  // No owned casts at all -> no button.
  assert.strictEqual(sceneInject.computeSceneFocus(snap as any, [], []), null, 'no casts -> no offer');
});

ok('hasSceneStory gates the button without revealing who', () => {
  const mk = (id: string, meetable = true) => ({ ...cast.normalizeCard({
    id, name: '来客' + id, gender: 'female', ageBand: 'young',
    traits: [{ tag: '静', behavior: '少言' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'home', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'stranger',
  }), meetable });
  const a = mk('gateA');
  assert.strictEqual(sceneInject.hasSceneStory([]), false, 'no casts -> hidden');
  assert.strictEqual(sceneInject.hasSceneStory([a]), true, 'one eligible cast -> shown');
  assert.strictEqual(sceneInject.hasSceneStory([mk('gateOff', false)]), false, 'meetable:false -> hidden');

  // An unavailable character must never be drawn while a fresh one exists.
  const b = mk('gateB');
  const snap = {
    passage: 'Bedroom', location: 'home', dayState: 'day', hour: 14, slot: 'afternoon' as any,
    weather: 'sunny', season: 'spring', outside: false,
    player: { name: 'You', gender: 'f', hair: 'brown', eyes: 'blue', skin: 'light', exposure: '' },
    present: [], combat: false, dayKey: '2026-03-04',
  } as any;
  for (const dailyCount of [0, 1, 2, 3]) {
    const drawn = sceneInject.computeSceneFocus(snap, [], [mk('gateOff2', false), b]);
    assert.ok(drawn, 'a fresh cast is still drawable');
    assert.strictEqual(drawn!.focus.id, b.id, 'unavailable cast is filtered before the draw');
  }
});

ok('pickSceneFocus is deterministic', () => {
  const mk = (id: string) => cast.normalizeCard({
    id, name: '角色' + id, gender: 'female', ageBand: 'young',
    traits: [{ tag: '静', behavior: '少言' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'school', slots: ['afternoon'], weight: 5 }], initialRelation: 'stranger',
  });
  const cards = [mk('a'), mk('b'), mk('c')];
  const x = randomStory.pickSceneFocus(cards, '2026-01-01', 'afternoon', 'school', 0);
  const y = randomStory.pickSceneFocus(cards, '2026-01-01', 'afternoon', 'school', 0);
  assert.strictEqual(x?.id, y?.id, 'same seed -> same focus');
  assert.strictEqual(randomStory.pickSceneFocus([], 'd', 's', 'l', 0), null, 'no cast -> null');
});

ok('parseJsonLoose rescues a token-truncated scene JSON', () => {
  // A model answer cut off mid-string by its token budget: no closing quotes
  // or brackets at all. This used to return null and force the template.
  const truncated = '{"title":"偶遇","nodes":[{"id":"n1","scene":"图书馆里很安静","lines":[{"who":"甲","text":"你来';
  const parsed = prompts.parseJsonLoose(truncated, true);
  assert.ok(parsed, 'salvaged something instead of null');
  assert.strictEqual(parsed.title, '偶遇', 'kept the title');
  assert.ok(Array.isArray(parsed.nodes) && parsed.nodes.length >= 1, 'kept at least one node');
  assert.strictEqual(parsed.nodes[0].lines[0].who, '甲', 'kept the line authored before truncation');
});

ok('parseJsonLoose rescues truncation between nodes', () => {
  const truncated = '{"title":"雨后","nodes":[{"id":"n1","scene":"a","lines":[{"who":"甲","text":"你好"}],"options":[]},';
  const parsed = prompts.parseJsonLoose(truncated, true);
  assert.ok(parsed && Array.isArray(parsed.nodes) && parsed.nodes.length >= 1, 'first complete node survives');
});

ok('truncated scene JSON salvages into a playable multi-node story', () => {
  const a = cast.normalizeCard({
    name: '甲', gender: 'female', ageBand: 'young',
    traits: [{ tag: '静', behavior: '少言' }],
    speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'school', slots: ['afternoon'], weight: 5 }], initialRelation: 'stranger',
  });
  const snap = {
    passage: 'Library', location: 'school', dayState: 'day', hour: 14, slot: 'afternoon' as const,
    weather: 'sunny', season: 'spring', outside: false,
    player: { name: 'You', gender: 'f', hair: 'brown', eyes: 'blue', skin: 'light', exposure: '' },
    present: ['甲'], combat: false, dayKey: '2026-01-01',
  };
  const raw = '{"title":"偶遇","nodes":[{"id":"n1","scene":"图书馆里很安静","lines":[{"who":"甲","text":"你来';
  const parsed = prompts.parseJsonLoose(raw, true);
  const story = sceneStory.coerceScene(parsed, [a], snap, 'Library', 3);
  assert.ok(story, 'truncated answer becomes a story, not a null');
  assert.strictEqual(story!.nodes.length, 3, 'expanded to the configured node count');
  assert.ok(story!.nodes.every((n) => n.lines.length > 0 && n.options.length >= 2), 'every node playable');
  assert.strictEqual(story!.degraded, false, 'not marked as template fallback');
});

console.log(results.join('\n'));
const failed = results.filter((r) => r.startsWith('FAIL')).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

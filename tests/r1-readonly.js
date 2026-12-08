/**
 * R1 存档安全 · 只读模式（未知 schemaVersion）独立进程用例
 * 运行：node tests/r1-readonly.js
 * 单独进程的原因：readOnly 是模块级状态，一旦进入不能在同一进程里复位。
 */
'use strict';

const assert = require('node:assert');

const CARD = {
  id: 'c1',
  name: '旧存档角色',
  gender: 'female',
  ageBand: 'young',
  occupation: '学生',
  home: 'orphanage',
  spots: [{ location: 'park', slots: ['afternoon'], weight: 5 }],
  romanceable: true,
  meetable: true,
  traits: [{ tag: '冷淡', behavior: '话少' }],
  speech: { sentenceLength: 'short', honorific: false, catchphrases: [], bannedWords: [] },
  hardLines: [],
  initialRelation: 'acquaintance',
  relation: { favor: 42, trust: 30, friction: 5, stage: 'familiar' },
  bannedLocations: [],
  facts: [],
  appearance: { hairColour: 'black', build: 'slim', height: 160 },
  meta: { version: 1, createdBy: 'manual', rating: 'mature', createdAt: 1 },
};

const V = {
  money: 100,
  stress: 10,
  tiredness: 10,
  location: 'park',
  passage: 'Bedroom',
  combat: 0,
  player: { name: 'P' },
  aili: {
    schemaVersion: 99,
    settings: { enabled: true, enableFloatButton: true, dailyLimit: 2, defaultNodes: 3, defaultRating: 'mature', allowStatWrite: true, enablePortrait: false, pregnancyWarning: true },
    cast: { c1: CARD },
    memory: { c1: { milestones: [{ text: '旧里程碑', channel: 'meet', at: 1 }], summary: '', recent: [] } },
    runtime: { dayKey: '2026-11-20', dailyCount: 1, cooldowns: {}, lastMeet: {}, lastSettle: '', dailyStats: {}, storyRuns: {}, appointments: [], dryRuns: [], flags: {} },
    assets: { c1: { thumb: 'data:image/webp;base64,AA' } },
  },
};

globalThis.document = { createElement: () => ({ getContext: () => null }), querySelector: () => null };
globalThis.window = { SugarCube: { State: { variables: V, passage: 'Bedroom' } } };

// 供 SV-03g 的页面驱动使用：极简 DOM / Shell
function mk(tag) {
  const n = {
    tagName: String(tag).toUpperCase(), children: [], _text: '', className: '', dataset: {},
    attributes: {}, listeners: {}, style: {}, value: '', offsetParent: null, parent: null,
    set textContent(v) { this._text = String(v); this.children = []; },
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
    get innerHTML() { return this.textContent; },
    set innerHTML(v) { this._text = String(v); this.children = []; },
    get firstChild() { return this.children.length ? this.children[0] : null; },
    appendChild(c) { this.children.push(c); c.parent = this; return c; },
    append(...k) { for (const x of k) { if (x == null) continue; this.appendChild(typeof x === 'string' ? mkT(x) : x); } },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
    remove() { if (this.parent) this.parent.removeChild(this); },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    removeAttribute(k) { delete this.attributes[k]; },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k); },
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    removeEventListener() {}, querySelector() { return null; },
    getBoundingClientRect() { return { height: 0 }; }, getContext() { return null; },
    toDataURL() { return 'data:image/webp;base64,AA'; },
  };
  return n;
}
const mkT = (t) => { const n = mk('#text'); n._text = String(t); return n; };
const all = (n, p) => { const o = []; (function w(x) { if (p(x)) o.push(x); for (const k of x.children || []) w(k); })(n); return o; };
const byClass = (r, c) => all(r, (n) => String(n.className || '').split(/\s+/).includes(c));
const byText = (r, t) => all(r, (n) => n.tagName === 'BUTTON' && n.textContent.includes(t));
const click = (n) => { for (const f of n.listeners.click || []) f({}); };

const ns = require('../build-test/src/core/namespace.js');
const writer = require('../build-test/src/stat/writer.js');
const cast = require('../build-test/src/core/cast.js');
const share = require('../build-test/src/core/share.js');
const { buildStoryPage } = require('../build-test/src/ui/pages/story.js');

globalThis.document = {
  createElement: mk,
  createTextNode: mkT,
  querySelector: () => null,
  getElementById: () => null,
  body: mk('body'),
  addEventListener() {},
  removeEventListener() {},
};

const results = [];
function check(id, desc, fn) {
  try { fn(); results.push(`PASS  ${id}  ${desc}`); }
  catch (e) { results.push(`FAIL  ${id}  ${desc}\n        → ${e.message}`); }
}

ns.ensureInit();

const before = JSON.parse(JSON.stringify(V.aili));

check('SV-02', 'schemaVersion=99：进只读模式，数据完整、无报删', () => {
  assert.strictEqual(ns.isReadOnly(), true, '没有进入只读模式');
  assert.ok(ns.getReadOnlyReason().includes('99'), `只读原因不明确：${ns.getReadOnlyReason()}`);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(V.aili)), before, '只读初始化改写了存档');
  assert.strictEqual(V.aili.schemaVersion, 99, 'schemaVersion 被改写');
  assert.ok(V.aili.cast.c1, '角色卡被删');
  assert.strictEqual(V.aili.memory.c1.milestones.length, 1, '记忆被删');
});

check('SV-03a', '只读状态下设置写入被拒', () => {
  assert.strictEqual(ns.patchSettings({ enabled: false }), null, '只读时设置写成功');
  assert.strictEqual(ns.getSettings().enabled, true, '设置被改动');
});

check('SV-03b', '只读状态下点“编辑/存档写入”不产生写入', () => {
  const ok = ns.mutateCast('c1', (c) => { c.relation.favor = 999; });
  assert.strictEqual(ok, false, '只读时 mutateCast 返回成功');
  assert.strictEqual(V.aili.cast.c1.relation.favor, 42, '只读时角色卡被改写');
});

check('SV-03c', '只读状态下干跑记录不落盘', () => {
  const ok = ns.pushDryRun({ at: 1, castId: 'c1', rows: [], bottleneck: false });
  assert.strictEqual(ok, false, '只读时 dryRun 写成功');
  assert.strictEqual((V.aili.runtime.dryRuns || []).length, 0, '只读时 dryRuns 被写入');
});

check('SV-03e', '只读状态下分享/导出不写档', () => {
  const card = ns.getCast('c1');
  share.exportFull(card, ns.getMemory('c1'), ns.getAssets('c1'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(V.aili)), before, '导出过程改写了存档');
});

check('SV-03f', '只读状态下 commit 返回 false', () => {
  assert.strictEqual(ns.commit(ns.emptyRoot()), false, '只读模式 commit 未被拦截');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(V.aili)), before, 'commit 改写了存档');
});

check('SV-03g', '只读模式下从剧情页点“确认并写入”：数值不得变化（UI 路径）', () => {
  V.aili.cast.c1.relation.favor = 42;
  const host = mk('div');
  const shell = { setTitle() {}, open() {}, replace() {}, onLeave() { return () => {}; }, close() {}, isOpen() { return true; } };
  buildStoryPage({ host, shell, params: { id: 'c1' } });
  const row = byClass(host, 'ailn-story-row')[0];
  assert.ok(row, '只读模式下没有可开始的剧情');
  const start = byText(row, '开始')[0];
  assert.ok(start, '剧情不可开始');
  click(start);
  for (let i = 0; i < 10; i++) {
    const opts = byClass(host, 'ailn-story-option');
    if (!opts.length) break;
    click(opts[0]);
  }
  const confirm = byText(host, '确认并写入')[0] || byText(host, '知道了')[0];
  assert.ok(confirm, '没有结算确认按钮（页面未走到结算）');
  click(confirm);
  assert.strictEqual(V.aili.cast.c1.relation.favor, 42, `只读模式点击写入后好感变成 ${V.aili.cast.c1.relation.favor}`);
  assert.strictEqual(V.money, 100, `只读模式点击写入后金钱变成 ${V.money}`);
});

check('SV-03d', '只读状态下即使 allowStatWrite=true，剧情结算也不得写入数值', () => {
  V.aili.cast.c1.relation.favor = 42;
  V.aili.runtime.dailyStats = {};
  const card = ns.getCast('c1');
  const settings = Object.assign({}, ns.getSettings(), { allowStatWrite: true });
  const root = ns.readRoot();

  const plan = writer.planStoryEffects(card, root, settings, { bond: 5, money: 10 }, { multiplier: 1 });
  const res = writer.writeStoryRows(plan.rows, { card, root, settings });
  console.log(`[evidence] SV-03d applied=${JSON.stringify(res.applied)} favor=${V.aili.cast.c1.relation.favor} money=${V.money} dailyStats=${JSON.stringify(V.aili.runtime.dailyStats)}`);

  assert.deepStrictEqual(res.applied, [], `只读模式下仍报了写入：${res.applied.join(',')}`);
  assert.strictEqual(V.aili.cast.c1.relation.favor, 42, `只读模式下角色卡好感被改成 ${V.aili.cast.c1.relation.favor}`);
  assert.strictEqual(V.money, 100, `只读模式下金钱被改成 ${V.money}`);
});

for (const r of results) console.log(r);
const fails = results.filter((r) => r.startsWith('FAIL'));
console.log(`\n合计 ${results.length} 项：通过 ${results.length - fails.length}，失败 ${fails.length}`);
if (fails.length) process.exitCode = 2;

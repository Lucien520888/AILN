/**
 * R1 验收用例（测试员侧，独立于开发自测）
 * 运行：npx tsc -p tsconfig.test.json && node tests/r1-acceptance.js
 *
 * 只做“观察与复现”，每项结果按测试计划用例 ID 归类；失败项进缺陷清单。
 * 说明：桌面端 Node + SugarCube 桩只能验证逻辑层与页面数据流，
 * 凡计划要求真机的组（3.1 / 3.4 / 3.2）本文件结果只作预验证，不作判定。
 */
'use strict';

const assert = require('node:assert');

// ── 极简 DOM / Shell 桩 ──────────────────────────────────────────────
function mk(tag) {
  const n = {
    tagName: String(tag).toUpperCase(),
    children: [],
    _text: '',
    className: '',
    dataset: {},
    attributes: {},
    listeners: {},
    style: {},
    value: '',
    offsetParent: null,
    parent: null,
    scrollTop: 0,
    scrollHeight: 0,
    set textContent(v) { this._text = String(v); this.children = []; },
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
    get innerHTML() { return this.textContent; },
    set innerHTML(v) { this._text = String(v); this.children = []; },
    get firstChild() { return this.children.length ? this.children[0] : null; },
    appendChild(c) { this.children.push(c); c.parent = this; return c; },
    append(...kids) {
      for (const k of kids) {
        if (k == null) continue;
        this.appendChild(typeof k === 'string' ? mkText(k) : k);
      }
    },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
    remove() { if (this.parent) this.parent.removeChild(this); },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    removeAttribute(k) { delete this.attributes[k]; },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k); },
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    removeEventListener() {},
    querySelector() { return null; },
    getBoundingClientRect() { return { height: 0 }; },
    getContext() { return null; },
    toDataURL() { return 'data:image/webp;base64,AAAA'; },
  };
  return n;
}
function mkText(t) { const n = mk('#text'); n._text = String(t); return n; }

const documentStub = {
  createElement: mk,
  createTextNode: mkText,
  querySelector: () => null,
  getElementById: () => null,
  body: mk('body'),
  addEventListener() {},
  removeEventListener() {},
};

const V = {
  money: 100,
  stress: 10,
  tiredness: 10,
  location: 'park',
  passage: 'Bedroom',
  combat: 0,
  fame: { exhibitionism: 2 },
  player: { name: 'P', gender: 'f', hairColour: 'brown' },
  NPCList: [],
};

globalThis.document = documentStub;
globalThis.window = {
  SugarCube: { State: { variables: V, passage: 'Bedroom' } },
  jQuery: undefined,
};

const ns = require('../build-test/src/core/namespace.js');
const cast = require('../build-test/src/core/cast.js');
const writer = require('../build-test/src/stat/writer.js');
const limits = require('../build-test/src/runtime/limits.js');
const slotTime = require('../build-test/src/runtime/time.js');
const appt = require('../build-test/src/logic/appointment.js');
const apptWorld = require('../build-test/src/world/appointment.js');
const enc = require('../build-test/src/world/encounter.js');
const gate = require('../build-test/src/world/gate.js');
const share = require('../build-test/src/core/share.js');
const settlement = require('../build-test/src/world/settlement.js');
const doll = require('../build-test/src/ui/doll.js');
const skels = require('../build-test/src/validate/skeleton.js');
const storyAi = require('../build-test/src/ai/story.js');
const chatAi = require('../build-test/src/ai/chat.js');
const { buildStoryPage } = require('../build-test/src/ui/pages/story.js');
const { buildSmsPage } = require('../build-test/src/ui/pages/sms.js');
const { renderSettlementCard } = require('../build-test/src/ui/settlement-view.js');

// ── 结果收集 ────────────────────────────────────────────────────────
const results = [];
function check(id, desc, fn) {
  try { fn(); results.push({ id, desc, status: 'PASS', msg: '' }); }
  catch (e) { results.push({ id, desc, status: 'FAIL', msg: e.message }); }
}
async function checkAsync(id, desc, fn) {
  try { await fn(); results.push({ id, desc, status: 'PASS', msg: '' }); }
  catch (e) { results.push({ id, desc, status: 'FAIL', msg: e.message }); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeShell() {
  const shell = {
    opened: [],
    title: '',
    hooks: new Set(),
    setTitle(t) { this.title = t; },
    open(name, params) { this.opened.push(['open:' + name, params]); },
    replace(name, params) { this.opened.push(['replace:' + name, params]); },
    close() { this.leave(); this.closed = (this.closed || 0) + 1; },
    onLeave(fn) { this.hooks.add(fn); return () => this.hooks.delete(fn); },
    leave() { for (const h of this.hooks) { try { h(); } catch { /* ignore */ } } this.hooks.clear(); },
    isOpen() { return true; },
    getBody() { return null; },
    getCurrentPage() { return ''; },
  };
  return shell;
}

function all(node, pred) {
  const out = [];
  const walk = (n) => {
    if (pred(n)) out.push(n);
    for (const c of n.children || []) walk(c);
  };
  walk(node);
  return out;
}
function byClass(root, cls) { return all(root, (n) => String(n.className || '').split(/\s+/).includes(cls)); }
function byTag(root, tag) { return all(root, (n) => n.tagName === String(tag).toUpperCase()); }
function byText(root, text) { return all(root, (n) => n.tagName === 'BUTTON' && n.textContent.includes(text)); }
function click(node) {
  for (const fn of node.listeners.click || []) fn({ preventDefault() {}, stopPropagation() {} });
}

function makeCard(over = {}, rel = {}) {
  const c = cast.normalizeCard(Object.assign({
    name: '测试角色',
    gender: 'female',
    ageBand: 'young',
    traits: [{ tag: '温和', behavior: '说话慢' }],
    speech: { sentenceLength: 'medium', honorific: false, catchphrases: [], bannedWords: [] },
    spots: [{ location: 'park', slots: ['afternoon'], weight: 5 }],
    initialRelation: 'acquaintance',
  }, over));
  Object.assign(c.relation, rel);
  c.relation.stage = cast.computeStage(c.relation);
  return c;
}
function putCard(c) { ns.upsertCast(c); return ns.getCast(c.id); }
function resetRuntime() { V.aili.runtime = ns.defaultRuntime(); }

/** 按骨架 gate 选一组能满足的关系值。 */
function relationFor(s) {
  const g = s.gate || {};
  const stages = g.stages || ['stranger', 'familiar', 'ambiguous', 'together', 'broken'];
  for (const favor of [5, 20, 25, 30, 35, 45, 55, 60, 65, 70, 75, 78, 82, 85, 90, 95]) {
    for (const trust of [10, 16, 31, 41, 51, 60, 80]) {
      for (const friction of [0, 3, 5, 10, 20, 30, 45]) {
        const rel = { favor, trust, friction };
        const stage = cast.computeStage(rel);
        if (!stages.includes(stage)) continue;
        if (g.bond != null && favor < g.bond) continue;
        if (g.trust != null && trust < g.trust) continue;
        if (g.frictionMax != null && friction > g.frictionMax) continue;
        return { favor, trust, friction, stage };
      }
    }
  }
  return null;
}

/**
 * 驱动剧情页：开始 → 逐节点点第一个选项 → 结算卡。
 * 返回每节点选项数、正文文本、是否到结算。
 */
async function playStory(castId, skeletonTitle) {
  const host = mk('div');
  const shell = makeShell();
  buildStoryPage({ host, shell, params: { id: castId } });
  const rows = byClass(host, 'ailn-story-row');
  const row = rows.find((r) => r.textContent.includes(skeletonTitle));
  if (!row) throw new Error(`列表里没有骨架「${skeletonTitle}」`);
  const start = byText(row, '开始')[0];
  if (!start) throw new Error(`「${skeletonTitle}」不可用：${row.textContent}`);

  const info = { nodes: 0, minOptions: 99, bodyTexts: [], settled: false, settlementText: '' };
  click(start);
  await sleep(30);

  for (let guard = 0; guard < 20; guard++) {
    const opts = byClass(host, 'ailn-story-option');
    if (!opts.length) break;
    info.nodes++;
    info.minOptions = Math.min(info.minOptions, opts.length);
    info.bodyTexts.push(host.textContent);
    click(opts[0]);
    await sleep(30);
  }

  info.settled = host.textContent.includes('本段结算');
  info.settlementText = host.textContent;
  const confirm = byText(host, '知道了')[0] || byText(host, '确认并写入')[0];
  info.confirm = confirm;
  if (confirm) { click(confirm); await sleep(30); }
  return info;
}

function setDoli(impl) {
  globalThis.window.doli = {
    runtime: {
      settings: { get: () => ({ apiUrl: 'http://stub', apiKey: 'k', modelName: 'm' }) },
      llm: { chat: impl },
    },
  };
}
function clearDoli() { delete globalThis.window.doli; }

// ═══════════════════════════════════════════════════════════════════
// 环境准备
// ═══════════════════════════════════════════════════════════════════
const originalKeys = Object.keys(V);
const originalValues = {};
for (const k of originalKeys) originalValues[k] = JSON.parse(JSON.stringify(V[k]));
ns.ensureInit();

(async () => {

// ═══════════════════════════════════════════════════════════════════
// 3.1 存档安全 (SV) —— 真机组，这里只做桌面预验证
// ═══════════════════════════════════════════════════════════════════

check('SV-01', '跑完聊天/相遇/剧情后，只有 aili 一个新增键，原版键值不变', () => {
  const card = putCard(makeCard({}, { favor: 30, trust: 20, friction: 5 }));
  // 相遇 + 约见 + 聊天（模型未配置 → 模板）
  const e = enc.rollEncounter(card, '2026-11-20', 'afternoon', 'park');
  apptWorld.evaluateAppointment({ card, dayKey: '2026-11-20', slot: 'afternoon', location: 'park', existing: [] });
  chatAi.appendTurns([], '在吗', '嗯。', 'meet');
  // 剧情干跑由后面的 NU-01 覆盖，这里直接做一次计划 + 记录
  writer.planStoryEffects(card, ns.readRoot(), ns.defaultSettings(), { bond: 3 }, { multiplier: 1 });

  const after = Object.keys(V);
  const extra = after.filter((k) => !originalKeys.includes(k));
  assert.deepStrictEqual(extra, ['aili'], `新增键：${extra.join(',')}`);
  for (const k of originalKeys) {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(V[k])), originalValues[k], `原版变量 ${k} 被改动`);
  }
  assert.ok(e, '相遇结果缺失');
});

check('SV-04', '聊完/计划完，角色卡未被改写（深拷贝不污染）', () => {
  const card = putCard(makeCard({}, { favor: 40, trust: 30, friction: 5 }));
  const before = JSON.parse(JSON.stringify(card));
  const root = ns.readRoot();
  writer.planStoryEffects(card, root, ns.defaultSettings(), { bond: 4, money: 10 }, { multiplier: 1 });
  chatAi.appendTurns([], 'hi', 'hello', 'sms');
  ns.mutateMemory(card.id, (m) => { m.recent = [{ role: 'player', text: 'hi', at: 1, channel: 'sms' }]; });
  const after = ns.getCast(card.id);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(after)), before, '角色卡被剧情/聊天过程改写');
  assert.strictEqual(ns.getMemory(card.id).recent.length, 1, '记忆条目没有写入');
});

check('SV-05', '清档后每日次数与冷却归零', () => {
  const rt = V.aili.runtime;
  rt.dailyCount = 2;
  rt.cooldowns = { 'c1::skel_daily_greet': 100 };
  rt.storyRuns = { 'x': 1 };
  delete V.aili;
  const fresh = ns.readRoot();
  assert.strictEqual(fresh.runtime.dailyCount, 0, '清档后 dailyCount 不为 0');
  assert.deepStrictEqual(fresh.runtime.cooldowns, {}, '清档后 cooldowns 未清空');
  assert.deepStrictEqual(fresh.runtime.storyRuns, {}, '清档后 storyRuns 未清空');
  ns.commit(fresh);
});

check('SV-05b', '跨天后每日次数归零（换日）', () => {
  const root = ns.readRoot();
  root.runtime.dayKey = '2000-01-01';
  root.runtime.dailyCount = 2;
  root.runtime.storyRuns = { '2000-01-01|c1|skel_x': 2 };
  const rolled = ns.rollDay(root);
  assert.strictEqual(rolled.runtime.dailyCount, 0, '换日后 dailyCount 未归零');
  const plan = limits.planRun(rolled.runtime, 'c1', 'skel_x', 0, 2, 100);
  assert.strictEqual(plan.multiplier, 1, '换日后旧骨架被当成同日重复');
});

// ═══════════════════════════════════════════════════════════════════
// 3.2 入口与事件锁 (LK)
// ═══════════════════════════════════════════════════════════════════

function withCombat(v) {
  const old = V.combat;
  V.combat = v;
  const r = gate.checkGate({ enabled: true });
  V.combat = old;
  return r;
}

check('LK-01', '战斗中入口不出现', () => {
  const r = withCombat(1);
  assert.strictEqual(r.allowed, false);
  assert.strictEqual(r.reason, 'combat');
  const normal = withCombat(0);
  assert.strictEqual(normal.allowed, true, `正常地点被误拦：${normal.reason} ${normal.detail}`);
});

check('LK-02', '菜单打开时入口隐藏', () => {
  const overlay = mk('div');
  overlay.offsetParent = {};
  overlay.getBoundingClientRect = () => ({ height: 40 });
  const original = documentStub.querySelector;
  documentStub.querySelector = (sel) => (sel === '.customOverlay' ? overlay : null);
  try {
    const r = gate.checkGate({ enabled: true });
    assert.strictEqual(r.allowed, false, '菜单元件打开时入口仍显示');
    assert.strictEqual(r.reason, 'overlay');
  } finally {
    documentStub.querySelector = original;
  }
});

check('LK-03', '未知页面/未知地点默认不显示（fail-closed）', () => {
  const oldPassage = V.passage;
  const oldLoc = V.location;
  try {
    V.passage = 'Dream_with_Whitney';
    assert.strictEqual(gate.isBlockedPassage('Dream_with_Whitney'), true, '梦境页面未进黑名单');
    assert.strictEqual(gate.checkGate({ enabled: true }).allowed, false);

    V.passage = 'Bedroom';
    V.location = 'some_new_map';
    const r = gate.checkGate({ enabled: true });
    assert.strictEqual(r.allowed, false, `未知地点「some_new_map」仍显示入口`);
    assert.strictEqual(r.reason, 'unknown-location');

    V.location = '';
    assert.strictEqual(gate.checkGate({ enabled: true }).allowed, false, '空地点仍显示入口');
  } finally {
    V.passage = oldPassage;
    V.location = oldLoc;
  }
});

// LK-04 / LK-05 需要页面驱动，放到后面（依赖剧情页）

// ═══════════════════════════════════════════════════════════════════
// 3.3 剧情 (ST)
// ═══════════════════════════════════════════════════════════════════

const SKEL_ALL = skels.allSkeletons();
console.log(`[info] 骨架总数 ${SKEL_ALL.length}，节点数分布 ${JSON.stringify(SKEL_ALL.reduce((a, s) => { a[s.nodes.length] = (a[s.nodes.length] || 0) + 1; return a; }, {}))}`);

await checkAsync('ST-01', '断网（无模型）任意骨架可从第一节点演到结算，无空白节点', async () => {
  ns.patchSettings({ allowStatWrite: false, enabled: true });
  const card = putCard(makeCard({}, { favor: 30, trust: 20, friction: 5 }));
  const failures = [];
  for (const s of SKEL_ALL) {
    const rel = relationFor(s);
    if (!rel) { failures.push(`${s.id} 找不到可用关系值`); continue; }
    Object.assign(card.relation, rel);
    card.relation.stage = cast.computeStage(card.relation);
    ns.mutateCast(card.id, (c) => { c.relation = { ...card.relation }; });
    resetRuntime();
    const info = await playStory(card.id, s.title);
    if (info.nodes !== s.nodes.length) failures.push(`${s.id} 节点数不符：页面 ${info.nodes} / 数据 ${s.nodes.length}`);
    if (!info.settled) failures.push(`${s.id} 未到结算`);
    if (info.minOptions < 2) failures.push(`${s.id} 有节点选项 <2`);
    for (let i = 0; i < s.nodes.length; i++) {
      const node = s.nodes[i];
      const body = info.bodyTexts[i] || '';
      const fb = s.fallbackText[node.id];
      if (!fb) failures.push(`${s.id}/${node.id} 缺模板文本`);
      else if (!body.includes(fb)) failures.push(`${s.id}/${node.id} 节点正文没有渲染模板文本`);
    }
  }
  if (failures.length) throw new Error(failures.slice(0, 6).join('；') + (failures.length > 6 ? ` 等 ${failures.length} 项` : ''));
});

check('ST-02', '节点数可设 3/6/8，6 以下单次生成、8 分段生成', () => {
  const counts = SKEL_ALL.map((s) => s.nodes.length);
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  assert.ok(min >= 3, `存在 ${counts.filter((c) => c < 3).length} 条骨架节点数 <3（实际最少 ${min}）`);
  assert.ok(max >= 8, `没有 8 节点骨架（实际最多 ${max}）`);
  // 设置页的“默认节点数”必须真的影响生成
  const probe = SKEL_ALL.find((s) => s.nodes.length === min);
  assert.ok(probe, '无骨架可测');
});

check('ST-02b', '设置页 defaultNodes 真的改变节点数', () => {
  const probe = SKEL_ALL[0];
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'ui', 'pages', 'story.ts'), 'utf8');
  assert.ok(/defaultNodes/.test(src), '剧情页没有读取 defaultNodes —— 设置项不生效');
  assert.ok(/NODE_SEGMENT_THRESHOLD/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'ai', 'story.ts'), 'utf8')), '分段生成阈值未被剧情生成使用');
});

check('ST-03', '每个节点至少 2 个选项且都可点（无死路）', () => {
  for (const s of SKEL_ALL) {
    for (const n of s.nodes) {
      assert.ok(n.options.length >= 2, `${s.id}/${n.id} 选项 ${n.options.length} 个`);
      for (const o of n.options) assert.ok(o.text && o.text.trim(), `${s.id}/${n.id}/${o.id} 选项无文案`);
    }
  }
});

await checkAsync('ST-04', '模型返空 / 非 JSON / 覆盖不全 → 重试一次后降级，不抛错', async () => {
  let calls = 0;
  setDoli(async () => { calls++; return '对不起，我无法完成'; });
  const card = makeCard();
  const s = SKEL_ALL[0];
  const r1 = await storyAi.fillStory(card, s);
  clearDoli();
  assert.strictEqual(calls, 2, `重试次数不对：${calls}`);
  assert.strictEqual(r1.degraded, true, '未降级');
  assert.deepStrictEqual(r1.lines, {}, '降级时泄漏了半截台词');

  // 返回空 nodes
  calls = 0;
  setDoli(async () => { calls++; return JSON.stringify({ nodes: [] }); });
  const r2 = await storyAi.fillStory(card, s);
  clearDoli();
  assert.strictEqual(r2.degraded, true, '空 nodes 未降级');
  assert.strictEqual(calls, 2);

  // 只覆盖一个节点（多节点骨架时）
  const multi = SKEL_ALL.find((x) => x.nodes.length > 1);
  calls = 0;
  setDoli(async () => {
    calls++;
    return JSON.stringify({ nodes: [{ id: multi.nodes[0].id, npcLine: '只填了第一个' }], deltas: [] });
  });
  const r3 = await storyAi.fillStory(card, multi);
  clearDoli();
  assert.strictEqual(r3.degraded, true, '覆盖不全未降级');
  assert.deepStrictEqual(r3.lines, {}, '覆盖不全时保留了半截台词');

  // 抛异常（超时等价）
  calls = 0;
  setDoli(async () => { calls++; throw new Error('timeout'); });
  const r4 = await storyAi.fillStory(card, s);
  clearDoli();
  assert.strictEqual(r4.degraded, true, '超时未降级');
  assert.ok(r4.reason, '降级没有原因');
});

await checkAsync('ST-05', '一整段剧情只推进一个时段', async () => {
  globalThis.window.Time = { hour: 10, minute: 0 };
  const advances = [];
  globalThis.window.passTime = (m) => { advances.push(m); globalThis.window.Time.hour = (10 + Math.floor(m / 60)) % 24; };
  ns.patchSettings({ allowStatWrite: false });
  const card = putCard(makeCard({}, { favor: 20, trust: 20, friction: 0 }));
  resetRuntime();
  const s = SKEL_ALL.reduce((a, b) => (a.nodes.length >= b.nodes.length ? a : b));
  Object.assign(card.relation, relationFor(s));
  ns.mutateCast(card.id, (c) => { c.relation = { ...card.relation }; });
  const info = await playStory(card.id, s.title);
  delete globalThis.window.Time;
  delete globalThis.window.passTime;
  assert.ok(info.settled, '未到结算');
  assert.strictEqual(advances.length, 1, `时段被推进 ${advances.length} 次（${advances.join(',')} 分钟）`);
  assert.strictEqual(slotTime.minutesToNextSlot(10, 0), advances[0], '推进分钟数与时段边界不符');
});

// ═══════════════════════════════════════════════════════════════════
// 3.4 结算与数值 (NU) —— 真机组，这里只做桌面预验证
// ═══════════════════════════════════════════════════════════════════

await checkAsync('NU-01', '干跑：卡片标“本应变化”，存档数值一个字不写', async () => {
  ns.patchSettings({ allowStatWrite: false });
  const card = putCard(makeCard({}, { favor: 30, trust: 20, friction: 5 }));
  resetRuntime();
  const money0 = V.money;
  const stress0 = V.stress;
  const rel0 = { ...card.relation };
  const s = SKEL_ALL.find((x) => x.nodes.length === 2) || SKEL_ALL[0];
  const rel = relationFor(s);
  Object.assign(card.relation, rel);
  ns.mutateCast(card.id, (c) => { c.relation = { ...card.relation }; });
  const info = await playStory(card.id, s.title);
  assert.ok(info.settled, '未到结算');
  assert.ok(info.settlementText.includes('干跑模式'), '结算卡没有干跑标识');
  assert.ok(/本段本应变化|本段没有产生数值变化/.test(info.settlementText), '没有“本应变化”摘要');
  assert.strictEqual(V.money, money0, '干跑改动了金钱');
  assert.strictEqual(V.stress, stress0, '干跑改动了精神');
  const now = ns.getCast(card.id).relation;
  assert.deepStrictEqual({ favor: now.favor, trust: now.trust, friction: now.friction }, { favor: rel.favor, trust: rel.trust, friction: rel.friction }, '干跑改动了自定义关系');
});

check('NU-02', 'bond +12 裁到 +5，卡片写明裁剪后数值', () => {
  const card = makeCard({}, { favor: 30, trust: 20, friction: 5 });
  const plan = writer.planStoryEffects(card, ns.readRoot(), ns.defaultSettings(), { bond: 12 }, { multiplier: 1 });
  assert.strictEqual(plan.rows.length, 1);
  assert.strictEqual(plan.rows[0].requested, 12);
  assert.strictEqual(plan.rows[0].accepted, 5, '单次上限未裁到 5');
  const card2 = settlement.settlementFromStatRows(plan.rows, card, ns.defaultSettings());
  const ui = renderSettlementCard(card2, () => {});
  assert.ok(ui.textContent.includes('请求 +12 → +5'), `卡片未写明裁剪后数值：${ui.textContent.slice(0, 120)}`);
  assert.ok(ui.textContent.includes('已裁到上限'), '卡片未标“已裁到上限”');
});

check('NU-03', '好感顶到下一阈值 → 卡片提示关系已到瓶颈', () => {
  const card = makeCard({}, { favor: 100, trust: 20, friction: 5 });
  const plan = writer.planStoryEffects(card, ns.readRoot(), ns.defaultSettings(), { bond: 3 }, { multiplier: 1 });
  assert.strictEqual(plan.rows[0].accepted, 0);
  assert.strictEqual(plan.bottleneck, true);
  const st = settlement.settlementFromStatRows(plan.rows, card, ns.defaultSettings());
  const ui = renderSettlementCard(st, () => {});
  assert.ok(ui.textContent.includes('关系已到瓶颈'), '结算卡没有瓶颈横幅');

  // 原版 Whitney 阈值护栏
  globalThis.window.C = { npc: { Whitney: { love: 24, lust: 0 } } };
  const wcard = makeCard({ takeover: { vanillaName: 'Whitney' } }, { favor: 50, trust: 40, friction: 0 });
  const wplan = writer.planStoryEffects(wcard, ns.readRoot(), ns.defaultSettings(), { love: 3 }, { multiplier: 1 });
  delete globalThis.window.C;
  assert.strictEqual(wplan.rows[0].accepted, 0, 'Whitney 24 时 love 仍被写入');
  assert.ok(wplan.bottleneck, 'Whitney 阈值窗口关闭时没有瓶颈提示');
});

check('NU-04', '惠特尼（阈值 18/20/21/25）连写 3 次不跨下一阈值', () => {
  ns.patchSettings({ allowStatWrite: true });
  const root = ns.readRoot();
  ns.mutateRuntime((rt) => { rt.dailyStats = {}; });
  globalThis.window.C = { npc: { Whitney: { love: 18, lust: 0 } } };
  globalThis.window.wikifier = (fn, name, kind, delta) => { globalThis.window.C.npc[name][kind] += delta; };
  const card = makeCard({ takeover: { vanillaName: 'Whitney' } }, { favor: 50, trust: 40, friction: 0 });
  let plan;
  for (let i = 0; i < 3; i++) {
    plan = writer.planStoryEffects(card, ns.readRoot(), ns.getSettings(), { love: 3 }, { multiplier: 1 });
    writer.writeStoryRows(plan.rows, { card, root: ns.readRoot(), settings: ns.getSettings() });
  }
  const love = globalThis.window.C.npc.Whitney.love;
  delete globalThis.window.wikifier;
  delete globalThis.window.C;
  ns.patchSettings({ allowStatWrite: false });
  assert.ok(love <= 25, `love 写到 ${love}，越过了 25`);
  assert.ok(love < 20, `love 写到 ${love}，跨过了阈值 20（应停在 19）`);
});

check('NU-04b', '已在上限 25 时再写一次不得越过 25', () => {
  ns.patchSettings({ allowStatWrite: true });
  ns.mutateRuntime((rt) => { rt.dailyStats = {}; });
  globalThis.window.C = { npc: { Whitney: { love: 25, lust: 0 } } };
  globalThis.window.wikifier = (fn, name, kind, delta) => { globalThis.window.C.npc[name][kind] += delta; };
  const card = makeCard({ takeover: { vanillaName: 'Whitney' } }, { favor: 50, trust: 40, friction: 0 });
  const plan = writer.planStoryEffects(card, ns.readRoot(), ns.getSettings(), { love: 3 }, { multiplier: 1 });
  writer.writeStoryRows(plan.rows, { card, root: ns.readRoot(), settings: ns.getSettings() });
  const love = globalThis.window.C.npc.Whitney.love;
  delete globalThis.window.wikifier;
  delete globalThis.window.C;
  ns.patchSettings({ allowStatWrite: false });
  assert.ok(love <= 25, `already-at-cap ${love}: 越过 25`);
});

check('NU-05', '禁止项（疾病/任务/事件标记）拒绝并记日志，其余字段照写', () => {
  const card = makeCard({}, { favor: 30, trust: 20, friction: 5 });
  const verdicts = require('../build-test/src/ai/adjudicate.js').adjudicate(
    [
      { target: 'disease', amount: 1, reason: '生病' },
      { target: 'quest_progress', amount: 1, reason: '任务' },
      { target: 'event_flags', amount: 1, reason: '事件' },
      { target: 'custom_favor', amount: 4, reason: '聊得开心' },
    ],
    { cast: card, root: ns.readRoot(), settings: ns.getSettings() },
  );
  assert.deepStrictEqual(verdicts.slice(0, 3).map((v) => v.action), ['drop', 'drop', 'drop'], '禁止项未被拒绝');
  assert.strictEqual(verdicts[3].action, 'apply');
  // 直接写：禁止项不会进写入器（TARGET_MAP 里没有），其余照写
  ns.patchSettings({ allowStatWrite: true });
  const plan = writer.planStoryEffects(card, ns.readRoot(), ns.getSettings(), { bond: 4 }, { multiplier: 1 });
  const res = writer.writeStoryRows(plan.rows, { card, root: ns.readRoot(), settings: ns.getSettings() });
  ns.patchSettings({ allowStatWrite: false });
  assert.ok(res.applied.includes('custom_favor'), '可写字段没有写入');
  assert.strictEqual(card.relation.favor, 34);
});

check('NU-06', '字段缺失/类型不符只跳过该字段，不回滚整段', () => {
  const card = makeCard({}, { favor: 30, trust: 20, friction: 5 });
  const oldMoney = V.money;
  V.money = '100'; // 类型不符
  ns.patchSettings({ allowStatWrite: true });
  const plan = writer.planStoryEffects(card, ns.readRoot(), ns.getSettings(), { money: 10, bond: 2 }, { multiplier: 1 });
  const res = writer.writeStoryRows(plan.rows, { card, root: ns.readRoot(), settings: ns.getSettings() });
  ns.patchSettings({ allowStatWrite: false });
  V.money = oldMoney;
  assert.ok(res.applied.includes('custom_favor'), '类型不符时整段被跳过');
  assert.ok(res.skipped.some((s) => String(s).startsWith('player_money')), '未跳过类型不符的金钱字段');
  assert.strictEqual(card.relation.favor, 32, '其余字段未照写');
});

check('NU-07', `每日 2 次：连点 3 次（不同骨架）第 3 次被拒`, () => {
  const base = V.aili.runtime;
  base.dayKey = ns.defaultRuntime().dayKey;
  base.dailyCount = 0;
  base.storyRuns = {};
  base.cooldowns = {};
  const ids = SKEL_ALL.slice(0, 3).map((s) => s.id);
  const p1 = limits.planRun(base, 'c1', ids[0], 0, 2, 100);
  assert.strictEqual(p1.allowed, true);
  Object.assign(base, limits.commitRun(base, 'c1', ids[0], 100));
  const p2 = limits.planRun(base, 'c1', ids[1], 0, 2, 100);
  assert.strictEqual(p2.allowed, true, '第 2 次（新骨架）被拒');
  Object.assign(base, limits.commitRun(base, 'c1', ids[1], 100));
  const p3 = limits.planRun(base, 'c1', ids[2], 0, 2, 100);
  assert.strictEqual(p3.allowed, false, '第 3 次（新骨架）没有被拒');
});

check('NU-07b', '计划冲突：NU-07 要求第 3 次被拒，NU-08 要求第 3 次只叙事（实现按 NU-08）', () => {
  const rt = ns.defaultRuntime();
  rt.dailyCount = 2;
  rt.storyRuns = { [`${rt.dayKey}|c1|a`]: 2 };
  const p = limits.planRun(rt, 'c1', 'a', 0, 2, 100);
  assert.strictEqual(p.allowed, true, '同骨架第 3 次被完全拒绝，与 NU-08 冲突');
  assert.strictEqual(p.narrationOnly, true, '第 3 次没有标记为只演出');
});

check('NU-08', '同日同骨架第 2 次减半、第 3 次只叙事', () => {
  const card = makeCard({}, { favor: 30, trust: 20, friction: 5 });
  const half = writer.planStoryEffects(card, ns.readRoot(), ns.defaultSettings(), { bond: 4 }, { multiplier: 0.5 });
  assert.strictEqual(half.rows[0].accepted, 2, '减半后不是 2');
  const silent = writer.planStoryEffects(card, ns.readRoot(), ns.defaultSettings(), { bond: 4 }, { multiplier: 0 });
  assert.strictEqual(silent.rows.length, 0, '第 3 次仍产生了数值行');
});

// ═══════════════════════════════════════════════════════════════════
// 3.5 约见 (AP)
// ═══════════════════════════════════════════════════════════════════

check('AP-01', '八行判定表逐行一致', () => {
  const base = { castId: 'c', favor: 50, trust: 50, friction: 0, dayKey: 'd', slot: 'night', location: 'lake' };
  assert.strictEqual(appt.evaluateAppointment({ ...base, favor: 10 }).decision, 'decline');
  assert.strictEqual(appt.evaluateAppointment({ ...base, trust: 5 }).decision, 'accept_flaky');
  assert.strictEqual(appt.evaluateAppointment({ ...base, friction: 60 }).decision, 'decline');
  const f45no = appt.evaluateAppointment({ ...base, friction: 45 }, () => 0.1);
  assert.strictEqual(f45no.decision, 'accept_flaky');
  assert.strictEqual(f45no.willNoShow, true);
  const f45ok = appt.evaluateAppointment({ ...base, friction: 45 }, () => 0.9);
  assert.strictEqual(f45ok.decision, 'accept');
  const f25no = appt.evaluateAppointment({ ...base, friction: 25 }, () => 0.05);
  assert.strictEqual(f25no.willNoShow, true);
  const f25ok = appt.evaluateAppointment({ ...base, friction: 25 }, () => 0.5);
  assert.strictEqual(f25ok.willNoShow, false);
  assert.strictEqual(appt.evaluateAppointment({ ...base, existing: [{ dayKey: 'd', slot: 'night', location: 'park' }] }).decision, 'decline');
  assert.strictEqual(appt.evaluateAppointment({ ...base, bannedLocations: ['lake'] }).decision, 'decline');
  assert.strictEqual(appt.evaluateAppointment(base).decision, 'accept');
});

check('AP-01b', '摩擦 ≥20 时“同时段已有约 / 禁区地点”仍必须拒绝', () => {
  const base = { castId: 'c', favor: 50, trust: 50, friction: 30, dayKey: 'd', slot: 'night', location: 'lake' };
  const clash = appt.evaluateAppointment({ ...base, existing: [{ dayKey: 'd', slot: 'night', location: 'park' }] }, () => 0.5);
  assert.strictEqual(clash.decision, 'decline', `摩擦 30 时占档冲突被判为 ${clash.decision}（${clash.reason}）`);
  const banned = appt.evaluateAppointment({ ...base, bannedLocations: ['lake'] }, () => 0.5);
  assert.strictEqual(banned.decision, 'decline', `摩擦 30 时禁区地点被判为 ${banned.decision}（${banned.reason}）`);
});

check('AP-02', '约好时间地点准时前往会遇到，错过则不在', () => {
  const card = makeCard({ spots: [{ location: 'town', slots: ['morning'], weight: 5 }] }, { favor: 50, trust: 40, friction: 0 });
  const a = apptWorld.toAppointment(
    { card, dayKey: 'd1', slot: 'night', location: 'lake', existing: [] },
    apptWorld.evaluateAppointment({ card, dayKey: 'd1', slot: 'night', location: 'lake', existing: [] }),
  );
  assert.ok(a.acceptance !== 'declined');
  assert.ok(apptWorld.appointmentPresence([a], card.id, 'd1', 'night', 'lake'), '准时到约地点却没有遇到');
  assert.ok(!apptWorld.appointmentPresence([a], card.id, 'd1', 'night', 'park'), '不在约地点也出现了');
  assert.ok(!apptWorld.appointmentPresence([a], card.id, 'd1', 'evening', 'lake'), '不在约时段也出现了');
  assert.ok(!apptWorld.appointmentPresence([a], card.id, 'd2', 'night', 'lake'), '第二天仍沿用旧约');
});

check('AP-03', '固定随机源下爽约结果完全可复现', () => {
  const input = { castId: 'c', favor: 50, trust: 50, friction: 45, dayKey: 'd', slot: 'night', location: 'lake' };
  const first = appt.evaluateAppointment(input);
  for (let i = 0; i < 5; i++) {
    const r = appt.evaluateAppointment(input);
    assert.deepStrictEqual(
      { d: r.decision, roll: r.roll, no: r.willNoShow },
      { d: first.decision, roll: first.roll, no: first.willNoShow },
      '同一输入结果不一致，重载会重掷',
    );
  }
});

check('AP-04', '同时段再约一次被拒并给出说明', () => {
  const card = makeCard({}, { favor: 50, trust: 50, friction: 0 });
  const first = apptWorld.evaluateAppointment({ card, dayKey: 'd', slot: 'night', location: 'lake', existing: [] });
  const rec = apptWorld.toAppointment({ card, dayKey: 'd', slot: 'night', location: 'lake', existing: [] }, first);
  const second = apptWorld.evaluateAppointment({ card, dayKey: 'd', slot: 'night', location: 'park', existing: [rec] });
  assert.strictEqual(second.decision, 'decline');
  assert.ok(/时段已.*有约/.test(second.reason), `拒绝理由不明确：${second.reason}`);
});

// ═══════════════════════════════════════════════════════════════════
// 3.6 相遇稳定性 (EN)
// ═══════════════════════════════════════════════════════════════════

check('EN-01', '反复进出同一页面，出现结果不重掷', () => {
  const card = makeCard({ spots: [{ location: 'park', slots: ['afternoon'], weight: 5 }] });
  const first = enc.rollEncounter(card, '2026-11-20', 'afternoon', 'park');
  for (let i = 0; i < 50; i++) {
    const r = enc.rollEncounter(card, '2026-11-20', 'afternoon', 'park');
    assert.strictEqual(r.present, first.present, '同一日期/时段结果不稳定');
  }
});

check('EN-02', '未见过角色不出现在“可聊”状态', () => {
  const card = makeCard();
  assert.strictEqual(cast.computeAcquaintance(null, card.relation.favor), 'unmet');
  assert.strictEqual(cast.computeAcquaintance({ milestones: [], summary: '', recent: [] }, card.relation.favor), 'unmet');
  assert.strictEqual(cast.computeAcquaintance({ milestones: [], summary: '', recent: [], vanilla: { __meetCount: 3 } }, 30), 'known');
});

check('EN-03', '禁区地点角色不出现（不合人设的地点）', () => {
  const card = makeCard({ spots: [{ location: 'lake', slots: ['afternoon'], weight: 10 }], bannedLocations: ['lake'] });
  const r = enc.rollEncounter(card, '2026-11-20', 'afternoon', 'lake');
  assert.strictEqual(r?.present, false, '角色出现在自己的禁区地点');
});

// ═══════════════════════════════════════════════════════════════════
// 3.7 受孕 (PR)
// ═══════════════════════════════════════════════════════════════════

check('PR-01', '自定义角色只显示“暂不参与受孕”，绝不出现受孕风险', () => {
  const card = makeCard();
  const settings = ns.getSettings();
  for (const risk of [false, true]) {
    const note = settlement.pregnancyNote(card, settings, risk);
    assert.ok(note && note.includes('暂不参与受孕'), `没有“暂不参与受孕”提示：${note}`);
    assert.ok(!/存在受孕可能|受孕风险|怀孕/.test(note), `出现受孕风险/判定提示：${note}`);
  }
});

check('PR-02', '原版角色只报“存在可能”，不剧透判定结果', () => {
  const settings = ns.getSettings();
  const card = makeCard({ takeover: { vanillaName: 'Robin' } });
  assert.strictEqual(settlement.pregnancyNote(card, settings, false), null, '无风险时仍显示受孕行');
  const note = settlement.pregnancyNote(card, settings, true);
  assert.ok(note && note.includes('存在受孕可能'), `风险行文案不对：${note}`);
  assert.ok(!/已经怀孕|判定为|怀上了/.test(note), `文案剧透了判定结果：${note}`);
});

// ═══════════════════════════════════════════════════════════════════
// 3.8 短信 (SM)
// ═══════════════════════════════════════════════════════════════════

check('SM-03', '短信记忆条目的 channel 为 sms（双方都是）', () => {
  const turns = chatAi.appendTurns([], '在吗', '嗯。', 'sms');
  assert.strictEqual(turns.length, 2);
  assert.deepStrictEqual(turns.map((t) => t.channel), ['sms', 'sms']);
  assert.deepStrictEqual(turns.map((t) => t.role), ['player', 'npc']);
});

await checkAsync('SM-01', '发送后有延迟，不是即时回复', async () => {
  ns.patchSettings({ enabled: true });
  const card = putCard(makeCard());
  const host = mk('div');
  const shell = makeShell();
  setDoli(async () => { await sleep(30); return JSON.stringify({ reply: '嗯。', deltas: [], milestone: null }); });
  buildSmsPage({ host, shell, params: { id: card.id } });
  const ta = byTag(host, 'textarea')[0];
  ta.value = '在吗';
  const send = byText(host, '发送')[0];
  click(send);
  const immediately = ns.getMemory(card.id).recent.filter((t) => t.channel === 'sms').length;
  await sleep(200);
  const mid = ns.getMemory(card.id).recent.filter((t) => t.channel === 'sms').length;
  await sleep(1500);
  const after = ns.getMemory(card.id).recent.filter((t) => t.channel === 'sms').length;
  clearDoli();
  assert.strictEqual(immediately, 0, '发送即落档，没有延迟');
  assert.strictEqual(mid, 0, '200ms 就回复了，延迟过短');
  assert.strictEqual(after, 2, `延迟后没有写入两条：${after}`);
});

await checkAsync('SM-02', '发送中切页：不落半成品', async () => {
  const card = putCard(makeCard());
  const host = mk('div');
  const shell = makeShell();
  setDoli(async () => { await sleep(30); return JSON.stringify({ reply: '嗯。', deltas: [], milestone: null }); });
  buildSmsPage({ host, shell, params: { id: card.id } });
  const ta = byTag(host, 'textarea')[0];
  ta.value = '在吗';
  click(byText(host, '发送')[0]);
  await sleep(60);
  shell.leave(); // 切页
  await sleep(1600);
  clearDoli();
  assert.strictEqual(ns.getMemory(card.id).recent.filter((t) => t.channel === 'sms').length, 0, '切页后仍落入了半截对话');
});

// ═══════════════════════════════════════════════════════════════════
// 3.9 分享与立绘 (SH / IM)
// ═══════════════════════════════════════════════════════════════════

check('SH-01', '轻卡导入：新 id + 全新未相处状态', () => {
  const src = makeCard({}, { favor: 60, trust: 40, friction: 10 });
  const light = share.exportLight(src);
  const imported = share.importShare(light, ns.defaultSettings());
  assert.notStrictEqual(imported.card.id, src.id, '导入沿用了原 id');
  assert.deepStrictEqual(
    { f: imported.card.relation.favor, t: imported.card.relation.trust, fr: imported.card.relation.friction },
    { f: 0, t: 0, fr: 0 },
    '轻卡导入带了旧关系',
  );
  assert.strictEqual(imported.card.relation.stage, 'stranger');
  assert.strictEqual(imported.sourceId, src.id, '没有保留来源 id');
});

check('SH-02', '全卡导出 JSON 搜不到任何 Key / 令牌', () => {
  const card = makeCard({});
  card.meta.apiKey = 'sk-live-1234567890';
  card.meta.accessToken = 'tok_abcdef';
  card.doliConfig = { apiKey: 'sk-should-not-travel' };
  const full = share.exportFull(card, { milestones: [{ text: 't', channel: 'meet', at: 1 }], summary: '', recent: [] }, { thumb: 'data:image/webp;base64,AA' });
  const text = share.serializeShare(full);
  assert.ok(!/sk-live|sk-should|tok_abcdef/i.test(text), `导出里带出了密钥：${text.slice(0, 200)}`);
  assert.ok(!/apiKey|token/i.test(text), '导出里出现了 key 字段名');
});

check('SH-03', '重复导入两份记忆不串档', () => {
  const src = makeCard({}, { favor: 70, trust: 50, friction: 0 });
  const full = share.exportFull(src, { milestones: [{ text: '第一次见面', channel: 'meet', at: 1 }], summary: 's', recent: [] }, null);
  const a = share.importShare(full, ns.defaultSettings());
  const b = share.importShare(full, ns.defaultSettings());
  assert.notStrictEqual(a.card.id, b.card.id, '两次导入 id 相同');
  ns.upsertCast(a.card);
  ns.upsertCast(b.card);
  if (a.memory) ns.patchMemory(a.card.id, a.memory);
  if (b.memory) ns.patchMemory(b.card.id, b.memory);
  assert.notStrictEqual(ns.getMemory(a.card.id), ns.getMemory(b.card.id), '两份记忆共用同一对象');
  ns.patchMemory(a.card.id, { summary: '只改 A' });
  assert.strictEqual(ns.getMemory(b.card.id).summary, 's', '改 A 串到了 B');
});

check('IM-01', '发色 / 体型 / 身高三项有肉眼可见差异', () => {
  const a = doll.dollMetrics({ hairColour: 'black', build: 'slim', height: 150, skinColour: 'light', eyeColour: 'brown' });
  const b = doll.dollMetrics({ hairColour: 'blonde', build: 'heavy', height: 180, skinColour: 'light', eyeColour: 'brown' });
  assert.notStrictEqual(a.hair, b.hair, '发色无差别');
  assert.notStrictEqual(a.shoulderHalf, b.shoulderHalf, '体型无差别');
  assert.notStrictEqual(a.scale, b.scale, '身高无差别');
  assert.ok(Math.abs(b.scale - a.scale) > 0.05, '身高缩放差异太小');
});

check('IM-02', '探针失败降级文字预览，不阻塞编辑', () => {
  const probe = doll.probeDoll();
  assert.strictEqual(probe.ok, false, '无 Renderer 时探针居然通过');
  assert.ok(probe.reason, '探针失败没有原因');
  const host = mk('div');
  doll.renderDollPreview(host, { hairColour: 'pink', build: 'curvy', height: 170 });
  assert.ok(host.textContent.includes('发色'), '没有降级为文字预览');
  assert.ok(host.textContent.includes('降级'), '没有降级说明');
});

check('IM-03', '切换角色不残留上一张渲染', () => {
  const host = mk('div');
  doll.renderDollPreview(host, { hairColour: 'pink', build: 'curvy', height: 170 });
  const first = host.textContent;
  doll.renderDollPreview(host, { hairColour: 'black', build: 'slim', height: 150 });
  assert.ok(!host.textContent.includes('pink'), `残留上一张：${host.textContent}`);
  assert.notStrictEqual(first, host.textContent);
});

// ═══════════════════════════════════════════════════════════════════
// 3.10 性能与并发 (PF)
// ═══════════════════════════════════════════════════════════════════

check('PF-02', '20 角色主缩略图合计 < 1MB', () => {
  const thumb = 'data:image/webp;base64,' + 'A'.repeat(40000); // 生成器目标 < 40KB
  const root = { schemaVersion: 2, settings: ns.defaultSettings(), runtime: ns.defaultRuntime(), cast: {}, memory: {}, assets: {} };
  for (let i = 0; i < 20; i++) {
    const c = makeCard({ name: `角色${i}` });
    root.cast[c.id] = c;
    root.memory[c.id] = { milestones: [], summary: '', recent: [] };
    root.assets[c.id] = { thumb };
  }
  const size = JSON.stringify(root).length;
  assert.ok(size < 1024 * 1024, `存档 ${(size / 1024).toFixed(0)}KB 超过 1MB`);
  console.log(`[info] PF-02 20 角色存档体积 ${(size / 1024).toFixed(0)}KB（余量 ${(100 - size / 1048576 * 100).toFixed(1)}%）`);
});

await checkAsync('PF-03', '同时点两次生成，第二次被拒（聊天）', async () => {
  const card = makeCard();
  const memory = { milestones: [], summary: '', recent: [] };
  const snapshot = require('../build-test/src/world/snapshot.js').collectSnapshot();
  setDoli(async () => { await sleep(200); return JSON.stringify({ reply: '嗯。', deltas: [], milestone: null }); });
  const p1 = chatAi.runChatTurn({ card, memory, snapshot, playerText: 'a' });
  const r2 = await chatAi.runChatTurn({ card, memory, snapshot, playerText: 'b' });
  const r1 = await p1;
  clearDoli();
  assert.strictEqual(r2.degradedReason, '并发保护', `第二次没有被拒：${r2.degradedReason}`);
  assert.strictEqual(r1.degraded, false);
});

await checkAsync('PF-03b', '同时两次剧情扩写是否被拒', async () => {
  let calls = 0;
  setDoli(async () => { calls++; await sleep(50); return JSON.stringify({ nodes: [{ id: 'n1', npcLine: '一' }], deltas: [] }); });
  const card = makeCard();
  const s = SKEL_ALL.find((x) => x.nodes.length === 1);
  const a = storyAi.fillStory(card, s);
  const b = storyAi.fillStory(card, s);
  await Promise.all([a, b]);
  clearDoli();
  assert.strictEqual(calls, 1, `两次并发扩写发出了 ${calls} 次模型调用`);
});

// ═══════════════════════════════════════════════════════════════════
// LK-04 / LK-05 页面驱动
// ═══════════════════════════════════════════════════════════════════

await checkAsync('LK-04', '剧情演到第 2 节点退出，应按已完成节点结算', async () => {
  ns.patchSettings({ allowStatWrite: false, enabled: true });
  const card = putCard(makeCard({}, { favor: 20, trust: 20, friction: 5 }));
  resetRuntime();
  const s = SKEL_ALL.find((x) => x.nodes.length >= 2);
  Object.assign(card.relation, relationFor(s));
  ns.mutateCast(card.id, (c) => { c.relation = { ...card.relation }; });
  const host = mk('div');
  const shell = makeShell();
  buildStoryPage({ host, shell, params: { id: card.id } });
  const dailyBefore = V.aili.runtime.dailyCount;
  const row = byClass(host, 'ailn-story-row').find((r) => r.textContent.includes(s.title));
  click(byText(row, '开始')[0]);
  await sleep(30);
  // 走到第 2 节点（点一次）
  click(byClass(host, 'ailn-story-option')[0]);
  await sleep(30);
  assert.ok(host.textContent.includes('节点 2/'), '没有推进到第 2 节点');
  // 玩家退出（返回/关闭）——页面没有退出结算入口
  shell.leave();
  const dryRuns = (V.aili.runtime.dryRuns || []).length;
  const milestones = ns.getMemory(card.id).milestones.length;
  const dailyAfter = V.aili.runtime.dailyCount;
  const rows = host.textContent.includes('本段结算');
  assert.ok(rows || dryRuns > 0 || milestones > 0, `中途退出后整段作废：无结算/无干跑/无记忆（dailyCount ${dailyBefore}→${dailyAfter}，已扣额度）`);
});

await checkAsync('LK-05', '生成中退回主菜单：任务取消，无半成品入档', async () => {
  ns.patchSettings({ allowStatWrite: false, enabled: true });
  const card = putCard(makeCard({}, { favor: 30, trust: 20, friction: 5 }));
  resetRuntime();
  const s = SKEL_ALL.find((x) => x.nodes.length >= 2);
  Object.assign(card.relation, relationFor(s));
  ns.mutateCast(card.id, (c) => { c.relation = { ...card.relation }; });
  let calls = 0;
  setDoli(async () => { calls++; await sleep(120); return JSON.stringify({ nodes: s.nodes.map((n) => ({ id: n.id, npcLine: '扩写' })), deltas: [] }); });
  const host = mk('div');
  const shell = makeShell();
  buildStoryPage({ host, shell, params: { id: card.id } });
  const row = byClass(host, 'ailn-story-row').find((r) => r.textContent.includes(s.title));
  click(byText(row, '开始')[0]);
  await sleep(20);
  shell.leave(); // 退回主菜单
  await sleep(200);
  clearDoli();
  const dryRuns = (V.aili.runtime.dryRuns || []).length;
  const milestones = ns.getMemory(card.id).milestones.length;
  assert.strictEqual(dryRuns, 0, '切页后仍落了干跑记录');
  assert.strictEqual(milestones, 0, '切页后仍落了记忆');
  assert.ok(host.textContent.includes('模板演出') || host.textContent.includes('正在取台词') || host.textContent.includes('扩写'), '页面状态异常');
});

// ═══════════════════════════════════════════════════════════════════
// 输出
// ═══════════════════════════════════════════════════════════════════
const fails = results.filter((r) => r.status === 'FAIL');
for (const r of results) console.log(`${r.status}  ${r.id}  ${r.desc}${r.msg ? `\n        → ${r.msg}` : ''}`);
console.log(`\n合计 ${results.length} 项：通过 ${results.length - fails.length}，失败 ${fails.length}`);
if (fails.length) process.exitCode = 2;

})().catch((e) => { console.error('[harness] fatal', e); process.exitCode = 1; });

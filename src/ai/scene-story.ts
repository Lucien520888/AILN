/**
 * Live scene-story generation (0.8.x).
 *
 * Unlike `fillStory` (which fills a fixed in-house skeleton), this module asks
 * the model to WRITE the scene from scratch, using the current world snapshot
 * as the setting and every present character's persona as the cast.
 *
 * Design rules from the operator:
 *  - Taken-over (canon) characters must respect canon-established facts;
 *    custom characters may be invented freely.
 *  - Characters' knowledge of the player is grounded in the source game and
 *    in their relationships with each other — never invented backstory.
 *  - The model must NOT advance the vanilla main storyline or its clock.
 *  - Node count follows the settings page (defaultNodes), not a fixed number.
 *  - Every present character can be affected by the story's deltas.
 *
 * Output is a strict JSON envelope; anything malformed degrades to a template
 * scene assembled from the snapshot so the button always yields a story.
 */
import { Logger } from '../utils/logger.js';
import { chat, isConfigured } from '../bridge/doli.js';
import { parseJsonLoose } from './prompts.js';
import { STAGE_LABEL } from '../core/cast.js';
import { describeSnapshot } from '../world/snapshot.js';
import type { WorldSnapshot } from '../world/snapshot.js';
import type { CastCard } from '../core/types.js';
import type { Settings } from '../core/types.js';

const logger = new Logger('SceneStory');

/** Allowed numeric targets in generated options (mirrors DELTA_TARGETS). */
export const SCENE_DELTA_TARGETS = [
  'custom_favor', 'custom_trust', 'custom_friction',
  'npc_love', 'npc_lust',
  'player_mental', 'player_money', 'player_fame',
] as const;

export interface SceneLine { who: string; text: string; }
export interface SceneDelta {
  /** Character name (must match a present card) for npc/custom targets; ignored for player targets. */
  who: string;
  target: string;
  amount: number;
  reason: string;
}
export interface SceneOption {
  id: string;
  text: string;
  hint?: string;
  deltas: SceneDelta[];
}
export interface SceneNode {
  id: string;
  scene: string;
  lines: SceneLine[];
  options: SceneOption[];
}
export interface SceneStory {
  title: string;
  nodes: SceneNode[];
  degraded: boolean;
  reason?: string;
}

const CONTRACT = `只输出一个 JSON 对象，不要 Markdown、不要解释：
{"title":"剧情标题（12字内）","nodes":[
  {"scene":"本节点场景描写（2–4句，必须发生在给定的时间/地点/天气）",
   "lines":[{"who":"角色名","text":"该角色的对白（可含动作描写）"}],
   "options":[{"id":"o1","text":"玩家可选行动","hint":"可选提示",
     "deltas":[{"who":"角色名","target":"目标键","amount":整数,"reason":"依据"}]}]}
]}

硬性规则：
1. 必须输出恰好 {{N}} 个节点，id 依次为 n1..n{{N}}；每个节点 2–3 个选项。
2. who 只能是「在场角色」中列出的名字，不得引入新角色。
3. target 只能用这些键：{{TARGETS}}；无依据就不给 deltas（留空数组）。
4. 禁止：推进原版主线/任务/时间、改变日期天气、替玩家做没写过的选择、给玩家安排台词。
5. 可以编造本场景内发生的日常事件，但要符合各角色人设与当前关系。`;

function buildSystem(cards: CastCard[], snap: WorldSnapshot, subScene: string, nodeCount: number): string {
  const cast = cards.map((c) => {
    const canon = c.takeover ? '【原作固定角色】必须遵守原作已定事实：家人、住处、职业经历、生死、未解锁剧情一律不改不编；对其的了解以原作设定为准。'
      : '【自定义角色】原作没有既定事实，可按人设自由补白场景内细节。';
    const traits = (c.traits ?? []).map((t) => `${t.tag}：${t.behavior}`).join('；') || '保持克制';
    const facts = (c.facts ?? []).slice(-6).map((f) => `${f.key}=${f.value}`).join('；') || '（无）';
    return `- ${c.name}｜性别 ${c.gender}｜身份 ${c.occupation || '未设定'}｜与玩家关系 ${STAGE_LABEL[c.relation.stage]}（好感 ${c.relation.favor}、信任 ${c.relation.trust}、摩擦 ${c.relation.friction}）｜性格 ${traits}｜说话风格 ${c.speech.sentenceLength}${c.speech.honorific ? '、敬语' : ''}｜口头禅 ${(c.speech.catchphrases ?? []).join('/') || '无'}｜已定细节 ${facts}｜硬边界 ${(c.hardLines ?? []).join('；') || '无'}\n  ${canon}`;
  }).join('\n');

  return `你在为恋爱模拟游戏《Degrees of Lewdity》现场写一段可控的互动剧情。

## 当前场景（只读，必须据此写作）
${describeSnapshot(snap)}
子场景：${subScene || '（未指定具体子场景，用上面的地点）'}

## 在场角色（全部都要参与，不得缺席）
${cast}

## 角色之间的认知
角色对玩家的了解，只来自原作设定与上面给出的关系/已定细节；不要让他们知道玩家没做过的事、不要编造原作已定事实。角色彼此之间若有原作已知关系按原作处理，否则按当前场景自然相处。

${CONTRACT.replace('{{N}}', String(nodeCount)).replace('{{TARGETS}}', SCENE_DELTA_TARGETS.join('、'))}`;
}

/** Node budget from the settings page (3–8), same as the authored story page. */
export function sceneNodeCount(settings: Settings): number {
  return Math.max(3, Math.min(8, Number(settings.defaultNodes) || 3));
}

function coerceSceneDeltas(raw: unknown, names: Set<string>): SceneDelta[] {
  const out: SceneDelta[] = [];
  const list = Array.isArray(raw) ? raw : [];
  for (const d of list.slice(0, 8)) {
    const target = String(d?.target ?? '');
    if (!(SCENE_DELTA_TARGETS as readonly string[]).includes(target)) continue;
    const amount = Number(d?.amount ?? d?.delta);
    if (!Number.isFinite(amount) || amount === 0) continue;
    const clamped = Math.max(-3, Math.min(3, Math.trunc(amount)));
    if (clamped === 0) continue;
    const who = String(d?.who ?? '').trim();
    if (target.startsWith('player_')) {
      out.push({ who: '', target, amount: clamped, reason: String(d?.reason ?? '').slice(0, 60) });
    } else if (names.has(who)) {
      out.push({ who, target, amount: clamped, reason: String(d?.reason ?? '').slice(0, 60) });
    }
  }
  return out;
}

/** Force a malformed model answer into a usable story, node by node. */
export function coerceScene(raw: any, cards: CastCard[], snap: WorldSnapshot, subScene: string, nodeCount: number): SceneStory | null {
  const names = new Set(cards.map((c) => c.name));
  const nodesRaw = Array.isArray(raw) ? raw : Array.isArray(raw?.nodes) ? raw.nodes : [];
  if (!nodesRaw.length) return null;

  const nodes: SceneNode[] = [];
  for (let i = 0; i < nodeCount; i++) {
    const n = nodesRaw[i] ?? nodesRaw[nodesRaw.length - 1] ?? {};
    const linesRaw = Array.isArray(n.lines) ? n.lines : [];
    const lines: SceneLine[] = [];
    for (const l of linesRaw.slice(0, cards.length + 2)) {
      const who = String(l?.who ?? '').trim();
      const text = String(l?.text ?? '').trim();
      if (!text) continue;
      lines.push({ who: names.has(who) ? who : (cards[0]?.name ?? ''), text: text.slice(0, 300) });
    }
    // A node may lose its dialogue when the model answer was truncated. Rather
    // than throwing away the whole story, fill this node with a neutral line so
    // one bad node cannot force the template fallback.
    if (!lines.length) {
      const lead = cards[0]?.name ?? '';
      lines.push({ who: lead, text: '（沉默了片刻，气氛略微凝滞。）' });
    }

    const optsRaw = Array.isArray(n.options) ? n.options : [];
    const options: SceneOption[] = [];
    for (let j = 0; j < Math.min(3, Math.max(2, optsRaw.length)); j++) {
      const o = optsRaw[j] ?? {};
      const text = String(o?.text ?? '').trim() || (j === 0 ? '回应对方' : '保持沉默');
      options.push({
        id: `o${j + 1}`,
        text: text.slice(0, 120),
        hint: typeof o?.hint === 'string' ? o.hint.slice(0, 40) : undefined,
        deltas: coerceSceneDeltas(o?.deltas, names),
      });
    }
    nodes.push({
      id: `n${i + 1}`,
      scene: String(n?.scene ?? '').trim().slice(0, 400) || `在${snap.location}${subScene ? `的${subScene}` : ''}，气氛渐渐有了变化。`,
      lines,
      options,
    });
  }
  return { title: String(raw?.title ?? '').trim().slice(0, 12) || '偶遇', nodes, degraded: false };
}

/** Template fallback assembled from the snapshot — never throws. */
export function templateSceneStory(cards: CastCard[], snap: WorldSnapshot, subScene: string, nodeCount: number, reason?: string): SceneStory {
  const where = `${snap.location}${subScene ? `的${subScene}` : ''}`;
  const lead = cards[0]?.name ?? '有人';
  const nodes: SceneNode[] = [];
  for (let i = 0; i < nodeCount; i++) {
    const lines: SceneLine[] = cards.slice(0, 3).map((c, idx) => ({
      who: c.name,
      text: idx === 0
        ? `（${c.name}在${where}停下脚步，看了你一眼。）${c.name}：「${i === 0 ? '你来了。' : '还在这儿？'}」`
        : `${c.name}：「${i === 0 ? '……嗯。' : '我没什么要说的。'}」`,
    }));
    nodes.push({
      id: `n${i + 1}`,
      scene: `时间约 ${String(snap.hour).padStart(2, '0')} 点，${where}，${snap.weather}。${lead}和你短暂地交谈了几句。`,
      lines,
      options: [
        { id: 'o1', text: '接话', deltas: [{ who: lead, target: 'custom_favor', amount: 1, reason: '友好回应' }] },
        { id: 'o2', text: '沉默以对', deltas: [] },
      ],
    });
  }
  return { title: '偶遇', nodes, degraded: true, reason: reason || '模板剧情（模型未参与）' };
}

let inFlight = false;

/** Generate one live, scene-grounded story. Never throws. */
export async function generateSceneStory(
  cards: CastCard[],
  snap: WorldSnapshot,
  subScene: string,
  settings: Settings,
): Promise<SceneStory> {
  const nodeCount = sceneNodeCount(settings);
  if (!cards.length) return templateSceneStory(cards, snap, subScene, nodeCount, '无在场角色');
  if (!isConfigured()) return templateSceneStory(cards, snap, subScene, nodeCount, '文字模型未配置');
  if (inFlight) return templateSceneStory(cards, snap, subScene, nodeCount, '已有剧情生成中');

  inFlight = true;
  let lastError = '';
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await chat([
          { role: 'system', content: buildSystem(cards, snap, subScene, nodeCount) },
          { role: 'user', content: `请按契约输出恰好 ${nodeCount} 个节点、全部 ${cards.map((c) => c.name).join('、')} 都参与的剧情 JSON。` },
        ], { temperature: 0.9, maxTokens: Math.min(4800, 900 + nodeCount * 520) });
        const parsed = parseJsonLoose(raw, true);
        const story = coerceScene(parsed, cards, snap, subScene, nodeCount);
        if (!story) throw new Error('剧情 JSON 未通过校验');
        return story;
      } catch (e) {
        lastError = String((e as Error)?.message ?? e);
        logger.warn(`scene story attempt ${attempt + 1} failed: ${lastError}`);
      }
    }
  } finally {
    inFlight = false;
  }
  return templateSceneStory(cards, snap, subScene, nodeCount, `模型输出未通过校验：${lastError}`);
}

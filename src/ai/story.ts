/**
 * Story fill (B1).
 *
 * The skeleton owns structure and effects; the model only fills `npcSlot` with
 * character-specific lines and may propose extra deltas. Anything that fails to
 * parse, or proposes a field outside the whitelist, falls back to the template
 * performance — the story still finishes, it just looks generic.
 */
import { Logger } from '../utils/logger.js';
import { chat, isConfigured } from '../bridge/doli.js';
import { parseJsonLoose } from './prompts.js';
import { STAGE_LABEL } from '../core/cast.js';
import { EFFECT_CAPS } from '../validate/skeleton.js';
import type { CastCard } from '../core/types.js';
import type { EffectKey, Effects, SkeletonDef } from '../validate/skeleton.js';

const logger = new Logger('StoryAI');

/** Above this node count the run is meant to be generated in segments (§8.4). */
export const NODE_SEGMENT_THRESHOLD = 6;

export const STORY_JSON_CONTRACT = `只输出一个 JSON 对象，不要 Markdown、不要解释：
{"nodes":[{"id":"n1","npcLine":"该节点的角色台词（2–4 句）","sceneAdd":"可选：补一句场景细节"}],
 "deltas":[{"target":"npc|player|custom","field":"love|lust|money|stress|tiredness|fame|bond|trust|friction","delta":数字,"reason":"剧情内依据"}]}

规则：
1. 只能填给定节点，不能增删节点或改动选项。
2. npcLine 必须贴合角色说话风格与当前关系阶段；不要替玩家决定、不要写玩家台词。
3. deltas 可留空数组；没有剧情依据不要硬加。`;

const TARGET_FIELD_MAP: Record<string, EffectKey> = {
  'npc.love': 'love',
  'npc.lust': 'lust',
  'player.money': 'money',
  'player.stress': 'mental',
  'player.tiredness': 'tiredness',
  'player.fame': 'fame',
  'custom.bond': 'bond',
  'custom.trust': 'trust',
  'custom.friction': 'friction',
};

export interface StoryFillResult {
  /** nodeId → npc line */
  lines: Record<string, string>;
  /** nodeId → extra scene sentence */
  sceneAdd: Record<string, string>;
  effects: Effects;
  degraded: boolean;
  reason?: string;
}

function buildSystem(card: CastCard, skeleton: SkeletonDef): string {
  const traits = (card.traits ?? []).map((t) => `- ${t.tag}：${t.behavior}`).join('\n') || '- 保持克制，不加戏';
  const facts = (card.facts ?? []).slice(-10).map((f) => `- ${f.key}：${f.value}`).join('\n') || '- （空）';
  const nodes = skeleton.nodes.map((n) => `- ${n.id}｜场景：${n.scene}｜占位要求：${n.npcSlot}`).join('\n');
  return `你正在为《Degrees of Lewdity》的角色「${card.name}」扩写一段既定剧情。

## 角色
性别：${card.gender}；年龄层：${card.ageBand}；身份：${card.occupation || '未设定'}
关系阶段：${STAGE_LABEL[card.relation.stage]}（好感 ${card.relation.favor}，信任 ${card.relation.trust}，摩擦 ${card.relation.friction}）
性格：
${traits}
说话风格：句长 ${card.speech.sentenceLength}；${card.speech.honorific ? '使用敬语' : '不使用敬语'}；口头禅 ${(card.speech.catchphrases ?? []).join(' / ') || '无'}
硬边界：
${(card.hardLines ?? []).map((h) => `- ${h}`).join('\n') || '- 无'}
自留事实（必须沿用）：
${facts}

## 骨架节点（结构固定，只能填台词）
${nodes}

## 禁止
- 不改动原作已定事实（家人、住处、职业经历、生死），不提前泄露未解锁剧情
- 不替玩家做选择，不宣布阶段升级，不安排时间流逝，不引入新人物/组织/事件
- 不宣称怀孕或生育

${STORY_JSON_CONTRACT}`;
}

function coerceEffects(raw: any): Effects {
  const out: Effects = {};
  const deltas = Array.isArray(raw?.deltas) ? raw.deltas : [];
  for (const d of deltas.slice(0, 8)) {
    const field = String(d?.field ?? '');
    const target = String(d?.target ?? '');
    const key = TARGET_FIELD_MAP[`${target}.${field}`] ?? (EFFECT_CAPS[field] != null ? (field as EffectKey) : null);
    const delta = Number(d?.delta ?? d?.amount);
    if (!key || !Number.isFinite(delta) || delta === 0) continue;
    const cap = EFFECT_CAPS[key];
    const clamped = Math.max(-cap, Math.min(cap, Math.trunc(delta)));
    if (clamped === 0) continue;
    out[key] = (out[key] ?? 0) + clamped;
  }
  return out;
}

/** One model-filled story at a time (B1 concurrency gate, PF-03b). */
let fillInFlight = false;

/** One call per run (B1). Returns degraded=true instead of throwing. */
export async function fillStory(card: CastCard, skeleton: SkeletonDef): Promise<StoryFillResult> {
  if (!isConfigured()) return { lines: {}, sceneAdd: {}, effects: {}, degraded: true, reason: '文字模型未配置（DOLI 与自定义均不可用）' };
  if (fillInFlight) return { lines: {}, sceneAdd: {}, effects: {}, degraded: true, reason: '并发保护：已有剧情扩写进行中' };
  fillInFlight = true;
  let lastError = '';
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await chat([
          { role: 'system', content: buildSystem(card, skeleton) },
          {
            role: 'user',
            content: skeleton.nodes.length > NODE_SEGMENT_THRESHOLD
              ? `请扩写这 ${skeleton.nodes.length} 个节点（超过 ${NODE_SEGMENT_THRESHOLD} 段，按段生成），严格按 JSON 契约回复。`
              : `请扩写这 ${skeleton.nodes.length} 个节点，严格按 JSON 契约回复。`,
          },
        ], { temperature: 0.85, maxTokens: 1400 });

        const parsed = parseJsonLoose(raw);
        if (parsed == null) {
          const text = String(raw ?? '');
          logger.warn(`story JSON parse failed — head: ${text.slice(0, 200).replace(/\s+/g, ' ')}`);
          logger.warn(`story JSON parse failed — tail: ${text.slice(-200).replace(/\s+/g, ' ')}`);
        }
        // Tolerate common model deviations: a bare array, or `lines`/`content`
        // instead of `nodes`. Still require the shape we can safely map.
        const nodes: any[] = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.nodes)
            ? parsed.nodes
            : Array.isArray(parsed?.lines)
              ? parsed.lines
              : Array.isArray(parsed?.data)
                ? parsed.data
                : [];
        if (!nodes.length) {
          const shape = parsed == null
            ? 'JSON 解析失败'
            : typeof parsed === 'object'
              ? `字段 ${Object.keys(parsed).join(',') || '空'}`
              : typeof parsed;
          throw new Error(`no nodes in answer（${shape}）`);
        }

        const lines: Record<string, string> = {};
        const sceneAdd: Record<string, string> = {};
        const knownIds = skeleton.nodes.map((x) => x.id);
        for (const n of nodes) {
          const rawId = String(n?.id ?? n?.nodeId ?? n?.node_id ?? n?.key ?? '').trim();
          // Accept "n1" and "node 1" / "节点1" spellings.
          const match = rawId.match(/(?:node\s*|节点\s*)?(\d+)/i);
          const id = knownIds.includes(rawId)
            ? rawId
            : match ? knownIds.find((x) => x === `n${match[1]}`) ?? '' : '';
          if (!id) continue;
          const line = n?.npcLine ?? n?.line ?? n?.text ?? n?.content;
          if (typeof line === 'string' && line.trim()) lines[id] = line.trim().slice(0, 300);
          const add = n?.sceneAdd ?? n?.scene ?? n?.scene_detail;
          if (typeof add === 'string' && add.trim()) sceneAdd[id] = add.trim().slice(0, 160);
        }
        // A missing line for any node means the model ignored the contract.
        if (Object.keys(lines).length < skeleton.nodes.length) {
          throw new Error(`incomplete node coverage（拿到 ${Object.keys(lines).length}/${skeleton.nodes.length} 个：${Object.keys(lines).join(',') || '无'}）`);
        }

        return { lines, sceneAdd, effects: coerceEffects(parsed), degraded: false };
      } catch (e) {
        lastError = String((e as Error)?.message ?? e);
        logger.warn(`story fill attempt ${attempt + 1} failed: ${lastError}`);
      }
    }
  } finally {
    fillInFlight = false;
  }

  return { lines: {}, sceneAdd: {}, effects: {}, degraded: true, reason: lastError ? `模型输出未通过校验：${lastError}` : '模型无有效输出' };
}

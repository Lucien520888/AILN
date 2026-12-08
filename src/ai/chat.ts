/**
 * Chat orchestration (§7 / §16).
 *
 * One generation at a time, retry once on JSON failure, then degrade to a
 * template line — never an error dialog in the player's face.
 */
import { Logger } from '../utils/logger.js';
import { chat, isConfigured } from '../bridge/doli.js';
import { buildChatSystem, buildChatMessages, coerceChatOutput, parseJsonLoose, buildCompactionPrompt } from './prompts.js';
import { MILESTONE_COMPACT_AT, MILESTONE_MAX_LENGTH } from '../core/constants.js';
import type { AiChatOutput, CastCard, Channel, ChatTurn, MemoryEntry, Milestone } from '../core/types.js';
import type { WorldSnapshot } from '../world/snapshot.js';

const logger = new Logger('ChatAI');

export interface ChatTurnRequest {
  card: CastCard;
  memory: MemoryEntry;
  snapshot: WorldSnapshot;
  playerText: string;
}

export interface ChatTurnResult {
  output: AiChatOutput;
  /** True when the answer did not come from the model. */
  degraded: boolean;
  degradedReason?: string;
}

let inFlight = false;

export function isBusy(): boolean { return inFlight; }

/** Template fallbacks — deliberately generic so a failure never looks like canon. */
const FALLBACK_LINES: Record<string, string[]> = {
  stranger: [
    '（对方礼貌地点了下头，没有多说。）',
    '（对面的人似乎在打量你，却没有开口。）',
  ],
  familiar: [
    '「你来了。」（语气平淡，但目光落在你身上。）',
    '「有事？」（把手里的事稍微放下了一点。）',
  ],
  ambiguous: [
    '「……你怎么在这个时候过来。」（侧过脸，声音比平时轻。）',
    '「嗯。」（应了一声，视线却停在你脸上没移开。）',
  ],
  together: [
    '「刚好，我也在想你会不会来。」（靠近了一步。）',
  ],
  broken: [
    '（对方看见你，表情冷了下来，转身要走。）',
  ],
};

function fallbackLine(card: CastCard): string {
  const pool = FALLBACK_LINES[card.relation.stage] ?? FALLBACK_LINES.familiar;
  return pool[Math.floor(Math.random() * pool.length)];
}

/** Crude hard-line enforcement: keyword hit → treat as a violation. */
function violatesHardLines(reply: string, hardLines: string[]): boolean {
  const keywords = hardLines
    .map((line) => line.replace(/^(禁止|不要|不能|不可以|不得|绝不)/, '').replace(/[，。；、,.;:！!？?]/g, '').trim())
    .filter((k) => k.length >= 2 && k.length <= 12);
  return keywords.some((k) => reply.includes(k));
}

export async function runChatTurn(req: ChatTurnRequest): Promise<ChatTurnResult> {
  if (inFlight) {
    return { output: { reply: '（对方还没结束手上的事，稍等一下。）', deltas: [], milestone: null }, degraded: true, degradedReason: '并发保护' };
  }

  if (!isConfigured()) {
    return { output: { reply: fallbackLine(req.card), deltas: [], milestone: null }, degraded: true, degradedReason: '文字模型未配置（DOLI 与自定义均不可用）' };
  }

  inFlight = true;
  try {
    const system = buildChatSystem(req.card, req.memory, req.snapshot);
    const messages = buildChatMessages(req.memory.recent, req.playerText);

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await chat([{ role: 'system', content: system }, ...messages], {
          temperature: 0.85,
          maxTokens: 900,
        });
        const output = coerceChatOutput(raw, fallbackLine(req.card));
        output.reply = output.reply.slice(0, 600);

        if (violatesHardLines(output.reply, req.card.hardLines ?? [])) {
          logger.warn('reply hit a hard line — regenerating');
          continue;
        }
        if (output.milestone) output.milestone = output.milestone.slice(0, MILESTONE_MAX_LENGTH);
        return { output, degraded: false };
      } catch (e) {
        logger.warn(`chat attempt ${attempt + 1} failed: ${String((e as Error)?.message ?? e)}`);
      }
    }
    return { output: { reply: fallbackLine(req.card), deltas: [], milestone: null }, degraded: true, degradedReason: '模型无有效输出' };
  } finally {
    inFlight = false;
  }
}

/** Append a turn pair and keep only the last 8 exchanges. */
export function appendTurns(recent: ChatTurn[], playerText: string, npcText: string, channel: Channel = 'meet'): ChatTurn[] {
  const now = Date.now();
  const next = [
    ...recent,
    { role: 'player' as const, text: playerText, at: now, channel },
    { role: 'npc' as const, text: npcText, at: now + 1, channel },
  ];
  return next.slice(-16); // 8 exchanges
}

/**
 * Compress milestones when they exceed the threshold (§4).
 * Falls back to "keep the newest N" when the model is unavailable.
 * The summary text comes from the model; the kept milestone objects stay intact.
 */
export async function compactMilestones(milestones: Milestone[]): Promise<{ summary: string; milestones: Milestone[] }> {
  if (milestones.length < MILESTONE_COMPACT_AT) return { summary: '', milestones };
  if (isConfigured()) {
    try {
      const raw = await chat([
        { role: 'system', content: '你是剧情编辑，只做压缩，不改写事实。' },
        { role: 'user', content: buildCompactionPrompt(milestones) },
      ], { temperature: 0.3, maxTokens: 300 });
      const text = raw.replace(/```/g, '').trim();
      if (text) return { summary: text.slice(0, 300), milestones: milestones.slice(-6) };
    } catch (e) {
      logger.warn('milestone compaction failed, keeping newest entries');
    }
  }
  return { summary: '', milestones: milestones.slice(-10) };
}

/** One-line → three candidates (§4 生成流程). */
/**
 * Full field schema for the one-liner → 3 candidates generator. The model must
 * be told exactly which keys to emit; a bare "reply with JSON" instruction
 * produced structurally invalid output and silent degradation.
 */
const CANDIDATE_SCHEMA = `你是恋爱游戏人设设计助手。根据用户的一句话，生成 3 个不同的角色候选。
只回复一个 JSON 数组，不要任何解释文字、不要 markdown 代码块。数组恰好 3 个元素，每个元素是一个对象，字段如下（未提及的字段可省略）：

- name: 字符串，角色姓名（中文）
- gender: "female" | "male" | "herm"
- ageBand: "teen" | "young" | "adult" | "mature"
- occupation: 字符串，身份职业
- home: 字符串，住处
- initialRelation: "stranger" | "acquaintance" | "crush" | "together"
- traits: 数组，1–3 项，每项 { "tag": 短标签, "behavior": 该标签对应的具体行为 }
- speech: { "sentenceLength": "short"|"medium"|"long", "honorific": 布尔, "catchphrases": [2-3个口癖], "bannedWords": [禁词] }
- background: 字符串，一句话背景
- voiceSamples: 数组，1–2 句符合语气的台词示例

示例（只作为结构参考，不要照抄内容）：
[{"name":"示例","gender":"female","ageBand":"young","occupation":"图书管理员","home":"学校","initialRelation":"stranger","traits":[{"tag":"冷淡","behavior":"话少但会默默帮忙"}],"speech":{"sentenceLength":"short","honorific":false,"catchphrases":["……","随你"],"bannedWords":[]},"background":"","voiceSamples":["……别吵。"]}]`;

function candidateName(value: any): string {
  if (!value || typeof value !== 'object') return '';
  for (const key of ['name', '姓名', '名字']) {
    const raw = value[key];
    if (typeof raw === 'string' && raw.trim()) return raw.trim().slice(0, 40);
  }
  return '';
}

function normalizeCandidate(value: any): any | null {
  const name = candidateName(value);
  if (!name) return null;
  const genderMap: Record<string, string> = {
    female: 'female', male: 'male', herm: 'herm',
    女: 'female', 女性: 'female', 男: 'male', 男性: 'male', 双性: 'herm',
  };
  const rawGender = String(value.gender ?? value['性别'] ?? '').toLowerCase();
  const gender = genderMap[rawGender] ?? genderMap[rawGender.trim()] ?? value.gender;
  const traits = Array.isArray(value.traits)
    ? value.traits.map((t: any) => (typeof t === 'string' ? { tag: t, behavior: '' } : t)).filter((t: any) => t && t.tag)
    : [];
  return { ...value, name, gender, traits };
}

function addCandidates(value: any, out: any[], depth = 0): void {
  if (!value || depth > 3) return;
  if (Array.isArray(value)) {
    for (const item of value) addCandidates(item, out, depth + 1);
    return;
  }
  if (typeof value !== 'object') return;
  const direct = normalizeCandidate(value);
  if (direct) { out.push(direct); return; }
  for (const key of ['candidates', 'characters', 'roles', 'results', 'data', '候选', '角色', '人物', '列表']) {
    if (key in value) addCandidates((value as any)[key], out, depth + 1);
  }
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') addCandidates(child, out, depth + 1);
  }
}

/** Parse a prose-wrapped or truncated candidate answer. */
export function candidatesFromText(text: string): any[] {
  if (!text) return [];
  const found: any[] = [];
  const parsed = parseJsonLoose(text);
  if (parsed) addCandidates(parsed, found);
  // A truncated array can still contain complete objects. Try every JSON
  // opener so a preamble or a partial final candidate does not kill the rest.
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '[' && ch !== '{') continue;
    const value = parseJsonLoose(text.slice(i));
    if (value) addCandidates(value, found);
  }
  const seen = new Set<string>();
  return found.filter((c) => {
    if (seen.has(c.name)) return false;
    seen.add(c.name);
    return true;
  }).slice(0, 3);
}

export async function generateCandidates(oneLiner: string): Promise<{
  candidates: any[];
  degraded: boolean;
  reason?: string;
}> {
  if (!isConfigured()) {
    return { candidates: [], degraded: true, reason: '文字模型未配置：请在设置中连接 DOLI 或填写自定义文字AI' };
  }
  try {
    const raw = await chat([
      { role: 'system', content: CANDIDATE_SCHEMA },
      { role: 'user', content: `依据这句话生成 3 个角色候选：${oneLiner}` },
    ], { temperature: 0.7, maxTokens: 2600, timeoutMs: 60000 });
    let list = candidatesFromText(raw);
    if (list.length) return { candidates: list, degraded: false };

    // Some local models answer with prose once. A shorter retry often gets a
    // clean array; the detailed schema is intentionally relaxed.
    const retryRaw = await chat([
      { role: 'system', content: '你是角色设计器。只输出 JSON 数组，恰好 3 个对象，每个对象必须有 name、gender、ageBand、occupation、home、initialRelation、traits（{tag,behavior} 数组）、background、voiceSamples。不要解释，不要代码块。' },
      { role: 'user', content: `一句话设定：${oneLiner}` },
    ], { temperature: 0.3, maxTokens: 1800, timeoutMs: 60000 });
    list = candidatesFromText(retryRaw);
    if (list.length) return { candidates: list, degraded: false };
    logger.warn(`candidate parse failed; raw=${raw.slice(0, 240)}`);
    return { candidates: [], degraded: true, reason: '模型返回内容无法解析为角色候选，请重试或手动填写' };
  } catch (e) {
    logger.error('candidate generation failed', e);
    return { candidates: [], degraded: true, reason: `模型调用失败：${(e as Error)?.message ?? '未知错误'}` };
  }
}

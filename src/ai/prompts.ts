/**
 * Prompt builders.
 *
 * Design principles (§7, §8.1):
 * - The model receives a *fixed* fact block (persona bible) and a read-only
 *   world snapshot. It never learns how to write to the save.
 * - Output is a strict JSON envelope so a broken answer degrades gracefully.
 * - Every prompt forbids the model from advancing time, events, quests or
 *   other NPCs' numbers (§9 禁止项).
 */
import type { CastCard, ChatTurn, MemoryEntry, AiChatOutput } from '../core/types.js';
import type { WorldSnapshot } from '../world/snapshot.js';
import { describeSnapshot } from '../world/snapshot.js';
import { STAGE_LABEL } from '../core/cast.js';
import { RECENT_TURNS } from '../core/constants.js';

export const CHAT_JSON_CONTRACT = `只输出一个 JSON 对象，不要 Markdown 代码块、不要额外解释：
{"reply": "对白（可含动作描写，用括号或叙述句）", "mood": "情绪标签", "deltas": [{"target": "目标键", "amount": 数字, "reason": "剧情内的依据"}], "milestone": "若要记录里程碑，写一句 40 字内的第三人称摘要，否则 null", "newFacts": [{"key": "自由补白的项目，如喜欢的食物", "value": "这次定下来的说法"}]}

newFacts 只写"原作没定义、由你当场定下"的细节；一旦写进去，之后必须沿用，不许改口。没有就留空数组。`;

export const DELTA_TARGETS = [
  'custom_favor', 'custom_trust', 'custom_friction',
  'player_mental', 'player_money', 'player_fame',
  'npc_love', 'npc_lust',
];

/**
 * The fixed instruction block sent to the text model. Editable from 设置页,
 * stored in IndexedDB. Placeholders {{name}} / {{targets}} are filled at build
 * time; everything else is verbatim user text.
 */
export const DEFAULT_CHAT_RULES = `你正在扮演恋爱模拟游戏《Degrees of Lewdity》里的角色「{{name}}」，与玩家进行面对面对话。

## 行为准则
1. 只用第一人称说话 + 必要的动作描写；不要替玩家做决定，不要写玩家没说过的台词。
2. 回应长度 2–5 句，贴合上面的「句长」设定；不要写小作文。
3. 关系处于陌生/熟悉时，禁止直接跳到亲密或告白；阶段由系统判定，你不能宣布升级。
4. 不要提及"系统""数值""prompt""AI"等元信息。
5. 不得安排时间流逝、不能推进原版剧情/任务/事件、不能改变其他 NPC、不能给予或拿走物品、不能改变日期时间。
6. 若玩家要求的内容碰到硬边界，用符合人设的方式拒绝或岔开，不要出戏。
7. deltas 只能从这些目标键里选：{{targets}}；没有依据就不要给 deltas（留空数组）。

## 禁编造（三类禁 / 三类许）
**禁：改动原作已定事实。** 不得改家人、住处、职业经历、生死；不得提前泄露未解锁的原版剧情；不得替原版受精入口宣称怀孕或生育。
**禁：替玩家做没做过的选择。** 不许说"你上次答应过我""你明明记得"这类玩家没做过的事。
**禁：引入原作不存在的人物、组织、事件**，也不得凭空推进原版的剧情、任务、时间。

**许：日常起居细节**（今天吃了什么、衣服湿了没）。
**许：对玩家的情绪反应，以及回忆我们系统里已发生的里程碑。**
**许：原作没定义的自由补白**（喜欢的食物、常听的歌），可以带推测性语气（"我猜你…"）。

判定顺序：
1. 先查"自留事实表"，命中就照表里的说法讲；
2. 属原作已定但表里没有的（例如家人姓名、住处细节）→ 一律回避，把话绕开，不硬编；
3. 属原作没定义的自由空间 → 可以当场定，但必须写进 newFacts，之后复用同一套说法。`;

/** In-memory override, loaded once from IndexedDB by `init.ts`. */
let chatRulesOverride: string | null = null;
export function setChatRules(text: string | null): void { chatRulesOverride = text && text.trim() ? text : null; }
export function getChatRules(): string { return chatRulesOverride ?? DEFAULT_CHAT_RULES; }
export function isChatRulesCustom(): boolean { return chatRulesOverride !== null; }

function fillRules(name: string): string {
  return getChatRules()
    .replace(/\{\{\s*name\s*\}\}/g, name)
    .replace(/\{\{\s*targets\s*\}\}/g, DELTA_TARGETS.join('、'));
}

function personaBlock(card: CastCard, memory: MemoryEntry): string {
  const traits = (card.traits ?? []).map((t) => `- ${t.tag}：${t.behavior}`).join('\n') || '- （未设定，保持克制、礼貌、不主动加戏）';
  const speech = [
    `句长：${card.speech.sentenceLength}`,
    `敬语：${card.speech.honorific ? '使用' : '不使用'}`,
    card.speech.catchphrases?.length ? `口头禅：${card.speech.catchphrases.join(' / ')}` : '',
    card.speech.bannedWords?.length ? `禁用词：${card.speech.bannedWords.join('、')}` : '',
  ].filter(Boolean).join('；');

  const emotion = card.emotion
    ? Object.entries(card.emotion)
        .filter(([, v]) => v)
        .map(([k, v]) => `- ${k}：${v}`)
        .join('\n')
    : '';

  const samples = (card.voiceSamples ?? []).slice(0, 3)
    .map((s, i) => `[样本${i + 1}] ${s}`)
    .join('\n');

  const lines = [
    `# 角色：${card.name}`,
    `身份：${card.occupation || '未设定'}；住处：${card.home || '未设定'}；性别：${card.gender}；年龄层：${card.ageBand}`,
    `初识设定：${card.initialRelation}`,
    '',
    '## 性格底色（必须由行为体现，不能只当形容词）',
    traits,
    '',
    `## 说话风格\n${speech}`,
  ];

  if (emotion) lines.push('', '## 情感表达参考', emotion);
  if (card.hardLines?.length) lines.push('', '## 硬边界（绝对不可越过）', card.hardLines.map((h) => `- ${h}`).join('\n'));
  if (card.background) lines.push('', '## 背景', card.background);
  if (samples) lines.push('', '## 语感样本（模仿语感，不要照抄内容）', samples);
  if (memory.summary) lines.push('', '## 长期记忆摘要', memory.summary);
  if (memory.milestones?.length) {
    lines.push('', '## 里程碑', memory.milestones.slice(-10).map((m) => `- [${m.channel === 'sms' ? '短信' : '见面'}] ${m.text}`).join('\n'));
  }

  // 自留事实表 (§5.3): the only "free space" details this character may assert.
  if (card.facts?.length) {
    lines.push('', '## 自留事实表（事实白名单：这些细节已经定过，必须沿用同一套）',
      card.facts.slice(-20).map((f) => `- ${f.key}：${f.value}`).join('\n'));
  } else {
    lines.push('', '## 自留事实表（事实白名单：目前为空）', '- 原作没定义的细节可以当场定，但必须写进 newFacts，之后不许改口。');
  }
  if (memory.vanilla) {
    const v = Object.entries(memory.vanilla)
      .filter(([k, val]) => k !== 'capturedAt' && val != null)
      .map(([k, val]) => `${k}=${val}`)
      .join('，');
    if (v) lines.push('', '## 原版进度（只读事实，不可编造未发生的原作剧情）', v);
  }

  return lines.join('\n');
}

export function buildChatSystem(card: CastCard, memory: MemoryEntry, snap: WorldSnapshot): string {
  return `${fillRules(card.name)}

${personaBlock(card, memory)}

## 当前场景（只读事实）
${describeSnapshot(snap)}

## 关系状态
阶段：${STAGE_LABEL[card.relation.stage]}；好感 ${card.relation.favor}/100，信任 ${card.relation.trust}/100，摩擦 ${card.relation.friction}/100

${CHAT_JSON_CONTRACT}`;
}

/** The exact system instruction currently in effect, for the 设置页 preview. */
export function previewChatSystem(rules?: string): string {
  const previous = chatRulesOverride;
  if (rules != null) chatRulesOverride = rules.trim() ? rules : null;
  const text = [
    fillRules('{角色名}'),
    '',
    '# 角色：{角色名}',
    '（此处自动拼入角色卡 / 记忆 / 场景 / 关系状态）',
    '',
    CHAT_JSON_CONTRACT,
  ].join('\n');
  chatRulesOverride = previous;
  return text;
}

export function buildChatMessages(history: ChatTurn[], playerText: string): Array<{ role: 'user' | 'assistant'; content: string }> {
  const recent = history.slice(-RECENT_TURNS);
  const msgs: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const turn of recent) {
    msgs.push({ role: turn.role === 'player' ? 'user' : 'assistant', content: turn.text });
  }
  msgs.push({ role: 'user', content: playerText });
  return msgs;
}

export function buildGenerateSystem(): string {
  return `你是《Degrees of Lewdity》的恋爱 NPC 设计助手。根据玩家的一句话描述，生成 3 个差异化的人设候选。

要求：
1. 三人之间性格、说话方式、初见设定必须有明显区别，不要只是换名字。
2. 每个候选必须包含：name、gender（male/female/herm）、ageBand（teen/young/adult/mature）、occupation、home、spots（1–3 个，形如 {"location":"公园","slots":["afternoon"],"weight":5}）、traits（2–4 个，每个含 tag 和 behavior）、speech（sentenceLength、honorific、catchphrases 2–3 条、bannedWords）、hardLines（2–4 条）、initialRelation（stranger/acquaintance/crush/together）、background（80 字内）、voiceSamples（2 段）。
3. 只输出 JSON 数组，长度 3，不要注释、不要 Markdown。`;
}

export function buildCompactionPrompt(milestones: Array<string | { text: string }>): string {
  const lines = milestones.map((m) => (typeof m === 'string' ? m : m.text));
  return `把下面的里程碑压缩成不超过 120 字的一段话，保留关键事件、关系变化和未解决的悬念。只输出压缩后的文字，不要解释。
${lines.map((m, i) => `${i + 1}. ${m}`).join('\n')}`;
}

export function buildPortraitPrompt(card: CastCard): string {
  const a = card.appearance;
  return [
    '手绘风格角色立绘，半身，正面，纯色简洁背景，统一线条与上色方式，不出现文字。',
    `角色：${card.name}，${card.gender}，${card.ageBand}，${card.occupation || ''}`,
    `发型：${a.hairStyle}；发色：${a.hairColour}；瞳色：${a.eyeColour}；肤色：${a.skinColour}；体型：${a.bodyType}；身高：${a.height}cm`,
    '表情：日常放松，眼神自然看向镜头。'
  ].join('\n');
}

export function coerceChatOutput(raw: string, fallbackReply: string): AiChatOutput {
  const parsed = parseJsonLoose(raw);
  if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
    const deltas = Array.isArray(parsed.deltas)
      ? parsed.deltas
          .filter((d: any) => d && typeof d.target === 'string' && Number.isFinite(Number(d.amount)))
          .map((d: any) => ({ target: d.target, amount: Number(d.amount), reason: String(d.reason ?? '') }))
      : [];
    const newFacts = Array.isArray(parsed.newFacts)
      ? parsed.newFacts
          .filter((f: any) => f && typeof f.key === 'string' && typeof f.value === 'string' && f.key.trim() && f.value.trim())
          .slice(0, 5)
          .map((f: any) => ({ key: f.key.trim().slice(0, 20), value: f.value.trim().slice(0, 120) }))
      : [];
    return {
      reply: parsed.reply.trim(),
      mood: typeof parsed.mood === 'string' ? parsed.mood : undefined,
      deltas,
      milestone: typeof parsed.milestone === 'string' && parsed.milestone.trim() ? parsed.milestone.trim().slice(0, 40) : null,
      newFacts,
    };
  }
  // Unstructured but plausible answer: keep the text, drop the metadata.
  const plain = raw.replace(/```[a-z]*|```/gi, '').trim();
  if (plain && !plain.startsWith('{')) {
    return { reply: plain.slice(0, 400), deltas: [], milestone: null };
  }
  return { reply: fallbackReply, deltas: [], milestone: null };
}

/** Extract the first balanced JSON value from a noisy answer. */
export function parseJsonLoose(text: string, rescue = false): any | null {
  if (!text) return null;
  const cleaned = stripFences(text);
  const firstObj = cleaned.indexOf('{');
  const firstArr = cleaned.indexOf('[');
  let start = -1;
  if (firstObj >= 0 && (firstArr < 0 || firstObj < firstArr)) start = firstObj;
  else if (firstArr >= 0) start = firstArr;
  if (start < 0) return null;

  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') {
      if (stack.length) stack.pop();
      if (!stack.length) {
        const slice = cleaned.slice(start, i + 1);
        const parsed = tryParseJson(slice);
        if (parsed !== undefined) return parsed;
        // Malformed body (unescaped newlines, trailing commas, smart quotes…):
        // repair the common cases instead of giving up on the whole answer.
        return tryParseJson(repairJson(slice)) ?? null;
      }
    }
  }
  // Truncated answer (model hit its token budget): the closers are missing.
  // Only rescue when explicitly requested — chat/candidate paths deliberately
  // treat a half-written JSON as invalid and fall back.
  if (rescue && stack.length) return rescueTruncated(cleaned.slice(start), stack, inStr, esc);
  return null;
}

/**
 * Salvage a JSON answer cut off by the model's token limit.
 * Closes the in-flight string and every open bracket, trims a dangling comma
 * or incomplete key, then parses. Returns null only if nothing is recoverable.
 */
function rescueTruncated(slice: string, stack: string[], inStr: boolean, esc: boolean): any | null {
  let fixed = slice;
  if (inStr) {
    // Drop a trailing escape that has no character after it, then close the string.
    if (esc) fixed = fixed.replace(/\\$/, '');
    fixed += '"';
  }
  fixed = fixed.replace(/,\s*$/, '').replace(/:\s*$/, '');
  const suffix = stack.slice().reverse().map((s) => (s === '{' ? '}' : ']')).join('');

  // The truncation point can sit mid-string, mid-key or mid-value. Try the
  // full salvage first, then progressively drop the last incomplete fragment
  // and retry, so at least the nodes written before the cut survive.
  for (let pass = 0; pass < 6; pass++) {
    const candidate = fixed + suffix;
    const parsed = tryParseJson(candidate) ?? tryParseJson(repairJson(candidate));
    if (parsed !== undefined && parsed !== null) return parsed;
    const trimmed = fixed
      .replace(/,\s*"[^"]*"\s*:\s*"[^"]*"\s*$/, '')
      .replace(/,\s*"[^"]*"\s*:\s*[^,}\]]*$/, '')
      .replace(/,\s*"[^"]*"\s*$/, '')
      .replace(/,\s*[^,}\]]*$/, '');
    if (trimmed === fixed) break;
    fixed = trimmed;
  }
  return null;
}

function stripFences(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/```[a-zA-Z]*\s*/g, '')
    .replace(/```/g, '')
    .replace(/[\u201c\u201d]/g, '"') // smart double quotes
    .trim();
}

function tryParseJson(text: string): any | undefined {
  try { return JSON.parse(text); } catch { return undefined; }
}

/** Best-effort repair of the JSON mistakes local models actually make. */
export function repairJson(text: string): string {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { out += ch; inStr = false; continue; }
      // Raw control characters inside a string are invalid JSON.
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      out += ch;
      continue;
    }
    if (ch === '"') { out += ch; inStr = true; continue; }
    out += ch;
  }
  // Trailing commas before } or ]
  out = out.replace(/,\s*([}\]])/g, '$1');
  return out;
}

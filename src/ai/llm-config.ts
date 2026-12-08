/**
 * Browser-level LLM configuration (never travels with the save).
 *
 * - Text model: either reuse DOLI's config, or a standalone OpenAI-compatible
 *   endpoint configured here (works with no DOLI installed).
 * - Chat system instruction: optional override of the built-in rules.
 */
import { IDB_TEXT_KEY, IDB_PROMPT_KEY } from '../core/constants.js';
import { idbGet, idbSet } from '../utils/idb.js';
import { DEFAULT_CHAT_RULES, setChatRules, getChatRules } from './prompts.js';

export type TextModelMode = 'doli' | 'custom';

export interface TextModelConfig {
  mode: TextModelMode;
  apiUrl: string;
  apiKey: string;
  modelName: string;
  requestTimeoutMs: number;
}

export function defaultTextModelConfig(): TextModelConfig {
  return { mode: 'doli', apiUrl: '', apiKey: '', modelName: '', requestTimeoutMs: 20000 };
}

/** localStorage mirror of the text config, for synchronous reads before IDB is ready. */
const TEXT_SYNC_KEY = 'ailn.textConfig';

function normalise(cfg: Partial<TextModelConfig> | null | undefined): TextModelConfig {
  if (!cfg) return defaultTextModelConfig();
  return {
    mode: cfg.mode === 'custom' ? 'custom' : 'doli',
    apiUrl: String(cfg.apiUrl ?? ''),
    apiKey: String(cfg.apiKey ?? ''),
    modelName: String(cfg.modelName ?? ''),
    requestTimeoutMs: Number(cfg.requestTimeoutMs) || 20000,
  };
}

function readSyncMirror(): TextModelConfig | null {
  try {
    const raw = (window as any)?.localStorage?.getItem(TEXT_SYNC_KEY);
    if (!raw) return null;
    return normalise(JSON.parse(raw));
  } catch { return null; }
}

function writeSyncMirror(cfg: TextModelConfig): void {
  try { (window as any)?.localStorage?.setItem(TEXT_SYNC_KEY, JSON.stringify(cfg)); } catch { /* private mode */ }
}

export async function loadTextModelConfig(): Promise<TextModelConfig> {
  try {
    const cfg = await idbGet<Partial<TextModelConfig>>(IDB_TEXT_KEY);
    // Prefer the newer of IDB / mirror so a just-saved config is never lost by
    // an in-flight reload. The mirror also covers IDB unavailable at earlyload.
    const result = cfg ? normalise(cfg) : (readSyncMirror() ?? defaultTextModelConfig());
    writeSyncMirror(result);
    return result;
  } catch {
    return readSyncMirror() ?? defaultTextModelConfig();
  }
}

export async function saveTextModelConfig(cfg: TextModelConfig): Promise<void> {
  const value = normalise(cfg);
  // Update sync accessors BEFORE awaiting IDB so the new mode is effective
  // immediately, even if IndexedDB is slow or unavailable.
  writeSyncMirror(value);
  textCache = value;
  try { await idbSet(IDB_TEXT_KEY, value); } catch { /* IDB optional; mirror is authoritative fallback */ }
}

/** Loaded at earlyload + storyready; sync getters let existing call sites stay unchanged. */
let textCache: TextModelConfig | null = null;
export async function loadTextConfigCache(): Promise<TextModelConfig> {
  textCache = await loadTextModelConfig();
  return textCache;
}
export function getCachedTextConfig(): TextModelConfig {
  // Sync mirror first: always available, even before any async load completes.
  return textCache ?? readSyncMirror() ?? defaultTextModelConfig();
}

// ── system prompt override ──

export async function loadChatRules(): Promise<string> {
  try {
    const value = await idbGet<string>(IDB_PROMPT_KEY);
    setChatRules(value && typeof value === 'string' ? value : null);
    return getChatRules();
  } catch {
    setChatRules(null);
    return DEFAULT_CHAT_RULES;
  }
}

export async function saveChatRules(text: string): Promise<void> {
  const value = text.trim();
  if (!value || value === DEFAULT_CHAT_RULES) {
    try { await idbSet(IDB_PROMPT_KEY, null); } catch { /* ignore */ }
    setChatRules(null);
  } else {
    await idbSet(IDB_PROMPT_KEY, value);
    setChatRules(value);
  }
}

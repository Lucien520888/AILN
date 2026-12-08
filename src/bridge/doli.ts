/**
 * DOLI bridge — reuse DOLI's text model config, with a standalone fallback.
 *
 * Modes (set in 设置页 → 文字AI配置):
 *  - `doli`   : read-only reuse of DOLI's config / client (one source of truth).
 *  - `custom` : call an OpenAI-compatible endpoint configured in this mod,
 *               so the AI still works when DOLI is not installed.
 * If neither is configured, every AI entry point degrades to a template path.
 */
import { Logger } from '../utils/logger.js';
import { getCachedTextConfig } from '../ai/llm-config.js';
import { nativeStringify, safeFetch } from '../utils/safe-json.js';

const logger = new Logger('DoliBridge');

export interface DoliTextConfig {
  apiUrl: string;
  apiKey: string;
  modelName: string;
  requestTimeoutMs: number;
  /** Where the config came from — shown in 设置页. */
  source?: 'doli' | 'custom';
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

function getDoli(): any {
  try { return (window as any).doli ?? null; } catch { return null; }
}

export function isDoliAvailable(): boolean {
  const doli = getDoli();
  return !!doli?.runtime?.llm && !!doli?.runtime?.settings?.get;
}

function readDoliConfig(): DoliTextConfig | null {
  if (!isDoliAvailable()) return null;
  try {
    const cfg = getDoli().runtime.settings.get();
    if (!cfg?.apiUrl || !cfg?.apiKey || !cfg?.modelName) return null;
    return {
      apiUrl: cfg.apiUrl,
      apiKey: cfg.apiKey,
      modelName: cfg.modelName,
      requestTimeoutMs: Number(cfg.requestTimeoutMs) || 20000,
      source: 'doli',
    };
  } catch (e) {
    logger.warn('Failed to read DOLI settings');
    return null;
  }
}

/** Effective text config: custom mode wins, otherwise DOLI. */
export function getTextConfig(): DoliTextConfig | null {
  const cached = getCachedTextConfig();
  if (cached.mode === 'custom' && cached.apiUrl && cached.apiKey && cached.modelName) {
    return {
      apiUrl: cached.apiUrl,
      apiKey: cached.apiKey,
      modelName: cached.modelName,
      requestTimeoutMs: cached.requestTimeoutMs || 20000,
      source: 'custom',
    };
  }
  return readDoliConfig();
}

export function isConfigured(): boolean { return getTextConfig() !== null; }

export type TextStatus = 'ok' | 'ok-custom' | 'no-doli' | 'unconfigured';
export function describeStatus(): TextStatus {
  const cfg = getTextConfig();
  if (!cfg) return isDoliAvailable() ? 'unconfigured' : 'no-doli';
  return cfg.source === 'custom' ? 'ok-custom' : 'ok';
}

/** OpenAI-compatible chat call for the standalone (no-DOLI) path. */
async function chatStandalone(cfg: DoliTextConfig, messages: ChatMessage[], opts: ChatOptions, signal: AbortSignal): Promise<string> {
  const body = nativeStringify({
    model: cfg.modelName,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    temperature: opts.temperature ?? 0.8,
    max_tokens: opts.maxTokens ?? 900,
  });
  const url = cfg.apiUrl.replace(/\/+$/, '') + '/chat/completions';
  const res = await safeFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body,
    signal,
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
  const json = await res.json() as any;
  const text = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text;
  if (typeof text !== 'string') throw new Error('LLM response has no content');
  return text;
}

/** Single-shot text generation. Throws when unavailable — callers must catch. */
export async function chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
  const cfg = getTextConfig();
  if (!cfg) throw new Error('Text model unavailable (no DOLI and no custom config)');

  const controller = new AbortController();
  const timeout = opts.timeoutMs ?? cfg.requestTimeoutMs;
  const timer = setTimeout(() => controller.abort(), Math.max(5000, timeout));

  try {
    if (cfg.source === 'custom') {
      return await chatStandalone(cfg, messages, opts, controller.signal);
    }
    const doli = getDoli();
    if (!doli?.runtime?.llm) throw new Error('DOLI LLM client unavailable');
    let text: unknown;
    try {
      text = await doli.runtime.llm.chat(
        messages,
        {
          apiUrl: cfg.apiUrl,
          apiKey: cfg.apiKey,
          modelName: cfg.modelName,
          toolTimeoutMs: 5000,
          requestTimeoutMs: timeout,
        },
        controller.signal,
        { temperature: opts.temperature, maxTokens: opts.maxTokens },
      );
    } catch (e: any) {
      // axios/AI-SDK abort on timeout surfaces as "The user aborted a request."
      // Translate it into an actionable message instead of a raw library string.
      const rawMsg = String(e?.message ?? '');
      if (/abort|cancel|timeout/i.test(rawMsg) || e?.code === 'ECONNABORTED') {
        throw new Error(`模型响应超时（超过 ${Math.round(timeout / 1000)} 秒）。可重试，或在设置里增大请求超时。`);
      }
      // DOLI wraps AI SDK errors into LLMError with a localised generic message
      // ("发生未知错误"). Surface the raw fields so failures can be diagnosed.
      const parts = [
        e?.type ? `type=${e.type}` : '',
        e?.statusCode != null ? `status=${e.statusCode}` : '',
        e?.message ? `msg=${e.message}` : '',
        e?.detail ? `detail=${String(e.detail).slice(0, 200)}` : '',
      ].filter(Boolean);
      logger.warn(`DOLI chat failed: ${parts.join(' | ') || String(e)}`);
      throw new Error(parts.join(' | ') || String(e));
    }
    return typeof text === 'string' ? text : String(text ?? '');
  } finally {
    clearTimeout(timer);
  }
}

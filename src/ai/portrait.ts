/**
 * Portrait pipeline (§11).
 *
 * - One 256px webp thumbnail per character, stored in the save (~20KB).
 * - The prompt is derived from the card's appearance — the player never
 *   re-describes the character.
 * - Image model config is separate from DOLI's text model (§3) and stored in
 *   IndexedDB because it holds a key.
 */
import { Logger } from '../utils/logger.js';
import { idbGet, idbSet } from '../utils/idb.js';
import { IDB_IMAGE_KEY } from '../core/constants.js';
import { nativeStringify, safeFetch } from '../utils/safe-json.js';
import { buildPortraitPrompt } from '../ai/prompts.js';
import type { CastCard } from '../core/types.js';

const logger = new Logger('Portrait');

export interface ImageConfig {
  apiUrl: string;
  apiKey: string;
  modelName: string;
}

export async function loadImageConfig(): Promise<ImageConfig | null> {
  try {
    const cfg = await idbGet<ImageConfig>(IDB_IMAGE_KEY);
    if (!cfg?.apiUrl || !cfg?.apiKey || !cfg?.modelName) return null;
    return cfg;
  } catch {
    return null;
  }
}

export async function saveImageConfig(cfg: ImageConfig): Promise<void> {
  await idbSet(IDB_IMAGE_KEY, cfg);
}

export const THUMB_SIZE = 256;

/** Generate one thumbnail as `data:image/webp;base64,…`; null on any failure. */
export async function generateThumb(card: CastCard): Promise<string | null> {
  const cfg = await loadImageConfig();
  if (!cfg) {
    logger.info('image model not configured');
    return null;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 60_000) : null;
  try {
    const makeBody = (withB64: boolean): string => nativeStringify({
      model: cfg.modelName,
      prompt: buildPortraitPrompt(card),
      n: 1,
      size: '512x512',
      ...(withB64 ? { response_format: 'b64_json' } : {}),
    });
    const url = cfg.apiUrl.replace(/\/+$/, '') + '/images/generations';
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` };
    let res = await safeFetch(url, {
      method: 'POST', headers, body: makeBody(true), signal: controller?.signal,
    });
    // 部分 OpenAI 兼容服务不支持 response_format=b64_json，会直接 400/422。
    // 这时退回普通请求，按 data[0].url 取图，避免按钮看起来完全没反应。
    if (!res.ok && (res.status === 400 || res.status === 422)) {
      res = await safeFetch(url, {
        method: 'POST', headers, body: makeBody(false), signal: controller?.signal,
      });
    }
    if (!res.ok) {
      logger.warn(`portrait HTTP ${res.status}`);
      return null;
    }
    const json = await res.json() as any;
    const first = json?.data?.[0];
    const src = first?.b64_json ? `data:image/png;base64,${first.b64_json}` : first?.url;
    if (!src) {
      logger.warn('portrait response has no image');
      return null;
    }
    return await downscale(src, THUMB_SIZE);
  } catch (e) {
    logger.error('portrait generation failed', e);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Draw any image source onto a 256px square canvas and export as webp. */
export async function downscale(src: string, size: number): Promise<string | null> {
  const img = await loadImage(src);
  if (!img) return null;

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Cover-crop to keep the subject centred without distortion.
  const scale = Math.max(size / img.width, size / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);

  for (const quality of [0.82, 0.7, 0.55]) {
    const data = canvas.toDataURL('image/webp', quality);
    if (!data.startsWith('data:image/webp')) {
      // Browser without webp encoding — fall back to jpeg, still compact.
      return canvas.toDataURL('image/jpeg', quality);
    }
    if (data.length < 40000) return data;
  }
  return canvas.toDataURL('image/webp', 0.45);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

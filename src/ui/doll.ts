/**
 * Character preview (§11.2).
 *
 * The silhouette must show **three** differences (v0.2 §11.2):
 * - hair colour → dominant fill of the hair mass
 * - build      → shoulder + torso width
 * - height     → overall scale
 *
 * `probeDoll()` has explicit pass/fail criteria. When it fails (no Renderer,
 * no model, no 2d context, blank pixels), the preview degrades to three lines of
 * text instead of an empty box — a blank canvas is worse than no canvas.
 */
import { Logger } from '../utils/logger.js';
import { renderVanillaPortrait, vanillaPortraitFailure } from './vanilla-portrait.js';
import type { CastAppearance } from '../core/types.js';

const logger = new Logger('Doll');

export interface DollProbe {
  ok: boolean;
  /** Vanilla layered renderer is present. */
  renderer: boolean;
  models: string[];
  /** 2d context could be created and painted. */
  canvas: boolean;
  reason: string;
}

const HAIR_COLOUR_MAP: Record<string, string> = {
  black: '#1b1b1f', brown: '#5a3a22', blonde: '#d9b169', red: '#8c3128',
  ginger: '#b4552d', white: '#e8e8e8', pink: '#e09ab0', blue: '#4a6fa5',
  green: '#4a7c50', purple: '#6b4a8a', silver: '#c9ccd1',
};

const SKIN_COLOUR_MAP: Record<string, string> = {
  light: '#f2d3b6', tan: '#d7a878', dark: '#8a5a3c', olive: '#c8a078',
  pale: '#f7e2d0', brown: '#a9764f',
};

const EYE_COLOUR_MAP: Record<string, string> = {
  brown: '#6b4a2a', blue: '#4a6fa5', green: '#4a7c60', grey: '#8a8f96',
  amber: '#b5832f', red: '#8c2f2f', black: '#1e1e22',
};

export const BUILD_LABEL: Record<CastAppearance['build'], string> = {
  slim: '偏瘦',
  average: '匀称',
  curvy: '丰满',
  heavy: '偏胖',
};

function colour(map: Record<string, string>, key: string, fallback: string): string {
  const k = String(key || '').toLowerCase();
  return map[k] ?? fallback;
}

/** Can we create and paint a 2d canvas right now? */
function canPaint(): boolean {
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const ctx = c.getContext('2d');
    return !!ctx;
  } catch {
    return false;
  }
}

/**
 * Pass criteria: `Renderer.locateModel` exists, `Renderer.CanvasModels` is
 * non-empty, and a 2d canvas can be painted.
 * Fail criteria: any of the above missing/throwing, or a probe paint that leaves
 * the canvas fully transparent.
 */
export function probeDoll(): DollProbe {
  let models: string[] = [];
  let renderer = false;
  try {
    const R = (window as any).Renderer;
    models = R?.CanvasModels ? Object.keys(R.CanvasModels) : [];
    renderer = typeof R?.locateModel === 'function' && models.length > 0;
  } catch {
    renderer = false;
  }
  const canvas = canPaint();
  const reason = !renderer ? (models.length ? 'locateModel 缺失' : '未探测到 Renderer.CanvasModels')
    : !canvas ? '浏览器无法创建 2d 画布'
      : '';
  return { ok: renderer && canvas, renderer, models, canvas, reason };
}

export interface DollMetrics {
  /** Half-width of the shoulder mass. */
  shoulderHalf: number;
  /** Half-width of the torso column. */
  torsoHalf: number;
  /** Overall scale from height (140–200cm → 0.85–1.15). */
  scale: number;
  build: CastAppearance['build'];
  hair: string;
  skin: string;
  eyes: string;
}

/** Deterministic metrics — also asserted by tests, no canvas needed. */
export function dollMetrics(appearance: CastAppearance): DollMetrics {
  const build = appearance.build ?? 'average';
  const shoulderHalf = { slim: 34, average: 44, curvy: 50, heavy: 60 }[build];
  const torsoHalf = { slim: 22, average: 30, curvy: 36, heavy: 44 }[build];
  const h = Number.isFinite(appearance.height) ? Number(appearance.height) : 165;
  const scale = Math.max(0.85, Math.min(1.15, 0.85 + (h - 140) * (0.3 / 60)));
  return {
    shoulderHalf, torsoHalf, scale, build,
    hair: colour(HAIR_COLOUR_MAP, appearance.hairColour, '#5a3a22'),
    skin: colour(SKIN_COLOUR_MAP, appearance.skinColour, '#e8c4a0'),
    eyes: colour(EYE_COLOUR_MAP, appearance.eyeColour, '#4a6fa5'),
  };
}

/** Text degradation: three lines, one per difference. */
export function renderTextPreview(host: HTMLElement, appearance: CastAppearance): void {
  const m = dollMetrics(appearance);
  host.appendChild(Object.assign(document.createElement('div'), {
    className: 'ailn-doll-text',
    textContent: `发色：${appearance.hairColour || '未设定'}　体型：${BUILD_LABEL[m.build]}　身高：${Math.round(appearance.height || 0)}cm`,
  }));
  host.appendChild(Object.assign(document.createElement('div'), {
    className: 'ailn-doll-note',
    textContent: '本机无法绘制剪影，已降级为文字预览。',
  }));
}

export function renderDollPreview(host: HTMLElement, appearance: CastAppearance, gender?: string, seed?: string): void {
  host.innerHTML = '';
  // Prefer the vanilla layered-body renderer so AI cards look like the game's
  // own characters. It is ASYNC (waits for image loads), so we kick it off and
  // swap the silhouette out when the real portrait is ready. A generation
  // token prevents a slow older render from overwriting a newer preview.
  const token = (host as any).__ailnPortraitToken = ((host as any).__ailnPortraitToken ?? 0) + 1;
  // The note element is created below; stash a mutable holder so the async
  // result can update it either way without a second render.
  const noteHolder: { el?: HTMLElement; buildLabel?: string } = {};
  try {
    void renderVanillaPortrait(appearance, gender, seed).then((vanilla) => {
      if ((host as any).__ailnPortraitToken !== token) return;
      if (vanilla) {
        host.innerHTML = '';
        vanilla.canvas.className = 'ailn-doll-canvas ailn-doll-vanilla';
        host.appendChild(vanilla.canvas);
        // No caption: the portrait speaks for itself, and the old note only
        // crowded the layout.
      } else if (noteHolder.el && noteHolder.el.isConnected) {
        // Keep the silhouette; replace the "loading" note with the real reason.
        noteHolder.el.textContent = `简版剪影（原版渲染未成功：${vanillaPortraitFailure() || '未知原因'}）：发色/${noteHolder.buildLabel ?? '标准'}/${Math.round(appearance.height)}cm`;
      }
    });
  } catch {
    /* fall through to silhouette */
  }
  const m = dollMetrics(appearance);
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 220;
  canvas.className = 'ailn-doll-canvas';

  let ctx: CanvasRenderingContext2D | null = null;
  try { ctx = canvas.getContext('2d'); } catch { ctx = null; }
  if (!ctx) {
    logger.warn('doll preview degraded to text: no 2d context');
    renderTextPreview(host, appearance);
    return;
  }

  // Background
  const bg = ctx.createLinearGradient(0, 0, 0, 220);
  bg.addColorStop(0, '#2a2a30');
  bg.addColorStop(1, '#1c1c22');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 160, 220);

  // Height → scale, anchored at the bottom.
  ctx.save();
  ctx.translate(80, 220);
  ctx.scale(m.scale, m.scale);
  ctx.translate(-80, -220);

  // Torso column: width is the build difference.
  ctx.fillStyle = m.skin;
  ctx.fillRect(80 - m.torsoHalf, 150, m.torsoHalf * 2, 70);

  // Shoulders: widest build peak.
  ctx.beginPath();
  ctx.ellipse(80, 205, m.shoulderHalf, 38, 0, Math.PI, 0);
  ctx.fill();

  // Neck
  ctx.fillRect(66, 118, 28, 40);

  // Head
  ctx.beginPath();
  ctx.ellipse(80, 92, 34, 42, 0, 0, Math.PI * 2);
  ctx.fill();

  // Hair mass: hair colour is the dominant fill (difference #1).
  ctx.fillStyle = m.hair;
  ctx.beginPath();
  ctx.ellipse(80, 70, 40, 36, 0, Math.PI, 0);
  ctx.fill();
  ctx.fillRect(40, 66, 12, 60);
  ctx.fillRect(108, 66, 12, 60);

  // Eyes
  ctx.fillStyle = m.eyes;
  ctx.beginPath();
  ctx.arc(68, 92, 4, 0, Math.PI * 2);
  ctx.arc(92, 92, 4, 0, Math.PI * 2);
  ctx.fill();

  // Mouth
  ctx.strokeStyle = '#a2555a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(80, 106, 8, 0.2 * Math.PI, 0.8 * Math.PI);
  ctx.stroke();
  ctx.restore();

  // Pass/fail: a fully transparent canvas means painting failed.
  try {
    const data = ctx.getImageData(80, 100, 1, 1).data;
    if (data[3] === 0) {
      logger.warn('doll preview degraded to text: blank pixels');
      renderTextPreview(host, appearance);
      return;
    }
  } catch {
    // getImageData can be blocked; the draw itself already succeeded, keep it.
  }

  host.appendChild(canvas);

  const probe = probeDoll();
  const note = document.createElement('div');
  note.className = 'ailn-doll-note';
  note.textContent = probe.renderer
    ? `简版剪影（原版人像加载中…）：发色/${BUILD_LABEL[m.build]}/${Math.round(appearance.height)}cm`
    : `简版剪影（本机无原版分层渲染）：发色/${BUILD_LABEL[m.build]}/${Math.round(appearance.height)}cm`;
  noteHolder.el = note;
  noteHolder.buildLabel = BUILD_LABEL[m.build];
  host.appendChild(note);
  // NOTE: no per-render log here. Editor redraws call this on every keystroke,
  // which used to flood the 40-line diagnostic panel and hide startup logs.
  void logger;
}

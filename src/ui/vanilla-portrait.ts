/**
 * Render a cast card with the vanilla layered-body engine.
 *
 * The vanilla portrait is built by a macro chain:
 *   <<selectmodel "main" "sidebar">>        -> sets T.modelclass / T.modeloptions
 *   <<modelprepare-player-body>>            -> fills body/face/skin/filters
 *   <<modelprepare-player-clothes>>         -> fills worn clothes + mouth/pose
 *   <<rendermodel>>                         -> renders T.modeloptions to canvas
 *
 * Earlier versions only used model.defaultOptions(), which is a NAKED template
 * (every worn slot index 0, empty filters) — that is why portraits came out as
 * black silhouettes with no clothes and no mouth. We now run the real prepare
 * macros to inherit a complete, clothed body, then override the handful of
 * fields that describe the actual character (gender, skin, hair, eyes, build).
 *
 * The macro chain writes to SugarCube temporary state (T), so we snapshot and
 * restore those keys — the mod must never disturb the game's own rendering.
 * Rendering is asynchronous: composeLayers waits for <img> onload and fires the
 * listener's `renderingDone` once the pixels are actually drawn.
 */
import { Logger } from '../utils/logger.js';
import type { CastAppearance } from '../core/types.js';
import { resolveOutfit, buildWornState, type ResolvedOutfit } from './fixed-outfit.js';
import { normalizeBreastSize } from '../core/cast.js';

const logger = new Logger('VanillaPortrait');

export interface VanillaPortrait {
  canvas: HTMLCanvasElement;
  models: number;
}

function game(): any {
  try { return window as any; } catch { return null; }
}

/**
 * Scale a canvas to a target height, preserving aspect ratio. Returns a new
 * canvas (or null if a 2d context cannot be created). Used so the portrait is
 * displayed at its true proportions instead of being squashed by CSS.
 */
function scaleCanvas(src: HTMLCanvasElement, targetHeight: number): HTMLCanvasElement | null {
  try {
    const sw = src.width; const sh = src.height;
    if (!sw || !sh) return null;
    const ratio = targetHeight / sh;
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(sw * ratio));
    out.height = Math.max(1, Math.round(targetHeight));
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    try { (ctx as any).imageSmoothingQuality = 'high'; } catch { /* ignore */ }
    ctx.drawImage(src, 0, 0, out.width, out.height);
    return out;
  } catch {
    return null;
  }
}

/**
 * Crop the transparent border around the painted artwork.
 *
 * The vanilla model canvas keeps the full 256-scale frame, so the figure only
 * fills its middle: the heart/accessory artwork stays a dozen pixels away from
 * the left edge and the feet stop well above the bottom edge. CSS cannot fix
 * that (the empty band is transparent pixels INSIDE the canvas), so the frame
 * looked padded no matter what the container did. This trims the canvas down to
 * the painted bounding box, which puts the top-left artwork against the left
 * border and the figure against the bottom border.
 *
 * Detection runs on a small probe copy (alpha >= TRIM_ALPHA) so a 1000x1500
 * native canvas costs ~60k pixels instead of 1.5M on the device. Anything
 * suspicious (blank canvas, absurdly small result) returns null and the caller
 * keeps the original canvas.
 */
const TRIM_ALPHA = 8;

function trimCanvas(src: HTMLCanvasElement): HTMLCanvasElement | null {
  try {
    const sw = src.width;
    const sh = src.height;
    if (!sw || !sh) return null;

    const probeW = Math.min(200, sw);
    const probeH = Math.max(1, Math.round((probeW * sh) / sw));
    const probe = document.createElement('canvas');
    probe.width = probeW;
    probe.height = probeH;
    const pctx = probe.getContext('2d');
    if (!pctx) return null;
    pctx.clearRect(0, 0, probeW, probeH);
    pctx.drawImage(src, 0, 0, probeW, probeH);

    const data = pctx.getImageData(0, 0, probeW, probeH).data;
    const rowHits = new Array<number>(probeH).fill(0);
    const colHits = new Array<number>(probeW).fill(0);
    for (let y = 0; y < probeH; y++) {
      for (let x = 0; x < probeW; x++) {
        if (data[(y * probeW + x) * 4 + 3] >= TRIM_ALPHA) {
          rowHits[y]++;
          colHits[x]++;
        }
      }
    }
    // A row/column counts only with >= 2 painted pixels: a stray speck must not
    // keep a whole empty band alive.
    let top = -1; let bottom = -1; let left = -1; let right = -1;
    for (let y = 0; y < probeH; y++) if (rowHits[y] >= 2) { if (top < 0) top = y; bottom = y; }
    for (let x = 0; x < probeW; x++) if (colHits[x] >= 2) { if (left < 0) left = x; right = x; }
    if (top < 0 || left < 0 || bottom < 0 || right < 0) return null;

    const sx = Math.max(0, Math.floor((left * sw) / probeW) - 1);
    const sy = Math.max(0, Math.floor((top * sh) / probeH) - 1);
    const ex = Math.min(sw, Math.ceil(((right + 1) * sw) / probeW) + 1);
    const ey = Math.min(sh, Math.ceil(((bottom + 1) * sh) / probeH) + 1);
    const cw = ex - sx;
    const ch = ey - sy;
    if (cw < 8 || ch < 8) return null;
    // Guard: if detection claims almost nothing is painted, trust the original.
    if (cw < sw * 0.25 || ch < sh * 0.25) return null;
    if (cw === sw && ch === sh) return null;

    const out = document.createElement('canvas');
    out.width = Math.round(cw);
    out.height = Math.round(ch);
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(src, sx, sy, cw, ch, 0, 0, out.width, out.height);
    return out;
  } catch {
    return null;
  }
}

/** Map card appearance values onto vanilla option values when names differ. */
const HAIR_MAP: Record<string, string> = {
  blonde: 'blond', ginger: 'red', silver: 'grey', gray: 'grey',
};
const EYE_MAP: Record<string, string> = { grey: 'gray' };
const SKIN_TYPES = new Set([
  'light', 'medium', 'dark', 'gyaru', 'rlight', 'rmedium', 'rdark', 'ylight',
  'ymedium', 'ydark', 'glight', 'gmedium', 'gdark', 'blight', 'bmedium', 'bdark',
]);

function mapValue(kind: 'hair' | 'eye', value: string): string {
  const v = String(value || '').toLowerCase();
  const table = kind === 'hair' ? HAIR_MAP : EYE_MAP;
  return table[v] ?? v;
}

/** Clean makeup used while rendering — never inherit the player's cosmetics. */
const NEUTRAL_MAKEUP = {
  eyeshadow: 0, mascara: 0, mascara_running: 0, lipstick: 0, blusher: 0,
  eyelenses: { left: 0, right: 0 }, browscolour: 0, pbcolour: 0, concealer: 0,
};

/**
 * Empty parasite slots. The body macro reads `.tummy/.penis/.clit/.nipples/
 * .breasts` without guards, so every slot must exist — an empty `{name:''}`
 * means "no parasite sprite".
 */
const NEUTRAL_PARASITE = {
  tummy: { name: '' }, penis: { name: '' }, clit: { name: '' },
  nipples: { name: '' }, breasts: { name: '' }, chest: { name: '' },
};

/** All transformation parts switched off — a card never grows the player's horns. */
const TF_OFF = {
  wings: 'disabled', tail: 'disabled', halo: 'disabled', horns: 'disabled',
  ears: 'disabled', pits: 'disabled', pubes: 'disabled', cheeks: 'disabled',
  eyes: 'disabled', malar: 'disabled', plumage: 'disabled',
};
const NEUTRAL_TRANSFORMATIONS = {
  demon: { ...TF_OFF }, angel: { ...TF_OFF }, fallenAngel: { ...TF_OFF },
  bird: { ...TF_OFF }, wolf: { ...TF_OFF }, cat: { ...TF_OFF },
  cow: { ...TF_OFF }, fox: { ...TF_OFF },
  traits: { flaunting: 'default' },
};

/**
 * Run `fn` with the player's story variables temporarily replaced by a
 * "character sheet" state, then put everything back.
 *
 * This is the whole point of the vanilla-dressing fix: the prepare macros read
 * `V.worn` and a dozen derived player variables (tuck flags, wet stages, hood,
 * face layer, pain/arousal for the expression...). Running them with OUR worn
 * set and a neutral body state makes every derived option describe our character
 * instead of the player, so nothing the macro produces can contradict the
 * outfit — which is what used to make clothes clip into the body.
 */
function withCharacterState(
  patchV: Record<string, any>,
  patchT: Record<string, any>,
  restoreT: string[],
  fn: () => void,
): void {
  const State = game()?.SugarCube?.State;
  const V = State?.variables;
  const T = State?.temporary;
  if (!V || !T) { fn(); return; }

  const keysT = Array.from(new Set([...Object.keys(patchT), ...restoreT]));
  const savedT = keysT.map((k) => ({ key: k, had: k in T, value: T[k] }));
  for (const entry of savedT) {
    if (Object.prototype.hasOwnProperty.call(patchT, entry.key)) T[entry.key] = patchT[entry.key];
  }

  const keysV = Object.keys(patchV);
  const savedV = keysV.map((k) => ({ key: k, had: k in V, value: V[k] }));
  for (const entry of savedV) V[entry.key] = patchV[entry.key];

  try {
    fn();
  } finally {
    for (const entry of savedV) {
      if (entry.had) V[entry.key] = entry.value;
      else { try { delete V[entry.key]; } catch { /* ignore */ } }
    }
    for (const entry of savedT) {
      if (entry.had) T[entry.key] = entry.value;
      else { try { delete T[entry.key]; } catch { /* ignore */ } }
    }
  }
}

interface PortraitBody {
  /** Genitals: m / f / h (hermaphrodite). */
  sex: 'm' | 'f' | 'h';
  /** Body frame: m / f / a (androgynous). */
  genderBody: 'm' | 'f' | 'a';
  /** Vanilla bust index 0–12. */
  breastSize: number;
  /** Vanilla penis size 0–6 (ignored for female bodies). */
  penisSize: number;
}

interface PortraitHair {
  sidesType: string;
  fringeType: string;
  sidesLength: string;
  fringeLength: string;
  position: 'front' | 'back';
}

/**
 * Decide the whole hair state from the card instead of inheriting the player's.
 *
 * Vanilla draws side hair from `img/hair/sides/<style>/<length>.png` and bangs
 * from `img/hair/fringe/<style>/<length>.png` as two independent layers, then
 * picks their z-order from `hairposition` (front hair covers the face). The old
 * preview only replaced `hair_sides_type`, so it mixed the card's style with the
 * PLAYER's length/position/fringe — long front-positioned player hair was drawn
 * over the NPC's face and body. That is the "hair clipping" users saw.
 *
 * We now pin a coherent set: chosen side style, a matching fringe when the
 * catalogue has one (otherwise natural bangs), chest length, and the vanilla
 * BACK position. Back hair is drawn behind the body, so it can never cover the
 * face, the clothes or the bust — the usual "hair clipping" complaint was a
 * player's long front-positioned hair being drawn over the NPC.
 */
export function resolvePortraitHair(appearance: CastAppearance): PortraitHair | null {
  try {
    const setup = game()?.SugarCube?.setup ?? game()?.setup;
    const sides = setup?.hairstyles?.sides;
    const fringes = setup?.hairstyles?.fringe;
    const wanted = String(appearance?.hairStyle || '').trim() || 'default';
    if (!Array.isArray(sides) || !sides.some((h: any) => h?.variable === wanted)) return null;
    const hasOwnFringe = Array.isArray(fringes) && fringes.some((h: any) => h?.variable === wanted);
    return {
      sidesType: wanted,
      fringeType: hasOwnFringe ? wanted : 'default',
      // Chest-length sides keep the chosen silhouette readable without the
      // floor-length version draping over the whole body.
      sidesLength: 'chest',
      // Bangs stay short so they never cover the eyes (the usual "hair in the
      // face" complaint).
      fringeLength: 'short',
      // Back hair is composited behind the body, so it cannot drape over the
      // face, clothes or bust. This is the 0.6.8 behaviour.
      position: 'back',
    };
  } catch {
    return null;
  }
}

/**
 * Run the vanilla prepare macros with our fixed outfit installed as `V.worn`,
 * and return the options they produced.
 */
function buildFullPlayerOptions(
  worn: Record<string, any> | null,
  body: PortraitBody,
  hair: PortraitHair | null,
): Record<string, any> | null {
  const w = game();
  const wikify = w?.Wikifier?.wikifyEval ?? w?.wikifier;
  const State = w?.SugarCube?.State;
  if (typeof wikify !== 'function' || !State) return null;
  const V = State.variables;
  const T = State.temporary;
  if (!T || !V) return null;

  const patchV: Record<string, any> = {
    // Clothing-derived flags the macro reads directly.
    upperTucked: false, lowerTucked: false, bellyTucked: 0,
    upperwetstage: 0, lowerwetstage: 0, underupperwetstage: 0, underlowerwetstage: 0,
    facelayer: 0,
    // Overrides another mod may have registered for ITS renders.
    modeloptionsOverride: {},
    // Player-only cosmetics / transformations must not leak into the card.
    makeup: NEUTRAL_MAKEUP,
    pain: 0, arousal: 0, orgasmdown: 0, trauma: 0, stress: 0, tiredness: 0,
    exposed: 0, combat: 0, consensual: 0,
    possessed: false, underwater: 0, wraithSkin: false, dontHide: false, eyelidTEST: false,
    leftarm: '', rightarm: '',
    // Face variant is the player's pick; pin it so the sprite set exists for
    // every card (a modded facestyle without the art = missing mouth/eyes).
    facestyle: 'default', facevariant: 'default',
    // Hair state is part of the card too: without this the macro reads the
    // player's length/position/fringe and mixes them with our side style.
    ...(hair ? {
      hairtype: hair.sidesType,
      hairposition: hair.position,
      hairlengthstage: hair.sidesLength,
      fringetype: hair.fringeType,
      fringelengthstage: hair.fringeLength,
    } : {}),
    sexStats: null,
    parasite: NEUTRAL_PARASITE,
    transformationParts: NEUTRAL_TRANSFORMATIONS,
    options: {
      ...(V.options || {}),
      bodywritingImages: false,
      showSidebarEffects: false,
      blinkingEnabled: false,
      halfClosedEnabled: false,
    },
    // Body data must come from the card too: `apparentbreastsizecheck()` reads
    // V.player.breastsize and the body macro maps gender_body -> body_type,
    // so leaving these on the player made every NPC inherit the player's frame.
    player: {
      ...(V.player || {}),
      freckles: false,
      bodyshape: undefined,
      sex: body.sex,
      gender_body: body.genderBody,
      breastsize: body.breastSize,
      perceived_breastsize: body.breastSize,
      penissize: body.penisSize,
      penisExist: body.sex !== 'f',
      vaginaExist: body.sex !== 'm',
      ballsExist: body.sex !== 'f',
    },
  };
  if (worn) patchV.worn = worn;

  let captured: Record<string, any> | null = null;
  try {
    withCharacterState(
      patchV,
      { prop: undefined, tempEffects: undefined, toast: false, exposedUpper: 0, exposedLower: 0, bellySize: 0 },
      ['modeloptions', 'modelclass', 'args', 'disabled', 'coverBreastsWithArm'],
      () => {
        // Use a fresh, uncached model for the macros as well. A shared slot
        // could be replaced mid-render by another page's preview; the macro
        // only needs a model of the right size and default layers.
        wikify('<<selectmodel "main">>'
          + '<<modelprepare-player-body>>'
          + '<<modelprepare-player-clothes>>');
        const opts = T.modeloptions;
        if (opts && typeof opts === 'object') {
          // Clone so the restore of T cannot mutate what we keep.
          captured = JSON.parse(JSON.stringify(opts));
        }
      },
    );
    return captured;
  } catch (e) {
    logger.warn(`vanilla prepare macros failed: ${(e as Error)?.message ?? e}`);
    return null;
  }
}

/**
 * Build vanilla model options from a card, based on the fully-prepared player
 * options. Falls back to defaultOptions() if the macros are unavailable.
 */
export function cardModelOptions(appearance: CastAppearance, gender?: string, seed?: string): Record<string, any> | null {
  const R = game()?.Renderer;
  if (!R || typeof R.locateModel !== 'function' || !R.CanvasModels?.main) return null;

  let model: any;
  try {
    // 0.6.8: reuse the shared preview slot. One instance for every preview.
    model = R.locateModel('main', 'ailn-preview');
  } catch {
    return null;
  }
  if (!model || typeof model.defaultOptions !== 'function') return null;

  const a = appearance ?? ({} as CastAppearance);

  // Gender + bust come from the card, never from the player's own body.
  const g = String(gender ?? a.bodyType ?? '').toLowerCase();
  const male = g === 'male' || g === 'm';
  const herm = g === 'herm' || g === 'h' || g === 'intersex';
  const female = !male && !herm;
  const body: PortraitBody = {
    sex: male ? 'm' : herm ? 'h' : 'f',
    genderBody: male ? 'm' : herm ? 'a' : 'f',
    breastSize: normalizeBreastSize(a.breastSize, g, a.build),
    penisSize: male || herm
      ? Math.max(0, Math.min(6, Number.isFinite(Number(a.penisSize)) ? Math.round(Number(a.penisSize)) : 2))
      : 0,
  };

  // Fix the outfit BEFORE running the prepare macros: the macros are what turn
  // a worn set into model options, so they have to see OUR clothes, not the
  // player's. Deterministic seed = the same character always wears the same
  // thing, no matter what the player currently has on.
  let resolvedOutfit: ResolvedOutfit | null = null;
  let wornState: Record<string, any> | null = null;
  try {
    const fallbackSeed = `${a.hairColour}|${a.eyeColour}|${a.skinColour}|${a.build}|${a.height}|${gender ?? ''}`;
    resolvedOutfit = resolveOutfit(appearance, seed ?? fallbackSeed, gender);
    wornState = buildWornState(resolvedOutfit);
  } catch (err) {
    logger.warn(`fixed outfit failed: ${(err as Error)?.message ?? err}`);
  }

  const hairPlan = resolvePortraitHair(a);

  let options = buildFullPlayerOptions(wornState, body, hairPlan);
  const macroPrepared = !!options;
  const fixedOutfitApplied = !!options && !!wornState;
  if (!options) {
    try { options = model.defaultOptions(); } catch { return null; }
  }
  if (!options || typeof options !== 'object') return null;
  if (!options.filters || typeof options.filters !== 'object') options.filters = {};
  if (!fixedOutfitApplied) {
    // Never fall back to the player's V.worn clothes. If the wardrobe or the
    // macros are unreachable, render without clothes instead of mirroring the
    // player — a bare body is obvious, a wrong outfit is baffling.
    logger.warn('fixed outfit unavailable — suppressing clothes');
    options.worn = {};
  }

  // Decorative overlays stay off; the figure, hair, face and CLOTHES stay on.
  options.show_face = true;
  options.show_hair = true;
  options.show_clothes = fixedOutfitApplied;
  options.show_writings = false;
  options.show_tf = false;
  // A portrait never exposes the crotch, whatever the outfit's reveal values say.
  options.crotch_visible = false;
  options.crotch_exposed = false;
  options.mannequin = false;
  // Deterministic idle expression. NOTE: the mouth sprite is
  // `img/face/{facestyle}/mouth-{options.mouth}.png` and the art only ships
  // chew / cry / cry-inner / frown / frown-inner / neutral / smile /
  // smile-inner — there is NO `mouth-default.png`, so 'default' rendered as a
  // missing layer (the portrait lost its mouth). 'smile' always exists.
  options.mouth = 'smile';

  const hair = mapValue('hair', a.hairColour);
  const eye = mapValue('eye', a.eyeColour);
  if (hair) {
    options.hair_colour = hair;
    options.hair_fringe_colour = hair;
    options.brows_colour = hair;
    options.pbhair_colour = hair;
  }
  if (eye) {
    options.left_eye = eye;
    options.right_eye = eye;
  }

  // Hair state: the patch above makes the macro derive side style (including
  // its headwear alt variant), fringe style, length stage and z-order from the
  // card. Re-assert the card values here in case another mod overrides them.
  if (hairPlan) {
    if (!macroPrepared) options.hair_sides_type = hairPlan.sidesType;
    options.hair_sides_length = hairPlan.sidesLength;
    options.hair_sides_position = hairPlan.position;
    options.hair_fringe_type = hairPlan.fringeType;
    options.hair_fringe_length = hairPlan.fringeLength;
  }

  // skin_tone is a NUMBER (0-100 tan); skin_type is the colour category. The
  // old code wrote 'light' into skin_tone -> tan/100 = NaN -> black body.
  const skin = String(a.skinColour || '').toLowerCase();
  options.skin_type = SKIN_TYPES.has(skin) ? skin : 'light';
  options.skin_tone = 0;

  // Gender/body: the prepare macro already derived body_type from gender_body
  // and breast_size from breastsize (including garment bustresize effects such
  // as a chest binder flattening the chest). We only refine the silhouette by
  // build — never rewrite breast_size here, or a flat male body gets a bust.
  if (male) {
    options.body_type = 'classic';
  } else if (female) {
    options.body_type = a.build === 'slim' ? 'slender' : 'curvy';
  } else {
    options.body_type = a.build === 'curvy' ? 'curvy' : a.build === 'slim' ? 'slender' : 'classic';
  }
  return options;
}

/** Last render failure reason, for diagnostics. */
let lastFailure = '';
export function vanillaPortraitFailure(): string { return lastFailure; }

/**
 * Render to a detached canvas using the vanilla engine. Never throws.
 * Resolves on the renderer's `renderingDone` callback (images loaded), with a
 * timeout fallback that also checks for a blank canvas.
 */
export function renderVanillaPortrait(appearance: CastAppearance, gender?: string, seed?: string): Promise<VanillaPortrait | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: VanillaPortrait | null): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    try {
      const R = game()?.Renderer;
      if (!R || typeof R.createCanvas !== 'function' || typeof R.locateModel !== 'function') return finish(null);
      const options = cardModelOptions(appearance, gender, seed);
      if (!options) return finish(null);

      const model = R.locateModel('main', 'ailn-preview');
      const width = Number(model?.width) || Number(R.CanvasModels?.main?.width) || 0;
      const height = Number(model?.height) || Number(R.CanvasModels?.main?.height) || 0;
      if (width < 1 || height < 1) {
        lastFailure = '模型无有效尺寸';
        return finish(null);
      }
      const ctx = R.createCanvas(width, height);
      if (!ctx || !ctx.canvas) return finish(null);

      const listener = {
        loadError(layer: string, src: string) {
          lastFailure = `缺少图片层 ${layer}`;
          logger.warn(`vanilla portrait skipped missing layer ${layer}: ${src}`);
        },
        error(msg: string) { lastFailure = `渲染器错误：${String(msg).slice(0, 80)}`; },
        renderingDone() { checkAndFinish(); },
      };

      const checkAndFinish = (): void => {
        const canvas = ctx.canvas as HTMLCanvasElement;
        if (!canvas) return finish(null);
        let painted = false;
        try {
          for (let gy = 1; gy <= 4 && !painted; gy++) {
            for (let gx = 1; gx <= 4 && !painted; gx++) {
              const px = ctx.getImageData(
                Math.floor((canvas.width * gx) / 5),
                Math.floor((canvas.height * gy) / 5),
                1, 1,
              ).data;
              if (px[3] !== 0) painted = true;
            }
          }
        } catch { painted = true; }
        if (!painted) {
          lastFailure = '画面全透明（图片未加载或选项无可见层）';
          finish(null);
        } else {
          lastFailure = '';
          // Down-scale the native model canvas to a fixed display height while
          // PRESERVING the aspect ratio. The vanilla canvas is much larger than
          // the preview box (e.g. 1000x1500); handing it straight to CSS with a
          // forced width/height squashes it into a square, which is what made
          // legs/feet look misaligned. A pre-scaled canvas keeps proportions.
          const models = R.CanvasModels ? Object.keys(R.CanvasModels).length : 0;
          // Trim the transparent margins first: the artwork ends up flush with
          // the canvas border (no dead band under the feet, no inset at the
          // top-left), then scale to a display height keeping the new aspect.
          const trimmed = trimCanvas(canvas) ?? canvas;
          const display = scaleCanvas(trimmed, 480);
          finish({ canvas: display ?? trimmed, models });
        }
      };

      model.render(ctx, options, listener);
      setTimeout(() => {
        if (settled) return;
        lastFailure = '图片加载超时';
        checkAndFinish();
      }, 6000);
    } catch (e) {
      lastFailure = `渲染异常：${(e as Error)?.message ?? e}`;
      logger.warn(`vanilla portrait render failed: ${(e as Error)?.message ?? e}`);
      finish(null);
    }
  });
}

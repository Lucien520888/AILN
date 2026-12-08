/**
 * AILN entry point (inject_early).
 *
 * Creates `window.ailn`. The earlyload script calls `init()`, the preload script
 * calls `attach()` on `:storyready`. Nothing here touches game state until
 * `:storyready`, so a missing game simply means the mod stays inert.
 */
import './ui/styles.css';
import { Logger, dumpLogs } from './utils/logger.js';
import { MOD_NAME, MOD_VERSION, CSS_PREFIX, SV_KEY } from './core/constants.js';
import { ensureInit, getSettings, patchSettings, listCasts, isReadOnly, getReadOnlyReason, onCastChanged, mutateCast } from './core/namespace.js';
import { getCast } from './core/namespace.js';
import { shell } from './ui/shell.js';
import { registerPages } from './ui/pages/index.js';
import { FloatButton } from './ui/float-button.js';
import { checkGate, isBlockedPassage, overlayState } from './world/gate.js';
import { getFixedRoll, setFixedRoll } from './logic/rng.js';
import { probeDoll } from './ui/doll.js';
import {
  injectAll, clearInjected, listInjected, indexOfCard,
} from './world/vanilla-inject.js';
import {
  bindSceneHooks, renderSceneEntry, presentCastsHere,
} from './world/scene-inject.js';
import { canonicalPassageFor } from './world/takeover-source.js';
import { patchVanillaPenetrationGuard } from './world/intimacy.js';
import { resetAllVirginity } from './world/virginity.js';
import { describeStatus, getTextConfig, isConfigured, isDoliAvailable } from './bridge/doli.js';
import { loadTextConfigCache, loadChatRules, getCachedTextConfig } from './ai/llm-config.js';
import { collectSnapshot } from './world/snapshot.js';
import { el } from './ui/dom.js';

const logger = new Logger('Main');

/**
 * Whether a live game state exists — false only on the title screen.
 *
 * Do NOT rely on the passage name here: a fresh save can open on `Start` or a
 * story-opening passage that varies by build, and the previous check
 * (`passage !== Start`) silently kept returning false for some new games.
 * Real game variables are the reliable signal: our save flag, the player
 * object, or the `$location` string all only exist once a game is running.
 */
function hasGameState(): boolean {
  try {
    const state = (window as any).SugarCube?.State;
    const vars = state?.variables;
    if (!vars) return false;
    // Any one of these is only present inside a real game, never on the title.
    if (vars[SV_KEY]) return true;
    if (vars.location) return true;
    if (vars.player) return true;
    if (vars.NPCNameList || vars.NPCName) return true;
    return false;
  } catch {
    return false;
  }
}

export class AilnMain {
  readonly float = new FloatButton();
  private pagesReady = false;
  private hooksBound = false;
  private floatMounted = false;
  private attachedFlag = false;
  private unbindScene: (() => void) | null = null;
  private unsubCastChange: (() => void) | null = null;

  /** True once attach() has fully run; used by the self-bootstrap poll. */
  isAttached(): boolean { return this.attachedFlag; }

  /** earlyload: cheap async prep (no game state yet). */
  async init(): Promise<void> {
    // Browser-level config (text model mode + custom system instruction).
    // Loaded before storyready so the first chat already sees the right mode.
    await Promise.all([loadTextConfigCache(), loadChatRules()]);
    logger.info(`v${MOD_VERSION} init`);
  }

  /** `:storyready`: create the namespace, then mount UI + hooks. */
  attach(): void {
    if (this.attachedFlag) return;
    logger.info('attach() begin');
    try {
      ensureInit();
      // Re-load browser config at storyready: earlyload may run before IndexedDB
      // and DOLI's async settings load are ready. Safe to repeat.
      void Promise.all([loadTextConfigCache(), loadChatRules()]);
      this.backfillSpotPassages();
      this.syncInjection();
      patchVanillaPenetrationGuard();
      this.ensurePages();
      // Scene entry must start independently of bindHooks(): bindHooks() returns
      // early when jQuery is unavailable, which would silently kill the polling
      // fallback too. Start it here unconditionally (it has its own jQuery check).
      try {
        if (!this.unbindScene) this.unbindScene = bindSceneHooks(shell);
      } catch (e) {
        logger.warn(`scene hook bind failed: ${(e as Error)?.message ?? e}`);
      }
      try {
        if (!this.hooksBound) this.bindHooks();
      } catch (e) {
        logger.warn(`hook bind failed: ${(e as Error)?.message ?? e}`);
      }
      // A taken-over or newly created cast must join the vanilla NPC system
      // immediately — not wait for the next save/load. React to roster changes
      // at the data layer so every UI path (editor, takeover, scene entry) is
      // covered without duplicating calls at each call-site.
      if (!this.unsubCastChange) {
        this.unsubCastChange = onCastChanged(() => {
          this.syncInjection();
          try { renderSceneEntry(shell); } catch { /* best effort */ }
          logger.info('cast roster changed — injection + scene entry re-synced');
        });
      }
      this.updateFloatVisibility();
      this.attachedFlag = true;
      logger.info('attached');
    } catch (e) {
      // Leave the flag false so a later bootstrap tick can retry.
      this.attachedFlag = false;
      logger.error('attach() failed', e);
    }
  }

  /**
   * Older takeover cards have no `passage` filter on their spots, so a canon
   * character shows up in every room at that $location (Robin across the whole
   * orphanage instead of just his room). Fill in the exact sub-scene keyword
   * from the canon defaults, in place, once. Only touches spots that are empty
   * and belong to a known canon takeover — never overwrites the player's own
   * choices.
   */
  private backfillSpotPassages(): void {
    try {
      let changed = 0;
      for (const card of listCasts()) {
        const vanilla = card.takeover?.vanillaName;
        if (!vanilla || !(card.spots ?? []).length) continue;
        let touched = false;
        const spots = card.spots.map((s) => {
          if (s.passage) return s; // respect user's explicit choice
          const p = canonicalPassageFor(vanilla, s.location);
          if (!p) return s;
          touched = true;
          return { ...s, passage: p };
        });
        if (touched) {
          mutateCast(card.id, (c) => { c.spots = spots; });
          changed++;
        }
      }
      if (changed) logger.info(`backfilled exact sub-scenes for ${changed} cast(s)`);
    } catch (e) {
      logger.warn(`spot passage backfill failed: ${(e as Error)?.message ?? e}`);
    }
  }

  /**
   * Keep AILN cast cards visible to the vanilla NPC system. Enabled + writable
   * => inject; disabled => remove only our own entries. Never touches canon
   * NPCs or other mods' additions.
   */
  private syncInjection(): void {
    try {
      const settings = getSettings();
      if (!settings.enabled || isReadOnly()) {
        const removed = clearInjected();
        if (removed) logger.info(`injection disabled, cleared ${removed}`);
        return;
      }
      const result = injectAll(listCasts());
      logger.info(`injection sync: ${result.injected} present, ${result.failed} failed`);
    } catch (err) {
      logger.warn(`injection sync failed: ${(err as Error)?.message ?? err}`);
    }
  }

  detach(): void {
    this.float.unmount();
    shell.close();
    const jq = (window as any).jQuery ?? (window as any).$;
    if (typeof jq === 'function') jq(document).off('.ailn');
    if (this.unbindScene) { this.unbindScene(); this.unbindScene = null; }
    if (this.unsubCastChange) { this.unsubCastChange(); this.unsubCastChange = null; }
    this.hooksBound = false;
    logger.info('detached');
  }

  toggle(): void {
    if (shell.isOpen()) { shell.close(); return; }
    // Last-resort recovery: if the self-bootstrap poll somehow missed the
    // game-ready moment, attaching here guarantees hooks/scene injection are
    // live whenever the player actually uses the mod. attach() is idempotent.
    if (!this.attachedFlag && hasGameState()) this.attach();
    this.ensurePages();
    shell.open('list');
  }

  /** Settings block inside the shared Options overlay (§3 共用一个入口). */
  renderOptionsTab(): void {
    const host = document.getElementById('ailn-game-settings');
    if (!host) return;
    host.innerHTML = '';

    let line = '文本模型：状态未知';
    try {
      const status = describeStatus();
      const cfg = getTextConfig();
      line = status === 'ok'
        ? `文本模型：复用 DOLI（${cfg?.modelName ?? ''}）`
        : status === 'ok-custom'
          ? `文本模型：自定义文字AI（${cfg?.modelName ?? ''}）`
          : status === 'no-doli'
            ? '未检测到 DOLI，且未配置自定义文字AI（AI 文本将退化为模板）'
            : 'DOLI 未配置文本模型，且未配置自定义文字AI（AI 文本将退化为模板）';
    } catch {
      line = 'DOLI 状态读取失败（AI 文本将退化为模板）';
    }

    host.appendChild(el('div', { class: 'ailn-static', text: line }));

    const row = el('div', { class: 'ailn-inline' });
    const checkbox = el('input', { type: 'checkbox' }) as HTMLInputElement;
    checkbox.checked = getSettings().enabled;
    checkbox.addEventListener('change', () => {
      patchSettings({ enabled: checkbox.checked });
      // 开启/关闭时同步注入到原版 NPC 体系（关闭只清自己的条目）
      this.syncInjection();
      // 标题界面还没有游戏状态，不必（也不该）在此挂载悬浮按钮
      if (this.hooksBound) this.updateFloatVisibility();
    });
    row.appendChild(el('label', { class: 'ailn-check' }, [checkbox, '启用 AI 恋爱 NPC']));
    host.appendChild(row);

    if (hasGameState()) {
      const btns = el('div', { class: 'ailn-inline' });
      const openBtn = el('button', { class: 'ailn-btn', text: '打开面板' });
      openBtn.addEventListener('click', () => this.toggle());
      const settingsBtn = el('button', { class: 'ailn-btn ailn-btn-ghost', text: '详细设置' });
      settingsBtn.addEventListener('click', () => { this.ensurePages(); shell.open('settings'); });
      // 一键全洁: force anal/oral/penile/vaginal/handholding/kiss to true on
      // every virginity block in the save; `temple` is left untouched.
      const pureBtn = el('button', { class: 'ailn-btn ailn-btn-ghost', text: '一键全洁' });
      const pureNote = el('div', { class: 'ailn-hint', text: '' });
      pureBtn.addEventListener('click', () => {
        const res = resetAllVirginity();
        pureNote.textContent = res.message;
      });
      btns.appendChild(openBtn);
      btns.appendChild(settingsBtn);
      btns.appendChild(pureBtn);
      host.appendChild(btns);
      host.appendChild(pureNote);
    } else {
      host.appendChild(el('div', {
        class: 'ailn-static',
        text: '当前尚未开始游戏：此处开关会作为新存档的默认状态；开始游戏后可在此打开面板。',
      }));
    }

    if (isReadOnly()) {
      host.appendChild(el('div', { class: 'ailn-warn', text: `只读安全模式：${getReadOnlyReason()}` }));
    }
  }

  /** Debug surface for device verification (§17). Safe to expose; read-only. */
  readonly debug = {
    logs: () => dumpLogs(),
    /** Gate verdict plus the raw facts behind it (overlay / passage / location). */
    gate: () => checkGate({ enabled: getSettings().enabled }),
    overlay: () => overlayState(),
    blocked: (name: string) => isBlockedPassage(name),
    snapshot: () => collectSnapshot(),
    probeDoll: () => probeDoll(),
    /** Injected-vanilla NPC bridge (device verification). */
    injection: () => listInjected(),
    syncInjection: () => this.syncInjection(),
    /** Boot/scene runtime status — always visible, independent of log buffer. */
    status: () => ({
      pagesReady: this.pagesReady,
      hooksBound: this.hooksBound,
      sceneBound: !!this.unbindScene,
      enabled: getSettings().enabled,
      casts: listCasts().length,
    }),
    /** Scene-entry diagnostics: which casts would be offered on this page. */
    scene: () => ({
      gate: checkGate({ enabled: getSettings().enabled }),
      casts: presentCastsHere().map((c) => ({ id: c.id, name: c.name, takeover: c.takeover?.vanillaName ?? null })),
    }),
    sceneRefresh: () => renderSceneEntry(shell),
    injectedIndex: (id: string) => {
      const card = getCast(id);
      return card ? indexOfCard(card) : -1;
    },
    casts: () => listCasts().map((c) => ({ id: c.id, name: c.name, stage: c.relation.stage })),
    cast: (id: string) => getCast(id),
    doli: () => describeStatus(),
    /** Full LLM state for diagnosing "model not connected": mode, config, DOLI availability. */
    llmStatus: () => ({
      status: describeStatus(),
      configured: isConfigured(),
      config: (() => {
        const c = getTextConfig();
        return c ? { source: c.source, apiUrl: c.apiUrl, modelName: c.modelName, hasKey: !!c.apiKey } : null;
      })(),
      cached: getCachedTextConfig(),
      doliAvailable: isDoliAvailable(),
      doliConfig: (() => {
        try {
          const s = (window as any)?.doli?.runtime?.settings?.get?.();
          return s ? { apiUrl: s.apiUrl, modelName: s.modelName, hasKey: !!s.apiKey } : null;
        } catch { return null; }
      })(),
    }),
    /** Pin every gameplay roll (`0..1`), or pass `null` to restore the hash source. */
    setRng: (value: number | null) => setFixedRoll(value),
    rng: () => getFixedRoll(),
  };

  private ensurePages(): void {
    if (this.pagesReady) return;
    shell.mount();
    registerPages(shell);
    this.pagesReady = true;
  }

  private bindHooks(): void {
    const jq = (window as any).jQuery ?? (window as any).$;
    if (typeof jq !== 'function') {
      logger.warn('jQuery unavailable — passage hooks not bound');
      return;
    }
    const $doc = jq(document);
    // Re-evaluate after the passage is fully rendered. Vanilla closes the menu
    // overlay in the same tick as the passage swap, so one 80 ms probe can miss
    // the transition and leave the button hidden until the next passage; retry
    // a few times and also react to the overlay's own close event.
    const scheduleRefresh = () => {
      // 载入存档时 :storyready 不会重放：存档里没有 $aili（早于本 mod 的档）才补建一次
      try {
        const vars = (window as any).SugarCube?.State?.variables;
        if (vars && !vars[SV_KEY] && hasGameState()) ensureInit(true);
      } catch {
        /* ignore */
      }
      for (const delay of [80, 250, 700, 1500]) {
        setTimeout(() => this.updateFloatVisibility(), delay);
      }
    };
    $doc.on(':passageend.ailn', scheduleRefresh);
    $doc.on(':oncloseoverlay.ailn', scheduleRefresh);
    this.hooksBound = true;
    logger.info('hooks bound (:passageend, :oncloseoverlay)');
  }

  private updateFloatVisibility(): void {
    const settings = getSettings();
    if (!settings.enabled || !settings.enableFloatButton) {
      this.float.setVisible(false);
      return;
    }
    this.mountFloatIfNeeded();
    const gate = checkGate({ enabled: settings.enabled });
    this.float.setVisible(gate.allowed);
    if (!gate.allowed && gate.reason !== 'disabled') {
      logger.debug(`float hidden → ${gate.reason}: ${gate.detail}`);
    }
  }

  private mountFloatIfNeeded(): void {
    if (this.floatMounted) return;
    this.float.mount(() => this.toggle());
    this.floatMounted = true;
  }
}

const ailn = new AilnMain();
(window as any).ailn = ailn;

// Expose the CSS prefix for debugging/selectors.
(window as any).AILN_CSS_PREFIX = CSS_PREFIX;

logger.info(`${MOD_NAME} v${MOD_VERSION} loaded (inject_early)`);

/**
 * Self-bootstrap. The preload shim's `:storyready` event proved unreliable on
 * the target WebView (device showed pagesReady but hooksBound=false), so the
 * main bundle polls for a live game state and attaches itself. `attach()` is
 * idempotent, so a later real `:storyready` from the shim is harmless.
 */
(() => {
  let ticks = 0;
  const timer = setInterval(() => {
    ticks++;
    if (ailn.isAttached()) { clearInterval(timer); return; }
    if (hasGameState()) {
      logger.info(`self-bootstrap: attaching at tick ${ticks}`);
      ailn.attach();
      if (ailn.isAttached()) { clearInterval(timer); return; }
    }
    // NO time limit. The old 150-tick (~60s) cap broke new saves started after
    // the player spent time on the title screen configuring AI — the poll had
    // already stopped, so attach() never ran. A 400ms no-op check is trivial;
    // keep polling until we are attached. If attach() fails it resets its flag
    // and the next tick retries, so this is self-healing.
  }, 400);
})();

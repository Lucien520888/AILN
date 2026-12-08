/**
 * Live scene-story performance page.
 *
 * Opened from the in-scene "随机剧情" button: every present character takes
 * part, the whole story is generated on the spot from the world snapshot, and
 * each character's deltas are settled against their OWN card. Player-side
 * deltas are settled once (through the focus character). Limits are shared
 * with the authored story page; settlement ends with one clock advance.
 */
import { el, clear, flash } from '../dom.js';
import type { PageContext } from '../shell.js';
import {
  getCast, getSettings, readRoot, mutateCast, mutateRuntime, pushDryRun, mutateMemory, isReadOnly,
} from '../../core/namespace.js';
import { planRun, commitRun, todayIndex } from '../../runtime/limits.js';
import { advanceOneSlot } from '../../runtime/time.js';
import { planStoryEffects, writeStoryRows } from '../../stat/writer.js';
import type { StatRow } from '../../stat/writer.js';
import { collectSnapshot } from '../../world/snapshot.js';
import { listScenes } from '../../world/locations.js';
import {
  generateSceneStory, sceneNodeCount, type SceneStory, type SceneDelta,
} from '../../ai/scene-story.js';
import { renderSettlementCard } from '../settlement-view.js';
import { settlementFromStatRows } from '../../world/settlement.js';
import type { CastCard } from '../../core/types.js';
import type { EffectKey, Effects } from '../../validate/skeleton.js';

/** Virtual skeleton id for the shared limit bucket (all live scene stories). */
const VIRTUAL_SKELETON_ID = 'skel_scene_live';
const PLAYER_TARGETS = new Set(['player_mental', 'player_money', 'player_fame']);

function toEffects(deltas: SceneDelta[], who: string, includePlayer: boolean): Effects {
  const out: Effects = {};
  for (const d of deltas) {
    const isPlayer = PLAYER_TARGETS.has(d.target);
    if (isPlayer && !includePlayer) continue;
    if (!isPlayer && d.who !== who) continue;
    const key = d.target.replace('custom_', '').replace('npc_', '') as EffectKey;
    // Map to the EffectKey the writer understands; unknown targets are dropped.
    const mapped: Record<string, EffectKey> = {
      custom_favor: 'bond', custom_trust: 'trust', custom_friction: 'friction',
      npc_love: 'love', npc_lust: 'lust',
      player_mental: 'mental', player_money: 'money', player_fame: 'fame',
    };
    const k = mapped[d.target];
    if (!k) continue;
    out[k] = (out[k] ?? 0) + d.amount;
  }
  return out;
}

export function buildSceneStoryPage(ctx: PageContext): void {
  const host = ctx.host;
  clear(host);
  const settings = getSettings();
  if (!settings.enabled) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '总闸已关闭。' }));
    return;
  }

  const ids = Array.isArray(ctx.params.castIds) ? ctx.params.castIds.map(String) : [];
  const cards: CastCard[] = ids.map((id) => getCast(String(id))).filter((c): c is CastCard => !!c);
  if (!cards.length) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '没有可用的在场角色。' }));
    return;
  }
  const root = readRoot();
  if (!root) return;
  const idx = todayIndex();
  const focusId = String(ctx.params.focusId ?? cards[0].id);
  const focus = cards.find((c) => c.id === focusId) ?? cards[0];

  const plan = planRun(root.runtime, focus.id, VIRTUAL_SKELETON_ID, 0, settings.dailyLimit, idx);
  if (!plan.allowed) {
    host.appendChild(el('div', { class: 'ailn-warn', text: plan.reason }));
    return;
  }

  const snap = collectSnapshot();
  const scenes = listScenes(snap.location);
  const subScene = scenes.find((s) => String((window as any)?.SugarCube?.State?.passage ?? '').toLowerCase() === s.toLowerCase()) ?? '';

  ctx.shell.setTitle('场景剧情');
  host.appendChild(el('div', { class: 'ailn-chat-meta', text: `在场：${cards.map((c) => c.name).join('、')} · 节点 ${sceneNodeCount(settings)}` }));
  const status = el('div', { class: 'ailn-chat-meta', text: '正在根据当前场景创作剧情…' });
  host.appendChild(status);

  let exited = false;
  let offLeave: (() => void) | null = null;
  const settlePartial = (): void => {
    if (exited) return;
    exited = true;
    offLeave?.();
    mutateRuntime((rt) => { Object.assign(rt, commitRun(rt, focus.id, VIRTUAL_SKELETON_ID, idx)); });
  };
  offLeave = ctx.shell.onLeave(settlePartial);

  void generateSceneStory(cards, snap, subScene, settings).then((story: SceneStory) => {
    if (exited) return;
    // Keep diagnostic reasons in the log only — they must never surface as
    // story text (an earlier build showed "模板演出：模型输出未通过校验…"
    // as if it were narration).
    status.textContent = story.degraded ? '场景剧情 · 模板演出' : `场景剧情 · ${story.title}`;
    play(story);
  });

  function play(story: SceneStory): void {
    let nodeIndex = 0;
    const accumulated: SceneDelta[] = [];

    const renderNode = (): void => {
      clear(host);
      host.appendChild(el('div', { class: 'ailn-chat-header' }, [
        el('div', { class: 'ailn-chat-meta', text: `${status.textContent ?? ''}｜节点 ${nodeIndex + 1}/${story.nodes.length}` }),
      ]));
      const node = story.nodes[nodeIndex];
      if (!node) { finish(); return; }

      const body = el('div', { class: 'ailn-story-body' });
      body.appendChild(el('div', { class: 'ailn-story-scene', text: node.scene }));
      for (const line of node.lines) {
        body.appendChild(el('div', { class: 'ailn-story-line', text: line.who ? `${line.who}：${line.text}` : line.text }));
      }
      const opts = el('div', { class: 'ailn-story-options' });
      for (const o of node.options) {
        opts.appendChild(el('button', {
          class: 'ailn-btn ailn-btn-ghost ailn-story-option',
          text: o.text + (o.hint ? `（${o.hint}）` : ''),
          onclick: () => {
            accumulated.push(...o.deltas);
            nodeIndex += 1;
            renderNode();
          },
        }));
      }
      body.appendChild(opts);
      host.appendChild(body);
    };

    const finish = (): void => {
      if (exited) return;
      exited = true;
      offLeave?.();
      mutateRuntime((rt) => { Object.assign(rt, commitRun(rt, focus.id, VIRTUAL_SKELETON_ID, idx)); });

      const rootNow = readRoot();
      if (!rootNow) return;
      const canWrite = settings.allowStatWrite && !isReadOnly();
      const writeSettings = { ...settings, allowStatWrite: canWrite };
      const allRows: StatRow[] = [];
      const playerDeltas = accumulated.filter((d) => PLAYER_TARGETS.has(d.target));

      for (const card of cards) {
        const effects = toEffects(accumulated, card.name, card.id === focus.id);
        const rows = planStoryEffects(card, rootNow, writeSettings, effects, {
          multiplier: plan.multiplier,
          forceDryRun: plan.narrationOnly,
        }).rows;
        allRows.push(...rows);
      }

      const finishAndGo = (): void => {
        mutateMemory(focus.id, (m) => {
          const text = `${story.title}：和${cards.map((c) => c.name).join('、')}经历了一段场景剧情`.slice(0, 40);
          m.milestones = [...(m.milestones ?? []), { text, channel: 'meet' as const, at: Date.now() }].slice(-30);
        });
        advanceOneSlot();
        ctx.shell.replace('list');
      };

      const onConfirm = (): void => {
        if (canWrite) {
          for (const card of cards) {
            const effects = toEffects(accumulated, card.name, card.id === focus.id);
            const rows = planStoryEffects(card, rootNow, writeSettings, effects, {
              multiplier: plan.multiplier, forceDryRun: plan.narrationOnly,
            }).rows;
            writeStoryRows(rows, { card: getCast(card.id) ?? card, root: rootNow, settings: writeSettings });
          }
          void playerDeltas; // player stats are written through the focus card's rows above
          mutateRuntime((rt) => { rt.lastSettle = new Date().toISOString(); });
        } else {
          pushDryRun({
            at: Date.now(), castId: focus.id,
            rows: allRows.map((r) => ({ target: r.target, requested: r.requested, accepted: r.accepted, action: r.action, reason: r.reason })),
            bottleneck: allRows.some((r) => r.bottleneck),
          });
        }
        finishAndGo();
      };

      clear(host);
      ctx.shell.setTitle('场景剧情 · 结算');
      host.appendChild(el('div', { class: 'ailn-chat-header' }, [
        el('div', { class: 'ailn-chat-meta', text: `${story.title} · 演出结束` }),
      ]));
      // Reuse the vanilla settlement card with merged rows.
      const settlement = settlementFromStatRows(allRows, focus, writeSettings, false);
      if (!canWrite) settlement.dryRun = true;
      host.appendChild(renderSettlementCard(settlement, onConfirm));
    };

    renderNode();
  }
}

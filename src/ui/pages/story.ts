/** 随机剧情演出 (A2 / B1) — 骨架 + 模板演出，模型可用时只替换台词。 */
import { el, clear, flash } from '../dom.js';
import type { PageContext } from '../shell.js';
import {
  getCast, getSettings, readRoot, mutateCast, mutateRuntime, pushDryRun, mutateMemory, isReadOnly,
} from '../../core/namespace.js';
import { STAGE_LABEL } from '../../core/cast.js';
import { allSkeletons, passesGate } from '../../validate/skeleton.js';
import type { SkeletonDef, SkeletonType, Effects } from '../../validate/skeleton.js';
import { planRun, commitRun, todayIndex } from '../../runtime/limits.js';
import { advanceOneSlot } from '../../runtime/time.js';
import { planStoryEffects, writeStoryRows } from '../../stat/writer.js';
import type { StatRow } from '../../stat/writer.js';
import { settlementFromStatRows, detectPregnancyRisk } from '../../world/settlement.js';
import { applyPregnancyIntent } from '../../world/pregnancy.js';
import { renderSettlementCard } from '../settlement-view.js';
import { fillStory } from '../../ai/story.js';
import { isConfigured, getTextConfig } from '../../bridge/doli.js';
import type { CastCard } from '../../core/types.js';

const TYPE_LABEL: Record<SkeletonType, string> = {
  daily: '日常',
  progress: '推进',
  conflict: '冲突',
  care: '照顾',
  gift: '礼物',
  outsider: '外部压力',
};

/** One model-filled story at a time (B1 concurrency gate). */
let storyInFlight = false;

interface Session {
  skeleton: SkeletonDef;
  index: number;
  effects: Effects;
  multiplier: number;
  narrationOnly: boolean;
  lines: Record<string, string>;
  sceneAdd: Record<string, string>;
  degraded: boolean;
  degradedReason: string;
}

export function buildStoryPage(ctx: PageContext): void {
  const id = String(ctx.params.id ?? '');
  const found = getCast(id);
  const host = ctx.host;
  clear(host);

  if (!found) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '角色不存在或已被删除。' }));
    return;
  }
  const card: CastCard = found;

  const settings = getSettings();
  // Read-only safe mode also disables writes at the page layer, not just in the writer.
  const canWrite = settings.allowStatWrite && !isReadOnly();
  const writeSettings = { ...settings, allowStatWrite: canWrite };
  // Settings' defaultNodes (3–8) is the per-run node budget (ST-02b).
  const nodeBudget = Math.max(3, Math.min(8, Number(settings.defaultNodes) || 3));
  ctx.shell.setTitle(`剧情 · ${card.name}`);

  if (!settings.enabled) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '总闸已关闭。' }));
    return;
  }

  const candidates = allSkeletons().filter((s) => passesGate(card, s));
  const runtime = readRoot()?.runtime;
  const idx = todayIndex();

  if (!candidates.length) {
    host.appendChild(el('div', { class: 'ailn-empty', text: '当前关系值还没有可用骨架：先把好感/信任抬起来，或降低摩擦。' }));
    // The top-right × is the only exit control; no in-page return button.
    return;
  }

  host.appendChild(el('div', { class: 'ailn-chat-meta', text: `关系：${STAGE_LABEL[card.relation.stage]} · 好感 ${card.relation.favor} · 信任 ${card.relation.trust} · 摩擦 ${card.relation.friction}` }));
  const modelCfg = getTextConfig();
  const modelLabel = modelCfg
    ? (modelCfg.source === 'custom' ? '自定义文字AI' : 'DOLI') + ` · ${modelCfg.modelName}`
    : '未配置';
  host.appendChild(el('div', { class: 'ailn-chat-meta', text: `今日已演 ${runtime?.dailyCount ?? 0}/${settings.dailyLimit} 次${isConfigured() ? ` · 模型：${modelLabel}` : ' · 模板演出（模型未配置）'}` }));

  const list = el('div', { class: 'ailn-story-list' });
  for (const s of candidates) {
    const plan = runtime
      ? planRun(runtime, card.id, s.id, s.cooldownDays, settings.dailyLimit, idx)
      : { allowed: true, multiplier: 1, narrationOnly: false, reason: '' };
    const row = el('div', { class: 'ailn-story-row' }, [
      el('div', { class: 'ailn-row-main' }, [
        el('div', { class: 'ailn-row-name' }, [
          s.title,
          el('span', { class: 'ailn-tag', text: TYPE_LABEL[s.type] }),
          el('span', { class: 'ailn-tag', text: s.reusable === 'once' ? '一次性' : s.reusable === 'limited' ? '有冷却' : '可重复' }),
        ]),
        el('div', { class: 'ailn-row-sub', text: `${s.nodes.length} 节点 · 冷却 ${s.cooldownDays} 天${plan.reason ? ` · ${plan.reason}` : ''}` }),
      ]),
      el('button', {
        class: 'ailn-btn', text: plan.allowed ? '开始' : '不可用', disabled: !plan.allowed,
        onclick: () => { void start(s, plan); },
      }),
    ]);
    list.appendChild(row);
  }
  host.appendChild(list);

  // In-scene "随机剧情" opens with a chosen skeletonId: skip the picker and
  // start that run directly. It still goes through planRun above (限额共享),
  // settlement, and advanceOneSlot() in finishAndGo() (时间推进).
  const forcedId = String(ctx.params.skeletonId ?? '');
  if (forcedId) {
    const forced = candidates.find((s) => s.id === forcedId);
    if (forced) {
      const forcedPlan = runtime
        ? planRun(runtime, card.id, forced.id, forced.cooldownDays, settings.dailyLimit, idx)
        : { allowed: true, multiplier: 1, narrationOnly: false, reason: '' };
      void start(forced, forcedPlan);
    }
  }

  async function start(s: SkeletonDef, plan: ReturnType<typeof planRun>): Promise<void> {
    const root = readRoot();
    if (!root) return;
    if (!plan.allowed) { flash(host, plan.reason); return; }
    // Authored arcs always play in full; defaultNodes is the budget for generated
    // segments (shown in the header), not a knife that cuts a written arc.
    const nodes = s.nodes;

    const session: Session = {
      skeleton: s,
      index: 0,
      effects: {},
      multiplier: plan.narrationOnly ? 0 : plan.multiplier,
      narrationOnly: plan.narrationOnly,
      lines: {},
      sceneAdd: {},
      degraded: true,
      degradedReason: isConfigured() ? '' : '文字模型未配置',
    };

    clear(host);
    ctx.shell.setTitle(`${s.title} · ${card.name}`);

    let exited = false;
    let offLeave: (() => void) | null = null;
    // §8.6: leaving mid-story settles the nodes already finished (dry-run only —
    // an unconfirmed exit must never write numbers). The run then counts once.
    const partialSettle = (): void => {
      if (exited || session.index === 0) return;
      exited = true;
      offLeave?.();
      const root = readRoot();
      if (!root) return;
      mutateRuntime((rt) => {
        Object.assign(rt, commitRun(rt, card.id, s.id, idx));
      });
      const rows = planStoryEffects(getCast(card.id) ?? card, root, writeSettings, session.effects, {
        multiplier: session.multiplier,
        forceDryRun: true,
      }).rows;
      pushDryRun({
        at: Date.now(),
        castId: card.id,
        rows: rows.map((r) => ({ target: r.target, requested: r.requested, accepted: r.accepted, action: r.action, reason: r.reason })),
        bottleneck: rows.some((r) => r.bottleneck),
      });
      mutateMemory(card.id, (m) => {
        const text = `${s.title}：中途退出，按已完成 ${session.index} 个节点结算`.slice(0, 40);
        m.milestones = [...(m.milestones ?? []), { text, channel: 'meet' as const, at: Date.now() }].slice(-30);
      });
    };
    offLeave = ctx.shell.onLeave(partialSettle);
    host.appendChild(el('div', { class: 'ailn-chat-header' }, [
      el('div', { class: 'ailn-chat-meta', text: `${TYPE_LABEL[s.type]}｜${s.title}${plan.narrationOnly ? '（只演出，不结算）' : plan.multiplier === 0.5 ? '（收益减半）' : ''}｜节点预算 ${nodeBudget}` }),
    ]));

    const body = el('div', { class: 'ailn-story-body' });
    host.appendChild(body);
    body.appendChild(el('div', { class: 'ailn-empty', text: isConfigured() ? '正在取台词…' : '模板演出中…' }));

    if (isConfigured()) {
      if (storyInFlight) { flash(host, '已有剧情正在生成，请稍候'); return; }
      storyInFlight = true;
      try {
        const fill = await fillStory(card, s);
        session.lines = fill.lines;
        session.sceneAdd = fill.sceneAdd;
        session.degraded = fill.degraded;
        session.degradedReason = fill.reason ?? '';
        if (!fill.degraded) {
          for (const [k, v] of Object.entries(fill.effects)) {
            session.effects[k as keyof Effects] = (session.effects[k as keyof Effects] ?? 0) + v;
          }
        }
      } finally {
        storyInFlight = false;
      }
    }

    renderNode();

    function renderNode(): void {
      clear(body);
      if (session.narrationOnly) body.appendChild(el('div', { class: 'ailn-settlement-dry', text: '本次只演出：所有数值变化都不会结算。' }));
      if (session.degraded) body.appendChild(el('div', {
        class: 'ailn-degraded',
        text: `模板演出（模型未参与）${session.degradedReason ? `：${session.degradedReason}` : ''}`,
      }));

      const node = nodes[session.index];
      if (!node) { finish(); return; }

      body.appendChild(el('div', { class: 'ailn-story-progress', text: `节点 ${session.index + 1}/${nodes.length}｜${node.id}` }));
      body.appendChild(el('div', { class: 'ailn-story-scene', text: node.scene }));
      if (session.sceneAdd[node.id]) body.appendChild(el('div', { class: 'ailn-story-scene', text: session.sceneAdd[node.id] }));

      const line = session.lines[node.id] || s.fallbackText[node.id] || node.npcSlot;
      body.appendChild(el('div', { class: 'ailn-story-line', text: line }));

      const opts = el('div', { class: 'ailn-story-options' });
      for (const o of node.options) {
        opts.appendChild(el('button', {
          class: 'ailn-btn ailn-btn-ghost ailn-story-option',
          text: `${o.text}${o.hint ? `（${o.hint}）` : ''}`,
          onclick: () => {
            if (!session.narrationOnly) {
              for (const [k, v] of Object.entries(o.effects ?? {})) {
                session.effects[k as keyof Effects] = (session.effects[k as keyof Effects] ?? 0) + Number(v);
              }
            }
            session.index += 1;
            renderNode();
          },
        }));
      }
      body.appendChild(opts);
    }

    function finish(): void {
      if (exited) return;
      exited = true;
      offLeave?.();
      const fresh = getCast(card.id) ?? card;
      const rootNow = readRoot();
      if (!rootNow) { ctx.shell.replace('list'); return; }

      // Count the run only when it actually reaches settlement. A mid-story quit
      // must not consume the daily slot (LK-04).
      mutateRuntime((rt) => {
        Object.assign(rt, commitRun(rt, card.id, s.id, idx));
      });

      const rows: StatRow[] = planStoryEffects(fresh, rootNow, writeSettings, session.effects, {
        multiplier: session.multiplier,
        forceDryRun: session.narrationOnly,
      }).rows;

      const transcriptText = Object.values(session.lines).join('\n');
      const risk = detectPregnancyRisk(transcriptText);
      const settlement = settlementFromStatRows(rows, fresh, writeSettings, risk);

      clear(host);
      ctx.shell.setTitle('本段结算');
      host.appendChild(el('div', { class: 'ailn-chat-header' }, [
        el('div', { class: 'ailn-chat-meta', text: `${s.title} · 演出结束` }),
      ]));
      const finishAndGo = (): void => {
        // A completed story is worth remembering, at the same 40-char budget.
        const text = `${s.title}：和${fresh.name}演完一段${TYPE_LABEL[s.type]}剧情`.slice(0, 40);
        mutateMemory(fresh.id, (m) => {
          m.milestones = [...(m.milestones ?? []), { text, channel: 'meet' as const, at: Date.now() }].slice(-30);
        });
        // §9 order ends with 推时段. Guarded: no clock entry point → no-op.
        advanceOneSlot();
        ctx.shell.replace('list');
      };

      const onConfirm = (): void => {
        if (canWrite) {
          const result = writeStoryRows(rows, { card: fresh, root: rootNow, settings: writeSettings });
          mutateCast(fresh.id, (c) => { c.relation = { ...fresh.relation }; });
          mutateRuntime((rt) => {
            rt.dailyStats = { ...rootNow.runtime.dailyStats };
            rt.lastSettle = new Date().toISOString();
          });
          // Re-render with the real outcome, so "已写入" only appears after a write.
          const pregnancy = applyPregnancyIntent(fresh, transcriptText, writeSettings, true);
          const done = settlementFromStatRows(rows, fresh, writeSettings, risk);
          done.finalized = true;
          done.dryRun = false;
          done.pregnancyOutcome = pregnancy;
          done.pregnancy = pregnancy.status === 'no-risk' ? null : pregnancy.message;
          clear(host);
          ctx.shell.setTitle('本段结算（已写入）');
          host.appendChild(el('div', { class: 'ailn-chat-header' }, [
            el('div', { class: 'ailn-chat-meta', text: `${s.title} · 已确认` }),
          ]));
          host.appendChild(renderSettlementCard(done, finishAndGo));
          if (!result.applied.length) flash(host, '没有可写入的变化');
          else if (result.skipped.length) flash(host, `已跳过：${result.skipped.join('、')}`);
        } else {
          pushDryRun({
            at: Date.now(),
            castId: fresh.id,
            rows: rows.map((r) => ({ target: r.target, requested: r.requested, accepted: r.accepted, action: r.action, reason: r.reason })),
            bottleneck: settlement.bottleneck,
          });
          finishAndGo();
        }
      };
      host.appendChild(renderSettlementCard(settlement, onConfirm));
    }
  }
}

export function storyEntryButton(ctx: PageContext, card: CastCard): HTMLElement {
  return el('button', {
    class: 'ailn-btn ailn-btn-ghost', text: '演一段',
    onclick: () => ctx.shell.open('story', { id: card.id }),
  });
}

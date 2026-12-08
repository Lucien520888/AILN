/** 相遇/相处与聊天页（合并式：线上通道复用同一份记忆）(§7 / §13). */
import { el, clear, flash, option } from '../dom.js';
import type { PageContext } from '../shell.js';
import {
  getCast, getMemory, patchMemory, getRuntime, patchRuntime, getSettings,
  readRoot, mutateCast, mutateRuntime, pushDryRun, isReadOnly,
} from '../../core/namespace.js';
import { computeAcquaintance, STAGE_LABEL } from '../../core/cast.js';
import { collectSnapshot, snapshotLines } from '../../world/snapshot.js';
import { checkGate, KNOWN_LOCATIONS } from '../../world/gate.js';
import { readVanillaProgress } from '../../world/vanilla.js';
import { adjudicate, applyVerdicts, buildDryRun } from '../../ai/adjudicate.js';
import type { ProposedDelta } from '../../ai/adjudicate.js';
import { buildSettlement, detectPregnancyRisk } from '../../world/settlement.js';
import { applyPregnancyIntent } from '../../world/pregnancy.js';
import { evaluateAppointment, toAppointment } from '../../world/appointment.js';
import { renderSettlementCard } from '../settlement-view.js';
import { runChatTurn, appendTurns, compactMilestones } from '../../ai/chat.js';
import { isConfigured } from '../../bridge/doli.js';
import { FACTS_LIMIT, TIME_SLOTS, SLOT_LABEL } from '../../core/constants.js';
import type { Appointment, CastCard, Channel, TimeSlot } from '../../core/types.js';

export function buildChatPage(ctx: PageContext): void {
  const id = String(ctx.params.id ?? '');
  const card = getCast(id);
  const host = ctx.host;
  clear(host);

  if (!card) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '角色不存在或已被删除。' }));
    return;
  }

  const settings = getSettings();
  const gate = checkGate({ enabled: settings.enabled });
  if (!gate.allowed) {
    host.appendChild(el('div', { class: 'ailn-warn', text: `入口不可用：${gate.detail}` }));
    // The top-right × is the only exit control; no in-page return button.
    return;
  }

  const channel: Channel = ctx.params.channel === 'sms' ? 'sms' : 'meet';
  const snap = collectSnapshot();
  const memory = getMemory(card.id);
  const acq = computeAcquaintance(memory, card.relation.favor);

  // Every proposal made in this meeting, adjudicated only at the end (§8.6).
  const pendingDeltas: ProposedDelta[] = [];
  const seenText: string[] = [];

  // First meeting bookkeeping: capture vanilla progress + last meet day.
  if (ctx.params.mode === 'meet' && acq === 'unmet') {
    const progress = readVanillaProgress(card.takeover) ?? {};
    progress.__meetCount = 1;
    patchMemory(card.id, { vanilla: progress });
    const rt = getRuntime();
    patchRuntime({ lastMeet: { ...rt.lastMeet, [card.id]: Math.floor(Date.now() / 86400000) } });
  } else if (ctx.params.mode === 'meet') {
    const progress = readVanillaProgress(card.takeover);
    if (progress) {
      const prev = getMemory(card.id).vanilla ?? {};
      const meetCount = (typeof prev.__meetCount === 'number' ? prev.__meetCount : 0) + 1;
      patchMemory(card.id, { vanilla: { ...progress, __meetCount: meetCount } });
    }
  }

  ctx.shell.setTitle(`${card.name} · ${STAGE_LABEL[card.relation.stage]}`);
  // Chat is an endpoint page: the top-right × is the single exit control.
  ctx.shell.setBackVisible(false);

  const header = el('div', { class: 'ailn-chat-header' });
  for (const line of snapshotLines(snap)) {
    // The player summary is noise on a character page; one fact per line is
    // easier to scan than the old semicolon-separated paragraph.
    if (line.startsWith('玩家')) continue;
    header.appendChild(el('div', { class: 'ailn-chat-meta', text: line }));
  }
  header.appendChild(el('div', { class: 'ailn-chat-meta', text: `好感 ${card.relation.favor}` }));
  header.appendChild(el('div', { class: 'ailn-chat-meta', text: `信任 ${card.relation.trust}` }));
  header.appendChild(el('div', { class: 'ailn-chat-meta', text: `摩擦 ${card.relation.friction}` }));
  host.appendChild(header);

  if (!isConfigured()) {
    // describeStatus() === 'ok' only means DOLI mode; custom mode ('ok-custom')
    // is equally usable, so gate on isConfigured() instead of the status string.
    host.appendChild(el('div', {
      class: 'ailn-warn',
      text: '文字AI未连接（DOLI 与自定义均未配置）：对话会降级为模板台词。',
    }));
  }

  const transcript = el('div', { class: 'ailn-transcript' });
  const renderTranscript = (): void => {
    clear(transcript);
    const mem = getMemory(card.id);
    if (!mem.recent.length) {
      transcript.appendChild(el('div', { class: 'ailn-empty', text: '还没有对话。' }));
      return;
    }
    for (const turn of mem.recent) {
      transcript.appendChild(el('div', {
        class: `ailn-bubble ${turn.role === 'player' ? 'is-player' : 'is-npc'}`,
        text: turn.text,
      }));
    }
    transcript.scrollTop = transcript.scrollHeight;
  };
  renderTranscript();
  host.appendChild(transcript);

  // ── 约见 (§6.3): code decides, model never estimates the odds ─────────────
  const apptBox = el('div', { class: 'ailn-appointment-box' });
  const renderAppointments = (): void => {
    clear(apptBox);
    const today = getRuntime().dayKey;
    const mine = (getRuntime().appointments ?? []).filter((a) => a.castId === card.id && a.dayKey === today);
    if (!mine.length) return;
    apptBox.appendChild(el('div', { class: 'ailn-row-sub', text: '今日约见：' }));
    for (const a of mine) {
      apptBox.appendChild(el('div', {
        class: 'ailn-row-sub',
        text: `· ${SLOT_LABEL[a.slot]} @ ${a.location}｜${a.acceptance === 'declined' ? '已拒绝' : a.willNoShow ? '答应了但大概率不来' : a.acceptance === 'cold' ? '冷淡地答应了' : '答应了'}（${a.reason}）`,
      }));
    }
  };
  renderAppointments();
  host.appendChild(apptBox);

  const openAppointmentForm = (): void => {
    if (host.querySelector('.ailn-appt-form')) return;
    const today = getRuntime().dayKey;
    const locs = Array.from(new Set([...card.spots.map((s) => s.location), ...KNOWN_LOCATIONS])).slice(0, 80);
    const slotSel = el('select', { class: 'ailn-input' }, TIME_SLOTS.map((s) => option(s, SLOT_LABEL[s], s === snap.slot)));
    const locSel = el('select', { class: 'ailn-input' }, locs.map((l) => option(l, l, l === snap.location)));
    const form = el('div', { class: 'ailn-appt-form' }, [
      el('div', { class: 'ailn-row-sub', text: '约见：时段 + 地点（判定由代码按关系值给出，不由模型估）' }),
      slotSel,
      locSel,
      el('button', {
        class: 'ailn-btn ailn-btn-primary',
        text: '提出约见',
        onclick: () => {
          const slot = slotSel.value as TimeSlot;
          const location = locSel.value;
          const rt = getRuntime();
          const decision = evaluateAppointment({ card, dayKey: today, slot, location, existing: rt.appointments ?? [] });
          const appt: Appointment = toAppointment({ card, dayKey: today, slot, location, existing: rt.appointments ?? [] }, decision);
          mutateRuntime((r) => { r.appointments = [...(r.appointments ?? []), appt].slice(-60); });
          flash(host, `${card.name}：${decision.reason}`);
          form.remove();
          renderAppointments();
        },
      }),
      el('button', { class: 'ailn-btn ailn-btn-ghost', text: '取消', onclick: () => form.remove() }),
    ]);
    apptBox.appendChild(form);
  };

  // ── 结算 (§8.6 / §9.2) ──────────────────────────────────────────────────
  const settle = (): void => {
    const root = readRoot();
    if (!root) { ctx.shell.replace('list'); return; }
    const current = getCast(card.id) ?? card;
    const canWrite = settings.allowStatWrite && !isReadOnly();
    const wSettings = { ...settings, allowStatWrite: canWrite };
    const verdicts = adjudicate(pendingDeltas, { cast: current, root, settings: wSettings });
    const transcriptText = seenText.join('\n');
    const risk = detectPregnancyRisk(transcriptText);
    const settlement = buildSettlement(verdicts, current, wSettings, risk);

    if (!canWrite) {
      pushDryRun(buildDryRun(current.id, verdicts));
    }

    clear(host);
    ctx.shell.setTitle(`${current.name} · 本段结算`);
    host.appendChild(el('div', { class: 'ailn-chat-header' }, [
      el('div', { class: 'ailn-chat-meta', text: `与 ${current.name} 的这段相处结束` }),
    ]));

    const cardEl = renderSettlementCard(settlement, () => {
      if (!canWrite) {
        ctx.shell.replace('list');
        return;
      }
      const ctxNow = { cast: current, root, settings: wSettings };
      const result = applyVerdicts(verdicts, ctxNow);
      // Persist the mutated card + runtime counters (§14: copy-on-write).
      mutateCast(current.id, (c) => {
        c.relation = { ...ctxNow.cast.relation };
      });
      mutateRuntime((r) => {
        r.dailyStats = { ...ctxNow.root.runtime.dailyStats };
        r.lastSettle = new Date().toISOString();
      });

      // Pregnancy is handed to the vanilla entry point, never decided here.
      // Only a real (non-dry-run) settlement reaches this branch.
      const pregnancy = applyPregnancyIntent(current, transcriptText, wSettings, true);
      const fresh = getCast(current.id) ?? current;
      const done = buildSettlement(verdicts, fresh, wSettings, risk);
      done.finalized = true;
      done.dryRun = false;
      done.pregnancyOutcome = pregnancy;
      done.pregnancy = pregnancy.status === 'no-risk' ? null : pregnancy.message;

      clear(host);
      ctx.shell.setTitle(`${fresh.name} · 本段结算（已写入）`);
      host.appendChild(el('div', { class: 'ailn-chat-header' }, [
        el('div', { class: 'ailn-chat-meta', text: `与 ${fresh.name} 的这段相处已确认` }),
      ]));
      host.appendChild(renderSettlementCard(done, () => ctx.shell.replace('list')));
      if (result.applied === 0) flash(host, '没有可写入的数值变化');
    });
    host.appendChild(cardEl);
  };

  const input = el('textarea', { class: 'ailn-chat-input' }) as HTMLTextAreaElement;
  input.rows = 2;
  input.placeholder = '说点什么……（回车发送，Shift+回车换行）';

  const sendBtn = el('button', { class: 'ailn-btn ailn-btn-primary', text: '发送' });
  const status = el('div', { class: 'ailn-chat-status', text: '' });

  const send = async (): Promise<void> => {
    const text = input.value.trim();
    if (!text) return;
    if (sendBtn.hasAttribute('disabled')) return;

    input.value = '';
    // Optimistic player bubble.
    transcript.appendChild(el('div', { class: 'ailn-bubble is-player', text }));
    transcript.scrollTop = transcript.scrollHeight;
    seenText.push(text);

    sendBtn.setAttribute('disabled', 'true');
    status.textContent = `${card.name} 正在回应…`;

    const current = getCast(card.id) ?? card;
    const mem = getMemory(card.id);
    const res = await runChatTurn({ card: current, memory: mem, snapshot: collectSnapshot(), playerText: text });

    const nextRecent = appendTurns(mem.recent, text, res.output.reply, channel);
    const patch: Parameters<typeof patchMemory>[1] = { recent: nextRecent };
    if (res.output.milestone) {
      patch.milestones = [...(mem.milestones ?? []), { text: res.output.milestone, channel, at: Date.now() }].slice(-30);
    }
    patchMemory(card.id, patch);
    seenText.push(res.output.reply);

    // Proposals are only *collected* here; they are adjudicated at settlement.
    for (const d of res.output.deltas ?? []) pendingDeltas.push(d);

    // 自留事实表 (§5.3): whatever free-space detail she just fixed, keep it.
    if (res.output.newFacts?.length) {
      mutateCast(card.id, (c) => {
        for (const f of res.output.newFacts ?? []) {
          c.facts = (c.facts ?? []).filter((x) => x.key !== f.key);
          c.facts.push({ key: f.key, value: f.value, at: Date.now(), source: 'ai' });
        }
        c.facts = c.facts.slice(-FACTS_LIMIT);
      });
    }

    transcript.appendChild(el('div', { class: 'ailn-bubble is-npc', text: res.output.reply }));
    if (res.output.mood) {
      transcript.appendChild(el('div', { class: 'ailn-mood', text: `（${res.output.mood}）` }));
    }
    if (res.degraded) {
      transcript.appendChild(el('div', { class: 'ailn-degraded', text: `降级演出：${res.degradedReason ?? '模型不可用'}` }));
    }
    transcript.scrollTop = transcript.scrollHeight;

    sendBtn.removeAttribute('disabled');
    status.textContent = '';

    // Compaction is async and never blocks the passage.
    if ((getMemory(card.id).milestones ?? []).length >= 20) {
      void compactMilestones(getMemory(card.id).milestones).then((r) => {
        if (r.summary) patchMemory(card.id, { summary: r.summary, milestones: r.milestones });
      });
    }
  };

  sendBtn.addEventListener('click', () => { void send(); });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      void send();
    }
  });

  const footer = el('div', { class: 'ailn-chat-footer' }, [input, sendBtn]);
  host.appendChild(footer);
  host.appendChild(status);

  const tools = el('div', { class: 'ailn-actions' }, [
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '档案', onclick: () => ctx.shell.open('archive', { id: card.id }) }),
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '短信', onclick: () => ctx.shell.open('sms', { id: card.id }) }),
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '约见', onclick: openAppointmentForm }),
    el('button', {
      class: 'ailn-btn ailn-btn-ghost',
      text: '结束会面',
      onclick: () => settle(),
    }),
  ]);
  host.appendChild(tools);

  if (!isConfigured()) flash(host, '当前为模板降级模式');
}

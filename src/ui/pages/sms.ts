/**
 * SMS channel (B2).
 *
 * SmartPhone is not present in this workspace, so per plan we build our own
 * message page instead of pretending to reuse an interface. Rules:
 * - channel is `sms` on every stored turn / milestone
 * - replies arrive after a delay; leaving the page cancels the pending turn and
 *   persists nothing (no half-written exchange in memory)
 * - "已读不回" is a first-class option: the player's message is kept, no reply
 */
import { el, clear, flash } from '../dom.js';
import type { PageContext } from '../shell.js';
import { getCast, getSettings, getMemory, mutateCast, mutateMemory } from '../../core/namespace.js';
import { appendTurns, runChatTurn } from '../../ai/chat.js';
import { isConfigured } from '../../bridge/doli.js';
import { collectSnapshot } from '../../world/snapshot.js';
import { STAGE_LABEL } from '../../core/cast.js';

/** Reply delay (ms). Long enough to feel like a message, short enough to test. */
const SMS_DELAY = 1400;

export function buildSmsPage(ctx: PageContext): void {
  const id = String(ctx.params.id ?? '');
  const card = getCast(id);
  const host = ctx.host;
  clear(host);

  if (!card) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '角色不存在或已被删除。' }));
    return;
  }
  if (!getSettings().enabled) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '总闸已关闭。' }));
    return;
  }

  ctx.shell.setTitle(`短信 · ${card.name}`);
  // SMS is an endpoint page: the top-right × is the single exit control.
  ctx.shell.setBackVisible(false);
  let alive = true;

  const header = el('div', { class: 'ailn-chat-header' }, [
    el('div', { class: 'ailn-chat-meta', text: `${STAGE_LABEL[card.relation.stage]} · 好感 ${card.relation.favor} · 信任 ${card.relation.trust}` }),
    el('div', { class: 'ailn-chat-meta', text: '短信是短对话，有延迟；离开页面不会保存半截对话。' }),
  ]);
  host.appendChild(header);

  if (!isConfigured()) host.appendChild(el('div', { class: 'ailn-warn', text: '文字模型未配置：短信会降级为模板回复。' }));

  const transcript = el('div', { class: 'ailn-transcript' });
  const renderTranscript = (): void => {
    clear(transcript);
    const msgs = getMemory(card.id).recent.filter((t) => t.channel === 'sms');
    if (!msgs.length) {
      transcript.appendChild(el('div', { class: 'ailn-empty', text: '还没有短信。' }));
      return;
    }
    for (const turn of msgs) {
      transcript.appendChild(el('div', {
        class: `ailn-bubble ${turn.role === 'player' ? 'is-player' : 'is-npc'}`,
        text: turn.text,
      }));
    }
    transcript.scrollTop = transcript.scrollHeight;
  };
  renderTranscript();
  host.appendChild(transcript);

  const input = el('textarea', { class: 'ailn-chat-input', placeholder: '发条短信……' }) as HTMLTextAreaElement;
  input.rows = 2;
  const sendBtn = el('button', { class: 'ailn-btn ailn-btn-primary', text: '发送' });
  const readOnlyBtn = el('button', { class: 'ailn-btn ailn-btn-ghost', text: '已读不回', title: '只记录你发的这条，对方不回' });
  const status = el('div', { class: 'ailn-chat-status', text: '' });

  const send = async (noReply: boolean): Promise<void> => {
    const text = input.value.trim();
    if (!text || sendBtn.hasAttribute('disabled')) return;
    input.value = '';
    sendBtn.setAttribute('disabled', 'true');
    readOnlyBtn.setAttribute('disabled', 'true');
    status.textContent = noReply ? '已发出（对方不会回）…' : `${card.name} 正在输入…`;

    if (noReply) {
      // Player-only record; the character deliberately stays silent.
      mutateMemory(card.id, (m) => {
        m.recent = [...m.recent, { role: 'player' as const, text, at: Date.now(), channel: 'sms' as const }].slice(-16);
      });
      renderTranscript();
      status.textContent = '';
      sendBtn.removeAttribute('disabled');
      readOnlyBtn.removeAttribute('disabled');
      return;
    }

    const current = getCast(card.id) ?? card;
    const res = await runChatTurn({ card: current, memory: getMemory(card.id), snapshot: collectSnapshot(), playerText: text });
    await new Promise((r) => setTimeout(r, SMS_DELAY));

    // User left the page while the "message" was in flight → drop it entirely.
    if (!alive) return;

    mutateMemory(card.id, (m) => {
      m.recent = appendTurns(m.recent, text, res.output.reply ?? '', 'sms');
      if (res.output.milestone) {
        m.milestones = [...(m.milestones ?? []), { text: res.output.milestone, channel: 'sms' as const, at: Date.now() }].slice(-30);
      }
    });
    renderTranscript();
    if (res.degraded) status.textContent = `降级回复：${res.degradedReason ?? '模型不可用'}`;
    else status.textContent = '';
    sendBtn.removeAttribute('disabled');
    readOnlyBtn.removeAttribute('disabled');

    if (res.output.newFacts?.length) {
      mutateCast(card.id, (c) => {
        for (const f of res.output.newFacts ?? []) {
          c.facts = (c.facts ?? []).filter((x) => x.key !== f.key);
          c.facts.push({ key: f.key, value: f.value, at: Date.now(), source: 'ai' });
        }
        c.facts = c.facts.slice(-40);
      });
    }
  };

  sendBtn.addEventListener('click', () => { void send(false); });
  readOnlyBtn.addEventListener('click', () => { void send(true); });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); void send(false); }
  });

  host.appendChild(el('div', { class: 'ailn-chat-footer' }, [input, sendBtn, readOnlyBtn]));
  host.appendChild(status);

  host.appendChild(el('div', { class: 'ailn-actions' }, [
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '见面', onclick: () => { alive = false; ctx.shell.open('chat', { id: card.id, mode: 'meet' }); } }),
    // The top-right × is the only exit control; no in-page return button.
  ]));

  // Leaving the page (back/close) must cancel in-flight replies.
  ctx.shell.onLeave(() => { alive = false; });
  if (!isConfigured()) flash(host, '模板降级模式');
}

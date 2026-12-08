/**
 * Interaction page — "visual-novel" style hub opened by clicking a character.
 * Shows the character portrait/figure and two primary actions:
 *   - 聊天  → the existing AI chat page (§7)
 *   - 同寝  → the vanilla intimacy engine (world/intimacy.ts)
 * Secondary actions stay available but de-emphasised.
 */
import { el, clear, flash } from '../dom.js';
import type { PageContext } from '../shell.js';
import { getCast, getMemory, getAssets } from '../../core/namespace.js';
import { STAGE_LABEL, computeAcquaintance } from '../../core/cast.js';
import { collectSnapshot, snapshotLines } from '../../world/snapshot.js';
import { renderDollPreview } from '../doll.js';
import { startIntimacy, canStartIntimacy } from '../../world/intimacy.js';
import { isConfigured } from '../../bridge/doli.js';
import type { CastCard } from '../../core/types.js';

function figure(card: CastCard): HTMLElement {
  const wrap = el('div', { class: 'ailn-interact-figure' });
  const thumb = getAssets(card.id).thumb;
  if (thumb) {
    const img = el('img', { class: 'ailn-interact-portrait' });
    img.src = thumb;
    wrap.appendChild(img);
  } else {
    // Use the same layered-body engine the vanilla game uses when available;
    // doll.ts falls back to a silhouette/text preview on unsupported devices.
    renderDollPreview(wrap, card.appearance, card.gender, card.id || card.name);
  }
  return wrap;
}

export function buildInteractPage(ctx: PageContext): void {
  const id = String(ctx.params.id ?? '');
  const card = getCast(id);
  const host = ctx.host;
  clear(host);

  if (!card) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '角色不存在或已被删除。' }));
    return;
  }

  const memory = getMemory(card.id);
  const acq = computeAcquaintance(memory, card.relation.favor);
  ctx.shell.setTitle(`${card.name} · 互动`);

  const snap = collectSnapshot();

  // Root: a single vertical flow. Each section is its own block; spacing comes
  // from gap on the container, never from ad-hoc margins that let content
  // overlap (the previous layout's buttons and text collided).
  const root = el('div', { class: 'ailn-interact' });

  // ── ① title ──────────────────────────────────────────────────────────
  root.appendChild(el('div', { class: 'ailn-interact-head' }, [
    el('div', { class: 'ailn-interact-name', text: card.name }),
    el('div', { class: 'ailn-interact-stage', text: `${STAGE_LABEL[card.relation.stage]} · 好感 ${card.relation.favor}` }),
  ]));

  // ── ② situation: each fact on its own line ────────────────────────────
  const situation = el('div', { class: 'ailn-interact-situation' });
  for (const line of snapshotLines(snap)) {
    // The player summary (name/gender/hair/eyes, often "unknown") is noise on
    // a character page — keep only the world context lines.
    if (line.startsWith('玩家')) continue;
    situation.appendChild(el('div', { class: 'ailn-interact-sit-line', text: line }));
  }
  root.appendChild(situation);

  // ── ③ portrait (size intentionally unchanged) ────────────────────────
  root.appendChild(figure(card));

  // ── ④ primary actions ────────────────────────────────────────────────
  const chatBtn = el('button', {
    class: 'ailn-btn ailn-btn-primary ailn-interact-primary',
    text: '聊天',
    onclick: () => ctx.shell.open('chat', { id: card.id, mode: 'meet' }),
  });

  const intimacyGate = canStartIntimacy();
  const sleepBtn = el('button', {
    class: 'ailn-btn ailn-interact-primary ailn-interact-sleep',
    text: '同寝',
    title: intimacyGate.ok ? '进入原版亲密场景，数值由游戏本体结算' : (intimacyGate.reason ?? ''),
    onclick: () => {
      if (!intimacyGate.ok) { flash(host, intimacyGate.reason ?? '当前无法同寝'); return; }
      const res = startIntimacy(card, String(snap.passage || 'Bedroom'));
      if (!res.ok) { flash(host, res.reason ?? '同寝失败'); return; }
      ctx.shell.close();
    },
  });
  if (!intimacyGate.ok) sleepBtn.setAttribute('disabled', 'true');
  root.appendChild(el('div', { class: 'ailn-interact-actions' }, [chatBtn, sleepBtn]));

  // ── ⑤ profile card ───────────────────────────────────────────────────
  const info = el('div', { class: 'ailn-interact-info' });
  const row = (label: string, value: string): void => {
    info.appendChild(el('div', { class: 'ailn-interact-row' }, [
      el('span', { class: 'ailn-interact-key', text: label }),
      el('span', { class: 'ailn-interact-val', text: value || '—' }),
    ]));
  };
  row('身份', card.occupation || '未设定');
  row('关系', acq === 'unmet' ? '尚未见过' : acq === 'met' ? '见过' : '熟识');
  row('信任 / 摩擦', `${card.relation.trust} / ${card.relation.friction}`);
  const facts = (card.facts ?? []).slice(-3).map((f) => f.value).filter(Boolean);
  if (facts.length) row('已知', facts.join('、'));
  root.appendChild(info);

  // ── ⑥ secondary actions ──────────────────────────────────────────────
  root.appendChild(el('div', { class: 'ailn-actions' }, [
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '档案', onclick: () => ctx.shell.open('archive', { id: card.id }) }),
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '短信', onclick: () => ctx.shell.open('sms', { id: card.id }) }),
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '剧情', onclick: () => ctx.shell.open('story', { id: card.id }) }),
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '编辑', onclick: () => ctx.shell.open('editor', { id: card.id }) }),
  ]));

  // The injection status / re-sync controls were removed: a card that is not
  // injected never reaches this page, so the diagnostic block was dead UI.

  if (!isConfigured()) {
    root.appendChild(el('div', { class: 'ailn-warn', text: '未配置文字 AI：聊天会降级为模板台词。' }));
  }

  host.appendChild(root);
}

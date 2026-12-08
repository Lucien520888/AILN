/** 恋爱名单 (§13). Vanilla acquaintances split from custom characters. */
import { el, clear } from '../dom.js';
import type { PageContext } from '../shell.js';
import { listCasts, getMemory, getAssets, getRuntime } from '../../core/namespace.js';
import { STAGE_LABEL, computeAcquaintance, GENDER_LABEL } from '../../core/cast.js';
import { hintFor, rollEncounter } from '../../world/encounter.js';
import { collectSnapshot } from '../../world/snapshot.js';
import { getLove, getLust } from '../../world/vanilla.js';
import { storyEntryButton } from './story.js';
import type { CastCard } from '../../core/types.js';

function portrait(card: CastCard): HTMLElement {
  const thumb = getAssets(card.id).thumb;
  if (thumb) {
    const img = el('img', { class: 'ailn-avatar' });
    img.src = thumb;
    return img;
  }
  const letter = (card.name || '?').slice(0, 1);
  return el('div', { class: 'ailn-avatar ailn-avatar-empty', text: letter });
}

function row(ctx: PageContext, card: CastCard, present: boolean, hint: string): HTMLElement {
  const memory = getMemory(card.id);
  const acq = computeAcquaintance(memory, card.relation.favor);
  const todayIndex = Math.floor(Date.now() / 86400000);
  const last = getRuntime().lastMeet?.[card.id];
  const lastMeetText = typeof last === 'number'
    ? (todayIndex - last <= 0 ? '今天见过' : `${todayIndex - last} 天前见过`)
    : '';
  const lastMeet = lastMeetText ? el('span', { class: 'ailn-row-last', text: lastMeetText }) : null;

  const meta: string[] = [`${STAGE_LABEL[card.relation.stage]}  ${card.relation.favor}/100`];
  if (card.takeover) {
    const love = getLove(card.takeover.vanillaName);
    const lust = getLust(card.takeover.vanillaName);
    if (love != null) meta.push(`原版 love ${love}`);
    if (lust != null) meta.push(`lust ${lust}`);
  }
  if (acq === 'unmet') meta.push('尚未见过');

  const subtitle = el('div', { class: 'ailn-row-sub', text: `${meta.join(' · ')}` });
  const where = el('div', {
    class: `ailn-row-where${present ? ' is-present' : ''}`,
    text: present ? `此刻就在 ${hint || '附近'}` : `${hint}${acq === 'unmet' ? '（只知线索）' : ''}`,
  });

  const actions = el('div', { class: 'ailn-row-actions' });
  if (acq === 'unmet' && !present) {
    // §6.1: never offered as "chat-able" before the first meeting.
    actions.appendChild(el('button', { class: 'ailn-btn ailn-btn-ghost', text: '未见过', disabled: true }));
  } else if (present) {
    actions.appendChild(el('button', {
      class: 'ailn-btn', text: '打招呼',
      onclick: () => ctx.shell.open('interact', { id: card.id, mode: 'meet' }),
    }));
  } else {
    actions.appendChild(el('button', {
      class: 'ailn-btn ailn-btn-ghost', text: '不在附近', disabled: true,
    }));
  }
  actions.appendChild(el('button', {
    class: 'ailn-btn ailn-btn-ghost', text: '编辑',
    onclick: () => ctx.shell.open('editor', { id: card.id }),
  }));
  actions.appendChild(storyEntryButton(ctx, card));
  actions.appendChild(el('button', {
    class: 'ailn-btn ailn-btn-ghost', text: '档案',
    onclick: () => ctx.shell.open('archive', { id: card.id }),
  }));

  return el('div', { class: 'ailn-row' }, [
    portrait(card),
    el('div', { class: 'ailn-row-main' }, [
      el('div', {
        class: 'ailn-row-name ailn-row-name-clickable',
        title: '点击进入互动页面',
        onclick: () => ctx.shell.open('interact', { id: card.id }),
      }, [
        card.name || '未命名',
        el('span', { class: 'ailn-tag', text: GENDER_LABEL[card.gender] ?? card.gender }),
        card.takeover ? el('span', { class: 'ailn-tag ailn-tag-vanilla', text: '接管' }) : null,
        lastMeet,
      ]),
      subtitle,
      where,
    ]),
    actions,
  ]);
}

export function buildListPage(ctx: PageContext): void {
  ctx.shell.setTitle('恋爱名单');
  const host = ctx.host;
  clear(host);

  const snap = collectSnapshot();
  const casts = listCasts();

  const toolbar = el('div', { class: 'ailn-toolbar' }, [
    el('button', { class: 'ailn-btn ailn-btn-primary', text: '＋ 新建角色', onclick: () => ctx.shell.open('editor', {}) }),
    el('button', { class: 'ailn-btn', text: '原版角色', title: '从游戏内 NPC 直接接管，无需手动填写设定', onclick: () => ctx.shell.open('takeover', {}) }),
    el('div', { class: 'ailn-toolbar-note', text: `${snap.location} · ${snap.slot}` }),
  ]);
  host.appendChild(toolbar);

  const takeover = casts.filter((c) => !!c.takeover);
  const custom = casts.filter((c) => !c.takeover);
  const appointments = getRuntime().appointments ?? [];

  const section = (title: string, list: CastCard[]): void => {
    host.appendChild(el('div', { class: 'ailn-section-title', text: `${title}（${list.length}）` }));
    if (!list.length) {
      host.appendChild(el('div', { class: 'ailn-empty', text: title === '原版熟人' ? '还没有接管任何人。' : '还没有自定义角色，先建一个吧。' }));
      return;
    }
    for (const card of list) {
      const enc = rollEncounter(card, snap.dayKey, snap.slot, snap.location, appointments);
      const present = !!enc?.present;
      const today = appointments.find((a) => a.castId === card.id && a.dayKey === snap.dayKey && a.acceptance !== 'declined');
      const hint = today
        ? `${today.willNoShow ? '约了但可能不来' : '今天有约'}：${today.location}`
        : (present && enc?.spot ? enc.spot.location : hintFor(card, snap.slot));
      host.appendChild(row(ctx, card, present, hint));
    }
  };

  section('原版熟人', takeover);
  section('自定义', custom);

  if (snap.combat) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '当前在战斗中：相遇与剧情入口已锁定（事件锁）。' }));
  }
}

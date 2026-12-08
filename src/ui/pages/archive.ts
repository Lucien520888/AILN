/** 故事档案 (§13) — read-only timeline; never fed back into the prompt wholesale. */
import { el, clear } from '../dom.js';
import type { PageContext } from '../shell.js';
import { getCast, getMemory, getAssets } from '../../core/namespace.js';
import { STAGE_LABEL } from '../../core/cast.js';
import { exportLight, exportFull, serializeShare } from '../../core/share.js';
import { describePregnancy } from '../../world/pregnancy.js';

export function buildArchivePage(ctx: PageContext): void {
  const card = getCast(String(ctx.params.id ?? ''));
  const host = ctx.host;
  clear(host);
  if (!card) {
    host.appendChild(el('div', { class: 'ailn-warn', text: '角色不存在。' }));
    return;
  }
  ctx.shell.setTitle(`档案 · ${card.name}`);

  const memory = getMemory(card.id);
  const thumb = getAssets(card.id).thumb;
  const pregnancyStatus = describePregnancy(card);

  host.appendChild(el('div', { class: 'ailn-profile' }, [
    thumb ? el('img', { class: 'ailn-avatar-lg' }) : el('div', { class: 'ailn-avatar-lg ailn-avatar-empty', text: card.name.slice(0, 1) }),
    el('div', { class: 'ailn-profile-main' }, [
      el('div', { class: 'ailn-row-name', text: card.name }),
      el('div', { class: 'ailn-row-sub', text: `${STAGE_LABEL[card.relation.stage]} · 好感 ${card.relation.favor} · 信任 ${card.relation.trust} · 摩擦 ${card.relation.friction}` }),
      el('div', { class: 'ailn-row-sub', text: `初见：${card.initialRelation}${card.takeover ? ` · 接管 ${card.takeover.vanillaName}` : ''}` }),
      pregnancyStatus ? el('div', { class: 'ailn-row-sub', text: `受孕状态：${pregnancyStatus}` }) : null,
    ]),
  ]));
  const img = host.querySelector('.ailn-avatar-lg') as HTMLImageElement | null;
  if (img && thumb) img.src = thumb;

  if (memory.summary) {
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '长期摘要' }),
      el('div', { class: 'ailn-text', text: memory.summary }),
    ]));
  }

  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: `里程碑（${memory.milestones?.length ?? 0}）` }),
    ...(memory.milestones?.length
      ? memory.milestones.map((m, i) => el('div', { class: 'ailn-timeline-row' }, [
          el('span', { class: 'ailn-timeline-index', text: String(i + 1) }),
          el('span', { class: 'ailn-tag', text: m.channel === 'sms' ? '短信' : '见面' }),
          el('span', { class: 'ailn-timeline-text', text: m.text }),
        ]))
      : [el('div', { class: 'ailn-empty', text: '还没有里程碑。' })]),
  ]));

  // 自留事实表 (§5.3): visible so contradictions are catchable by hand.
  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: `自留事实表（${card.facts?.length ?? 0}）` }),
    ...(card.facts?.length
      ? card.facts.map((f) => el('div', { class: 'ailn-kv' }, [
          el('span', { class: 'ailn-kv-k', text: f.key }),
          el('span', { class: 'ailn-kv-v', text: f.value }),
        ]))
      : [el('div', { class: 'ailn-empty', text: '还没有自留事实。' })]),
  ]));

  // 分享卡 (§12) — export never contains key material.
  const shareBox = el('div', { class: 'ailn-block' });
  shareBox.appendChild(el('div', { class: 'ailn-block-title', text: '分享 / 备份' }));
  const addExport = (format: 'light' | 'full'): void => {
    const share = format === 'light'
      ? exportLight(card)
      : exportFull(card, memory, getAssets(card.id));
    const text = serializeShare(share);
    const blob = new Blob([text], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ailn-${format}-${card.name || 'card'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  shareBox.appendChild(el('div', { class: 'ailn-inline' }, [
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '导出轻卡', onclick: () => addExport('light') }),
    el('button', { class: 'ailn-btn ailn-btn-ghost', text: '导出全卡（含里程碑）', onclick: () => addExport('full') }),
  ]));
  shareBox.appendChild(el('div', { class: 'ailn-row-sub', text: '导出不含任何模型 Key。' }));
  host.appendChild(shareBox);

  if (memory.vanilla) {
    const rows = Object.entries(memory.vanilla)
      .filter(([k]) => k !== 'capturedAt')
      .map(([k, v]) => el('div', { class: 'ailn-kv' }, [
        el('span', { class: 'ailn-kv-k', text: k }),
        el('span', { class: 'ailn-kv-v', text: String(v) }),
      ]));
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '原版进度快照（撰写时点）' }),
      ...rows,
    ]));
  }

  // The top-right × is the only exit control; no in-page return button.
}

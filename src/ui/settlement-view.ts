/** Settlement card renderer (§8.6 / §9.2 / §10). */
import { el } from './dom.js';
import type { Settlement } from '../world/settlement.js';

const ACTION_LABEL: Record<string, string> = {
  apply: '生效',
  clamp: '已裁到上限',
  drop: '不生效',
};

export function renderSettlementCard(settlement: Settlement, onConfirm: () => void): HTMLElement {
  const card = el('div', { class: 'ailn-settlement' });

  card.appendChild(el('div', { class: 'ailn-settlement-title', text: '本段结算' }));

  if (settlement.finalized) {
    card.appendChild(el('div', { class: 'ailn-settlement-dry', text: '已按确认写入存档，下面是实际结果。' }));
  } else if (settlement.dryRun) {
    card.appendChild(el('div', { class: 'ailn-settlement-dry', text: '干跑模式：数值不会写入存档，下面只是"本应变化"。' }));
  }

  if (!settlement.rows.length) {
    card.appendChild(el('div', { class: 'ailn-row-sub', text: '本段没有提出任何数值变化。' }));
  }

  for (const row of settlement.rows) {
    const hasRange = typeof row.before === 'number' || typeof row.after === 'number';
    const range = hasRange
      ? `${row.before == null ? '?' : row.before} → ${row.after == null ? '?' : row.after}`
      : '';
    const flag = row.applied == null
      ? ''
      : row.applied
        ? (settlement.finalized ? '已写入' : '待写入')
        : (settlement.dryRun ? '未写入（干跑）' : '未写入');
    const line = el('div', { class: 'ailn-settlement-row' }, [
      el('span', { class: 'ailn-settlement-label', text: row.label }),
      el('span', {
        class: 'ailn-settlement-value',
        text: `请求 ${row.requested > 0 ? '+' : ''}${row.requested} → ${row.accepted > 0 ? '+' : ''}${row.accepted}`,
      }),
      range ? el('span', { class: 'ailn-settlement-range', text: range }) : null,
      flag ? el('span', { class: 'ailn-settlement-flag', text: flag }) : null,
      el('span', { class: 'ailn-settlement-action', text: ACTION_LABEL[row.action] ?? row.action }),
    ]);
    if (row.reason) line.appendChild(el('div', { class: 'ailn-row-sub', text: row.reason }));
    card.appendChild(line);
  }

  if (settlement.bottleneck) {
    card.appendChild(el('div', { class: 'ailn-bottleneck' }, [
      el('div', { class: 'ailn-bottleneck-title', text: '关系已到瓶颈' }),
      el('div', { class: 'ailn-row-sub', text: settlement.bottleneckText }),
      el('div', {
        class: 'ailn-row-sub',
        text: '不同角色的阈值密度不一样：惠特尼的上限只有 25、阈值密集，很快就顶到头；悉尼一路排到 125，能走很久。',
      }),
    ]));
  }

  if (settlement.summary) {
    card.appendChild(el('div', { class: 'ailn-settlement-summary', text: settlement.summary }));
  }

  if (settlement.pregnancy) {
    card.appendChild(el('div', { class: 'ailn-settlement-note', text: settlement.pregnancy }));
  }

  card.appendChild(el('div', { class: 'ailn-row-sub', text: `关系阶段：${settlement.stageLabel}` }));

  card.appendChild(el('button', {
    class: 'ailn-btn ailn-btn-primary',
    text: settlement.finalized ? '完成' : settlement.dryRun ? '知道了' : '确认并写入',
    onclick: onConfirm,
  }));

  return card;
}

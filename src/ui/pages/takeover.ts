/**
 * 原版角色面板 — one-click takeover of a canon NPC using the game's own data.
 * No manual name/look/voice entry. Generated cards can be fine-tuned here.
 */
import { el, clear, flash } from '../dom.js';
import type { PageContext } from '../shell.js';
import {
  clone, getCast, listCasts, upsertCast, removeCast, isReadOnly, getSettings,
} from '../../core/namespace.js';
import { normalizeCard } from '../../core/cast.js';
import {
  listTakeoverSources, describeNpc, buildTakeoverCard, cnName,
} from '../../world/takeover-source.js';
import type { VanillaNpcInfo } from '../../world/takeover-source.js';
import type { CastCard, VanillaNpcName } from '../../core/types.js';

function labelRow(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return el('div', { class: 'ailn-field' }, [
    el('div', { class: 'ailn-field-label', text: label }),
    control,
    hint ? el('div', { class: 'ailn-field-hint', text: hint }) : null,
  ]);
}

function textInput(value: string, onInput: (v: string) => void, placeholder = ''): HTMLElement {
  const input = el('input', { class: 'ailn-input', value, placeholder }) as HTMLInputElement;
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

function checkbox(checked: boolean, onChange: (v: boolean) => void, label: string): HTMLElement {
  const input = el('input', { type: 'checkbox' }) as HTMLInputElement;
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'ailn-check' }, [input, label]);
}

/** Which card (if any) is bound to a given vanilla NPC. */
function cardForNpc(vanillaName: string): CastCard | null {
  return listCasts().find((c) => c.takeover?.vanillaName === vanillaName) ?? null;
}

export function buildTakeoverPage(ctx: PageContext): void {
  const renderList = (): void => {
    ctx.shell.setTitle('原版角色 · 接管');
    // This page is a standalone tool: only the top-right × is an exit.
    ctx.shell.setBackVisible(false);
    const host = ctx.host;
    clear(host);

    if (isReadOnly()) {
      host.appendChild(el('div', { class: 'ailn-warn', text: '只读安全模式：无法保存接管结果。' }));
    }
    host.appendChild(el('div', { class: 'ailn-hint', text: '直接读取游戏内角色原本的设定、数值与对白生成 AI 卡，无需手动填写。接管后可微调。' }));

    const sources = listTakeoverSources();
    if (!sources.length) {
      host.appendChild(el('div', { class: 'ailn-empty', text: '未检测到游戏内 NPC。请先开始游戏并进入可读取 NPC 的场景。' }));
      return;
    }

    const taken = sources.filter((s) => !!cardForNpc(s.name));
    const free = sources.filter((s) => !cardForNpc(s.name));

    const section = (title: string, rows: VanillaNpcInfo[]): void => {
      host.appendChild(el('div', { class: 'ailn-section-title', text: `${title}（${rows.length}）` }));
      if (!rows.length) { host.appendChild(el('div', { class: 'ailn-empty', text: '暂无。' })); return; }
      for (const info of rows) {
        const card = cardForNpc(info.name);
        const tags = el('div', { class: 'ailn-inline' });
        tags.appendChild(el('span', { class: 'ailn-tag', text: `love ${info.love ?? '—'}` }));
        tags.appendChild(el('span', { class: 'ailn-tag', text: `lust ${info.lust ?? '—'}` }));
        if (!info.hasSpeech) tags.appendChild(el('span', { class: 'ailn-tag', text: '无对白样本' }));
        if (!info.writableLust) tags.appendChild(el('span', { class: 'ailn-tag', text: '欲望不可写' }));

        const actions = el('div', { class: 'ailn-inline' });
        if (card) {
          actions.appendChild(el('button', {
            class: 'ailn-btn',
            text: '微调 / 查看',
            onclick: () => renderDetail(card, info),
          }));
          actions.appendChild(el('button', {
            class: 'ailn-btn ailn-btn-ghost',
            text: '取消接管',
            onclick: () => {
              if (!window.confirm(`取消接管「${info.cnName}」？AI 卡与记忆会一并移除。`)) return;
              removeCast(card.id);
              flash(host, `已取消接管 ${info.cnName}`);
              renderList();
            },
          }));
        } else {
          actions.appendChild(el('button', {
            class: 'ailn-btn ailn-btn-primary',
            text: '接管',
            onclick: () => {
              if (isReadOnly()) { flash(host, '只读安全模式，无法保存'); return; }
              const built = buildTakeoverCard(info.name);
              if (!built) { flash(host, '读取角色数据失败'); return; }
              if (!upsertCast(built)) { flash(host, '保存失败（只读安全模式）'); return; }
              flash(host, `已接管 ${info.cnName}（设定来自游戏本体）`);
              renderDetail(built, info);
            },
          }));
        }

        host.appendChild(el('div', { class: 'ailn-block' }, [
          el('div', { class: 'ailn-block-title', text: `${info.cnName} · ${info.name}` }),
          tags,
          actions,
        ]));
      }
    };

    section('已接管', taken);
    section('可接管', free);

    // Only the header × closes this page — no second "back" button here.
    host.appendChild(el('div', { class: 'ailn-inline' }, [
      el('button', { class: 'ailn-btn ailn-btn-ghost', text: '刷新列表', onclick: renderList }),
    ]));
  };

  const renderDetail = (existing: CastCard, info: VanillaNpcInfo): void => {
    ctx.shell.setTitle(`微调 · ${existing.name}`);
    ctx.shell.setBackVisible(false);
    const host = ctx.host;
    clear(host);
    let draft = normalizeCard(clone(existing), getSettings());

    host.appendChild(el('div', { class: 'ailn-hint', text: `设定已由游戏本体生成：${info.name}。以下字段仅作微调，留空/默认值即沿用原版。` }));

    // Read-only identity block.
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '原版身份（只读）' }),
      labelRow('姓名', el('div', { class: 'ailn-static', text: `${draft.name}（${info.name}）` })),
      labelRow('原版好感 / 欲望', el('div', { class: 'ailn-static', text: `${info.love ?? '—'} / ${info.lust ?? '—'}` })),
      labelRow('初见设定（由原版好感推导）', el('div', {
        class: 'ailn-static',
        text: ({ stranger: '陌生', acquaintance: '旧识', crush: '暗恋', together: '已在一起' } as Record<string, string>)[draft.initialRelation] ?? draft.initialRelation,
      })),
    ]));

    // 数值写回绑定
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '数值写回' }),
      checkbox(draft.takeover?.bindLove !== false, (v) => { if (draft.takeover) draft.takeover.bindLove = v; }, '允许写回原版 love'),
      checkbox(draft.takeover?.bindLust !== false, (v) => { if (draft.takeover) draft.takeover.bindLust = v; }, '允许写回原版 lust'),
      el('div', { class: 'ailn-field-hint', text: '不可写的字段由游戏本身的 npcincr 白名单决定，关闭不影响剧情生成。' }),
    ]));

    // 语感样本
    const voiceBox = el('div', { class: 'ailn-voice' });
    let voices = [...(draft.voiceSamples ?? [])];
    const renderVoices = (): void => {
      clear(voiceBox);
      voices.forEach((line, i) => {
        voiceBox.appendChild(el('div', { class: 'ailn-inline' }, [
          textInput(line, (v) => { voices[i] = v; }, '原版台词样本'),
          el('button', { class: 'ailn-btn ailn-btn-ghost', text: '删除', onclick: () => { voices.splice(i, 1); renderVoices(); } }),
        ]));
      });
      voiceBox.appendChild(el('button', {
        class: 'ailn-btn ailn-btn-ghost', text: '＋ 添加样本',
        onclick: () => { voices.push(''); renderVoices(); },
      }));
    };
    renderVoices();

    // 性格标签
    const traitBox = el('div', { class: 'ailn-traits' });
    const renderTraits = (): void => {
      clear(traitBox);
      draft.traits.forEach((t, i) => {
        traitBox.appendChild(el('div', { class: 'ailn-trait-row' }, [
          textInput(t.tag, (v) => { t.tag = v; }, '标签'),
          textInput(t.behavior, (v) => { t.behavior = v; }, '行为定义'),
          el('button', { class: 'ailn-btn ailn-btn-ghost', text: '删除', onclick: () => { draft.traits.splice(i, 1); renderTraits(); } }),
        ]));
      });
      traitBox.appendChild(el('button', {
        class: 'ailn-btn ailn-btn-ghost', text: '＋ 添加标签',
        onclick: () => { draft.traits.push({ tag: '', behavior: '' }); renderTraits(); },
      }));
    };
    renderTraits();

    // 自留事实
    const factBox = el('div', { class: 'ailn-facts' });
    const renderFacts = (): void => {
      clear(factBox);
      draft.facts.forEach((f, i) => {
        factBox.appendChild(el('div', { class: 'ailn-fact-row' }, [
          el('div', { class: 'ailn-fact-key', text: f.key }),
          el('div', { class: 'ailn-fact-value', text: f.value }),
          el('button', { class: 'ailn-btn ailn-btn-ghost', text: '删除', onclick: () => { draft.facts.splice(i, 1); renderFacts(); } }),
        ]));
      });
    };
    renderFacts();

    // 常驻地点
    const spotInput = el('input', { class: 'ailn-input', value: draft.spots.map((s) => s.location).join('，') }) as HTMLInputElement;

    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '语感样本（原版对白抽取，可微调）' }), voiceBox,
    ]));
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '性格底色（可微调）' }), traitBox,
    ]));
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '自留事实（来自原版数值与描述）' }), factBox,
    ]));
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '常驻地点（逗号分隔的原版地点键）' }), spotInput,
    ]));

    const actions = el('div', { class: 'ailn-actions' });
    actions.appendChild(el('button', {
      class: 'ailn-btn ailn-btn-primary', text: '保存微调',
      onclick: () => {
        if (isReadOnly()) { flash(host, '只读安全模式，无法保存'); return; }
        draft.voiceSamples = voices.filter((v) => v.trim());
        draft.spots = spotInput.value.split(/[，,]/).map((x) => x.trim()).filter(Boolean).slice(0, 6)
          .map((location) => ({ location, slots: ['afternoon' as const, 'evening' as const], weight: 5 }));
        const saved = normalizeCard(draft, getSettings());
        if (saved.takeover) saved.takeover.vanillaName = info.name as VanillaNpcName;
        if (!upsertCast(saved)) { flash(host, '保存失败'); return; }
        flash(host, '已保存微调');
        renderList();
      },
    }));
    actions.appendChild(el('button', {
      class: 'ailn-btn ailn-btn-ghost', text: '重新抽取原版设定',
      onclick: () => {
        if (!window.confirm(`用游戏当前数据重新生成「${info.cnName}」的设定？手动微调会丢失，数值与记忆保留。`)) return;
        const fresh = buildTakeoverCard(info.name);
        if (!fresh) { flash(host, '读取失败'); return; }
        fresh.id = draft.id;
        fresh.relation = draft.relation;
        fresh.facts = draft.facts;
        if (!upsertCast(fresh)) { flash(host, '保存失败'); return; }
        flash(host, '已重新抽取');
        renderDetail(fresh, info);
      },
    }));
    // No "返回列表" button: saving already goes back to the list, and the
    // header × is the single exit control (see buildEditorPage for the same
    // rule on the tuning page).
    host.appendChild(actions);
  };

  renderList();
}

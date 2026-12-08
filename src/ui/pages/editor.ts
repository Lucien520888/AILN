/** 角色卡编辑页面 (§13) — AI 一句话生成 3 候选 / 手动填写 / 外形预览。 */
import { el, clear, option, flash } from '../dom.js';
import type { PageContext } from '../shell.js';
import { clone, getCast, upsertCast, removeCast, getSettings, getAssets, patchAssets } from '../../core/namespace.js';
import { createBlankCard, validateMinimal, normalizeCard, normalizeBreastSize, BREAST_SIZE_VALUES, BREAST_SIZE_LABELS } from '../../core/cast.js';
import { NODE_MIN, NODE_MAX } from '../../core/constants.js';
import { generateCandidates } from '../../ai/chat.js';
import { listLocations, locationOptionLabel, listScenes } from '../../world/locations.js';
import { renderDollPreview } from '../doll.js';
import { listWardrobe, OUTFIT_SLOT_LABELS } from '../fixed-outfit.js';
import { generateThumb, loadImageConfig } from '../../ai/portrait.js';
import type { CastCard, TimeSlot } from '../../core/types.js';

const SLOTS: TimeSlot[] = ['dawn', 'morning', 'afternoon', 'evening', 'night'];
const SLOT_LABEL: Record<TimeSlot, string> = {
  dawn: '清晨', morning: '上午', afternoon: '下午', evening: '傍晚', night: '夜里',
};

function labelRow(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return el('div', { class: 'ailn-field' }, [
    el('div', { class: 'ailn-field-label', text: label }),
    control,
    hint ? el('div', { class: 'ailn-field-hint', text: hint }) : null,
  ]);
}

function textInput(value: string, onInput: (v: string) => void, placeholder = ''): HTMLElement {
  const input = el('input', { class: 'ailn-input', value, placeholder });
  input.addEventListener('input', () => onInput((input as HTMLInputElement).value));
  return input;
}

function textarea(value: string, onInput: (v: string) => void, rows = 3): HTMLElement {
  const ta = el('textarea', { class: 'ailn-textarea' });
  (ta as HTMLTextAreaElement).rows = rows;
  (ta as HTMLTextAreaElement).value = value;
  ta.addEventListener('input', () => onInput((ta as HTMLTextAreaElement).value));
  return ta;
}

function selectBox<T extends string>(values: T[], value: T, onSelect: (v: T) => void, labels?: Record<string, string>): HTMLElement {
  const sel = el('select', { class: 'ailn-select' });
  for (const v of values) sel.appendChild(option(v, labels?.[v] ?? v, v === value));
  sel.addEventListener('change', () => onSelect((sel as HTMLSelectElement).value as T));
  return sel;
}

/** Dropdown from an [value,label] table, guaranteeing the current value exists. */
function tableSelect(table: Array<[string, string]>, current: string, onChange: (v: string) => void): HTMLElement {
  const values = table.map(([v]) => v);
  const labels: Record<string, string> = {};
  for (const [v, l] of table) labels[v] = l;
  if (current && !values.includes(current)) { values.unshift(current); labels[current] = `${current}（当前）`; }
  return selectBox(values, current || values[0], onChange, labels);
}

/** Hair styles read live from the game's own catalogue (setup.hairstyles). */
function hairstyleOptions(): Array<[string, string]> {
  try {
    const setup = (window as any)?.SugarCube?.setup ?? (window as any)?.setup;
    const list = setup?.hairstyles?.sides;
    if (Array.isArray(list) && list.length) {
      const out: Array<[string, string]> = [];
      for (const h of list) {
        if (h && typeof h.variable === 'string') out.push([h.variable, String(h.name_cap ?? h.name ?? h.variable)]);
      }
      if (out.length) return out;
    }
  } catch { /* ignore */ }
  return [['default', '自然'], ['fro', '爆炸头'], ['ponytail', '马尾'], ['bun', '发髻'], ['short', '短发']];
}

/** Vanilla hair colours (variables match img/hair paths after mapValue aliasing). */
const HAIR_COLOURS: Array<[string, string]> = [
  ['black', '黑'], ['jetblack', '乌黑'], ['darkbrown', '深棕'], ['brown', '棕'],
  ['lightbrown', '浅棕'], ['blond', '金'], ['platinumblond', '铂金'], ['strawberryblond', '草莓金'],
  ['ginger', '姜红'], ['red', '红'], ['white', '白'], ['pink', '粉'], ['blue', '蓝'],
  ['green', '绿'], ['purple', '紫'], ['grey', '灰'],
];

/** Vanilla eye colours (from the game's gene pool / character creator). */
const EYE_COLOURS: Array<[string, string]> = [
  ['purple', '紫'], ['dark blue', '深蓝'], ['light blue', '浅蓝'], ['blue', '蓝'],
  ['amber', '琥珀'], ['hazel', '榛'], ['green', '绿'], ['lime green', '青柠绿'],
  ['brown', '棕'], ['red', '红'], ['pink', '粉'], ['grey', '灰'], ['black', '黑'],
];

/** Skin colour categories the vanilla skin_type option accepts. */
const SKIN_COLOURS: Array<[string, string]> = [
  ['light', '浅'], ['medium', '中'], ['dark', '深'],
  ['rlight', '红调浅'], ['rmedium', '红调中'], ['rdark', '红调深'],
  ['ylight', '黄调浅'], ['ymedium', '黄调中'], ['ydark', '黄调深'],
  ['glight', '绿调浅'], ['gmedium', '绿调中'], ['gdark', '绿调深'],
  ['blight', '蓝调浅'], ['bmedium', '蓝调中'], ['bdark', '蓝调深'],
  ['gyaru', '辣妹'],
];

/** Physical sex used to pick the vanilla body sprite. */
const BODY_TYPES: Array<[string, string]> = [['female', '女'], ['male', '男'], ['herm', '双性']];

/** Height choices in cm (5-step), so the field is a picker, not free text. */
function heightOptions(current: number): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (let h = 150; h <= 200; h += 5) out.push([String(h), `${h} cm`]);
  const c = String(Math.round(current || 165));
  if (!out.some(([v]) => v === c)) out.unshift([c, `${c} cm`]);
  return out;
}

export function buildEditorPage(ctx: PageContext): void {
  const settings = getSettings();
  const existing = typeof ctx.params.id === 'string' ? getCast(ctx.params.id) : null;
  const isNew = !existing;
  let draft: CastCard = normalizeCard(clone(existing ?? createBlankCard(settings)), settings);

  const render = (): void => {
    ctx.shell.setTitle(isNew ? '新建角色' : `编辑 · ${draft.name || '未命名'}`);
    // Editor keeps a single exit: the header ×. Hide the back arrow so there
    // is exactly one close control.
    ctx.shell.setBackVisible(false);
    const host = ctx.host;
    clear(host);

    // ── AI generation ──
    const oneLiner = el('input', { class: 'ailn-input', placeholder: '一句话描述：比如「住在学校附近的冷淡图书管理员」' });
    const candidateBox = el('div', { class: 'ailn-candidates' });
    const genBtn = el('button', { class: 'ailn-btn ailn-btn-primary', text: '生成 3 个候选' });
    genBtn.addEventListener('click', async () => {
      const text = (oneLiner as HTMLInputElement).value.trim();
      if (!text) { flash(host, '先写一句话描述'); return; }
      genBtn.setAttribute('disabled', 'true');
      genBtn.textContent = '生成中…';
      clear(candidateBox);
      const res = await generateCandidates(text);
      genBtn.removeAttribute('disabled');
      genBtn.textContent = '重新生成';
      if (res.degraded || !res.candidates.length) {
        candidateBox.appendChild(el('div', {
          class: 'ailn-warn',
          text: res.reason || '生成失败，请重试或手动填写。',
        }));
        return;
      }
      for (const cand of res.candidates) {
        const normalized = normalizeCard({ ...cand, id: draft.id }, settings);
        const card = el('div', { class: 'ailn-candidate' }, [
          el('div', { class: 'ailn-candidate-name', text: normalized.name || '未命名' }),
          el('div', { class: 'ailn-candidate-line', text: `${normalized.gender} · ${normalized.ageBand} · ${normalized.initialRelation}` }),
          el('div', { class: 'ailn-candidate-line', text: (normalized.traits ?? []).map((t) => t.tag).join(' / ') || '（无标签）' }),
          el('button', {
            class: 'ailn-btn', text: '采用',
            onclick: () => { draft = { ...normalized, id: draft.id, meta: { ...normalized.meta, createdBy: 'ai' } }; render(); },
          }),
        ]);
        candidateBox.appendChild(card);
      }
    });

    // Canon (takeover) characters are fixed by the game — no AI one-liner.
    if (!draft.takeover) {
      host.appendChild(el('div', { class: 'ailn-block' }, [
        el('div', { class: 'ailn-block-title', text: '一句话生成' }),
        el('div', { class: 'ailn-inline' }, [oneLiner, genBtn]),
        candidateBox,
      ]));
    }

    // ── basics ──
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '基础信息' }),
      labelRow('姓名', textInput(draft.name, (v) => { draft.name = v; }, '必填')),
      labelRow('性别', selectBox(['female', 'male', 'herm'], draft.gender, (v) => {
        draft.gender = v;
        // Keep the body model in sync, and let a male body default to flat.
        draft.appearance.bodyType = v === 'male' ? 'male' : v === 'herm' ? 'herm' : 'female';
        if (v === 'male' && (draft.appearance.breastSize ?? 0) > 0) draft.appearance.breastSize = 0;
        render(); // wardrobe lists are gender-filtered
      }, { female: '女', male: '男', herm: '双性' })),
      labelRow('年龄层', selectBox(['teen', 'young', 'adult', 'mature'], draft.ageBand, (v) => { draft.ageBand = v; }, { teen: '少年', young: '青年', adult: '成年', mature: '成熟' })),
      labelRow('身份职业', textInput(draft.occupation ?? '', (v) => { draft.occupation = v; })),
      labelRow('住处', textInput(draft.home ?? '', (v) => { draft.home = v; })),
      labelRow('id（永久不变）', el('div', { class: 'ailn-static', text: draft.id })),
    ]));

    // Placeholders directly under 基础信息: 外形 then 着装 are appended here,
    // so they sit right below the basics regardless of where their code runs.
    const appearanceSlot = el('div');
    const wardrobeSlot = el('div');
    host.appendChild(appearanceSlot);
    host.appendChild(wardrobeSlot);

    // ── spots ──
    const spotsBox = el('div', { class: 'ailn-spots' });
    const renderSpots = (): void => {
      clear(spotsBox);
      draft.spots.forEach((spot, index) => {
        const slotChips = el('div', { class: 'ailn-chips' });
        for (const s of SLOTS) {
          const chip = el('button', {
            class: `ailn-chip${spot.slots.includes(s) ? ' is-on' : ''}`,
            text: SLOT_LABEL[s],
          });
          chip.addEventListener('click', () => {
            spot.slots = spot.slots.includes(s) ? spot.slots.filter((x) => x !== s) : [...spot.slots, s];
            renderSpots();
          });
          slotChips.appendChild(chip);
        }
        const locations = listLocations();
        // Keep an existing custom value selectable even if it is not in the catalogue.
        if (spot.location && !locations.includes(spot.location)) locations.unshift(spot.location);
        const locSel = el('select', { class: 'ailn-select ailn-spot-location' });
        for (const key of locations) {
          locSel.appendChild(option(key, locationOptionLabel(key), key === spot.location));
        }

        // Sub-scene dropdown: options come straight from the game build for the
        // selected big location. No free text — the user only picks. Changing
        // the location rebuilds this list and clears a now-invalid selection.
        const sceneSel = el('select', { class: 'ailn-select ailn-spot-passage' });
        const fillScenes = (loc: string, current?: string): void => {
          sceneSel.innerHTML = '';
          sceneSel.appendChild(option('', '整个地点（不限子场景）', !current));
          const scenes = listScenes(loc);
          const values = scenes.includes(current ?? '') || !current ? scenes : [current ?? '', ...scenes];
          for (const sc of values) {
            sceneSel.appendChild(option(sc, sc, sc === current));
          }
        };
        fillScenes(spot.location, spot.passage);
        sceneSel.addEventListener('change', () => {
          const v = (sceneSel as HTMLSelectElement).value;
          spot.passage = v || undefined;
        });
        locSel.addEventListener('change', () => {
          spot.location = (locSel as HTMLSelectElement).value;
          spot.passage = undefined;
          fillScenes(spot.location);
        });

        spotsBox.appendChild(el('div', { class: 'ailn-spot-row' }, [
          locSel,
          sceneSel,
          el('button', {
            class: 'ailn-btn ailn-btn-ghost', text: '删除',
            onclick: () => { draft.spots.splice(index, 1); renderSpots(); },
          }),
        ]));
        spotsBox.appendChild(el('div', { class: 'ailn-spot-row ailn-spot-row-sub' }, [
          el('span', { class: 'ailn-spot-label', text: '时段' }),
          slotChips,
          el('span', { class: 'ailn-spot-label', text: '权重' }),
          textInput(String(spot.weight), (v) => { spot.weight = Number(v) || 0; }, '0-10'),
        ]));
      });
      spotsBox.appendChild(el('button', {
        class: 'ailn-btn ailn-btn-ghost', text: '＋ 添加地点',
        onclick: () => {
          const here = (() => {
            try {
              const loc = (window as any)?.SugarCube?.State?.variables?.location;
              return typeof loc === 'string' && loc ? loc : '';
            } catch { return ''; }
          })();
          draft.spots.push({ location: here, slots: ['afternoon'], weight: 5 });
          renderSpots();
        },
      }));
    };
    renderSpots();
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '常驻地点与时段（必填）' }),
      spotsBox,
    ]));

    // ── traits ──
    const traitsBox = el('div', { class: 'ailn-traits' });
    const renderTraits = (): void => {
      clear(traitsBox);
      draft.traits.forEach((t, i) => {
        traitsBox.appendChild(el('div', { class: 'ailn-trait-row' }, [
          textInput(t.tag, (v) => { t.tag = v; }, '标签，如 傲娇'),
          textInput(t.behavior, (v) => { t.behavior = v; }, '行为定义，如 嘴上刻薄、行动让步'),
          el('button', {
            class: 'ailn-btn ailn-btn-ghost', text: '删除',
            onclick: () => { draft.traits.splice(i, 1); renderTraits(); },
          }),
        ]));
      });
      if (draft.traits.length < 4) {
        traitsBox.appendChild(el('button', {
          class: 'ailn-btn ailn-btn-ghost', text: '＋ 添加标签',
          onclick: () => { draft.traits.push({ tag: '', behavior: '' }); renderTraits(); },
        }));
      }
    };
    renderTraits();
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '性格底色（2–4 个，标签必须带行为定义）' }),
      traitsBox,
    ]));

    // ── speech ──
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '说话风格' }),
      labelRow('句长', selectBox(['short', 'medium', 'long'], draft.speech.sentenceLength, (v) => { draft.speech.sentenceLength = v; }, { short: '短句', medium: '中等', long: '长句' })),
      labelRow('敬语', el('label', { class: 'ailn-check' }, [
        el('input', { type: 'checkbox' }),
        '使用敬语',
      ])),
      labelRow('口头禅（逗号分隔，2–3 条）', textInput(draft.speech.catchphrases.join('，'), (v) => { draft.speech.catchphrases = v.split(/[，,]/).map((x) => x.trim()).filter(Boolean).slice(0, 3); })),
      labelRow('禁用词（逗号分隔）', textInput(draft.speech.bannedWords.join('，'), (v) => { draft.speech.bannedWords = v.split(/[，,]/).map((x) => x.trim()).filter(Boolean).slice(0, 12); })),
    ]));

    // honorific checkbox needs a real bind (rebuilt each render, so bind after creation)
    const honorific = host.querySelector('.ailn-check input') as HTMLInputElement | null;
    if (honorific) {
      honorific.checked = draft.speech.honorific;
      honorific.addEventListener('change', () => { draft.speech.honorific = honorific.checked; });
    }

    // ── boundaries ──
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '三观与雷点（每行一条）' }),
      textarea(draft.hardLines.join('\n'), (v) => { draft.hardLines = v.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8); }, 4),
      el('div', { class: 'ailn-block-title', text: '背景故事' }),
      textarea(draft.background ?? '', (v) => { draft.background = v; }, 3),
      el('div', { class: 'ailn-block-title', text: '语感样本（每行一段，2–3 段）' }),
      textarea((draft.voiceSamples ?? []).join('\n'), (v) => { draft.voiceSamples = v.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 3); }, 3),
    ]));

    // ── 约见禁区 + 自留事实表 (§5.3 / §6.3) ──
    const factsBox = el('div', { class: 'ailn-facts' });
    const renderFacts = (): void => {
      clear(factsBox);
      if (!draft.facts.length) {
        factsBox.appendChild(el('div', { class: 'ailn-empty', text: '还没有自留事实。模型第一次定下自由细节时会自动写进来。' }));
      }
      draft.facts.forEach((f, i) => {
        factsBox.appendChild(el('div', { class: 'ailn-fact-row' }, [
          el('div', { class: 'ailn-fact-key', text: f.key }),
          el('div', { class: 'ailn-fact-value', text: f.value }),
          el('button', {
            class: 'ailn-btn ailn-btn-ghost', text: '删除',
            onclick: () => { draft.facts.splice(i, 1); renderFacts(); },
          }),
        ]));
      });
    };
    renderFacts();

    const factKey = el('input', { class: 'ailn-input', placeholder: '项目，如 喜欢的食物' });
    const factValue = el('input', { class: 'ailn-input', placeholder: '说法，如 甜的' });
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '自留事实表（长期一致性的底账）' }),
      factsBox,
      el('div', { class: 'ailn-inline' }, [
        factKey,
        factValue,
        el('button', {
          class: 'ailn-btn ailn-btn-ghost', text: '＋ 手动添加',
          onclick: () => {
            const k = (factKey as HTMLInputElement).value.trim();
            const v = (factValue as HTMLInputElement).value.trim();
            if (!k || !v) { flash(host, '项目和说法都要填'); return; }
            draft.facts.push({ key: k.slice(0, 20), value: v.slice(0, 120), at: Date.now(), source: 'manual' });
            renderFacts();
          },
        }),
      ]),
    ]));

    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '约见禁区（逗号分隔的原版地点键）' }),
      textInput((draft.bannedLocations ?? []).join('，'), (v) => {
        draft.bannedLocations = v.split(/[，,]/).map((x) => x.trim()).filter(Boolean).slice(0, 12);
      }, '如 school，alley'),
    ]));

    // ── relation ──
    // Takeover is configured exclusively in the 原版角色 panel (auto-generated
    // from live game data). This editor only exposes the derived initial stage.
    host.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '初见设定' }),
      draft.takeover
        ? el('div', {}, [
            labelRow('原版映射', el('div', { class: 'ailn-static', text: `${draft.takeover.vanillaName}（设定来自游戏本体）` })),
            labelRow('初见关系', el('div', {
              class: 'ailn-static',
              text: ({ stranger: '陌生', acquaintance: '旧识', crush: '暗恋', together: '已在一起' } as Record<string, string>)[draft.initialRelation] ?? draft.initialRelation,
            })),
            el('div', { class: 'ailn-inline' }, [
              el('button', {
                class: 'ailn-btn',
                text: '在原版角色面板微调',
                onclick: () => ctx.shell.replace('takeover', {}),
              }),
            ]),
          ])
        : labelRow('初见设定', selectBox(
            ['stranger', 'acquaintance', 'crush', 'together'],
            draft.initialRelation,
            (v) => { draft.initialRelation = v; },
            { stranger: '陌生', acquaintance: '旧识', crush: '暗恋', together: '已在一起' },
          )),
    ]));

    // ── appearance (portrait own row; every field a picker) ──
    const preview = el('div', { class: 'ailn-doll' });
    const drawPreview = (): void => renderDollPreview(preview, draft.appearance, draft.gender, draft.id || draft.name);
    const portraitStatus = el('div', { class: 'ailn-field-hint', text: '' });
    const portraitBtn = el('button', {
      class: 'ailn-btn ailn-btn-ghost', text: '生成缩略立绘',
      onclick: () => { void handlePortrait(); },
    }) as HTMLButtonElement;
    const appearanceBlock = el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '外形' }),
      el('div', { class: 'ailn-appearance' }, [
        el('div', { class: 'ailn-appearance-figure' }, [preview]),
        el('div', { class: 'ailn-appearance-grid' }, [
          labelRow('发型', tableSelect(hairstyleOptions(), draft.appearance.hairStyle, (v) => { draft.appearance.hairStyle = v; drawPreview(); })),
          labelRow('发色', tableSelect(HAIR_COLOURS, draft.appearance.hairColour, (v) => { draft.appearance.hairColour = v; drawPreview(); })),
          labelRow('瞳色', tableSelect(EYE_COLOURS, draft.appearance.eyeColour, (v) => { draft.appearance.eyeColour = v; drawPreview(); })),
          labelRow('肤色', tableSelect(SKIN_COLOURS, draft.appearance.skinColour, (v) => { draft.appearance.skinColour = v; drawPreview(); })),
          labelRow('体型', tableSelect(BODY_TYPES, draft.appearance.bodyType, (v) => {
            draft.appearance.bodyType = v;
            draft.gender = (v === 'male' ? 'male' : v === 'herm' ? 'herm' : 'female');
            // Male bodies default flat; keep whatever bust the user set otherwise.
            if (v === 'male' && (draft.appearance.breastSize ?? 0) > 0) draft.appearance.breastSize = 0;
            render(); // keep the 性别 dropdown and wardrobe in sync
          })),
          labelRow('身型（剪影）', selectBox(
            ['slim', 'average', 'curvy', 'heavy'],
            draft.appearance.build,
            (v) => { draft.appearance.build = v; drawPreview(); },
            { slim: '偏瘦', average: '匀称', curvy: '丰满', heavy: '偏胖' },
          )),
          labelRow('胸围', selectBox(
            BREAST_SIZE_VALUES,
            String(normalizeBreastSize(draft.appearance.breastSize, draft.gender, draft.appearance.build)),
            (v) => {
              draft.appearance.breastSize = Number(v) || 0;
              render(); // filtered wardrobe depends on the bust size
            },
            BREAST_SIZE_LABELS,
          ), '原版 0–12 档；决定胸片与紧身衣的绘制尺寸。'),
          labelRow('身高(cm)', tableSelect(heightOptions(draft.appearance.height), String(Math.round(draft.appearance.height || 165)), (v) => { draft.appearance.height = Number(v) || 165; drawPreview(); })),
          el('div', { class: 'ailn-field' }, [
            el('div', { class: 'ailn-field-label', text: '快捷' }),
            el('div', { class: 'ailn-inline' }, [
              el('button', {
                class: 'ailn-btn ailn-btn-ghost', text: '随机搭配',
                onclick: () => {
                  const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
                  draft.appearance.hairColour = pick(HAIR_COLOURS)[0];
                  draft.appearance.skinColour = pick(SKIN_COLOURS)[0];
                  draft.appearance.eyeColour = pick(EYE_COLOURS)[0];

                  // 随机着装：从当前性别/胸围可穿的原版衣柜里逐槽抽取，
                  // 不再只随机发色肤色。核心衣着必选（不选“不穿”），
                  // 外搭/饰品按概率加入，避免每次都被塞满。
                  if (!draft.appearance.outfit) draft.appearance.outfit = {};
                  const bust = normalizeBreastSize(draft.appearance.breastSize, draft.gender, draft.appearance.build);
                  const coreSlots = ['upper', 'lower', 'under_upper', 'under_lower', 'feet'];
                  const extraSlots = ['over_upper', 'over_lower', 'legs', 'neck', 'head', 'over_head', 'hands', 'face', 'handheld'];
                  let upperOnePiece = false;
                  for (const slot of coreSlots) {
                    if (slot === 'lower' && upperOnePiece) {
                      // 连体上衣会由 buildWornState/expandOnePiece 自动补齐下半身，
                      // 这里留空避免再叠一条裙子。
                      draft.appearance.outfit[slot] = 'naked';
                      continue;
                    }
                    const choices = listWardrobe(slot, draft.gender, bust).filter((c) => c.variable !== 'naked');
                    if (!choices.length) {
                      draft.appearance.outfit[slot] = 'naked';
                      continue;
                    }
                    const chosen = pick(choices);
                    draft.appearance.outfit[slot] = chosen.variable;
                    if (slot === 'upper' && chosen.onePiece) upperOnePiece = true;
                  }
                  for (const slot of extraSlots) {
                    const choices = listWardrobe(slot, draft.gender, bust).filter((c) => c.variable !== 'naked');
                    draft.appearance.outfit[slot] = choices.length && Math.random() < 0.3
                      ? pick(choices).variable
                      : 'naked';
                  }
                  render();
                },
              }),
              portraitBtn,
            ]),
            portraitStatus,
          ]),
        ]),
      ]),
    ]);
    appearanceSlot.appendChild(appearanceBlock);

    // ── wardrobe (fixed outfit chosen by the user, "不穿" = naked) ──
    const wardrobeSlots = ['upper', 'over_upper', 'lower', 'over_lower', 'under_upper',
      'under_lower', 'head', 'over_head', 'face', 'neck', 'legs', 'feet', 'hands', 'handheld'];
    const wardrobeRows: HTMLElement[] = [];
    const bust = normalizeBreastSize(draft.appearance.breastSize, draft.gender, draft.appearance.build);
    for (const slot of wardrobeSlots) {
      const choices = listWardrobe(slot, draft.gender, bust);
      const current = draft.appearance.outfit?.[slot];
      const values = choices.map((c) => c.variable);
      const labels: Record<string, string> = {};
      for (const c of choices) labels[c.variable] = c.label;
      const selected = current && values.includes(current) ? current : (values[0] ?? 'naked');
      // Keep the saved outfit honest: an item the character can no longer wear
      // (gender/size filter changed) is dropped instead of silently rendering.
      if (current && !values.includes(current)) {
        if (!draft.appearance.outfit) draft.appearance.outfit = {};
        draft.appearance.outfit[slot] = selected;
      }
      wardrobeRows.push(labelRow(
        OUTFIT_SLOT_LABELS[slot] ?? slot,
        selectBox(values, selected, (v) => {
          if (!draft.appearance.outfit) draft.appearance.outfit = {};
          draft.appearance.outfit[slot] = v;
          drawPreview();
        }, labels),
      ));
    }
    wardrobeSlot.appendChild(el('div', { class: 'ailn-block' }, [
      el('div', { class: 'ailn-block-title', text: '着装（固定，不随玩家穿着变化）' }),
      el('div', { class: 'ailn-field-hint', text: '列表已按角色性别与胸围过滤；带「套装」的连体衣会自动补齐对应的下半身/头饰。' }),
      el('div', { class: 'ailn-wardrobe-grid' }, wardrobeRows),
    ]));
    drawPreview();

    async function handlePortrait(): Promise<void> {
      // 这是用户主动点击的「立即生成」，不受设置页自动立绘开关限制；
      // 自动生成才看 enablePortrait。这里只校验图片模型是否配置完整。
      if (!(await loadImageConfig())) {
        portraitStatus.textContent = '未配置图片模型：请到设置页填写 API 地址、Key、模型名。';
        flash(host, '请先在设置页填写图片模型（API 地址 / Key / 模型名）');
        return;
      }
      portraitBtn.disabled = true;
      portraitBtn.textContent = '生成中…';
      portraitStatus.textContent = '正在生成缩略立绘，请稍候…';
      const thumb = await generateThumb(draft);
      portraitBtn.disabled = false;
      portraitBtn.textContent = '生成缩略立绘';
      if (!thumb) {
        portraitStatus.textContent = '生成失败：请检查图片模型的地址、Key、模型名，或该服务是否支持 /images/generations。';
        flash(host, '立绘生成失败（检查设置页的图片模型）');
        return;
      }
      patchAssets(draft.id, { thumb });
      portraitStatus.textContent = '缩略立绘已生成，并写入当前角色。';
      flash(host, '缩略立绘已写入存档');
    }

    // ── actions ──
    const actions = el('div', { class: 'ailn-actions' });
    const save = el('button', { class: 'ailn-btn ailn-btn-primary', text: '保存' });
    save.addEventListener('click', () => {
      const check = validateMinimal(draft);
      if (!check.ok) { flash(host, `还缺：${check.missing.join('、')}`); return; }
      const toSave = normalizeCard(draft, settings);
      toSave.meta.createdBy = existing?.meta.createdBy ?? (draft.meta.createdBy === 'ai' ? 'ai' : 'manual');
      if (!upsertCast(toSave)) { flash(host, '保存失败（只读安全模式）'); return; }
      flash(host, '已保存');
      setTimeout(() => ctx.shell.replace('list'), 600);
    });
    actions.appendChild(save);

    if (!isNew) {
      const del = el('button', { class: 'ailn-btn ailn-btn-danger', text: '删除角色' });
      del.addEventListener('click', () => {
        if (!window.confirm(`删除「${draft.name}」？记忆与立绘会一起移除。`)) return;
        removeCast(draft.id);
        ctx.shell.replace('list');
      });
      actions.appendChild(del);
    }
    actions.appendChild(el('div', { class: 'ailn-hint', text: `剧情节点默认 ${NODE_MIN}–${NODE_MAX}（设置页可调）` }));
    host.appendChild(actions);
  };

  render();
}

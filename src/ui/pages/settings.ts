/** 设置页 (§13) — 总闸 / 文本配置(只读 DOLI) / 图片模型 / 限流 / 节点数. */
import { el, clear, option, flash } from '../dom.js';
import type { PageContext } from '../shell.js';
import { getSettings, patchSettings, isReadOnly, getReadOnlyReason } from '../../core/namespace.js';
import { NODE_MIN, NODE_MAX } from '../../core/constants.js';
import { describeStatus, getTextConfig } from '../../bridge/doli.js';
import { loadImageConfig, saveImageConfig } from '../../ai/portrait.js';
import {
  loadTextModelConfig, saveTextModelConfig, loadChatRules, saveChatRules,
} from '../../ai/llm-config.js';
import { DEFAULT_CHAT_RULES, previewChatSystem, isChatRulesCustom } from '../../ai/prompts.js';
import { recentLogs, diagnosticLogs } from '../../utils/logger.js';
import { describeCaps } from '../../world/settlement.js';

export function buildSettingsPage(ctx: PageContext): void {
  const host = ctx.host;
  clear(host);
  ctx.shell.setTitle('设置');
  // 设置是独立入口：只保留右上角关闭，不需要返回上一页。
  ctx.shell.setBackVisible(false);

  if (isReadOnly()) {
    host.appendChild(el('div', { class: 'ailn-warn', text: `只读安全模式：${getReadOnlyReason()}。所有改动都不会写入存档。` }));
  }

  const settings = getSettings();

  const toggle = (label: string, value: boolean, onChange: (v: boolean) => void, hint?: string): HTMLElement => {
    const input = el('input', { type: 'checkbox' }) as HTMLInputElement;
    input.checked = value;
    input.addEventListener('change', () => onChange(input.checked));
    return el('div', { class: 'ailn-field' }, [
      el('label', { class: 'ailn-check' }, [input, label]),
      hint ? el('div', { class: 'ailn-field-hint', text: hint }) : null,
    ]);
  };

  // ── master switch ──
  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: '总闸' }),
    toggle('启用 AI 恋爱 NPC', settings.enabled, (v) => patchSettings({ enabled: v }), '关闭只卸载入口，存档数据保留。'),
    toggle('显示悬浮按钮', settings.enableFloatButton, (v) => patchSettings({ enableFloatButton: v })),
    toggle('允许写入数值（二期）', settings.allowStatWrite, (v) => patchSettings({ allowStatWrite: v }), '关闭时结算卡会显示「本段本应变化」，只记录、不写入。'),
    toggle('受孕系统（原版判定）', settings.pregnancyWarning, (v) => patchSettings({ pregnancyWarning: v }), '开启后，风险场景会在结算时交给原版受精入口；是否受孕由原版周期、概率与防护规则决定，AI 不判定。'),
  ]));

  // 数值上限表 — shown so the numbers on the settlement card are predictable.
  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: '数值上限（裁决表）' }),
    ...describeCaps().map((c) => el('div', { class: 'ailn-kv' }, [
      el('span', { class: 'ailn-kv-k', text: c.target }),
      el('span', { class: 'ailn-kv-v', text: c.text }),
    ])),
    el('div', { class: 'ailn-field-hint', text: '原版 love/lust 还要再受"到下一阈值距离 - 1"约束；归零时结算卡提示关系已到瓶颈。' }),
  ]));

  // ── effective text model status ──
  const status = describeStatus();
  const cfg = getTextConfig();
  const statusLine = status === 'ok'
    ? `生效：DOLI 配置 · ${safeHost(cfg?.apiUrl ?? '')} · ${cfg?.modelName ?? ''}`
    : status === 'ok-custom'
      ? `生效：自定义文字AI · ${safeHost(cfg?.apiUrl ?? '')} · ${cfg?.modelName ?? ''}`
      : status === 'no-doli'
        ? '未生效：未检测到 DOLI，且未配置自定义文字AI。'
        : '未生效：DOLI 未配置文本模型，且未配置自定义文字AI。';
  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: '文本模型（当前生效）' }),
    el('div', { class: 'ailn-static', text: statusLine }),
    el('div', { class: 'ailn-field-hint', text: '实际使用的配置在下方「文字AI配置」切换。' }),
  ]));

  // ── limits ──
  const daily = el('input', { class: 'ailn-input ailn-input-num', value: String(settings.dailyLimit) }) as HTMLInputElement;
  daily.addEventListener('change', () => patchSettings({ dailyLimit: Math.max(0, Number(daily.value) || 0) }));

  const nodes = el('select', { class: 'ailn-select' });
  for (let n = NODE_MIN; n <= NODE_MAX; n++) nodes.appendChild(option(String(n), `${n} 个节点`, n === settings.defaultNodes));
  nodes.addEventListener('change', () => patchSettings({ defaultNodes: Number((nodes as HTMLSelectElement).value) }));

  const rating = el('select', { class: 'ailn-select' });
  for (const r of ['general', 'mature', 'explicit']) {
    rating.appendChild(option(r, { general: '全年龄', mature: '成熟', explicit: '高（受模型侧限制）' }[r] ?? r, r === settings.defaultRating));
  }
  rating.addEventListener('change', () => patchSettings({ defaultRating: (rating as HTMLSelectElement).value as any }));

  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: '剧情与分级' }),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: '每日随机剧情次数' }), daily]),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: `默认节点数（${NODE_MIN}–${NODE_MAX}）` }), nodes]),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: '新角色默认分级' }), rating]),
  ]));

  // ── image model ──
  const imgUrl = el('input', { class: 'ailn-input', placeholder: 'https://api.example.com/v1' }) as HTMLInputElement;
  const imgKey = el('input', { class: 'ailn-input', placeholder: 'sk-…' }) as HTMLInputElement;
  const imgModel = el('input', { class: 'ailn-input', placeholder: '例如 seedream / flux' }) as HTMLInputElement;

  void loadImageConfig().then((c) => {
    if (!c) return;
    imgUrl.value = c.apiUrl;
    imgKey.value = c.apiKey;
    imgModel.value = c.modelName;
  });

  const saveImg = el('button', { class: 'ailn-btn ailn-btn-primary', text: '保存图片模型' });
  saveImg.addEventListener('click', async () => {
    await saveImageConfig({ apiUrl: imgUrl.value.trim(), apiKey: imgKey.value.trim(), modelName: imgModel.value.trim() });
    flash(host, '已保存到本机（不进存档）');
  });

  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: '图片模型（独立配置）' }),
    toggle('启用立绘生成', settings.enablePortrait, (v) => patchSettings({ enablePortrait: v })),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: 'API 地址' }), imgUrl]),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: 'Key' }), imgKey]),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: '模型名' }), imgModel]),
    el('div', { class: 'ailn-field-hint', text: '保存在本机 IndexedDB，不进存档、不复制 DOLI 的 key。' }),
    saveImg,
  ]));

  // ── text AI config (standalone fallback) ──
  const textMode = el('select', { class: 'ailn-select' }) as HTMLSelectElement;
  textMode.appendChild(option('doli', '联动 DOLI（若已安装）', true));
  textMode.appendChild(option('custom', '自定义文字AI（无需 DOLI）', false));
  const textUrl = el('input', { class: 'ailn-input', placeholder: 'https://api.example.com/v1' }) as HTMLInputElement;
  const textKey = el('input', { class: 'ailn-input', placeholder: 'sk-…' }) as HTMLInputElement;
  const textModel = el('input', { class: 'ailn-input', placeholder: '例如 gpt-4o-mini / deepseek-chat' }) as HTMLInputElement;
  const textTimeout = el('input', { class: 'ailn-input ailn-input-num', placeholder: '20000' }) as HTMLInputElement;
  const customFields = el('div', { class: 'ailn-text-fields' }, [
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: 'API 地址（OpenAI 兼容，末尾 /v1）' }), textUrl]),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: 'Key' }), textKey]),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: '模型名' }), textModel]),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: '超时(ms)' }), textTimeout]),
  ]);
  const syncCustomVisibility = (): void => { customFields.style.display = textMode.value === 'custom' ? 'flex' : 'none'; };
  textMode.addEventListener('change', syncCustomVisibility);

  void loadTextModelConfig().then((c) => {
    textMode.value = c.mode;
    textUrl.value = c.apiUrl;
    textKey.value = c.apiKey;
    textModel.value = c.modelName;
    textTimeout.value = String(c.requestTimeoutMs || 20000);
    syncCustomVisibility();
  });

  const saveText = el('button', { class: 'ailn-btn ailn-btn-primary', text: '保存文字AI配置' });
  saveText.addEventListener('click', async () => {
    const mode = textMode.value === 'custom' ? 'custom' : 'doli';
    const apiUrl = textUrl.value.trim();
    const apiKey = textKey.value.trim();
    const modelName = textModel.value.trim();
    if (mode === 'custom' && (!apiUrl || !apiKey || !modelName)) {
      flash(host, '自定义模式需填全 API 地址 / Key / 模型名');
      return;
    }
    await saveTextModelConfig({ mode, apiUrl, apiKey, modelName, requestTimeoutMs: Number(textTimeout.value) || 20000 });
    flash(host, '已保存到本机；立即生效，无需重启');
  });
  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: '文字AI配置（可联动 DOLI / 可独立）' }),
    el('div', { class: 'ailn-field' }, [el('div', { class: 'ailn-field-label', text: '模式' }), textMode]),
    customFields,
    el('div', { class: 'ailn-field-hint', text: '联动 DOLI：只读复用其配置，不复制 key。自定义：走本作自己的 OpenAI 兼容接口，未安装 DOLI 也能用。Key 存本机 IndexedDB，不进存档。' }),
    saveText,
  ]));

  // ── built-in instruction (editable) ──
  const rulesBox = el('textarea', { class: 'ailn-textarea ailn-prompt' }) as HTMLTextAreaElement;
  rulesBox.rows = 12;
  const previewBox = el('div', { class: 'ailn-prompt-preview' });
  const resetRules = el('button', { class: 'ailn-btn ailn-btn-ghost', text: '恢复默认' });
  const saveRules = el('button', { class: 'ailn-btn ailn-btn-primary', text: '保存指令' });
  const previewRules = el('button', { class: 'ailn-btn ailn-btn-ghost', text: '预览完整 system 指令' });

  void loadChatRules().then((text) => { rulesBox.value = text; });
  resetRules.addEventListener('click', () => { rulesBox.value = DEFAULT_CHAT_RULES; flash(host, '已载入默认指令，点「保存指令」生效'); });
  saveRules.addEventListener('click', async () => {
    await saveChatRules(rulesBox.value);
    flash(host, isChatRulesCustom() ? '自定义指令已生效' : '已恢复默认指令');
  });
  previewBox.className = 'ailn-prompt-preview';
  previewRules.addEventListener('click', () => {
    previewBox.textContent = previewChatSystem(rulesBox.value);
    previewBox.className = 'ailn-prompt-preview is-open';
  });

  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: '内置指令（发给AI的系统提示词）' }),
    el('div', { class: 'ailn-field-hint ailn-prompt-hint', text: '聊天时发给模型的行为准则，可自由修改。{{name}} 与 {{targets}} 为占位符，发送时自动替换。JSON 输出契约会固定附加在末尾。' }),
    rulesBox,
    el('div', { class: 'ailn-inline' }, [saveRules, resetRules, previewRules]),
    previewBox,
  ]));

  // ── logs ──
  const logBox = el('div', { class: 'ailn-log' });
  const renderLogs = (lines: ReturnType<typeof recentLogs>): void => {
    clear(logBox);
    for (const line of lines) {
      logBox.appendChild(el('div', { class: 'ailn-log-line', text: `${new Date(line.at).toLocaleTimeString()} ${line.level} [${line.tag}] ${line.message}` }));
    }
    if (!lines.length) logBox.appendChild(el('div', { class: 'ailn-empty', text: '暂无日志。' }));
  };
  const diagBtn = el('button', { class: 'ailn-btn', text: '查看诊断日志' });
  diagBtn.addEventListener('click', () => renderLogs(diagnosticLogs()));
  const allBtn = el('button', { class: 'ailn-btn ailn-btn-ghost', text: '全部最近日志' });
  allBtn.addEventListener('click', () => renderLogs(recentLogs()));
  const statusBox = el('div', { class: 'ailn-log' });
  const refreshStatus = (): void => {
    clear(statusBox);
    const w = window as any;
    const st = w?.ailn?.debug?.status?.();
    if (!st) {
      statusBox.appendChild(el('div', { class: 'ailn-log-line', text: '运行状态：无法读取（mod 未完全加载）' }));
      return;
    }
    statusBox.appendChild(el('div', { class: 'ailn-log-line', text: `页面已挂载：${st.pagesReady ? '是' : '否'}　Hook：${st.hooksBound ? '已绑定' : '未绑定'}　场景注入：${st.sceneBound ? '已启动' : '未启动'}` }));
    statusBox.appendChild(el('div', { class: 'ailn-log-line', text: `总闸：${st.enabled ? '开' : '关'}　角色数：${st.casts}` }));
  };
  refreshStatus();

  host.appendChild(el('div', { class: 'ailn-block' }, [
    el('div', { class: 'ailn-block-title', text: '诊断' }),
    el('div', { class: 'ailn-field-hint', text: '运行状态（实时）：' }),
    statusBox,
    el('div', { class: 'ailn-inline' }, [diagBtn, allBtn]),
    el('div', { class: 'ailn-field-hint', text: '诊断日志只显示启动链、角色注入与场景入口，不受高频日志刷屏影响。' }),
    logBox,
  ]));
}

function safeHost(url: string): string {
  try {
    const u = new URL(url);
    return u.host;
  } catch {
    return url.slice(0, 40);
  }
}

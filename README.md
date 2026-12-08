# AI恋爱NPC（AILN）

DoL（Degrees of Lewdity）第二个 AI mod，与 DOLI 平级加载。定位：**第二档「半进世界」**——角色有自己的关系面板与数值、全场景有入口，但不注册进原版 LI 系统。

当前版本 **0.9.3**（随机剧情改为点击后揭晓：按钮不显示角色名，点击瞬间才抽签判定谁出场；抽签前先排除当日额度已用尽的角色）。0.9.2 让空场景也有随机剧情按钮（从全部角色判定出场）。0.9.1 修复 AI 现场剧情降级（提高 token 预算、截断 JSON 抢救、错误文本不再上屏）。0.9.0 为 AI 现场创作版（时间/地点/子场景/天气与在场角色为素材，全部角色参与、各自数值受影响、节点数跟随设置页）；0.8.0 为骨架抽签版；0.7.9 接入原版怀孕系统。

## 安装

1. **前置**：DoL 本体 + ModLoader `^2.0.0`（秋风白桦 / maplebirch 框架环境）。
2. 下载 `dist/AILN.mod.zip`（或 Releases 中的同名资产），**整个 zip 直接放进游戏 `mods/` 目录，不要解压**。
3. 进游戏后在 Mod 列表里启用 **AILN（AI恋爱NPC）**，刷新页面。
4. Options 里会出现 `打开面板` / `详细设置` 两个按钮，AI 配置在这里：
   - **与 DOLI 共用同一套 AI 配置**：装了 DOLI 时直接只读复用它的接口与 Key，不用再填一遍；没装 DOLI 也能单独用，选「自定义 OpenAI 兼容接口」填 baseURL / 模型 / Key。
   - Key 只存本机 IndexedDB，不写存档、不上传。
5. `详细设置` 里有 **一键全洁**：把主控与全部角色的 `virginity` 中 anal / oral / penile / vaginal / handholding / kiss 一次性置为 `true`（`temple` 保持原值不动）。

> 本模组包含成人向内容，请自行确认年龄与环境后使用。

## 兼容性

- **与 DOLI 平级共存**：两个 AI mod 可同时加载，互相独立，AI 配置共用一套、无需重复填写。
- **与其他 mod**：除美化类 mod 外，其余 mod 均可与本模组同时使用。
- **穿模问题来自美化 mod，不是本模组的问题**：
  本模组的角色立绘走原版分层人像/服装链路（渲染时把 `sex`、`gender_body`、`breastsize`、`penissize` 临时写入，交给原版 `apparentbreastsizecheck()` 自己算胸围与图层）。美化 mod 会替换原版的人像分层图片与尺寸索引，原版公式算出来的图层在美化资源里对不上，于是出现胸口断层、衣片缺失、内衣外衣互相覆盖、发丝压脸等穿模。
  也就是说：**不装美化 mod 时本模组不穿模；装了美化 mod 才穿模，换回原版美术即恢复正常**。本模组侧没有可单方面修复的余地，只能由美化 mod 补齐对应分层资源。

## 许可

可以自由下载、游玩、原样转载（注明作者与本仓库链接）；**不允许修改本模组，也不允许分发修改版**。完整条款见 [LICENSE](LICENSE)。

## 0.9.0 AI 现场剧情
- 场景入口显示「随机剧情 · 在场角色们」，点击后由 AI 依据 `WorldSnapshot` 现场生成整段剧情（场景/对白/选项），不再从内置骨架里挑。
- 被接管角色遵守原作已定事实；自定义角色可自由补白。角色对玩家的认知只来自原作与已给关系，不推进原版主线时间。
- 所有在场角色都参与、都能被剧情数值影响；节点数跟随设置页 3–8。
- 限额与角色剧情页共享（虚拟骨架 id `skel_scene_live`），结束结算后推一个游戏时段；模型未配置/输出非法时用快照拼模板剧情兜底。详见 `docs/0.9.0-场景现场剧情.md`。

## 0.7.9 唯一关闭入口
- 所有 AILN 页面统一只保留右上角 `×` 作为关闭入口；顶部返回箭头不再显示。
- 移除了聊天错误页、档案页、短信页、剧情空状态页里的“返回名单/返回”按钮，避免同一页出现两个退出控件。
- 结算卡的“确认并写入/知道了/完成”属于流程按钮，不是关闭控件，保留。

## 0.7.8 UI 收尾
- 自定义角色的原版 NPC 键改为显示名本身，不再使用 `AILN_` 前缀；`<<npc>>` 会把键写进 `fullDescription`，所以旧版前缀会直接出现在场景和 NPC 列表里。旧存档会自动把 `AILN_名字` 原地重命名为 `名字`，身份标记和对象不换；只有和原版 NPC/另一个自定义角色重名时才保留前缀。
- 聊天页和短信页隐藏顶部返回箭头，只保留右上角关闭按钮（这两个页面是终点页，不再需要返回上一页）。
- 聊天页情境条改为时间、地点、天气、季节各一行，好感/信任/摩擦各一行，并去掉玩家摘要行。

## 0.7.7 自定义角色地点匹配修复
- 游戏 `$location` 很粗：`Orphanage`、`Bedroom`、`Garden` 都是 `home`，`Library` 和整个学校都是 `school`。旧 `spotMatches` 先要求 `spot.location === snap.location`，所以选择“孤儿院（orphanage）+ Orphanage”或“图书馆（library）+ Library”时永远匹配不到，场景入口显示空占位。
- 现在如果有明确子场景 `passage`，就以 passage 为准，不再要求粗 `$location` 相等；没有子场景时，用 `SCENES_BY_LOCATION` 的场地分组匹配当前 passage（`orphanage` 组可命中 Orphanage，但不会命中 Bedroom）。
- 时段过滤保留；空/缺失 slots 仍表示不限时段。

## 0.7.6 一句话生成解析修复
- 原生成调用 `maxTokens: 1600`，3 个完整候选很容易被截断；JSON 不闭合时 `parseJsonLoose` 直接返回 null，于是显示“模型返回内容无法解析为角色候选”。
- 生成上限提高到 2600，并新增 `candidatesFromText`：会跳过前言里的杂对象、扫描正文中的候选数组、容忍截断的最后一个对象，并兼容 `姓名/性别` 等中文字段。
- 第一次解析仍为空时，用更短的结构提示再重试一次；仍失败才显示原错误。

## 0.7.5 同寝结束战斗锁修复
- 原版 `Robin Room Bed Sex` 结束时会执行 `<<clotheson>>` + `<<endcombat>>`；`AILN Intimacy Finish` 之前只回跳 passage，没有清 `$combat`，所以返回后“相遇/剧情入口已锁定（事件锁）”。
- 结算页现在先执行 `<<clotheson>>` 和 `<<endcombat>>`，再恢复双插设置并显示返回链接；`$combat`、衣物和事件锁都由原版宏复位。

## 0.7.4 结算页返回链接修复
- `AILN Intimacy Finish` 之前用 `<<link "返回">><<goto $ailnIntimacyReturn>>`；如果进入同寝时记录了模型 UI 的虚拟页名而不是 SugarCube passage，`goto` 目标不存在，结算页会被判定为 “no usable links”。
- `startIntimacy()` 现在先用 `Story.has()` 校验当前 passage / 调用方传入的返回页，无效则退回 `Bedroom`。
- 结算页改用 `[[返回|...]]`，并用 `Story.has()` 二次判断，最终永远有一个可用的 `Bedroom` 兜底链接。

## 0.7.3 同寝三根/重复 NPC 修复
- 根因：`AILN Intimacy` 在每个没有起始标记的回合都会把 `$sexstart` 设回 1，下一回合重新执行 `<<npc>>` + `<<maninit>>`。所以每两回合就多加载一个相同 NPC，几回合后出现“三根”，`$enemyno=3` 后原版 DVP 分支自然把同一个目标当成多人。
- 现在只在 `$ailnIntimacyStart` / `$sexstart` 为 1 时做一次初始化，之后只跑 `<<effects>>` / `<<man>>` / `<<stateman>>` / `<<actionsman>>`，不再重复 `<<npc>>`。
- 初始化时先 `<<clearnpc>>` 清空 `$NPCList` 与 `$enemyno`，再加载唯一目标，避免上一场战斗的残留 NPC 也被计入。
- 如果存档还停在旧 bug 的三 NPC 战斗页，进入时检测 `$enemyno > 1` 或 `$npc.length > 1`，自动强制一次干净重初始化。
- 原版 `Robin Room Bed Sex` 本身就不在战斗回合里调用 `<<npc>>`，这次按原版的一次性初始化结构对齐。

## 0.7.2 单人同寝双插修复
- `penisinit` 的原版 DVP/DAP 分支没有检查“是否有第二个 NPC”。单人同寝时 `$vaginatarget` 与 `_n` 都是 0，即使状态正常也会被当成“同一根阴茎插第二次”，触发 “penis has escaped”。
- 现在在 `:storyready` 直接包装原版 `penisinit` 宏：仅当 `$enemyno <= 1` 时，在宏执行期间临时关闭 `vaginalDoubleEnabled` / `analDoubleEnabled`，宏返回后恢复，不再依赖 passage 变量是否及时写入。
- `AILN Intimacy` 每个渲染回合也会再压一次双插开关，并在 `$NPCList[0].penis` 仍是数值 0 时按 `$vaginastate` 回填为 `vaginaentrance` / `vagina` 等合法字符串。

## 0.7.1 同寝修复
- **penisinit 报错**：注入/新建 NPC 直接写入 `penis: "clothed"|"none"`、`vagina: "clothed"|"none"`，不再依赖 `:storyready` 阶段可能不可用的原版初始化宏；旧存档里的自定义 NPC 在下次注入时回填。
- **同寝残留状态**：进入 `AILN Intimacy` 时清空上一次战斗留下的 `$vaginatarget/$vaginastate/$vaginause` 等穿透状态，避免 `$NPCList` 复制到 0 后触发“penis has escaped”。
- **单人双插**：同寝只有一个对象，进入时临时关闭 `vaginalDoubleEnabled` / `analDoubleEnabled`，结束页恢复原设置；否则原版 DVP 分支会把同一个 NPC 当作第二根，继续报 “penis has escaped”。

## 0.7.0 怀孕接入
- **映射层**：自定义角色注入原版 NPC 表时，就补上 `pregnancy.enabled/cycleDay/...` 等原版字段，并加入 `setup.pregnancy.canBePregnant` / `canImpregnatePlayer`；新建角色从创建时起就能进入原版孕期周期，不再等到风险场景才临时注册。接管角色沿用原版已有孕期配置。
- **玩家受孕**：风险文本触发后调用原版 `sceneInseminate('vagina'|'anus', <NPC>, 'human', 'deep')`；是否成孕、何时出现孕期记录由原版的周期、概率、防护和设置决定。
- **NPC 受孕**：只有玩家作为供体时才调用 `npcPregnancyRoll`，由原版按 NPC 周期与概率判定；mod 不直接写 `V.pregnancies`。
- **AI 边界**：AI 只输出“内射/体内/没戴”等情节意图；结算卡只显示“存在受孕可能”，不提前宣布怀孕，也不写疾病等永久状态。
- **提示与干跑**：`受孕系统（原版判定）`关闭时完全不触发；`allowStatWrite=false` 时只显示干跑提示，不写任何原版受孕记录；确认写入后结算卡再显示原版返回的结果。
- **档案**：角色档案新增「受孕状态：当前未怀孕 / 孕期进行中（xx%）」。

详见 `docs/0.7.0-怀孕接入.md`。

0.6.8 及以前：修正发丝与导航、把原版体型/衣服规则接到 NPC 人像（胸围 0–12 档、衣柜按性别过滤、连体衣补齐）、人像裁边与固定着装等；详见下方各节与 `docs/`。

## 0.6.8 修复
- **发丝穿模**：原版侧发与刘海是两层独立精灵，长度和前后位置来自玩家 `hairlengthstage` / `hairposition`。之前只替换了 `hair_sides_type`，等于把角色的发型和玩家的长发/前发混在一起，前发会盖到脸和身体上。现在整组参数都按角色卡钉死：同款刘海（没有就自然刘海）、侧发 chest 长度、刘海 short、位置 back；同时在宏运行前写入 `V.hairtype` / `hairposition` / 长度，让头饰 alt 逻辑与遮罩也按正确发型计算。
- **导航**：`原版角色·接管` 列表和 `微调` 页调用 `setBackVisible(false)`，只保留右上角 ×。

详见 `docs/0.6.8-发丝与返回按钮.md`。

## 0.6.7 修复
- **穿模根因**：原版衣服的男女差异是「选品过滤」（`gender` n/f/m）＋美术按体型绘制，不是渲染参数；之前把玩家的 `body_type`/`breast_size` 套给 NPC，男性角色被 `fitBreastSize` 硬塞胸片，才是胸口断层的直接原因。
- **胸围下拉**：角色卡新增 0–12 档「胸围」，默认按身型推导（偏瘦 2 / 匀称 4 / 丰满 6 / 偏胖 8，男性 0）；接管原版角色时复制 `breastsize`/`penissize`。
- **体型数据替换**：渲染时把 `sex`、`gender_body`、`breastsize`、`penissize` 一起临时写进 `V.player`，让原版 `apparentbreastsizecheck()` 自己算胸围（束胸、push-up 等 `bustresize` 效果自然生效）；删掉事后硬改 `breast_size` 的旧逻辑。
- **衣柜过滤**：只显示中性 + 本性别衣服，隐藏连体衣的次要半边，隐藏当前胸围下画不出来的胸衣；套装标「（套装）」。
- **连体衣联动**：`outfitPrimary`/`outfitSecondary` 双向解析，选连衣裙自动补裙摆，选裙摆自动升级成连衣裙。
- **新穿状态**：`state_base`（裤子 `waist`、内裤 `waist/thighs`）不再一律写成 0。
- 玩家侧零改动：仍只在 `withCharacterState()` 临时替换并 `finally` 还原，模型实例独立。

详见 `docs/0.6.7-原版体型与着装规则.md`。

## 0.6.6 修复
- **嘴巴**：`mouth` 钉成 `'default'` 导致图层 `mouth-default.png` 不存在而整嘴消失，改为 `'smile'`；同时把 `facestyle`/`facevariant` 固定 `default`，避免玩家脸型缺美术时整张脸出不来。
- **自定义着装穿模**：`fitBreastSize` 改为对 `under_upper`/`upper`/`over_upper` 三层取「都可画」的最近尺寸（无公共尺寸时取支持层数最多的），解决内衣+上衣+外套的胸片互相切开。
- **关闭按钮**：接管列表去掉「返回角色列表」、微调页去掉「返回列表」，都只留右上角 ×（编辑页早已只留 ×）。
- **空状态**：场景内无可互动角色时，连块标题一起去掉，只显示「暂无可互动角色」。
详见 `docs/0.6.6-嘴巴与自定义着装修复.md`。

## 0.6.3 修复
- 人像不再被 CSS 压成方形：渲染输出按原比例预缩放，腿脚不再错位；互动页改为顶部留白下移，避免裁掉鞋。
- 编辑页外形区：人像独立一行居中；发型/发色/瞳色/肤色/体型/身高全部改为下拉（发型实时读取游戏 `setup.hairstyles`），不再手填。
- 外形、着装两个区块移到「基础信息」正下方。
- 编辑页只保留顶部一个关闭按钮（隐藏返回箭头）。
- 原版固定角色（接管卡）编辑页隐藏「一句话生成」。
详见 `docs/0.6.3-编辑页重排与渲染修复.md`。

## 0.6.2 修复
- 上衣错位：按所穿上衣的 `breast_img` 自动修正模型 `breast_size`，避免上衣穿着图层为 null 时只剩「脱下的衣服」飘在旁边。
- 可选衣柜：编辑页「着装」区按部位从游戏衣柜动态生成下拉，含「不穿」，选择写入 `appearance.outfit` 并优先于默认搭配。
- 交互入口时段：`spotMatches` 按 `spots.slots` 过滤；新建角色按编辑页设置的时段出现，原版 NPC 仍以游戏在场列表为准。详见 `docs/0.6.2-着装选择与时段修复.md`。

## 0.6.1 修复
- 互动页人像下移（`translate(-6%, 5%)` → `translate(-6%, 14%)`）。
- 固定着装：原版 NPC 无 `worn` 数据（不继承玩家穿着），改为按 seed 从原版衣柜确定性挑选并固定，清除玩家穿着衍生的 tucked/hood/filter 状态；衣柜不可达时不回退玩家衣服。详见 `docs/0.6.1-固定着装与位置修复.md`。

## 0.4.1 修复

- **一句话生成**：补全候选 JSON 字段 schema（此前 system 只说"回复 JSON"却没定义字段，导致模型无有效输出）；失败时显示具体原因（未配置 / 解析失败 / 调用失败）。
- **常驻地点选择**：编辑页地点从手填文本框改为下拉，列出游戏全部场景地点（中文名 + 原版 key），新增时默认选当前地点。
- **场景内互动入口**：不再依赖名单点名字——当角色常驻地点命中当前游戏场景时，在原版选项列表下方出现「与 XX 互动」按钮，点击进入互动页。接管角色（如罗宾）默认含其卧室场景（`home`）。

## 0.4.0 新增

- **互动页**：名单里点角色名（或「打招呼」）进入易次元式互动页——角色立绘/身体 + 名字 + 关系信息，主按钮「聊天」（AI 对话）与「同寝」（原版亲密场景）。
- **原版角色体系注入** (`src/world/vanilla-inject.ts`)：开启 mod 时把自定义角色按 `setup.baseNNPC` 模板注入原版并行数组 `$NPCNameList`/`$NPCName`，并重建 `C.npc[name]` getter，使自定义角色在游戏原版体系中可见；注入带所有权标记，**关闭 mod 只清除本 mod 加入的条目**，不动原版角色。操作与状态可在互动页「重新接入/清除接入」及 `window.ailn.debug.injection()` 查看。
- **同寝沿用原版结算** (`src/world/intimacy.ts` + `twee/ailn-intimacy.twee`)：通过原版 `<<npc>>`/`<<maninit>>`/`<<actionsman>>` 管线跑原版战斗，数值全部由游戏本体写入，mod 不介入；结算后返回来源页面。
- 身体预览仍由 `doll.ts` 绘制；原版分层渲染的直接接线待真机 `probeDoll()` 后跟进。

> 注意：同寝依赖原版 `AILN Intimacy` passage（已通过 `boot.json` 的 `tweeFileList` 注入）。原版亲密场景为成人内容，请按需在设置中关闭 mod。

## 已实现

- 角色卡：schema 完整分层（世界 / 人格 / 关系 / 元数据），最小可玩卡六项校验
- **原版角色面板**：一键接管游戏内任意命名 NPC，`C.npc` 读数值与外貌、`Widgets speech-X` 抽语感样本、`setup.NPC_CN_NAME` 取中文名，初见关系由原版 love 自动推导，无需手动填写；生成后可在面板内微调，不再限 5 人
- 一句话 → 3 个候选（LLM）+ 手动编辑 + 剪影预览（发色 / 体型 / 身高三项可见差异）
- 恋爱名单：原版熟人 / 自定义分组、三态关系（未见过 / 见过 / 熟识）、常驻时段提示
- 常驻相遇：地点 + 时段 + 权重，按 (日期, 时段, 角色) 哈希判定，重进页面不重掷
- **约见**：好感 / 信任 / 摩擦 / 同时段冲突 / 地点禁区共 7 条规则，由代码判定接受、冷淡或爽约；爽约概率用确定性哈希，重载不重掷；约见成功会在该时段该地点强制出现
- 见面聊天：读快照 + 关系 + 记忆，JSON 输出契约，失败降级为模板台词
- 记忆：最近 8 轮原文、里程碑（40 字内、20 条压缩）；每条记忆带 `channel: meet | sms`
- **自留事实表**：模型对"原作没定义的细节"（喜欢的食物等）当场定下后写入 `card.facts`，之后每次 prompt 都作为事实白名单回灌，防止长期自相矛盾
- **结算卡**：每段结束展示数值明细、瓶颈横幅、受孕行、关系阶段；`allowStatWrite=false` 时明确标"干跑模式"并写"本段本应变化：…"
- **关系瓶颈**：原版 love/lust 增量受"到下一阈值距离 - 1"约束，窗口关闭时结算卡提示"关系已到瓶颈"，不再静默归零
- **分享卡**：轻卡（身份 + 人格 + 外形 + 初见）/ 全卡（另含里程碑、摘要、缩略图）；导出递归剥离 key 字段，导入重新生成 id
- **文字AI配置**：两种模式——联动 DOLI（只读复用，不复制 key）/ 自定义 OpenAI 兼容接口（未安装 DOLI 也能用）；Key 只存本机 IndexedDB
- **内置指令可编辑**：设置页查看 / 修改 / 恢复 / 预览实际发给模型的 system 指令，支持 `{{name}}`、`{{targets}}` 占位符
- 总闸、悬浮按钮 + 事件锁（未知地点/未知页面默认不显示）、设置页、诊断日志
- 主缩略图生成（可选，本机 IndexedDB 存图片模型配置）

## 二期新增

- **随机剧情**：30 条骨架（`data/skeletons/*.json`），列表 → 节点推进 → 选项 → 结算；断网用 `fallbackText` 也能整段演完，每节点都有可点选项
- **剧情结算**：数值明细带前值 / 后值 / 已写入或未写入（干跑）；单次上限裁剪、关系瓶颈提示；确认后才写入
- **数值写入**：只写已验证的原版字段（`$money` / `$stress` / `$tiredness` / love / lust），名声聚合值明确跳过；单字段失败只跳该字段
- **限流**：每日 2 次、同日同骨架第二次减半、第三次只叙事、同角色同骨架冷却；结算后推进一个时段
- **约见**：八行规则纯函数，`accept | decline | accept_flaky` 可注入随机源复现
- **模型扩写**：一次剧情一次调用，JSON 不完整重试一次，再失败自动落回模板
- **短信页**：无 SmartPhone 入口，自建页面；有延迟、可"已读不回"、离开页面不落半截对话
- 剪影兜底保留；分层身体接线待真机探针

## 30 个剧情骨架

`data/skeletons/`（A1 契约 JSON），按 §8.2 固定配比：日常 8 / 关系推进 5 / 冲突 7 / 照顾依赖 5 / 惊喜礼物 3 / 外部压力 2；节点数 29 条为 3 节点、`skel_prog_first_stay` 为 8 节点（§8.4 的 3–8 区间）。

- 每条含节点、每节点 ≥2 选项、effects（受 §9 单次上限）、每节点 `fallbackText`
- `src/validate/skeleton.ts` 启动即校验；不合格条目不加载并记日志；`npm test` 断言全量通过
- `tools/build-skeleton-data.js` 把 JSON 生成到 `src/generated/skeleton-data.ts`

## 目录

```
boot.json             ModLoader 清单
twee/widgets.twee     Options 共用入口的 maplebirch 挂件
src/core/             命名空间 $aili、迁移、角色卡、常量、分享卡
src/bridge/           DOLI 桥（只读配置 + LLM 调用）
src/world/            世界快照、事件锁、相遇、约见适配、原版阈值、结算模型
src/validate/         骨架契约校验（启动即跑）
src/runtime/          剧情限流、冷却、推时段
src/stat/             数值写入器（干跑 / 实际写入）
src/logic/            纯函数：哈希、约见判定
src/ai/               提示词、聊天编排、剧情扩写、数值裁决、立绘
src/ui/               面板 shell、名单/编辑/聊天/剧情/短信/设置/档案页、结算卡渲染、剪影
tools/                构建辅助与打包脚本
docs/                 技术验证报告、好感阈值表
```

## 开发

```powershell
# 依赖：与 DOLI 工程共用 node_modules（Junction）
cmd /c mklink /J node_modules "..\接入ai\node_modules"

npm run typecheck
npm test               # 60 项测试（一期 38 + 二期 22，Node + SugarCube 桩）
npm run gen:data       # 骨架 JSON / 原版变量表 → src/generated
npm run build          # dist/AILN.js + dist/earlyload + dist/preload
npm run pack           # dist/AILN.mod.zip

# 换游戏版本后刷新好感阈值表
python tools/extract_thresholds.py
```

## 存档

只写 `$aili` 一个命名空间，其余原版字段一律不碰：

```
$aili
 ├ schemaVersion  2
 ├ settings       总闸 / 限流 / 节点数 / 分级 / allowStatWrite / 受孕提示
 ├ cast           id → 角色卡（含 bannedLocations、facts）
 ├ memory         id → 里程碑（含 channel/at）/ 摘要 / 最近 8 轮 / 原版进度快照
 ├ runtime        每日次数 / 冷却 / 上次见面 / 每日数值累计 / 约见 / 干跑记录
 └ assets         id → 主缩略图 / seed / 参考图
```

- `schemaVersion` 不认识时进只读安全模式：不写、不删
- 读取不改存档：迁移与默认值填充都在内存里完成，写入时只拷贝要改的那支子树
- 模型 Key 只在 IndexedDB，不进存档；总闸关闭也不会清 Key

## 真机验收清单（八条，尚未在真机跑过）

1. `window.ailn` 正常挂载，面板可从 Options 打开
2. 悬浮按钮在战斗中、菜单/衣柜等页面隐藏，普通地点显示
3. 断网进"演一段"，骨架能从第一个节点演到结算，无空白节点、无死路
4. 干跑模式下结算卡标"未写入（干跑）"，存档数值不变
5. 写入打开后只动 README 列出的字段；名声行显示"聚合值暂不支持写入"
6. 存档里只有 `aili` 一支被改动，其他变量与存档前一致；`schemaVersion` 改 99 进只读
7. 短信有延迟；"已读不回"只有自己一条；发送后立刻离开，再进来没有半截对话
8. 自定义角色结算卡显示受孕风险行，确认后由原版入口返回结果；Whitney 类角色 love 接近上限时不越阈值

## 已知限制

1. 原版捏人入口回传：**不可行**（`$passage_mirror` 只管衣物发饰，无参数回传）→ 自研精简换装
2. 自定义名字进受孕：0.7.0 已补映射层（注入对象补 `pregnancy` 字段 + setup 名单），并用合成对象探测兼容性；不再把自定义角色排除在受孕外
3. 原版分层身体渲染：入口可用（`Renderer.CanvasModels` / `locateModel`），`worn` 需一层适配；0.3.0 仍为剪影，B4 待真机
4. `passagedisplay` 注入顺序：已用 `:passageend.ailn` 命名空间隔离
5. 好感阈值按角色不同：Whitney 上限 25、阈值密集；Sydney 排到 125（见 `docs/好感阈值表.md`）
6. 梦境等事件无全局标志，只能按页面名兜底；未知页面默认不显示
7. 推时段依赖原版 `Time.hour` / `passTime`；不同游戏版本取不到时不推进，只记 `[AILN] [Time]` 日志
8. 短信页为自建，不假装复用 SmartPhone；无来电与未读角标
9. 作者写的完整弧线按数据节点数全演；`defaultNodes`（3–8）是生成侧预算，当前只标在剧情页头部

/**
 * One-off content expansion for ST-02: every skeleton gets at least 3 nodes,
 * and `skel_prog_first_stay` gets 8 (the 3–8 range in §8.4).
 *
 * Idempotent: a node id that already exists is left untouched.
 * Run: node tools/expand-skeletons.js && node tools/build-skeleton-data.js
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', 'data', 'skeletons');

const N = (id, scene, npcSlot, options) => ({ id, scene, npcSlot, options });
const O = (text, hint, effects) => ({ id: '', text, hint, effects });

/** Per-skeleton closing beats. Ids are monotonic after the existing nodes. */
const ADD = {
  // ── care ──
  skel_care_sick: {
    nodes: [N('n3', '她睡下之前还惦记着没做完的事', '占位对白：声音越来越低，还在交代', [
      O('替她把剩下的事记下来', '接手', { trust: 2, bond: 1 }),
      O('让她先睡，明天再说', '按住', { trust: 1 }),
    ])],
    fallback: { n3: '「明天……那个还没……」话没说完，她已经睡着了。' },
  },
  skel_care_hurt: {
    nodes: [
      N('n2', '她终于把袖子卷起来，让你看那道伤', '占位对白：先说不严重，随后不再遮掩', [
        O('先处理伤口', '动手', { bond: 2, trust: 3 }),
        O('问她怎么弄的', '追问', { trust: 2 }),
      ]),
      N('n3', '处理完，她把袖子拉回去', '占位对白：道谢说得很轻，像不想被听见', [
        O('不追问', '留白', { trust: 2 }),
        O('说明天再来换药', '约定', { bond: 2, trust: 1 }),
      ]),
    ],
    fallback: { n2: '「别大惊小怪。」她这么说，手却没有缩回去。', n3: '「……谢了。」她拉好袖子，没再看你。' },
  },
  skel_care_low: {
    nodes: [N('n3', '临走前她说明天可能还是这样', '占位对白：提前把最坏的情况说出来', [
      O('告诉她你会来', '承诺', { bond: 2, trust: 1 }),
      O('只说随时可以找你', '留门', { trust: 2 }),
    ])],
    fallback: { n3: '「明天我可能还是这样。」她说完，像是在等你退缩。' },
  },
  skel_care_night: {
    nodes: [
      N('n2', '夜谈到某个点，她开始说真话', '占位对白：句子变短，不再绕', [
        O('顺着听下去', '听', { trust: 3, bond: 1 }),
        O('把话题轻轻岔开', '收', { trust: 1 }),
      ]),
      N('n3', '天亮前她先睡着了', '占位对白：半梦半醒地嘟囔一句', [
        O('替她把被子拉好', '照顾', { bond: 2 }),
        O('留张纸条先走', '不打扰', { trust: 2 }),
      ]),
    ],
    fallback: { n2: '「其实我……」她停了一下，还是继续说了。', n3: '「再坐一会。」她闭着眼说，声音已经很轻。' },
  },
  skel_care_depend: {
    nodes: [N('n3', '她开始试探你会不会一直在', '占位对白：问得很随意，眼神却没离开', [
      O('给一个明确的回答', '定', { bond: 3, trust: 1 }),
      O('说现在还不能承诺', '实说', { trust: 2, friction: 1 }),
    ])],
    fallback: { n3: '「你以后也会这样吧？」她问得像在说别人的事。' },
  },

  // ── conflict ──
  skel_conflict_jealous: {
    nodes: [N('n3', '她等的是一个态度，不是解释', '占位对白：压着火，给你最后一次机会', [
      O('把边界说清楚', '定界', { bond: 2, friction: -2 }),
      O('先哄过去再说', '拖', { friction: 1 }),
    ])],
    fallback: { n3: '「你不用解释那么多。」她说，「你就说以后怎么办。」' },
  },
  skel_conflict_misread: {
    nodes: [
      N('n2', '她把听来的版本原样摆到你面前', '占位对白：不带情绪，只等你自己说', [
        O('把当时的原话复述一遍', '还原', { trust: 3, friction: -2 }),
        O('问她更信谁', '反问', { trust: 1 }),
      ]),
      N('n3', '误会松动了一点，但还没完全过去', '占位对白：语气缓下来，仍旧留着距离', [
        O('约她当面把话说完', '收尾', { bond: 2, trust: 1 }),
        O('给她时间', '等', { trust: 1 }),
      ]),
    ],
    fallback: { n2: '「我听到的不是这样。」她把话放下，等你接。', n3: '「……我知道了。」她这么说，却没说不介意了。' },
  },
  skel_conflict_quarrel: {
    nodes: [N('n3', '吵完之后，两个人都没走', '占位对白：声音停了，气还没消', [
      O('先递一句软话', '下台阶', { bond: 1, friction: -3 }),
      O('把道理讲完', '较真', { friction: 1, trust: 1 }),
    ])],
    fallback: { n3: '「你走吧。」她说，可自己站在原地没动。' },
  },
  skel_conflict_coldwar: {
    nodes: [N('n3', '她终于开口，但只说了半句', '占位对白：停在一半，等不等人接', [
      O('接住那半句', '接话', { bond: 1, friction: -2 }),
      O('等她说完整', '不催', { trust: 2 }),
    ])],
    fallback: { n3: '「那天……」她开口，又停住，指尖敲着桌面。' },
  },
  skel_conflict_makeup: {
    nodes: [
      N('n2', '她装作没事，其实在等一个说法', '占位对白：话说得比平时轻快，反而更假', [
        O('把那天的事认下来', '认', { bond: 2, friction: -3 }),
        O('顺着她装作没事', '顺', { friction: 1 }),
      ]),
      N('n3', '说开之后，她松了一点', '占位对白：不再端着，也没立刻回到从前', [
        O('不提旧账', '翻篇', { trust: 2, bond: 1 }),
        O('把底线讲明', '定界', { trust: 1 }),
      ]),
    ],
    fallback: { n2: '「早过去了。」她笑着说，笑得很标准。', n3: '「行吧。」她吐出一口气，肩膀落下来一点。' },
  },
  skel_conflict_boundary: {
    nodes: [N('n3', '她给你最后一次确认的机会', '占位对白：很平静，平静到不像在生气', [
      O('退一步，把界线记住', '退', { trust: 3, friction: -2 }),
      O('再试一次', '试', { friction: 2 }),
    ])],
    fallback: { n3: '「你想清楚。」她说，「下次再这样，我不会再说第二遍。」' },
  },
  skel_conflict_oldstory: {
    nodes: [
      N('n2', '旧事被摊开，她先看你的反应', '占位对白：不提要求，只把事实放好', [
        O('承认当时做得不对', '认', { trust: 3, friction: -2 }),
        O('解释当时的处境', '解释', { trust: 1 }),
      ]),
      N('n3', '旧事说完，气氛没有立刻回暖', '占位对白：话收住了，人还留着', [
        O('给她时间消化', '等', { trust: 2 }),
        O('当场把新的保证给出来', '保证', { bond: 1, trust: 1 }),
      ]),
    ],
    fallback: { n2: '「我不是要你现在还。」她说，「我只是想听你怎么说。」', n3: '「知道了。」她点点头，没再往下问。' },
  },

  // ── daily ──
  skel_daily_greet: {
    nodes: [N('n3', '该走了，话还没收尾', '占位对白：先挪开一步，又停下', [
      O('约下次再见', '约', { bond: 2 }),
      O('自然告别', '散', { trust: 1 }),
    ])],
    fallback: { n3: '「那我先走了。」她走了两步，又回头看了一眼。' },
  },
  skel_daily_errand: {
    nodes: [
      N('n2', '东西送到了，她没马上让你走', '占位对白：找话留人，理由很牵强', [
        O('留下帮完', '帮', { bond: 2, trust: 1 }),
        O('交差就走', '走', { trust: 1 }),
      ]),
      N('n3', '忙完她顺口提了句今天', '占位对白：像随口，其实挑过话题', [
        O('接话聊两句', '聊', { bond: 1 }),
        O('说改天', '收', { trust: 1 }),
      ]),
    ],
    fallback: { n2: '「你急什么。」她挡在门口，语气却不像在拦人。', n3: '「今天还挺顺的。」她把东西放好，随口说。' },
  },
  skel_daily_smalltalk: {
    nodes: [N('n3', '事情过去了，两个人还站在原地', '占位对白：谁都没提要走', [
      O('再找一句话题', '续', { bond: 1 }),
      O('一起往回走', '同路', { bond: 2 }),
    ])],
    fallback: { n3: '「反正也不急。」她说，脚尖在地上蹭了一下。' },
  },
  skel_daily_rain: {
    nodes: [
      N('n2', '雨小了，她还没动', '占位对白：看着雨，不看你', [
        O('把伞往她那边偏', '让', { bond: 2 }),
        O('问她要不要一起走', '问', { bond: 1 }),
      ]),
      N('n3', '走到岔路口', '占位对白：停下，等对方选方向', [
        O('绕远送她', '送', { bond: 2, trust: 1 }),
        O('在这里分开', '分', { trust: 1 }),
      ]),
    ],
    fallback: { n2: '「雨快停了。」她说，却没有往外走。', n3: '「我往这边。」她指了指，脚步却慢着。' },
  },
  skel_daily_meal: {
    nodes: [N('n3', '吃完她收拾得比平时慢', '占位对白：拖着不收，像还有话', [
      O('帮着收', '搭手', { bond: 1, trust: 1 }),
      O('等她一起走', '等', { bond: 2 }),
    ])],
    fallback: { n3: '「你先放那儿吧。」她嘴上这么说，手一直没停。' },
  },
  skel_daily_walk: {
    nodes: [
      N('n2', '路走到一半，她放慢了脚步', '占位对白：找话，又像在拖时间', [
        O('也跟着慢下来', '随', { bond: 2 }),
        O('问她是不是有事', '问', { trust: 1 }),
      ]),
      N('n3', '到了分岔口', '占位对白：停住，把选择交给你', [
        O('陪她多走一段', '绕路', { bond: 2 }),
        O('按原路分开', '分', { trust: 1 }),
      ]),
    ],
    fallback: { n2: '「不急。」她说，脚步已经先慢了半拍。', n3: '「你往哪边？」她问，手插在口袋里。' },
  },
  skel_daily_tease: {
    nodes: [
      N('n2', '她被逗得没绷住', '占位对白：笑了一下，马上收回去', [
        O('见好就收', '收', { trust: 2 }),
        O('再添一句', '追', { bond: 1, friction: 1 }),
      ]),
      N('n3', '笑过之后她假装生气', '占位对白：板着脸，眼睛里还有笑意', [
        O('认下这个玩笑', '认', { bond: 1 }),
        O('把话转回正经', '转', { trust: 1 }),
      ]),
    ],
    fallback: { n2: '「有什么好笑的。」她别过脸，嘴角还没压下去。', n3: '「你再笑。」她瞪过来，自己先没忍住。' },
  },
  skel_daily_habit: {
    nodes: [
      N('n2', '你发现她记得的比说出来的多', '占位对白：被点破后先否认', [
        O('当面点破', '点破', { bond: 2 }),
        O('装作没注意', '装', { trust: 1 }),
      ]),
      N('n3', '她有点不自在', '占位对白：把话题往别处带', [
        O('把这件事轻轻带过', '带过', { trust: 2 }),
        O('说你也记得她的习惯', '回应', { bond: 2 }),
      ]),
    ],
    fallback: { n2: '「顺手而已。」她说得太快，像早就准备好了。', n3: '「说这个干嘛。」她低头整理袖口。' },
  },

  // ── gift ──
  skel_gift_give: {
    nodes: [
      N('n2', '她看你拆开，嘴上还在找补', '占位对白：先说不是特意准备的', [
        O('认真道谢', '谢', { bond: 2, trust: 1 }),
        O('先逗她一句', '逗', { bond: 1 }),
      ]),
      N('n3', '东西收下了，气氛松下来', '占位对白：解释为什么选这个，说得很简短', [
        O('问她为什么选这个', '问', { trust: 1, bond: 1 }),
        O('说下次换你送', '回礼', { bond: 2 }),
      ]),
    ],
    fallback: { n2: '「别多想，就是顺手。」她盯着你的手，没看你的脸。', n3: '「看着适合你。」她说完，先移开了视线。' },
  },
  skel_gift_receive: {
    nodes: [N('n3', '她收下后反复看了一遍', '占位对白：嘴上评价很淡，手没放下', [
      O('让她现在就试试', '试', { bond: 1 }),
      O('说不喜欢可以换', '留退路', { trust: 2 }),
    ])],
    fallback: { n3: '「还行。」她说着，又翻过来看了一眼背面。' },
  },
  skel_gift_find: {
    nodes: [N('n3', '那件东西的来历还没说完', '占位对白：只讲一半，剩下的一半留着', [
      O('问到底', '追', { trust: 2 }),
      O('到此为止', '停', { trust: 1, bond: 1 }),
    ])],
    fallback: { n3: '「这个啊……」她把东西收回去，「以后再跟你说。」' },
  },

  // ── outsider ──
  skel_outsider_gossip: {
    nodes: [N('n3', '人前的态度，现在必须定', '占位对白：不催你，但也不替你答', [
      O('当众承认关系', '认', { bond: 2 }),
      O('先划清界限', '撇', { friction: 1, trust: 1 }),
    ])],
    fallback: { n3: '「你怎么说都行。」她看着别处，声音很平。' },
  },
  skel_outsider_vanilla: {
    nodes: [N('n3', '人走后，她等你先开口', '占位对白：把刚才的话咽回去，留给你', [
      O('先问她怎么想', '问', { trust: 2 }),
      O('直接表明立场', '定', { bond: 2, friction: 1 }),
    ])],
    fallback: { n3: '「他说的那些……」她停住，「你想说什么就说。」' },
  },

  // ── progress ──
  skel_prog_first_alone: {
    nodes: [N('n3', '安静到了需要有人先说话的地步', '占位对白：开口又停下，等你接', [
      O('先开口', '破冰', { bond: 2, trust: 1 }),
      O('让沉默再待一会', '等', { trust: 1 }),
    ])],
    fallback: { n3: '「……这里挺安静的。」她说完，自己先笑了一下。' },
  },
  skel_prog_confess: {
    nodes: [N('n3', '你的回答落下之后', '占位对白：屏住呼吸，等一个准话', [
      O('答应，并把话说实', '答应', { bond: 3, trust: 1 }),
      O('不立刻答应，但把原因说清', '缓', { trust: 2 }),
    ])],
    fallback: { n3: '她没有催，只是把手收紧了一点。' },
  },
  skel_prog_together: {
    nodes: [N('n3', '关系定下来之后的第一个平常时刻', '占位对白：故意说得像什么都没变', [
      O('照常相处', '照常', { trust: 2, bond: 1 }),
      O('把该说的边界说清', '定界', { trust: 1 }),
    ])],
    fallback: { n3: '「那就……还跟平时一样？」她问，自己也不太确定。' },
  },
  skel_prog_anniversary: {
    nodes: [N('n3', '她把岔开的话又绕回来', '占位对白：装作随口，其实记了很久', [
      O('接住，并补上自己的那份', '接', { bond: 3 }),
      O('老实说忘了', '实说', { trust: 1, friction: 1 }),
    ])],
    fallback: { n3: '「今天也没什么特别的。」她说完，看了你一眼。' },
  },

  // ── progress: the 8-node arc (ST-02 upper bound) ──
  skel_prog_first_stay: {
    nodes: [
      N('n3', '灯关了，两个人都没有睡意', '占位对白：找话说，声音比白天轻', [
        O('先聊点无关的', '缓', { trust: 1 }),
        O('直接问她紧不紧张', '直问', { bond: 1, trust: 1 }),
      ]),
      N('n4', '她往你这边挪了一点', '占位对白：不解释，也不退回去', [
        O('不动，等她自己决定', '等', { trust: 2 }),
        O('伸手确认', '确认', { bond: 2 }),
      ]),
      N('n5', '界线被摆到明面上', '占位对白：把话说清楚，不留含糊', [
        O('停下来问清楚', '停', { trust: 3 }),
        O('顺着气氛继续', '继续', { bond: 2, lust: 1 }),
      ]),
      N('n6', '夜里安静下来', '占位对白：气息慢下来，谁都没先睡', [
        O('守着没睡', '守', { bond: 2 }),
        O('先睡着', '睡', { trust: 1 }),
      ]),
      N('n7', '天快亮时她先醒', '占位对白：没叫你，先看了一会', [
        O('装睡让她看', '装', { bond: 1 }),
        O('睁开眼对上', '对上', { bond: 2 }),
      ]),
      N('n8', '该起身了', '占位对白：把昨晚收进一句平常话里', [
        O('约下一次', '约', { bond: 2, trust: 1 }),
        O('把今晚当普通一夜', '淡', { trust: 1 }),
      ]),
    ],
    fallback: {
      n3: '「睡不着。」她在黑暗里说，声音很近。',
      n4: '被子响了一下，她的手碰到你的手，没有收回去。',
      n5: '「你想清楚。」她说得很轻，却没有退开。',
      n6: '呼吸声慢慢匀了，她还睁着眼。',
      n7: '天光进来时，她正侧着身看你。',
      n8: '「该起了。」她说，先坐了起来。',
    },
  },
};

let changed = 0;
for (const file of fs.readdirSync(root)) {
  if (!file.endsWith('.json')) continue;
  const p = path.join(root, file);
  const list = JSON.parse(fs.readFileSync(p, 'utf8'));
  for (const s of list) {
    const add = ADD[s.id];
    if (!add) continue;
    const have = new Set(s.nodes.map((n) => n.id));
    for (const n of add.nodes) {
      if (have.has(n.id)) continue;
      const node = { ...n, options: n.options.map((o, i) => ({ ...o, id: `o${i + 1}` })) };
      s.nodes.push(node);
      const fb = add.fallback[n.id];
      if (fb) s.fallbackText[n.id] = fb;
      changed++;
    }
  }
  fs.writeFileSync(p, JSON.stringify(list, null, 2) + '\n', 'utf8');
}
console.log(`[expand] ${changed} nodes added across ${Object.keys(ADD).length} skeletons`);

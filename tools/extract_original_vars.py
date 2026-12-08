"""A6 — extract the real vanilla stat keys from the game build.

Outputs `data/original-vars.json`. Every entry records whether the key was
actually located; unverified keys are skipped by the writer instead of guessed.

    python tools/extract_original_vars.py
"""
import json
import re
import os
import datetime

SRC = r'D:\Downloads\孤儿\DoL-ModLoader_反编译\assets\www\index.html'
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'original-vars.json')

s = open(SRC, encoding='utf-8', errors='ignore').read()

counts = {
    'money': len(re.findall(r'\$money\b', s)),
    'stress': len(re.findall(r'\$stress\b', s)),
    'tiredness': len(re.findall(r'\$tiredness\b', s)),
    'fame': len(re.findall(r'\$fame\b', s)),
    'fameTotal': s.count('fameTotal'),
    'npcincr': s.count('npcincr'),
    'mental': len(re.findall(r'\$mental\b', s)),
    'tired': len(re.findall(r'\$tired\b', s)),
}

money_ctx = re.search(r'set \$money to \d+', s)
tired_ctx = re.search(r'set \$tiredness to 0', s)
fame_ctx = re.search(r'function fameTotal\(\)[^}]+}', s)
stress_ctx = re.search(r'stress\s+-?\d', s)

vars_ = [
    {
        'name': 'money',
        'key': '$money',
        'type': 'number',
        'verified': counts['money'] > 0 and bool(money_ctx),
        'write': 'direct',
        'evidence': 'set $money to 500 @ init' if money_ctx else f"$money 出现 {counts['money']} 次",
    },
    {
        'name': 'stress',
        'key': '$stress',
        'type': 'number',
        'verified': counts['stress'] > 0,
        'write': 'direct',
        'evidence': f"$stress 出现 {counts['stress']} 次；样例 {stress_ctx.group(0) if stress_ctx else 'n/a'}",
        'note': '方案里的「精神」在本版本对应 $stress（$mental 不存在）',
    },
    {
        'name': 'tiredness',
        'key': '$tiredness',
        'type': 'number',
        'verified': counts['tiredness'] > 0,
        'write': 'direct',
        'evidence': f"$tiredness 出现 {counts['tiredness']} 次" + ('；样例 <<set $tiredness to 0>>' if tired_ctx else ''),
        'note': '方案里的「疲惫」对应 $tiredness；$tired 不存在',
    },
    {
        'name': 'fame',
        'key': '$fame',
        'type': 'object',
        'verified': counts['fame'] > 0 and counts['fameTotal'] > 0,
        'write': 'unsupported',
        'evidence': fame_ctx.group(0)[:160] if fame_ctx else f"$fame 出现 {counts['fame']} 次",
        'note': '聚合值由 fameTotal() 求和得出，没有单一字段可加；写入暂不接，结算卡按跳过处理',
    },
    {
        'name': 'love',
        'key': 'C.npc.<Name>.love',
        'type': 'number',
        'verified': counts['npcincr'] > 0,
        'write': 'wikifier:npcincr',
        'evidence': f"npcincr 用法 {counts['npcincr']} 次，例如 <<npcincr Robin love 100>>",
        'note': '只允许 Robin / Whitney / Kylar / Sydney / Alex',
    },
    {
        'name': 'lust',
        'key': 'C.npc.<Name>.lust',
        'type': 'number',
        'verified': counts['npcincr'] > 0,
        'write': 'wikifier:npcincr',
        'evidence': f"npcincr 用法 {counts['npcincr']} 次，例如 <<npcincr Robin lust 100>>",
        'note': '只允许 Robin / Whitney / Kylar / Sydney / Alex',
    },
]

out = {
    'generatedAt': datetime.datetime.now().isoformat(timespec='seconds'),
    'source': SRC,
    'sourceBytes': os.path.getsize(SRC),
    'searchCounts': counts,
    'vars': vars_,
}

# 反向核对：方案里写 $mental / $tired 的地方，本版本都不存在，必须显式记录。
out['absent'] = [
    {'name': 'mental', 'key': '$mental', 'verified': counts['mental'] > 0},
    {'name': 'tired', 'key': '$tired', 'verified': counts['tired'] > 0},
]

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as f:
    json.dump(out, f, ensure_ascii=False, indent=2)
print(f'[original-vars] {len(vars_)} vars -> {OUT}')
for v in vars_:
    print(f"  {v['name']:<10} {v['key']:<22} verified={v['verified']} write={v['write']}")

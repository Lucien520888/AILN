#!/usr/bin/env python3
"""Extract love/lust threshold conditions and per-NPC state variables from the
DoL build (`assets/www/index.html`), producing the guardrail table used by
`src/world/vanilla.ts`.

Usage:
    python tools/extract_thresholds.py [path/to/index.html] [out_dir]

Default input is the decompiled APK in this repository's parent folder.
Outputs `love-thresholds.json` and `npc-state-vars.json`.

The regex only reads condition expressions such as `C.npc.Robin.love gte 20`.
Values are *condition thresholds*, not event ids: they tell us where an unlock
could fire, which is exactly what the guardrail needs (stop one point below).
"""
import collections
import json
import os
import re
import sys

DEFAULT_FILE = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    'DoL-ModLoader_反编译', 'assets', 'www', 'index.html',
)

TARGETS = ['Robin', 'Whitney', 'Kylar', 'Sydney', 'Alex']

PREFIX = {
    'Robin': r'\$robin\w*',
    'Whitney': r'\$whitney\w*',
    'Kylar': r'\$kylar\w*',
    'Sydney': r'\$sydney\w*',
    'Alex': r'\$farm_\w*',
}


def main() -> int:
    src = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_FILE
    out_dir = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(__file__))

    if not os.path.exists(src):
        print(f'input not found: {src}', file=sys.stderr)
        return 2

    data = open(src, 'rb').read().decode('utf-8', errors='replace')
    print(f'[input] {src} ({len(data)} chars)')

    cond = re.compile(r'C\.npc\.(%s)\.(love|lust)\s*(gte|gt|lte|lt|is)\s*(\d+)' % '|'.join(TARGETS))
    raw = collections.Counter()
    for m in cond.finditer(data):
        raw[(m.group(1), m.group(2), m.group(3), int(m.group(4)))] += 1

    result = {}
    for npc in TARGETS:
        entry = {}
        for stat in ('love', 'lust'):
            rows = [
                {'op': op, 'value': val, 'count': c}
                for (n, s, op, val), c in raw.items()
                if n == npc and s == stat
            ]
            rows.sort(key=lambda r: r['value'])
            entry[stat] = rows
            entry[f'{stat}_distinct_values'] = sorted({r['value'] for r in rows})
        result[npc] = entry

    with open(os.path.join(out_dir, 'love-thresholds.json'), 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)

    state = {}
    for npc, pat in PREFIX.items():
        c = collections.Counter(re.findall(pat, data, re.I))
        state[npc] = [{'var': k, 'count': v} for k, v in c.most_common(40)]

    with open(os.path.join(out_dir, 'npc-state-vars.json'), 'w', encoding='utf-8') as f:
        json.dump(state, f, ensure_ascii=False, indent=2)

    for npc in TARGETS:
        love = result[npc]['love_distinct_values']
        lust = result[npc]['lust_distinct_values']
        print(f'{npc:8s} love={len(love):2d} {love}')
        print(f'{npc:8s} lust={len(lust):2d} {lust}')
    print(f'\nwritten: {os.path.join(out_dir, "love-thresholds.json")}')
    print(f'written: {os.path.join(out_dir, "npc-state-vars.json")}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

"""One-off catalogue rescale used for the 16/11/2026 pacing pass. Kept as the record of what was multiplied.

Multiplies ``cost`` and ``duration`` of every persistent district, technology, ship and defence by SCALE;
one-off projects (breakthroughs) of a tier get TIERS[tier] on top. Running it twice multiplies twice.
"""
import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2] / 'persistent_data'
SCALE = 35
TIERS = {3: 2, 4: 16, 5: 14}
FILES = ('districts/economy.yaml', 'technologies/levels.yaml', 'technologies/discoveries.yaml', 'ships/functions.yaml', 'defenses/defenses.yaml')


def number(text, factor):
    value = float(text) * factor
    return str(int(round(value))) if abs(value - round(value)) < 1e-9 else f'{value:g}'


def rescale(path):
    raw = path.read_bytes().decode()
    newline = '\r\n' if '\r\n' in raw else '\n'
    factors = {item['id']: SCALE * (TIERS.get(item.get('tier'), 1) if item.get('kind') == 'breakthrough' else 1) for item in yaml.safe_load(raw)}
    out, current, in_cost = [], None, False
    for line in raw.split(newline):
        if match := re.match(r'- id: (\S+)', line):
            current, in_cost = match.group(1), False
        elif re.match(r'  cost:\s*$', line):
            in_cost = True
        elif in_cost and (match := re.match(r'(    \w+: )([0-9.]+)\s*$', line)):
            line = match.group(1) + number(match.group(2), factors[current])
        else:
            in_cost = False
            if match := re.match(r'(  duration: )([0-9.]+)\s*$', line):
                line = match.group(1) + number(match.group(2), factors[current])
        out.append(line)
    path.write_bytes(newline.join(out).encode())
    return len(factors)


if __name__ == '__main__':
    if '--apply' not in sys.argv:
        sys.exit('Already applied on 16/11/2026. Pass --apply only on a catalogue that still has the old numbers.')
    for name in FILES:
        print(name, rescale(ROOT / name))

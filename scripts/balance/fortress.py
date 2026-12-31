"""What it takes to stop a Stargrave under other rules, resolved by the real battle code.

Usage: python scripts/balance/fortress.py [--check] [option ...]
Without options it compares ``OPTIONS``. An option is a name of ``OPTIONS`` or rules such as ``spill=1,shots=2,subsystem_hp=24000``: any key of
``STELLAR_RULES`` or of ``EXTRA``. Rules change in memory only; the game reads combat_rules.py. ``--check`` prints the numbers of match-with-a-war.md.
Budgets are alloy + components in Dominion (35,700 each). One wave an hour, 20 hours at most; nothing repairs the Stargrave unless the option says so.
"""
import sys
from collections import Counter
from contextlib import ExitStack, contextmanager
from copy import deepcopy
from itertools import combinations_with_replacement
from multiprocessing import Pool
from multiprocessing.pool import ThreadPool
from time import time
from unittest.mock import patch

from combat import add_defenses, add_ships
from stargrave import DOMINION, UNIT, stargrave
from warfare import BASTION, FLEETS, MISSION_LIMIT, build, charge, definition, lost, price
from starz.persistent import combat as battle_code
from starz.persistent import stargrave as stellar_code
from starz.persistent.combat import resolve_battle
from starz.persistent.combat_rules import STELLAR_RULES
from starz.persistent.stargrave import apply_result, combat_units

HOURS, HOUR = 20, 3600
# Rules that the game does not have. shots: shots a round, each with weapon_damage and weapon_energy. spill: what a shot does not need to destroy
# its target goes on to the next one; 1: ships and structures, 2: from ship to ship only. shield_hours, repair_hours: hours to bring an empty
# shield, or structure and subsystems, back to the maximum.
EXTRA = {'shots': 1, 'spill': 0, 'shield_hours': 0, 'repair_hours': 0}
OPTIONS = {
    'hoje': {},
    'segue entre naves': {'spill': 2},
    'segue entre naves, metade da energia': {'spill': 2, 'weapon_energy': 200, 'shield_energy': 100},
    'segue em naves e estruturas': {'spill': 1},
    '5 tiros de 500': {'shots': 5, 'weapon_damage': 500, 'weapon_energy': 80},
}
# Levels that the fleet of the match had. Naval doctrine 3 comes with fleet coordination and adds 15% to the weapons.
LEVEL5 = {'weapons': 5, 'armor': 5, 'shields': 5, 'naval_doctrine': 3, 'containment_warfare': 1}
MATCH = {'vanguard_hull': 46, 'aegis_hull': 15, 'leviathan_hull': 14}
HULLS = ('scout_hull', 'wayfarer_hull', 'vanguard_hull', 'sentinel_hull', 'aegis_hull', 'spearhead_hull', 'leviathan_hull', 'atlas_hull', 'dominion_hull')
COST = {hull: price(definition(hull)) for hull in HULLS}
AIMS = {'': (), 'armas': ('weapons', 'containment'), 'controle': ('control',)}


def cost(fleet):
    return sum(COST[hull] * n for hull, n in fleet.items()) / DOMINION


# The rules of an option -------------------------------------------------------------------------------------------------------------------------

PLANS, SETTLE, EFFECT = battle_code.plans, stellar_code.settle_energy, battle_code.effect
EFFECTS = {}


def effect(catalog, state, key):
    """``progression.effect`` with memory: the same levels always give the same bonus, and adding them up was most of the time of a battle."""
    known = (key, *state.universe['levels'].items())
    if known not in EFFECTS: EFFECTS[known] = EFFECT(catalog, state, key)
    return EFFECTS[known]


def plans(shooters, targets, ammo, *, extra, **options):
    """``combat.plans``, called again for each further shot and for the damage that a destroyed target leaves over."""
    stars = [u for u in shooters if u['kind'] == 'stellar']
    hits = PLANS([u for u in shooters if u['kind'] != 'stellar'], targets, ammo, **options)
    if not stars: return hits
    real, ahead = {t['id']: t for t in targets}, deepcopy(targets)
    pool = [t for t in ahead if t.get('pool', 0) > 0]
    profile = options.get('profile', (1, 1))
    planned = {t['id']: t for t in ahead}
    battle_code.apply_hits([(planned[h[0]['id']], *h[1:]) for h in hits], ahead, pool, profile=profile)
    for star in stars:
        full, energy = star['damage'], star['_weapon_energy']
        for _ in range(extra['shots']):
            star.update(damage=full, _weapon_energy=energy)
            within = ahead
            while star['damage'] > 0:
                shot = PLANS([star], within, ammo, **options)
                if not shot: break
                target, damage, *part = shot[0]
                left = 0
                if not part and target['kind'] in ((), ('ship', 'defense'), ('ship',))[extra['spill']]:
                    if extra['spill'] == 2: within = [t for t in ahead if t['kind'] == 'ship']
                    needed = ((sum(t['pool'] for t in pool) + target['shield']) / profile[0] + target['hp'] * target['armor'] / profile[1]) * (1 + 1e-9)
                    left, damage = max(0, damage - needed), min(damage, needed)
                hit = (damage, *part)
                hits.append((real[target['id']], *hit))
                battle_code.apply_hits([(target, *hit)], ahead, pool, profile=profile)
                star.update(damage=left, _weapon_energy=0)  # The rest of a shot costs no energy.
        star.update(damage=full, _weapon_energy=energy)
    return hits


def settle_energy(row, now, extra):
    """``stargrave.settle_energy``, and in the same place what comes back with time while containment and control work."""
    hours = (now - row.payload['energy_at']) / HOUR
    value = SETTLE(row, now)
    p, r = row.payload, STELLAR_RULES
    if row.state in ('operational', 'damaged') and p['hp'] > 0:
        if extra['shield_hours'] and p['subsystems']['shielding'] > 0:
            p['shield'] = min(r['shield_capacity'], p['shield'] + r['shield_capacity'] * hours / extra['shield_hours'])
        if extra['repair_hours']:
            share = hours / extra['repair_hours']
            p['hp'] = min(r['structural_hp'], p['hp'] + r['structural_hp'] * share)
            p['subsystems'] = {k: min(r['subsystem_hp'], v + r['subsystem_hp'] * share) for k, v in p['subsystems'].items()}
    return value


@contextmanager
def rules(option):
    extra = {**EXTRA, **{k: v for k, v in option.items() if k in EXTRA}}
    with ExitStack() as stack:
        stack.enter_context(patch.object(battle_code, 'effect', effect))
        stack.enter_context(patch.dict(STELLAR_RULES, {k: v for k, v in option.items() if k not in EXTRA}))
        if extra['shots'] > 1 or extra['spill']:
            stack.enter_context(patch.object(battle_code, 'plans', lambda *a, **k: plans(*a, extra=extra, **k)))
        if extra['shield_hours'] or extra['repair_hours']:
            stack.enter_context(patch.object(stellar_code, 'settle_energy', lambda row, now: settle_energy(row, now, extra)))
        yield


# Battles ----------------------------------------------------------------------------------------------------------------------------------------

def campaign(fleet, levels=None, aim='', missions=1, hours=HOURS, stop='sealed_wreck', wounds=None, short=False, anti=False):
    """The fleet attacks once an hour, in ``missions`` that arrive together (small hulls first), until the Stargrave is destroyed, or incapacitated
    if ``stop`` says so. A fleet of more than 100 ships always goes in several missions. Returns a dictionary; ``stopped`` and ``dead`` are waves.
    ``short``: an incapacitated Stargrave does not shoot, has no shield and repairs nothing, so the waves that are left are divided, not played."""
    a, _ = build('attacker', {}, 0, levels)
    for hull in HULLS: add_ships(a, hull, fleet.get(hull, 0))
    d, _ = build('defender', {}, 0)
    row = stargrave()
    row.payload.update(wounds or {})
    result = {'battles': 0, 'lost': 0, 'stopped': None, 'dead': None}
    for hour in range(1, hours + 1):
        ships, before = list(a.state.ships), (row.state, row.payload['hp'])
        parts = min(len(ships), max(missions, -(-len(ships) // MISSION_LIMIT)))
        now = 1000 + hour * HOUR
        for i in range(parts):
            group = ships[len(ships) * i // parts:len(ships) * (i + 1) // parts]
            part = next((p for p in AIMS[aim] if row.state != 'incapacitated' and row.payload['subsystems'][p] > 0), None)
            units = combat_units([row], d, now)
            shielded = row.state != 'incapacitated' and units[0]['shield'] > 0 and units[0]['energy'] >= STELLAR_RULES['containment_floor'] + STELLAR_RULES['shield_energy']
            report = resolve_battle(a, group, d, 'defender', stellar_defenders=units, planet_defenses=False, allow_loot=False,
                                    config={**({'target_stellar_id': UNIT, 'target_subsystem': part} if part else {}),
                                            **({'weapon_profile': 'anti_shield'} if anti and shielded else {})})
            apply_result([row], units, now)
            result['battles'] += 1
            result['lost'] += lost(report, 'attacker') / DOMINION
            result.setdefault('first_hull', row.payload['hp'])
            if row.state in ('incapacitated', 'sealed_wreck') and not result['stopped']: result.update(stopped=hour, stopped_lost=result['lost'])
            if row.state == 'sealed_wreck': result['dead'] = hour
            if row.state in ('sealed_wreck', stop): return result
        if short and before[0] == 'incapacitated':
            left = -(-row.payload['hp'] // (before[1] - row.payload['hp'])) if before[1] > row.payload['hp'] else HOURS
            if hour + left <= hours: result.update(dead=int(hour + left), battles=int(result['battles'] + left * parts))
            break
        if not a.state.ships: break
    return result


def done(result, goal):
    return result['stopped' if goal == 'incapacitated' else 'dead'] is not None


# The search --------------------------------------------------------------------------------------------------------------------------------------

PARTS = 3
SHARES = [Counter(c) for c in combinations_with_replacement(HULLS, PARTS)]  # 165 ways to divide a budget by thirds among the nine hulls.
TOP, SEEDS, STEPS = 48, 4, (16, 4, 1)


def split(shares, budget):
    return {hull: n for hull, q in shares.items() if (n := round(budget * DOMINION * q / PARTS / COST[hull]))}


def fits(fleet, case):
    return 0 < sum(fleet.values()) <= MISSION_LIMIT * case.get('missions', 1)


def tried(job):
    """A fleet against an option: the result when it reaches the goal, else None."""
    option, goal, fleet, case = job
    with rules(option):
        result = campaign(fleet, stop=goal, short=True, **case)
    return result if done(result, goal) else None


def climb(job):
    """From one fleet, adds, takes and exchanges ships while a cheaper fleet still reaches the goal. Returns (cost, fleet, fleets tried)."""
    option, goal, fleet, case = job
    best, count = dict(fleet), 0
    for step in STEPS:
        better = True
        while better:
            better = False
            moves = [{out: -step} for out in HULLS] + [{out: -step, into: n} for out in HULLS for into in HULLS if into != out
                     for n in {max(1, int(step * COST[out] / COST[into] * share)) for share in (.5, .95)}]
            for move in moves:
                new = {h: n for h in HULLS if (n := best.get(h, 0) + move.get(h, 0))}
                if min(new.values(), default=-1) < 0 or cost(new) >= cost(best) or not fits(new, case): continue
                count += 1
                if tried((option, goal, new, case)): best, better = new, True
    return cost(best), best, count


def cheapest(pool, option, goal, case):
    """The cheapest fleet found: the lowest budget at which any of the 165 divisions works, by halving, then ``climb`` from the first that worked."""
    low, high, seeds, count = 0, None, [], 0
    while high is None or high - low > max(.5, high / 16):
        budget = (low + high) / 2 if high else low * 2 or 6
        if budget > TOP: return None, count
        fleets = [f for shares in SHARES if fits(f := split(shares, budget), case)]
        count += len(fleets)
        won = [f for f, r in zip(fleets, pool.map(tried, [(option, goal, f, case) for f in fleets], chunksize=4)) if r]
        if won: high, seeds = budget, (sorted(won, key=cost) + seeds)[:SEEDS]
        else: low = budget
    ends = pool.map(climb, [(option, goal, f, case) for f in seeds], chunksize=1)
    return min(ends, key=lambda e: e[0])[1], count + sum(e[2] for e in ends)


def least(job):
    """The fewest ships of one hull that reach the goal: by halving, then down one by one past up to three that fail."""
    option, goal, hull, case = job
    works = lambda n: n > 0 and tried((option, goal, {hull: n}, case))
    low, high = 0, int(TOP * 1.5 * DOMINION / COST[hull])
    if not works(high): return None
    while high - low > 1:
        middle = (low + high) // 2
        low, high = (low, middle) if works(middle) else (middle, high)
    for n in range(high - 1, high - 4, -1):
        if works(n): high = n
    return {hull: high}


# The tables --------------------------------------------------------------------------------------------------------------------------------------

# The best orders found: the control first, which incapacitates at once and silences the weapons, and the anti-shield profile while the shield works.
AIMED = {'levels': {**LEVEL5, 'shield_disruption': 1}, 'aim': 'controle', 'anti': True}
FLOOR = {'wounds': {'energy': STELLAR_RULES['containment_floor'], 'energy_at': 1000 + HOUR}}
ALONE = (('só Dominion, sem tecnologia, sem mira', 'dominion_hull', {}, ('sealed_wreck',)), ('só Dominion, nível 5, sem mira', 'dominion_hull', {'levels': LEVEL5}, ('sealed_wreck',)),
         ('só Dominion, nível 5, com mira', 'dominion_hull', AIMED, GOALS := ('incapacitated', 'sealed_wreck')),
         ('enxame de Horizon, nível 5, com mira', 'scout_hull', AIMED, GOALS), ('enxame de Vanguard, nível 5, com mira', 'vanguard_hull', AIMED, GOALS))
MIXED = (('melhor mista, nível 5, com mira', AIMED, GOALS), ('melhor mista, 4 missões juntas', {**AIMED, 'missions': 4}, GOALS),
         ('melhor mista, energia já no piso', {**AIMED, **FLOOR}, ('incapacitated',)))


def told(option, goal, fleet, case):
    """The campaign of a fleet, played to the end: cost, loss, waves, ships."""
    if fleet is None: return f'mais de {TOP}'
    with rules(option): result = campaign(fleet, stop=goal, **case)
    if not done(result, goal): return f'{cost(fleet):.1f}: não (perde {result["lost"]:.1f} em {result["battles"]} batalhas)'
    ships = ' + '.join(f'{n} {definition(hull).name}' for hull, n in fleet.items())
    return f'{cost(fleet):.1f} (perde {result["lost"]:.1f}; {result["battles"]} batalhas em {result["stopped" if goal == "incapacitated" else "dead"]} h): {ships}'


# Fleets that are given: that of the match, and the one that balance.md 4.9 measured with the strength that the owner chose.
CHOSEN = {hull: round(10 * DOMINION * share / COST[hull]) for hull, share in FLEETS['mista'].items()}
PLAYED = {'levels': LEVEL5, 'aim': 'armas', 'hours': 40}
GIVEN = (('frota da partida, nível 5', MATCH, PLAYED), ('mista de 10 de 4.9, só contramedidas', CHOSEN, {**PLAYED, 'levels': {'containment_warfare': 1}}),
         ('mista de 10 de 4.9, nível 5', CHOSEN, PLAYED))

DEFENCES = {'point_defense': 4, 'heavy_em_cannon': 3, 'missile_interceptor': 2, 'planetary_shield': 3}
PLANETS = {'planeta da partida, dia 38': ({**MATCH, 'odyssey_hull': 1, 'wayfarer_hull': 1}, DEFENCES, {}, 0, LEVEL5),
           '10 Dominion de defesas, sem nível': ({}, {}, BASTION, 10, {}),
           '20 Dominion de frota mista, nível 5': ({hull: 2 * n for hull, n in CHOSEN.items()}, {}, BASTION, 0, LEVEL5),
           'forte: 40 de defesas + 20 de frota, nível 5': ({hull: round(20 * DOMINION * share / COST[hull]) for hull, share in FLEETS['mista'].items()}, {}, BASTION, 40, LEVEL5)}


def siege(option, name, battles=HOURS):
    """The Stargrave alone attacks a planet once an hour; the planetary shields are full again each time, nothing else is repaired."""
    ships, structures, shares, budget, levels = PLANETS[name]
    with rules(option):
        a, _ = build('attacker', {}, 0)
        d, _ = build('defender', shares, budget * DOMINION, levels)
        for hull, n in ships.items(): add_ships(d, hull, n)
        for kind, n in structures.items(): add_defenses(d, kind, n)
        value = sum(price(definition(k)) for k in [s['hull_id'] for s in d.state.ships] + [u['type'] for u in d.state.defenses['units']])
        row, gone = stargrave(), []
        for hour in range(1, battles + 1):
            charge(d)
            units = combat_units([row], a, 1000 + hour * HOUR)
            report = resolve_battle(a, [], d, 'defender', stellar_attackers=units, allow_loot=False)
            apply_result([row], units, 1000 + hour * HOUR)
            gone.append(lost(report, 'defender'))
            if hour == 1: first = row.payload['hp'], row.payload['shield']
            if report['outcome'] != 'draw': break
    end = {'attacker': 'planeta cai', 'defender': 'Stargrave destruída'}.get(report['outcome'], 'sem fim')
    return (f'1ª batalha: tira {gone[0]:,.0f} ({gone[0] / value:.0%}), casco {first[0]:,.0f}, escudo {first[1]:,.0f}; '
            f'{end} em {len(gone)}: tira {sum(gone) / DOMINION:.1f} de {value / DOMINION:.1f}, casco {row.payload["hp"] / {**STELLAR_RULES, **option}["structural_hp"]:.0%}')


def check():
    """The numbers of match-with-a-war.md with the rules of the game."""
    aimed = {'containment_warfare': 1}
    print('A frota da partida com as regras do jogo: batalhas, batalha em que incapacita, valor perdido')
    for label, levels, aim, wounds in (('Stargrave da partida: casco 152.233, sem escudo', LEVEL5, 'armas', {'hp': 152_233, 'shield': 0}), ('inteira, com as tecnologias, com mira', LEVEL5, 'armas', {}),
                                       ('inteira, com as tecnologias, sem mira', LEVEL5, '', {}), ('inteira, sem tecnologia, com mira', aimed, 'armas', {}), ('inteira, sem tecnologia, sem mira', {}, '', {})):
        r = campaign(MATCH, levels, aim, wounds=wounds)
        print(f'{label:50}{"destruída em" if r["dead"] else "não destrói em"} {r["battles"]}, incapaz na {r["stopped"] or "—"}, perde {r["lost"] * DOMINION:,.0f}')


def compare(pool, options):
    singles = [(name, label, hull, case, goal) for name in options for label, hull, case, goals in ALONE for goal in goals]
    waiting = pool.map_async(least, [(options[name], goal, hull, case) for name, _, hull, case, goal in singles], chunksize=1)
    wanted = [(name, label, case, goal) for name in options for label, case, goals in MIXED for goal in goals]
    with ThreadPool(6) as threads:  # Each search waits for its slowest fleet; several at once keep the processes busy.
        found = threads.map(lambda w: cheapest(pool, options[w[0]], w[3], w[2]), wanted, chunksize=1)
    best = {(name, label, goal): fleet for (name, label, _, goal), (fleet, _) in zip(wanted, found)}
    tries = sum(count for _, count in found)
    best.update({(name, label, goal): fleet for (name, label, _, _, goal), fleet in zip(singles, waiting.get())})
    words = {'incapacitated': 'incapacita', 'sealed_wreck': 'destrói'}
    for name, option in options.items():
        print(f'\n## {name}: {option or "as regras do jogo"}')
        for label, case, goals in [(label, case, goals) for label, _, case, goals in ALONE] + list(MIXED):
            for goal in goals: print(f'{label:40}{words[goal]:11}{told(option, goal, best[name, label, goal], case)}')
        for label, fleet, case in GIVEN:
            for goal in GOALS: print(f'{label:40}{words[goal]:11}{told(option, goal, fleet, case)}')
        for planet in PLANETS: print(f'{"ataca " + planet:51}{siege(option, planet)}')
    print(f'\n{tries:,} frotas mistas tentadas')


def parse(text):
    if text in OPTIONS: return text, OPTIONS[text]
    option = {key: float(value) if '.' in value else int(value) for key, value in (pair.split('=') for pair in text.split(','))}
    unknown = option.keys() - STELLAR_RULES.keys() - EXTRA.keys()
    if unknown: sys.exit(f'Regra desconhecida: {", ".join(sorted(unknown))}')
    return text, option


if __name__ == '__main__':
    began, words = time(), [a for a in sys.argv[1:] if a != '--check']
    with rules({}): check()
    if '--check' not in sys.argv:
        with Pool(8) as workers: compare(workers, dict(map(parse, words)) or OPTIONS)
    print(f'{time() - began:.0f} s')

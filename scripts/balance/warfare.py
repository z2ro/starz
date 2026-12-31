"""Combat probe: technologies, doctrines, escorts, mixed fleets, strategic missiles and looting, resolved by the real battle code.

Usage: python scripts/balance/warfare.py [section ...]   (sections: tech doctrine escort mixed missile loot changes proposals; none = all)
The defender always spends ``BUDGET`` (refined alloy + components, 10 Dominion; the ammunition of the batteries is not counted); the attacker 1x, 1.5x and 2x of it.
Cells: ``V`` when the attacker destroys everything in six rounds, ``D`` when it is destroyed, then the share of its value
that the defender lost / that the attacker lost. ``*``: more than the 100 ships that one mission may carry.
"""
import sys
from contextlib import ExitStack
from math import ceil
from multiprocessing import Pool
from unittest.mock import patch

from combat import COMBAT_HULLS, ROOT, STRUCTURES, add_defenses, add_ships, side
from starz.data import Catalog
from starz.persistent import combat as battle_code
from starz.persistent.combat import resolve_battle, resolve_missiles
from starz.persistent.combat_rules import EXPERIMENTS
from starz.progression import effect
from starz.travel import preview_travel

CATALOG = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')
BUDGET = 357_000
RATIOS = (1, 1.5, 2)
MISSION_LIMIT = 100
FLEETS = {
    'mista': {'dominion_hull': .3, 'leviathan_hull': .2, 'atlas_hull': .1, 'aegis_hull': .2, 'vanguard_hull': .2},
    'capitais': {'dominion_hull': .5, 'leviathan_hull': .3, 'spearhead_hull': .2},
    'até tier III': {'aegis_hull': .4, 'sentinel_hull': .3, 'vanguard_hull': .3},
}
BASTION = {'heavy_em_cannon': .4, 'orbital_platform': .2, 'orbital_missile_battery': .2, 'point_defense': .1, 'planetary_shield': .1}
GROUND = {**{key: {key: 1} for key in STRUCTURES}, 'defesa mista': BASTION}
SHIELDED = {'planetary_shield': .6, 'heavy_em_cannon': .4}
UNLOCKS = {'fire_control_doctrine': 1, 'shield_disruption': 1}


def definition(key):
    return CATALOG.get('ships' if key in CATALOG.items['ships'] else 'defenses', key)


def price(item):
    """Alloy + components, the unit of every budget here; the volatiles of a missile stay out."""
    return item.cost['refined_alloy'] + item.cost['components']


def build(name, shares, budget, levels=None):
    """An empire with ``budget`` divided by ``shares`` among ships and structures. Returns (engine, value)."""
    engine = side(CATALOG, name)
    engine.state.universe['levels'] = dict(levels or {})
    value = 0
    for key, share in shares.items():
        count = round(budget * share / price(definition(key)))
        if key in CATALOG.items['ships']:
            add_ships(engine, key, count)
        else:
            add_defenses(engine, key, count)
        value += count * price(definition(key))
    charge(engine)
    return engine, value


def charge(engine):
    """Planetary shields at full charge, as they are after ten quiet minutes."""
    for unit in engine.state.defenses['units']:
        unit['charge'] = definition(unit['type']).shield * (1 + effect(CATALOG, engine.state, 'shields'))


def lost(report, who):
    return sum(report['economic_losses'][who].values())


def fight(attack, defend, ratio=1, attack_levels=None, defend_levels=None, config=None):
    a, value_a = build('attacker', attack, BUDGET * ratio, attack_levels)
    d, value_d = build('defender', defend, BUDGET, defend_levels)
    crowded = len(a.state.ships) > MISSION_LIMIT
    report = resolve_battle(a, list(a.state.ships), d, 'defender', config=config, allow_loot=False)
    mark = {'attacker': 'V', 'defender': 'D', 'draw': ' '}[report['outcome']]
    return f'{mark}{lost(report, "defender") / value_d:4.0%}/{lost(report, "attacker") / value_a:4.0%}{"*" if crowded else " "}'


def _call(job):
    function, args = job
    return function(*args)


def grid(pool, title, columns, rows, width=13):
    """``rows``: (label, [jobs])."""
    results = iter(pool.map(_call, [job for _, jobs in rows for job in jobs], chunksize=1))
    print(f'\n## {title}\n{"":34}' + ''.join(f'{c[:width - 1]:>{width}}' for c in columns))
    for label, jobs in rows:
        print(f'{label:34}' + ''.join(f'{next(results):>{width}}' for _ in jobs))


def scale(names):
    return [f'{name} {ratio:g}x' for name in names for ratio in RATIOS]


def military(n, keys=('weapons', 'armor', 'shields')):
    return {key: n for key in keys if n}


def research_price(n, keys=('weapons', 'armor', 'shields')):
    return sum(ceil(v * CATALOG.get('technologies', key).level_cost_growth ** level)
               for key in keys for level in range(n) for v in CATALOG.get('technologies', key).cost.values())


def tech(pool):
    mixed = FLEETS['mista']
    rows = [(f'nível {n} (ciência {research_price(n):,})', [(fight, (mixed, mixed, r, military(n), military(m))) for m in (0, n) for r in RATIOS])
            for n in (0, 2, 5, 10)]
    grid(pool, 'Tecnologias: armas, blindagem e escudos do atacante no nível da linha; frota mista dos dois lados', scale(('sem', 'igual')), rows)
    rows = [(f'só {key} 5 ({research_price(5, (key,)):,})', [(fight, (mixed, mixed, r, *levels)) for levels in ((military(5, (key,)), {}), ({}, military(5, (key,)))) for r in RATIOS])
            for key in ('weapons', 'armor', 'shields')]
    grid(pool, 'Uma tecnologia no nível 5, de um lado só', scale(('atacante', 'defensor')), rows)


def doctrine(pool):
    targets = {'vanguard': {'vanguard_hull': 1}, 'aegis': {'aegis_hull': 1}, 'leviathan': {'leviathan_hull': 1}, 'mista': FLEETS['mista'], 'def.mista': BASTION, 'escudos': SHIELDED}
    for name in ('mista', 'até tier III'):
        rows = [(f'{d} / {p}', [(fight, (FLEETS[name], target, r, UNLOCKS, {}, {'doctrine': d, 'weapon_profile': p})) for target in targets.values() for r in RATIOS])
                for d in ('balanced', 'interception', 'rupture') for p in ('standard', 'anti_shield')]
        grid(pool, f'Doutrina / perfil do atacante com a frota "{name}"', scale(targets), rows, 16)


def escort(pool):
    on, off = {'fleet_coordination': 1}, {}
    cases = {
        '100% dominion': {'dominion_hull': 1}, '70% dominion + 30% aegis': {'dominion_hull': .7, 'aegis_hull': .3},
        '100% atlas': {'atlas_hull': 1}, '70% atlas + 30% sentinel': {'atlas_hull': .7, 'sentinel_hull': .3},
        '70% atlas + 30% aegis': {'atlas_hull': .7, 'aegis_hull': .3}, 'mista': FLEETS['mista'],
    }
    for name, enemy in (('Leviathan', {'leviathan_hull': 1}), ('Vanguard', {'vanguard_hull': 1})):
        rows = [(f'{fleet_name}, {label}', [(fight, (fleet, enemy, r, levels, {})) for r in RATIOS] + [(fight, (enemy, fleet, r, {}, levels)) for r in RATIOS])
                for fleet_name, fleet in cases.items() for label, levels in (('sem', off), ('com', on))]
        grid(pool, f'Escoltas (Coordenação de frota), contra {name}: a frota da linha ataca, depois defende', scale(('ataca', 'defende')), rows)


def mixed(pool):
    single = {key.replace('_hull', ''): {key: 1} for key in COMBAT_HULLS}
    for title, targets in (('frotas de um casco', single), ('defesas', GROUND)):
        rows = [(f'{name} {r:g}x', [(fight, (fleet, target, r)) for target in targets.values()]) for name, fleet in FLEETS.items() for r in RATIOS]
        if targets is single:
            rows += [(f'(defende) {name} {r:g}x', [(fight, (target, fleet, r)) for target in targets.values()]) for name, fleet in FLEETS.items() for r in RATIOS]
        grid(pool, f'Frotas mistas contra {title}', targets, rows)


def salvo(share, volleys, target=None, rounds=6):
    """Volleys of 50 missiles against ``BUDGET`` of defences, ``share`` of it in interceptors with ``rounds`` of ammunition each."""
    system, round_ = definition('missile_interceptor'), definition('interceptor_missile')
    kit = price(system) + rounds * price(round_)
    count = round(BUDGET * share / kit)
    engine, value = build('defender', BASTION, BUDGET * (1 - share))
    add_defenses(engine, 'missile_interceptor', count)
    engine.state.defenses['ammunition']['interceptor_missile'] = count * rounds
    value += count * kit
    attacker = side(CATALOG, 'attacker')
    before = sum(price(definition(u['type'])) for u in engine.state.defenses['units'])
    stopped = 0
    for _ in range(volleys):
        stopped += resolve_missiles(attacker, engine, 50, target)['intercepted']
    after = sum(price(definition(u['type'])) for u in engine.state.defenses['units'])
    spent = volleys * 50 * price(definition('strategic_missile'))
    return f'{(before - after) / before:.0%} x{(before - after + stopped * price(round_)) / spent:.1f} {stopped}i'


# Installation levels of the planet that simulate.py plays, about day 30, with the laboratories of tier V.
DEVELOPED = {'civil_district': 8, 'solar_field': 12, 'ore_extractor': 9, 'volatile_well': 6, 'fuel_refinery': 2, 'processor': 14, 'manufacturing': 7,
             'research_lab': 8, 'civil_lab': 7, 'military_lab': 7, 'fundamental_lab': 7, 'orbital_shipyard': 3, 'storage_depot': 4}


def worth(districts):
    """What building these levels costs."""
    return sum(ceil(v * 1.6 ** n) for key, count in districts.items() for n in range(count) for v in CATALOG.get('districts', key).cost.values())


def raze(volleys):
    """Volleys against a developed planet with no defences left."""
    engine = side(CATALOG, 'defender')
    engine.state.districts = dict(DEVELOPED)
    for _ in range(volleys):
        resolve_missiles(side(CATALOG, 'attacker'), engine, 50)
    left = engine.state.districts
    return f'{sum(DEVELOPED.values()) - sum(left.values())} níveis', f'{worth(DEVELOPED) - worth(left):,}', f'{volleys * 50 * price(definition("strategic_missile")):,.0f}'


def missile(pool):
    volleys = (1, 2, 5, 10, 20)
    rows = [(f'{share:.0%} em interceptação, {rounds} tiros', [(salvo, (share, n, None, rounds)) for n in volleys]) for rounds in (6, 18) for share in (0, .1, .25, .5) if share or rounds == 6]
    grid(pool, 'Mísseis estratégicos (salvas de 50) contra defesa mista: valor destruído, vezes o custo dos mísseis, interceptados', [f'{n} salvas' for n in volleys], rows, 17)
    print(f'\n## Mísseis contra {sum(DEVELOPED.values())} níveis de instalações sem defesa: níveis perdidos, valor perdido, custo dos mísseis')
    for n in (1, 2, 4):
        print(f'{n:2} salvas ' + ''.join(f'{v:>16}' for v in raze(n)))


STOCKS = {'raw_ore': 140_000, 'volatiles': 140_000, 'refined_alloy': 87_500, 'components': 87_500, 'ion_fuel': 70_000, 'fusion_fuel': 70_000}


def raid(freighters, guard, cargo_level, distance=5):
    """Two budgets of a mixed fleet plus freighters against ``guard`` budgets of mixed defences, on a planet at the storage ceilings."""
    a, _ = build('attacker', FLEETS['mista'], BUDGET * 2 * max(guard, .1), {'logistics': cargo_level})
    room = MISSION_LIMIT - len(a.state.ships)
    add_ships(a, 'wayfarer_hull', min(freighters, room))
    d, _ = build('defender', BASTION if guard else {}, BUDGET * guard)
    d.state.stocks = dict(STOCKS)
    ships = list(a.state.ships)
    fuel = 2 * sum(preview_travel(CATALOG, (0, 0), (distance, 0), {**s, 'fuel_id': 'fusion_fuel', 'propulsion_id': 'nuclear_drive'}, 'nuclear_drive', 'NORMAL')['fuel_cost'] for s in ships)
    report = resolve_battle(a, ships, d, 'defender')
    loot = report['loot']
    metal = sum(loot.get(r, 0) for r in ('refined_alloy', 'components'))
    return [str(len(ships)), {'attacker': 'vence', 'defender': 'perde', 'draw': 'empata'}[report['outcome']], f'{metal:,.0f}', f'{sum(loot.values()) - metal:,.0f}',
            f'{lost(report, "attacker"):,.0f}', f'{lost(report, "defender"):,.0f}', f'{fuel:,}']


def loot(pool):
    head = ('naves', 'resultado', 'liga+comp.', 'outros', 'perda atac.', 'perda def.', 'fusão')
    print('\n## Saque a 5 sistemas, com 2x o orçamento da defesa (0,1x contra planeta vazio) e estoques no teto sem armazém\n' + f'{"":46}' + ''.join(f'{c:>13}' for c in head))
    cases = [(f, g, c) for g in (0, .1, .25, 1) for f, c in ((0, 0), (20, 0), (80, 0), (80, 5))]
    for (freighters, guard, level), row in zip(cases, pool.starmap(raid, cases)):
        print(f'{f"defesa {guard:g}x; {freighters} Wayfarer; Logística {level}":46}' + ''.join(f'{v:>13}' for v in row))


def edit(kind, key, **fields):
    return patch.dict(CATALOG.items[kind], {key: CATALOG.get(kind, key).model_copy(update=fields)})


MISTA, LEVES, BLINDADA = FLEETS['mista'], {'vanguard_hull': 1}, SHIELDED
ANTI = {'weapon_profile': 'anti_shield'}
SHIELDS_BEFORE = {'shields': .07}
# What changed on 31/12/2026: the rule, the number before it (put back in memory only) and the cases that show the effect.
CHANGES = (
    ('instalação cai com 2.000 de míssil (antes 200)', lambda: [patch.object(battle_code, 'MISSILE_LEVEL_DAMAGE', 200)], (('1 salva', raze, (1,)), ('4 salvas', raze, (4,)))),
    ('míssil estratégico a 1.400 (antes 280)',
     lambda: [edit('defenses', 'strategic_missile', cost={'refined_alloy': 210, 'components': 70, 'volatiles': 175})],
     (('2 salvas, sem interceptação', salvo, (0, 2)), ('5 salvas, sem interceptação', salvo, (0, 5)), ('5 salvas, 10% em interceptação', salvo, (.1, 5)))),
    ('interceptador derruba 6 por salva (antes 2)', lambda: [edit('defenses', 'missile_interceptor', intercept_capacity=2)],
     (('1 salva, 10% em interceptação', salvo, (.1, 1)), ('2 salvas, 25% em interceptação', salvo, (.25, 2)), ('5 salvas, 25% em interceptação', salvo, (.25, 5)))),
    ('carga da Wayfarer 6.300 (antes 180)', lambda: [edit('ships', 'wayfarer_hull', cargo_capacity=180)],
     tuple((f'20 Wayfarer, defesa {g:g}x', raid, (20, g, 0)) for g in (0, .1, .25))),
    ('tecnologia Escudos a 25% por nível (antes 7%)', lambda: [edit('technologies', 'shields', effects=SHIELDS_BEFORE)],
     (('só shields 5, ataca 1x', fight, (MISTA, MISTA, 1, military(5, ('shields',)))), ('só shields 5, defende 1x', fight, (MISTA, MISTA, 1, {}, military(5, ('shields',)))),
      ('shields 5 contra weapons 5, 1x', fight, (MISTA, MISTA, 1, military(5, ('shields',)), military(5, ('weapons',)))))),
)
# Proposal, the numbers tried (in memory only) and the cases that show the effect.
PROPOSALS = (
    ('Interceptação: +25% de dano em leves (hoje 0)',
     lambda: [edit('ships', h, weapon_modifiers={**CATALOG.get('ships', h).weapon_modifiers, 'light': CATALOG.get('ships', h).weapon_modifiers.get('light', 1) * 1.25}) for h in MISTA],
     tuple((f'mista contra {n}, 1x', fight, (MISTA, t, 1, UNLOCKS, {}, {'doctrine': 'interception'})) for n, t in (('mista', MISTA), ('Vanguard', LEVES)))),
    ('antiescudo 1,6 contra escudo (hoje 1,25)', lambda: [patch.dict(EXPERIMENTS['intermediate'], shield=1.6)],
     tuple((f'mista contra {n}, {r:g}x', fight, (MISTA, t, r, UNLOCKS, {}, ANTI)) for n, t, r in (('mista', MISTA, 1), ('escudos', BLINDADA, 1), ('escudos', BLINDADA, 1.5)))),
)


def tried(table, index, case, edited):
    _, change, cases = table[index]
    _, function, args = cases[case]
    with ExitStack() as stack:
        for entry in change() if edited else (): stack.enter_context(entry)
        result = function(*args)
    if function is raid: return f'saque {result[2]} + {result[3]}, perda {result[4]}'
    return result if isinstance(result, str) else ', '.join(result)


def compare(pool, title, table, heads, order):
    """``order``: which of the two columns has the numbers of ``table`` in place of the catalogue."""
    print(f'\n## {title}\n{"":84}' + ''.join(f'{head:>38}' for head in heads))
    cases = [(i, j, edited) for i, entry in enumerate(table) for j in range(len(entry[2])) for edited in order]
    results = iter(pool.starmap(_tried_in, [(table is CHANGES, *case) for case in cases], chunksize=1))
    for name, _, rows in table:
        for label, *_ in rows:
            print(f'{name:50}{label:34}{next(results):>38}{next(results):>38}')


def _tried_in(changes, *case):
    return tried(CHANGES if changes else PROPOSALS, *case)  # The tables hold functions that a pool cannot send.


def changes(pool):
    compare(pool, 'Mudanças de 31/12/2026: o número de antes, só na memória deste script, e o do jogo', CHANGES, ('antes', 'agora'), (True, False))


def proposals(pool):
    compare(pool, 'Propostas, medidas só na memória deste script', PROPOSALS, ('hoje', 'com a proposta'), (False, True))


SECTIONS = {'tech': tech, 'doctrine': doctrine, 'escort': escort, 'mixed': mixed, 'missile': missile, 'loot': loot, 'changes': changes, 'proposals': proposals}

if __name__ == '__main__':
    with Pool(8) as workers:
        for section in sys.argv[1:] or SECTIONS:
            SECTIONS[section](workers)

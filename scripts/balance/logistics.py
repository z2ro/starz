"""Recruitment and travel probe: what they take from the planet that simulate.py plays, before and after the pass.

Usage: python scripts/balance/logistics.py [people factor] [fuel factor]
``before`` are the prices of 16/11/2026; ``after`` is the catalogue, or ``before`` with other factors when they are given:
recruitment costs times the first, the output of the refinery and the first fuel stock divided by the second.
"""
import sys
from multiprocessing import Pool

import simulate
from simulate import DOMAINS, ROOT, STARGRAVE, Player, new_engine, remembered_effects
from starz import economy
from starz.data import Catalog
from starz.progression import building_quote, level
from starz.travel import preview_travel

RECRUIT = {'volatiles': 2, 'components': .2}
REFINERY = {'ion_fuel': 10, 'fusion_fuel': 4}
FIRST_FUEL = {'ion_fuel': 4000, 'fusion_fuel': 1000}
# Name, day, fleet, propulsion, distance in systems.
STAGES = (
    ('início', 2, {'scout_hull': 2}, 'chemical_drive', 2),
    ('meio', 10, {'vanguard_hull': 10, 'sentinel_hull': 5}, 'nuclear_drive', 3),
    ('fim', 30, {'dominion_hull': 3, 'leviathan_hull': 4, 'atlas_hull': 2, 'aegis_hull': 8, 'vanguard_hull': 25}, 'nuclear_drive', 5),
)
FUEL = {'chemical_drive': 'ion_fuel', 'nuclear_drive': 'fusion_fuel'}
MILESTONES = {**{f'Tier {t}': [f'{d}_tier_{t}' for d in DOMAINS] for t in range(2, 6)}, 'Ciência da Stargrave': list(STARGRAVE)}


def growth(n):
    return n * 1.08 ** max(0, n - 1)


def trip(catalog, fleet, drive, distance):
    """Fuel that a mission from an own planet loads: there and back."""
    ship = lambda hull: {'hull_id': hull, 'mass': catalog.get('ships', hull).mass, 'propulsion_id': drive, 'fuel_id': FUEL[drive]}
    return 2 * sum(n * preview_travel(catalog, (0, 0), (distance, 0), ship(hull), drive, 'NORMAL')['fuel_cost'] for hull, n in fleet.items())


def flows(engine):
    """Gross production and use by industry, per hour, at full coverage."""
    made, used = {}, {}
    for key, district in engine.economic_catalog().items['districts'].items():
        n = engine.state.districts.get(key, 0)
        for r, v in district.production.items(): made[r] = made.get(r, 0) + v * n * 60
        for r, v in district.processing.items(): used[r] = used.get(r, 0) + v * n * 60
    return made, used


@remembered_effects()
def play(variant):
    """``variant``: None for the catalogue, else (people factor, fuel factor) on the prices before the pass."""
    catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')
    refinery = catalog.get('districts', 'fuel_refinery')
    engine = new_engine(catalog)
    if variant:
        people, fuel = variant
        economy.RECRUIT_COST = {r: n * people for r, n in RECRUIT.items()}
        refinery.production = {r: n / fuel for r, n in REFINERY.items()}
        engine.state.stocks.update({r: n / fuel for r, n in FIRST_FUEL.items()})
    player = Player(engine, [f'{d}_tier_{t}' for t in range(2, 6) for d in DOMAINS] + list(STARGRAVE))
    marks, rows, now = {}, [], 0
    stages = {day * 86400: (name, fleet, drive, distance) for name, day, fleet, drive, distance in STAGES}
    while now < 45 * 86400 and (len(marks) < len(MILESTONES) or stages):
        now += 300
        player.step(now, 300)
        for name, keys in MILESTONES.items():
            if name not in marks and all(level(player.s, k) >= 1 for k in keys): marks[name] = now / 86400
        if now in stages:
            rows.append(snapshot(player, now, *stages.pop(now), refinery.production))
    return marks, rows


def snapshot(player, now, name, fleet, drive, distance, refinery):
    catalog, state, fuel = player.c, player.s, FUEL[drive]
    made, used = flows(player.e)
    limits = player.e.storage_limits()
    need = trip(catalog, fleet, drive, distance)
    crew = sum(n * catalog.get('ships', hull).crew for hull, n in fleet.items())
    daily = next(n for n in range(1, 51) if growth(n) * refinery[fuel] * 60 * 24 >= need)
    upgrade = sum(sum(building_quote(catalog, SimpleState(n), 'fuel_refinery')['cost'].values()) for n in range(1, daily))
    metal = made['refined_alloy'] + made['components']
    people = economy.recruit_cost(1, 0)
    return {
        'estágio': f'{name} (dia {now // 86400})',
        'voláteis: produção/h': f'{made["volatiles"]:,.0f}',
        'voláteis sem uso, na produção': f'{1 - used["volatiles"] / made["volatiles"]:.0%}',
        'voláteis no estoque / teto': f'{state.stocks["volatiles"] / limits["volatiles"]:.0%}',
        'fusão no estoque / teto': f'{state.stocks["fusion_fuel"] / limits["fusion_fuel"]:.0%}',
        'habitantes acolhidos até aqui': f'{player.recruited}',
        'pago por eles, em h de voláteis': f'{player.recruit_spent.get("volatiles", 0) / made["volatiles"]:.1f}',
        'tripulação da frota': f'{crew}',
        'acolher a tripulação, h de voláteis': f'{crew * people["volatiles"] / made["volatiles"]:.1f}',
        'acolher a tripulação, h de componentes': f'{crew * people["components"] / made["components"]:.1f}',
        'uma viagem (ida e volta)': f'{need:,} {fuel.split("_")[0]}',
        'viagem, h da refinaria nível 1': f'{need / refinery[fuel] / 60:,.1f}',
        'refinaria para uma viagem por dia': f'nível {daily}',
        'essa refinaria, h de liga + comp.': f'{upgrade / metal:.1f}',
        'voláteis sem uso, com essa refinaria': f'{1 - (used["volatiles"] + 180 * (growth(daily) - growth(state.districts.get("fuel_refinery", 0)))) / made["volatiles"]:.0%}',
    }


class SimpleState:
    """Just enough state to quote the next level of an installation."""
    def __init__(self, n):
        self.districts, self.construction, self.universe = {'fuel_refinery': n}, [], {}


def main():
    factors = [float(v) for v in sys.argv[1:3]]
    names = ('antes', 'depois')
    with Pool(2) as pool:
        results = pool.map(play, [(1, 1), tuple(factors) if factors else None], chunksize=1)
    print(f'{"dias até":42}' + ''.join(f'{n:>14}' for n in names) + f'{"variação":>14}')
    for name in MILESTONES:
        before, after = (marks.get(name) for marks, _ in results)
        print(f'{name:42}' + ''.join(f'{v:14.2f}' if v else f'{"> 45":>14}' for v in (before, after)) + (f'{after / before - 1:14.1%}' if before and after else ''))
    before, after = (rows for _, rows in results)
    print(f'\n{"":42}' + ''.join(f'{n + " · " + r["estágio"]:>25}' for r in before for n in names))
    for key in list(before[0])[1:]:
        print(f'{key:42}' + ''.join(f'{r[key]:>25}' for pair in zip(before, after) for r in pair))
    catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')
    print('\nUma viagem de ida e volta, em combustível e em horas de uma refinaria nível 1 (antes / depois)')
    outputs = [REFINERY, {r: n / factors[1] for r, n in REFINERY.items()} if len(factors) > 1 else catalog.get('districts', 'fuel_refinery').production]
    distances = (1, 3, 5, 10)
    print(f'{"":24}' + ''.join(f'{d:>16} sistema(s)' for d in distances))
    for hull, drive in (('scout_hull', 'chemical_drive'), ('wayfarer_hull', 'chemical_drive'), ('vanguard_hull', 'nuclear_drive'), ('leviathan_hull', 'nuclear_drive'), ('dominion_hull', 'nuclear_drive')):
        cells = [trip(catalog, {hull: 1}, drive, d) for d in distances]
        print(f'{catalog.get("ships", hull).name:24}' + ''.join(f'{f"{n:,} · " + " / ".join(f"{n / o[FUEL[drive]] / 60:.1f}" for o in outputs) + " h":>27}' for n in cells))


if __name__ == '__main__':
    main()

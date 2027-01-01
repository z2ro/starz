"""Random newcomers: is there an order of building, demolishing and spending after which an empire stands still for ever?

Each one starts with nothing, plays by its own random habits for up to five weeks, and then somebody sensible takes over: who must, from
that state and only with orders that the rules accept, get the chain of materials to run and pay for one more level. Two of three build the
base first, and one of three has the research and the stocks of a later empire, so that ships and guns can take all its people.
Usage: python scripts/balance/newcomers.py [players] [first seed]
"""
import os
import random
import sys
from collections import Counter
from multiprocessing import Pool

import simulate
from simulate import ROOT, new_engine, remembered_effects
from starz.data import Catalog, DataValidationError
from starz.defenses import build_defense
from starz.economy import recruit_cost
from starz.progression import LANDED, building_quote, effect

CHAIN = ('solar_field', 'volatile_well', 'ore_extractor', 'processor', 'civil_district')
HOUR, DAY = 3600, 86400
catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')


def housing(engine):
    levels = engine.state.districts.items()
    return (100 + sum(catalog.get('districts', key).population_capacity * n for key, n in levels)) * (1 + effect(catalog, engine.state, 'population'))


def recruit(engine, people):
    """``POST /api/universe/recruit``."""
    if engine.state.population_total + people > housing(engine):
        raise DataValidationError('Capacidade habitacional insuficiente.')
    engine._pay(recruit_cost(people, effect(catalog, engine.state, 'recruitment')))
    engine.state.population_total += people


def tries(order):
    try:
        order()
        return True
    except DataValidationError:
        return False


def habits(chance):
    """What this player likes: for some only ships, for some only demolition."""
    return {act: chance.choice((0, .2, 1, 5)) for act in ('build', 'demolish', 'ship', 'research', 'recruit', 'defense')} | {'wait': .5}


def wild(engine, chance):
    """Plays at random for up to five weeks. Returns the day when it stops."""
    now, end, likes = engine.state.last_updated, chance.choice((2 * HOUR, DAY, 7 * DAY, 35 * DAY)), habits(chance)
    buildings = [key for key in catalog.items['districts'] if key != 'orbital_battery']
    hulls = [hull for hull in catalog.items['ships'].values() if 'chemical_drive' in hull.compatible_propulsion]
    guns = [item.id for item in catalog.items['defenses'].values()]
    acts, weights = list(likes), list(likes.values())
    if chance.random() < 1 / 3:
        engine.state.universe['levels'].update({tech.id: 1 if tech.kind == 'breakthrough' else 5 for tech in catalog.items['technologies'].values()})
        engine.state.research['completed'] = list(engine.state.universe['levels'])
        engine.state.research['completed_at'] = dict.fromkeys(engine.state.research['completed'], now)
        engine.state.stocks.update({key: chance.choice((1, 20, 200)) * n for key, n in engine.state.stocks.items()})
    if chance.random() < 2 / 3:
        for key in ('solar_field', *chance.sample(sorted(LANDED - {'solar_field'}), 7), 'solar_field', 'solar_field'):
            if tries(lambda: engine.build(key, now)):
                now = engine.state.construction[0]['complete_at']
                engine.advance(now)
        end += now
    for _ in range(90):
        act = chance.choices(acts, weights)[0]
        if act == 'build': tries(lambda: engine.build(chance.choice(buildings), now))
        elif act == 'demolish': tries(lambda: engine.demolish(chance.choice(buildings), now))
        elif act == 'ship': tries(lambda: engine.build_ship(chance.choice(hulls).id, now=now))
        elif act == 'research': tries(lambda: engine.research(chance.choice(list(catalog.items['technologies'])), now))
        elif act == 'recruit': tries(lambda: recruit(engine, chance.choice((1, 10, 50))))
        elif act == 'defense': tries(lambda: build_defense(engine, chance.choice(guns), chance.choice((1, 5, 20))))
        if act == 'wait' or chance.random() < .3:
            now = min(end, now + chance.choice((60, 600, HOUR, 6 * HOUR, DAY)))
            engine.advance(now)
        if now >= end: break
    return now


def sensible(engine, now):
    """True when the chain runs and one more level was paid for and finished."""
    state, end = engine.state, now + 90 * DAY
    need = lambda key: state.districts.get(key, 0) + sum(job['id'] == key for job in state.construction) < 1
    while now < end:
        engine.advance(now)
        missing = next((key for key in CHAIN if need(key)), None)
        caps = engine.capacities()
        if missing is None and not state.construction and caps['energy_coverage'] > 0 and caps['workforce_coverage'] > 0:
            # Any next level will do, the cheapest first.
            for key in sorted(CHAIN, key=lambda key: building_quote(catalog, state, key)['cost'].get('refined_alloy', 0)):
                if tries(lambda: engine.build(key, now)):
                    engine.advance(state.construction[0]['complete_at'])
                    return True
        if caps['construction_slots_available'] and not (missing and tries(lambda: engine.build(missing, now))):
            short = caps['available_population'] < 10 or caps['energy_generation'] - caps['energy_consumption'] < 4
            if short and not (tries(lambda: recruit(engine, 1)) or tries(lambda: engine.build('solar_field', now)) or tries(lambda: engine.build('civil_district', now))):
                # What is not in the chain goes first, then the levels above the first.
                spare = sorted((key for key, n in state.districts.items() if n > (key in CHAIN)), key=lambda key: (key in CHAIN, key == 'solar_field'))
                any(tries(lambda: engine.demolish(key, now)) for key in spare)
        now += HOUR
    return False


@remembered_effects()
def life(seed):
    chance, engine = random.Random(seed), new_engine(catalog)
    engine.state.stocks = dict(engine.state.stocks)
    stopped = wild(engine, chance)
    state, caps = engine.state, engine.capacities()
    before = {'seed': seed, 'day': round(stopped / DAY, 2), 'people': state.population_total, 'crew': caps['crew_committed'], 'levels': {k: n for k, n in state.districts.items() if n},
              'guns': len(state.defenses['units']), 'stocks': {key: round(n) for key, n in state.stocks.items()}}
    return sensible(engine, stopped), before


def prices():
    """The first level of each installation that is free, on the home planet and on a colony."""
    home, colony = new_engine(catalog), new_engine(catalog)
    colony.state.planet_id, colony.state.home_planet_id = 'colony', 'home'
    free = lambda engine: {key for key in catalog.items['districts'] if not building_quote(catalog, engine.state, key)['cost']}
    return free(home), free(colony)


def main():
    players, first = (int(value) for value in (*sys.argv[1:], *('3000', '0')[len(sys.argv) - 1:]))
    home, colony = prices()
    print(f'Primeiro nível sem custo no planeta natal: {", ".join(sorted(home))}; numa colônia: {", ".join(sorted(colony)) or "nenhum"}.')
    with Pool(min(4, os.cpu_count() or 1)) as pool:
        lives = pool.map(life, range(first, first + players), chunksize=20)
    stuck = [before for moved, before in lives if not moved]
    print(f'{players} jogadores ao acaso: {len(stuck)} parados para sempre.')
    print('Quantos pararam de jogar com:', dict(Counter(name for _, b in lives for name, yes in (
        ('sem campo solar', not b['levels'].get('solar_field')), ('sem processador', not b['levels'].get('processor')), ('sem liga para nada', b['stocks']['refined_alloy'] < 500), ('sem voláteis', b['stocks']['volatiles'] < 40),
        ('menos de 10 pessoas fora das naves', b['people'] - b['crew'] < 10), ('defesas', b['guns'] > 0), ('nada construído', not b['levels'])) if yes)))
    for before in stuck[:12]: print(before)
    return home == LANDED and not colony and not stuck


if __name__ == '__main__':
    sys.exit(0 if main() else 1)

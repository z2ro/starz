"""Rules of the server that the screens repeat (frontend/src/views/serverRules.ts).

Both sides are compared with tests/fixtures/screenRules.json: here the server, in tests/screen_rules.test.tsx the screen.
After a change of the rule, write the file again with ``python -m tests.test_screen_rules``.
"""
import json
import random
import unittest
from copy import deepcopy
from pathlib import Path

from starz import pace
from starz.api import catalog, state_snapshot
from starz.data import DataValidationError
from starz.economy import _paces
from starz.persistent.service import way_home
from starz.simulation import Engine
from tests.universe_state import dispatch, settle

FILE = Path(__file__).parent / 'fixtures/screenRules.json'
HOME = {'id': 'home', 'x': 0, 'y': 0, 'planet_index': 0}
LEVELS = ({}, {'orbital_engineering': 3, 'fuel_efficiency': 4, 'maintenance': 2})


def engine(levels):
    e = settle(Engine.new(catalog, 'SCREEN-RULES', 0, 0, 1000))
    e.state.planet_id, e.state.planets, e.state.population_total = 'home', [HOME], 500
    e.state.universe = {'levels': {'orbital_engineering': 1, **levels}}
    e.state.districts = {'orbital_shipyard': 1, 'solar_field': 30, 'civil_district': 10}
    e.state.stocks = {**dict.fromkeys(catalog.items['resources'], 10**6), **dict.fromkeys(catalog.items['fuels'], 10**6)}
    e.state.research['completed'] = list(catalog.items['technologies'])
    return e


def assembly():
    """Seconds that `build_ship` takes for three ships."""
    for speed in (1, 600, 1500):
        for levels in LEVELS:
            for hull in ('scout_hull', 'wayfarer_hull', 'vanguard_hull'):
                e, model = engine(levels), catalog.get('ships', hull)
                drive = catalog.get('propulsion', model.compatible_propulsion[0])
                pace.configure(speed)
                ship = e.build_ship(hull, drive.id, drive.compatible_fuels[0], now=1000)
                yield {'speed': speed, 'levels': e.state.universe['levels'], 'hull': hull, 'seconds': round(ship['ready_at'] - 1000, 6)}


def fuel():
    """Fuel of the way home of an arrived fleet."""
    hulls = catalog.items['ships'].values()
    fleets = [[(hull.id, drive, fuel)] for hull in hulls for drive in hull.compatible_propulsion for fuel in catalog.get('propulsion', drive).compatible_fuels]
    for levels in LEVELS:
        for ships in [*fleets, fleets[0] * 3]:
            for x, y in ((0, 0), (3, 1), (-7, 12)):
                e = engine(levels)
                e.state.ships = [{'id': str(i), 'hull_id': h, 'propulsion_id': d, 'fuel_id': f, 'mass': catalog.get('ships', h).mass} for i, (h, d, f) in enumerate(ships)]
                fleet = {'x': x, 'y': y, 'ship_ids': [s['id'] for s in e.state.ships], 'origin_planet_id': 'home'}
                yield {'levels': e.state.universe['levels'], 'ships': e.state.ships, 'x': x, 'y': y, 'fuel': way_home(e, fleet)[2]}


def ships(hull, drive, count, x, y):
    fuel = catalog.get('propulsion', drive).compatible_fuels[0]
    return [{'id': f'{hull}-{x}-{y}-{i}', 'hull_id': hull, 'propulsion_id': drive, 'fuel_id': fuel, 'mass': catalog.get('ships', hull).mass,
             'ready_at': 0, 'origin_planet_id': 'home', 'system_x': x, 'system_y': y} for i in range(count)]


def rescue():
    """The fewest ships of the same class that the orders of the server accept as a second fleet, or None."""
    line = [(0, 0), (0, 1)]
    for levels, hull, drive, size, reserve, at, worlds in (
            ({}, 'scout_hull', 'chemical_drive', 1, 0, (6, 0), line), ({}, 'scout_hull', 'chemical_drive', 1, 0, (15, 0), line),
            ({}, 'scout_hull', 'chemical_drive', 1, 5, (6, 0), [(0, 0), (5, 0)]), ({}, 'scout_hull', 'chemical_drive', 3, 40, (6, 2), [(0, 0), (4, 1), (9, 9)]),
            ({'fuel_efficiency': 4}, 'vanguard_hull', 'nuclear_drive', 2, 5, (-7, 12), [(0, 0), (-6, 9)]),
            ({'fuel_efficiency': 9}, 'atlas_hull', 'nuclear_drive', 12, 90, (3, 3), [(0, 0), (3, 4)]), ({}, 'wayfarer_hull', 'chemical_drive', 60, 0, (3, 3), [(0, 0), (3, 4)])):
        base = engine(levels)
        s = base.state
        s.planets = [{'id': f'{x}:{y}', 'x': x, 'y': y, 'planet_index': i} for i, (x, y) in enumerate(worlds)]
        far = max(s.planets, key=lambda p: (p['x'] - at[0]) ** 2 + (p['y'] - at[1]) ** 2)
        near = min(s.planets, key=lambda p: (p['x'] - at[0]) ** 2 + (p['y'] - at[1]) ** 2)
        s.planet_id, s.system_x, s.system_y = far['id'], far['x'], far['y']
        lost = ships(hull, drive, size, *at)
        s.ships = lost
        s.fleets = [{'id': 'lost', 'ship_ids': [ship['id'] for ship in lost], 'status': 'ARRIVED', 'mission': 'MOVE', 'x': at[0], 'y': at[1],
                     'origin_planet_id': s.planets[0]['id'], 'fuel_reserve': reserve}]
        expected = None
        for count in range(1, 101 - size):
            e = deepcopy(base)
            more = ships(hull, drive, count, far['x'], far['y'])
            for ship in more:
                ship['origin_planet_id'] = far['id']
            e.state.ships = [*e.state.ships, *more]
            before = sum(e.state.stocks[f] for f in catalog.items['fuels'])
            second = dispatch(e, *at, [ship['id'] for ship in more])
            launch = before - sum(e.state.stocks[f] for f in catalog.items['fuels'])
            second.update(status='ARRIVED', x=at[0], y=at[1])
            try:
                dispatch(e, near['x'], near['y'], [ship['id'] for ship in e.state.ships])
            except DataValidationError as refused:
                if 'Reserva insuficiente' not in str(refused):
                    raise
                continue
            expected = {'count': count, 'hull': hull, 'from': far['id'], 'launch': launch}
            break
        yield {'levels': s.universe['levels'], 'ships': lost, 'reserve': reserve, 'x': at[0], 'y': at[1],
               'planets': [{k: p[k] for k in ('id', 'x', 'y')} for p in s.planets], 'to': near['id'], 'second': expected}


PLANETS = {
    'enough': {'solar_field': 30, 'ore_extractor': 8, 'volatile_well': 6, 'processor': 2, 'fuel_refinery': 1, 'orbital_shipyard': 1},
    'no energy': {'solar_field': 1, 'ore_extractor': 8, 'volatile_well': 6, 'processor': 2, 'fuel_refinery': 1, 'orbital_shipyard': 3},
    'no workers': {'solar_field': 30, 'ore_extractor': 30, 'volatile_well': 6, 'processor': 2, 'orbital_shipyard': 2},
    'no ore': {'solar_field': 30, 'ore_extractor': 1, 'volatile_well': 6, 'processor': 5},
    'no ore, no extractor': {'solar_field': 30, 'volatile_well': 6, 'processor': 5},
    'no volatiles': {'solar_field': 30, 'ore_extractor': 8, 'volatile_well': 1, 'processor': 2, 'fuel_refinery': 4},
    'full': {'solar_field': 30, 'ore_extractor': 8, 'volatile_well': 6, 'processor': 2},
    # Two depots give a limit that is not a round number: 358400.00000000006.
    'full, two depots': {'solar_field': 30, 'ore_extractor': 8, 'volatile_well': 6, 'processor': 2, 'storage_depot': 2},
    # Manufacturing stands still with a full store: the alloy that it could take is no reason to burn ore.
    'full, a plant that stands still': {'solar_field': 40, 'ore_extractor': 1, 'volatile_well': 6, 'processor': 2, 'manufacturing': 2},
    # Alloy is full and components have room: both plants work.
    'alloy full, a plant that works': {'solar_field': 40, 'ore_extractor': 1, 'volatile_well': 6, 'processor': 2, 'manufacturing': 2},
    # The second plant uses more alloy than the first one makes: with alloy just for more than a minute, just for less, and with what is left later.
    'small plant, a minute of alloy': {'solar_field': 40, 'ore_extractor': 8, 'volatile_well': 6, 'processor': 1, 'manufacturing': 10},
    'small plant, less than a minute': {'solar_field': 40, 'ore_extractor': 8, 'volatile_well': 6, 'processor': 1, 'manufacturing': 10},
    'small plant, settled': {'solar_field': 40, 'ore_extractor': 8, 'volatile_well': 6, 'processor': 1, 'manufacturing': 10},
}
ALLOY = {'small plant, a minute of alloy': .86, 'small plant, less than a minute': .84, 'small plant, settled': .02}  # In minutes of use; in one minute it loses .85.
HEARTBEAT = 2  # Seconds between two steps of the server, in starz/api.py.


def minute():
    """What the stocks of a planet and the hull of a docked ship gain in one real minute."""
    for speed in (1, 60):
        for name, districts in PLANETS.items():
            e, hull = engine({'extraction': 2, 'computing': 1}), catalog.get('ships', 'atlas_hull')
            pace.configure(speed)
            s = e.state
            s.districts = districts
            s.population_total = 50 if name == 'no workers' else 500
            s.ships = [{**ships('atlas_hull', 'nuclear_drive', 1, 0, 0)[0], 'crew': 0}]
            s.universe['ship_health'] = {s.ships[0]['id']: 1}
            s.stocks = {key: 10000 for key in s.stocks}
            if name.startswith('no ore'):
                s.stocks['raw_ore'] = 0
            if name == 'no volatiles':
                s.stocks['volatiles'] = 0
            if name.startswith('full'):
                s.stocks.update(e.storage_limits())
            if name == 'alloy full, a plant that works':
                s.stocks['refined_alloy'] = e.storage_limits()['refined_alloy']
            if name in ALLOY:
                s.stocks['refined_alloy'] = ALLOY[name] * speed * 10 * e.economic_catalog().get('districts', 'manufacturing').processing['refined_alloy']
            before = state_snapshot(e)
            state = deepcopy({key: before[key] for key in ('speed', 'stocks', 'storage', 'districts')})
            state['capacities'] = {key: before['capacities'][key] for key in ('energy_coverage', 'workforce_coverage')}
            state['economic_districts'] = [{key: d[key] for key in ('id', 'name', 'production', 'processing')} for d in before['economic_districts'] if d['id'] in districts]
            start = dict(s.stocks)
            docked = deepcopy(e)
            docked.advance(1001)  # One second: no hull is whole again.
            health = docked.state.universe['ship_health'][s.ships[0]['id']]
            assert health < hull.hull_points
            for now in range(1000 + HEARTBEAT, 1061, HEARTBEAT):
                e.advance(now)
            yield {'planet': name, 'state': state, 'gained': {key: round(s.stocks[key] - start[key], 6) for key in start}, 'repaired': round(health - 1, 6)}


def paces():
    """How fast the installations of random chains of recipes work, with full and empty stocks."""
    dice = random.Random(38)

    def case(plants, empty, full):
        return {'plants': [dict(zip(('id', 'most', 'processing', 'production'), plant)) for plant in plants], 'empty': sorted(empty), 'full': sorted(full),
                'paces': {key: round(pace, 9) for key, pace in _paces(plants, empty, full).items()}}

    for _ in range(60):
        names, plants = 'abcdef'[:dice.randint(3, 6)], []
        for index in range(dice.randint(2, 5)):
            inputs = dice.sample(names, dice.randint(1, 2))
            # As in the catalogue, a recipe makes only what comes after its inputs: no loop.
            rest = [name for name in names if name > max(inputs)]
            if rest:
                plants.append([f'p{index}', dice.randint(1, 9), {name: dice.randint(1, 9) for name in inputs}, {name: dice.randint(1, 9) for name in dice.sample(rest, dice.randint(1, min(2, len(rest))))}])
        plants += [[f'mine{index}', dice.randint(1, 9), {}, {dice.choice(names): dice.randint(1, 9)}] for index in range(dice.randint(1, 2))]
        plants.sort()
        at = {name: dice.choice(('empty', 'full', 'full', 'some')) for name in names}
        empty, full = ({name for name in names if at[name] == kind} for kind in ('empty', 'full'))
        yield case(plants, empty, full)
    # A loop that does not agree, which the catalogue must not have: only the mine works.
    yield case([['back', 9, {'b': 5}, {'a': 10}], ['mine', 9, {}, {'c': 5}], ['turn', 9, {'a': 5}, {'b': 10}], ['user', 9, {'b': 6}, {'d': 1}]], set(), {'a', 'b'})
    # `z` has room for `y` and makes all the `x` that is used: `a` stands still, although it comes first.
    yield case([['a', 5, {'ore': 1}, {'x': 1}], ['user', 3, {'x': 1}, {'w': 1}], ['z', 3, {'gas': 1}, {'x': 1, 'y': 1}]], set(), {'x'})


def server():
    speed = pace.SPEED
    try:
        cases = {'assembly': list(assembly()), 'fuel': list(fuel()), 'rescue': list(rescue()), 'minute': list(minute()), 'paces': list(paces())}
    finally:
        pace.configure(speed)
    dump = lambda kind: [item.model_dump(mode='json') for item in catalog.items[kind].values()]
    keep = lambda kind, *keys: [{key: item[key] for key in ('id', *keys)} for item in dump(kind)]
    rules = [{**t, 'effects': {k: v for k, v in t['effects'].items() if k in ('fuel', 'ship_speed')}} for t in keep('technologies', 'name', 'effects', 'milestones') if {'fuel', 'ship_speed'} & set(t['effects'])]
    return json.loads(json.dumps({**cases, 'catalog': {'technologies': rules, 'ships': keep('ships', 'duration', 'name', 'mass', 'compatible_propulsion', 'requires'), 'propulsion': keep('propulsion', 'fuel_efficiency'), 'fuels': keep('fuels', 'energy_density'), 'travel_modes': keep('travel_modes', 'fuel_modifier')}}))


class ScreenRules(unittest.TestCase):
    def test_the_file_of_the_screen_has_the_numbers_of_the_server(self):
        self.assertEqual(json.loads(FILE.read_text()), server())

    def test_ships_with_the_same_engine_burn_the_same_fuel(self):
        # The advice compares only the engines of two fleets; the order asks for the same engine and fuel.
        self.assertEqual({1}, {len(drive.compatible_fuels) for drive in catalog.items['propulsion'].values()})


if __name__ == '__main__':
    FILE.write_text(json.dumps(server(), separators=(',', ':')) + '\n')

"""Rules of the server that the screens repeat (frontend/src/views/serverRules.ts).

Both sides are compared with tests/fixtures/screenRules.json: here the server, in tests/screen_rules.test.tsx the screen.
After a change of the rule, write the file again with ``python -m tests.test_screen_rules``.
"""
import json
import unittest
from pathlib import Path

from starz import pace
from starz.api import catalog
from starz.persistent.service import way_home
from starz.simulation import Engine

FILE = Path(__file__).parent / 'fixtures/screenRules.json'
HOME = {'id': 'home', 'x': 0, 'y': 0, 'planet_index': 0}
LEVELS = ({}, {'orbital_engineering': 3, 'fuel_efficiency': 4, 'maintenance': 2})


def engine(levels):
    e = Engine.new(catalog, 'SCREEN-RULES', 0, 0, 1000)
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


def server():
    speed = pace.SPEED
    try:
        cases = {'assembly': list(assembly()), 'fuel': list(fuel())}
    finally:
        pace.configure(speed)
    dump = lambda kind: [item.model_dump(mode='json') for item in catalog.items[kind].values()]
    keep = lambda kind, *keys: [{key: item[key] for key in ('id', *keys)} for item in dump(kind)]
    rules = [{**t, 'effects': {k: v for k, v in t['effects'].items() if k in ('fuel', 'ship_speed')}} for t in keep('technologies', 'effects', 'milestones') if {'fuel', 'ship_speed'} & set(t['effects'])]
    return json.loads(json.dumps({**cases, 'catalog': {'technologies': rules, 'ships': keep('ships', 'duration'), 'propulsion': keep('propulsion', 'fuel_efficiency'), 'fuels': keep('fuels', 'energy_density'), 'travel_modes': keep('travel_modes', 'fuel_modifier')}}))


class ScreenRules(unittest.TestCase):
    def test_the_file_of_the_screen_has_the_numbers_of_the_server(self):
        self.assertEqual(json.loads(FILE.read_text()), server())


if __name__ == '__main__':
    FILE.write_text(json.dumps(server(), separators=(',', ':')) + '\n')

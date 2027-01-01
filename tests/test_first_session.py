"""What the guide of the first session reads from the server, and the production that its screens foresee."""
import json
import os
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from starz import api, pace
from starz.data import Catalog
from starz.simulation import Engine
import test_empire_lifecycle as sql_fixtures

CASES = Path(__file__).parent / 'fixtures' / 'production-forecast.json'
START = 1000.0
MONTH = 30 * 86400
# What each case changes in a new empire, the speed of its universe, the resource and its price.
PLANS = {
    'the first 392 of alloy at the designed pace': ({}, 1, 'refined_alloy', 4392),
    'the same in a universe 600 times as fast': ({}, 600, 'refined_alloy', 4392),
    'ore with an extractor that the processor leaves something': ({}, 1, 'raw_ore', 5100.5),
    'half of the energy': ({'districts': {'solar_field': 1}}, 1, 'refined_alloy', 4100),
    'the processor lives on the extractor when the ore ends': ({'districts': {'processor': 4}, 'stocks': {'raw_ore': 90}}, 1, 'refined_alloy', 5000),
    'the ore ends and nothing brings more': ({'districts': {'ore_extractor': 0}, 'stocks': {'raw_ore': 60}}, 1, 'refined_alloy', 4100),
    'alloy goes on when the components are full': ({'stocks': {'components': 'limit'}}, 1, 'refined_alloy', 4100),
    'up to the last place of the store': ({'stocks': {'refined_alloy': 'limit-50'}}, 1, 'refined_alloy', 'limit'),
    'more than the store holds': ({}, 1, 'refined_alloy', 'limit+1'),
    'no production': ({'districts': {'processor': 0}}, 1, 'components', 1900),
    'a stock that falls': ({'districts': {'processor': 3}}, 1, 'raw_ore', 5001),
}


def engine(catalog, change):
    e = Engine.new(catalog, 'FIRST-SESSION', 0, 0, START)
    e.state.districts.update(change.get('districts', {}))
    limits = e.storage_limits()
    for key, value in change.get('stocks', {}).items():
        e.state.stocks[key] = limits[key] - (50 if value == 'limit-50' else 0) if isinstance(value, str) else value
    return e


def price(e, resource, value):
    return {'limit': 0, 'limit+1': 1}[value] + e.storage_limits()[resource] if isinstance(value, str) else value


def answer(e):
    """The part of ``/api/state`` from which the screen foresees a stock."""
    state = api.state_snapshot(e)
    return {key: state[key] for key in ('stocks', 'districts', 'storage', 'speed')} | {
        'capacities': {key: state['capacities'][key] for key in ('energy_coverage', 'workforce_coverage')},
        'economic_districts': [{key: d[key] for key in ('id', 'production', 'processing')} for d in state['economic_districts']]}


class ProductionForecast(unittest.TestCase):
    """tests/first_session.test.tsx asks the screen for the same seconds, from the same answers."""
    def test_the_seconds_of_the_cases_are_those_of_the_server(self):
        catalog, cases = Catalog.load('game_data', 'persistent_data'), json.loads(CASES.read_text())
        self.assertEqual(list(cases), list(PLANS))
        for name, (change, speed, resource, value) in PLANS.items():
            with self.subTest(name), patch.object(pace, 'SPEED', float(speed)):
                e, case = engine(catalog, change), cases[name]
                self.assertEqual(case['state'], json.loads(json.dumps(answer(e))))
                self.assertEqual((case['resource'], case['price']), (resource, price(e, resource, value)))
                if case['seconds'] is None:
                    for after in range(0, MONTH, 6 * 3600):
                        e.advance(START + after)
                        self.assertLess(e.state.stocks[resource], case['price'])
                    continue
                before = deepcopy(e)
                before.advance(START + case['seconds'] * .99)
                self.assertLess(before.state.stocks[resource], case['price'])
                e.advance(START + case['seconds'])
                self.assertAlmostEqual(e.state.stocks[resource], case['price'], delta=case['price'] * 1e-6)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated persistent DB required')
class GuideState(sql_fixtures.Universe):
    def snapshot(self, empire):
        return self.store.run(empire, api.state_snapshot)

    def test_a_new_empire_has_done_nothing_of_the_guide(self):
        state = self.snapshot(self.player('new'))
        self.assertEqual(state['surveyed_systems'], 1)
        self.assertEqual((len(state['planets']), sum(state['empire_levels'].values()), state['districts']['processor']), (1, 1, 1))
        self.assertEqual((state['ships'], state['fleets'], state['construction']), ([], [], []))

    def test_the_first_survey_from_the_order_to_the_return(self):
        empire, other = self.player('explorer'), self.player('neighbour')
        ship, = self.ships(empire, 'scout_hull')
        home = self.snapshot(empire)['system']
        sent = self.send(empire, 'SURVEY', ships=[ship], x=home['x'] + 1, y=home['y'])
        state = self.snapshot(empire)
        self.assertEqual((state['surveyed_systems'], state['fleets'][0]['operation'], state['fleets'][0]['status']), (1, 'SURVEY', 'TRANSIT'))
        self.now[0] = sent['arrival_at']
        self.store.tick()
        state = self.snapshot(empire)
        self.assertEqual((state['surveyed_systems'], state['fleets'][0]['operation'], state['fleets'][0]['status']), (2, 'RETURN', 'TRANSIT'))
        # The guide says the time of the return during the way out: both ways take the same.
        self.assertAlmostEqual(state['fleets'][0]['arrival_at'] - sent['arrival_at'], sent['arrival_at'] - sent['departure_at'], delta=1)
        self.now[0] = state['fleets'][0]['arrival_at']
        self.store.tick()
        state = self.snapshot(empire)
        # At home the fleet does nothing: it is not being moved.
        self.assertEqual((state['surveyed_systems'], state['fleets'][0]['operation'], state['fleets'][0]['status']), (2, 'STATIONED', 'ARRIVED'))
        self.assertEqual(self.snapshot(other)['surveyed_systems'], 1)

    def test_an_order_to_move_keeps_its_name_until_it_arrives(self):
        empire = self.player('mover')
        ship, = self.ships(empire, 'scout_hull')
        home = self.snapshot(empire)['system']
        sent = self.send(empire, 'MOVE', ships=[ship], x=home['x'] + 1, y=home['y'])
        self.assertEqual(self.snapshot(empire)['fleets'][0]['operation'], 'MOVE')
        self.now[0] = sent['arrival_at']
        self.store.tick()
        state = self.snapshot(empire)
        self.assertEqual((state['fleets'][0]['operation'], state['surveyed_systems']), ('STATIONED', 1))

    def test_the_empire_after_an_extinction_starts_from_zero(self):
        empire = self.player('lost')
        self.store.run(empire, lambda e: e.state.system_knowledge.update({'7:7': self.now[0]}))
        self.assertEqual(self.snapshot(empire)['surveyed_systems'], 2)
        self.extinguish(empire)
        with sql_fixtures.Session(self.db) as session, session.begin():
            again = self.store.create_player(session, 'lost').id
        state = self.snapshot(again)
        self.assertEqual((state['surveyed_systems'], len(state['planets']), sum(state['empire_levels'].values()), state['ships']), (1, 1, 1, []))


def write_cases():
    """Writes the cases again after a change of the economy: python -c 'import sys;sys.path.insert(0,"tests");import test_first_session as t;t.write_cases()'"""
    catalog, cases = Catalog.load('game_data', 'persistent_data'), {}
    for name, (change, speed, resource, value) in PLANS.items():
        with patch.object(pace, 'SPEED', float(speed)):
            e = engine(catalog, change)
            case = {'resource': resource, 'price': price(e, resource, value), 'seconds': None, 'state': answer(e)}

            def reached(seconds):
                later = deepcopy(e)
                later.advance(START + seconds)
                return later.state.stocks[resource] >= case['price'] - 1e-9
            if reached(MONTH):
                low, high = 0, MONTH
                for _ in range(60):
                    middle = (low + high) / 2
                    low, high = (low, middle) if reached(middle) else (middle, high)
                case['seconds'] = round(high, 6)
            cases[name] = case
    CASES.write_text(json.dumps(cases, indent=1, ensure_ascii=False) + '\n')

"""What the guide of the first session reads from the server, and the production that its screens foresee."""
import json
import os
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from starz import api, pace
from starz.data import Catalog, DataValidationError
from starz.persistent.service import PersistentStore
from starz.simulation import FIRST_BUILDINGS, Engine
from tests.universe_state import BASE, settle
import test_empire_lifecycle as sql_fixtures

CASES = Path(__file__).parent / 'fixtures' / 'production-forecast.json'
START = 1000.0
# An empire that was given its base, as those of the older versions, has no installation left to build in the guide.
BUILT = list(FIRST_BUILDINGS)
MONTH = 30 * 86400
# What each case changes in a new empire, the speed of its universe, the resource and its price. `works` end after these seconds.
PLANS = {
    'the first 392 of alloy at the designed pace': ({}, 1, 'refined_alloy', 4392),
    'the same in a universe 600 times as fast': ({}, 600, 'refined_alloy', 4392),
    'ore with an extractor that the processor leaves something': ({}, 1, 'raw_ore', 5100.5),
    'half of the energy': ({'districts': {'solar_field': 1}}, 1, 'refined_alloy', 4100),
    'the processor lives on the extractor when the ore ends': ({'districts': {'processor': 4}, 'stocks': {'raw_ore': 90}}, 1, 'refined_alloy', 5000),
    'the ore ends and nothing brings more': ({'districts': {'ore_extractor': 0}, 'stocks': {'raw_ore': 60}}, 1, 'refined_alloy', 4100),
    'alloy goes on when the components are full': ({'stocks': {'components': 'limit'}}, 1, 'refined_alloy', 4100),
    'ore grows when all that the plants make is full': ({'districts': {'manufacturing': 1}, 'stocks': {'refined_alloy': 'limit', 'components': 'limit'}}, 1, 'raw_ore', 6000),
    'components from the alloy that the processor makes in time': ({'districts': {'manufacturing': 4}, 'stocks': {'refined_alloy': 0}}, 1, 'components', 2500),
    'up to the last place of the store': ({'stocks': {'refined_alloy': 'limit-50'}}, 1, 'refined_alloy', 'limit'),
    'more than the store holds': ({}, 1, 'refined_alloy', 'limit+1'),
    'no production': ({'districts': {'processor': 0}}, 1, 'components', 1900),
    'a stock that falls': ({'districts': {'processor': 3}}, 1, 'raw_ore', 5001),
    'the ship and the processor that the guide asks for': ({'orders': True}, 1, 'refined_alloy', 4000),
    'the same orders in a universe 600 times as fast': ({'orders': True}, 600, 'refined_alloy', 4000),
    'the first processor is being built': ({'districts': {'processor': 0}, 'works': {'processor': [980]}}, 1, 'refined_alloy', 4938),
    'the first extractor is being built, without ore': ({'districts': {'ore_extractor': 0}, 'stocks': {'raw_ore': 0}, 'works': {'ore_extractor': [700]}}, 1, 'refined_alloy', 5000),
    'the price is paid before the work is done': ({'works': {'processor': [9000]}}, 1, 'refined_alloy', 4392),
    'two levels of one installation': ({'works': {'processor': [1000, 3000]}}, 1, 'components', 2600),
    'a work that takes the energy of the others': ({'districts': {'solar_field': 3}, 'works': {'orbital_shipyard': [600, 900]}}, 1, 'refined_alloy', 4500),
    'a field that gives the energy back': ({'districts': {'solar_field': 2}, 'works': {'solar_field': [600, 1200]}}, 1, 'refined_alloy', 4500),
    'a work that takes the workers of the others': ({'population': 46, 'works': {'orbital_shipyard': [600]}}, 1, 'refined_alloy', 4500),
    'a depot that makes room for the price': ({'stocks': {'refined_alloy': 'limit-50'}, 'works': {'storage_depot': [6000]}}, 1, 'refined_alloy', 'limit+1'),
    'a work that drains the ore': ({'stocks': {'raw_ore': 600}, 'districts': {'ore_extractor': 0}, 'works': {'processor': [1800]}}, 1, 'refined_alloy', 5000),
}


def engine(catalog, change):
    e = settle(Engine.new(catalog, 'FIRST-SESSION', 0, 0, START))
    e.state.districts.update(change.get('districts', {}))
    limits = e.storage_limits()
    for key, value in change.get('stocks', {}).items():
        e.state.stocks[key] = limits[key] - (50 if value == 'limit-50' else 0) if isinstance(value, str) else value
    e.state.population_total = change.get('population', e.state.population_total)
    if change.get('orders'):
        e.build_ship(now=START)
        e.build('processor', now=START)
    for key, ends in change.get('works', {}).items():
        e.state.construction += [{'id': key, 'job_id': f'{key}-{end}', 'started_at': START, 'complete_at': START + end} for end in ends]
    return e


def price(e, resource, value):
    return {'limit': 0, 'limit+1': 1}[value] + e.storage_limits()[resource] if isinstance(value, str) else value


def answer(e):
    """The part of ``/api/state`` from which the screen foresees a stock."""
    state = api.state_snapshot(e)
    return {key: state[key] for key in ('observed_at', 'stocks', 'districts', 'storage', 'speed')} | {
        'construction': [{key: job[key] for key in ('id', 'complete_at')} for job in state['construction']],
        'capacities': {key: state['capacities'][key] for key in ('energy_coverage', 'energy_generation', 'energy_consumption', 'workforce_coverage', 'workforce_supply', 'workforce_demand')},
        'economic_districts': [{key: d[key] for key in ('id', 'production', 'processing', 'energy_generation', 'energy_consumption', 'workforce')}
                               for d in state['economic_districts'] if state['districts'].get(d['id']) or any(job['id'] == d['id'] for job in state['construction'])]}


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


LEVELS = CASES.with_name('next-level.json')
# The installation, its level, the speed of the universe and what else the empire has. `works` are levels of it that are being built.
NEXT = {
    'the second processor at the designed pace': ('processor', 1, 1, {}),
    'the second processor 60 times as fast': ('processor', 1, 60, {}),
    'the second processor 600 times as fast': ('processor', 1, 600, {}),
    'the fifth processor with research': ('processor', 4, 60, {'levels': {'metallurgy': 3, 'industrial_automation': 2, 'advanced_manufacturing': 4}}),
    'the third processor while the second is being built': ('processor', 1, 60, {'works': 1}),
    'the first manufacturing': ('manufacturing', 0, 60, {}),
    'the second extractor at the designed pace': ('ore_extractor', 1, 1, {}),
    'the second extractor 60 times as fast': ('ore_extractor', 1, 60, {}),
    'the fourth well with research': ('volatile_well', 3, 60, {'levels': {'extraction': 5}}),
    'the second refinery': ('fuel_refinery', 1, 60, {}),
    'the sixth solar field, which no speed changes': ('solar_field', 5, 60, {}),
    'the sixth solar field with research': ('solar_field', 5, 1, {'levels': {'energy_engineering': 2}}),
    'the first civil laboratory at the designed pace': ('civil_lab', 0, 1, {}),
    'the first civil laboratory 60 times as fast': ('civil_lab', 0, 60, {}),
    'the third research centre with research': ('research_lab', 2, 60, {'levels': {'computing': 3}}),
}


def next_level_case(catalog, key, level, more):
    """The answer that the screen reads, and what the engine gives with the next level and not without it. The speed is set by the caller."""
    e = settle(Engine.new(catalog, 'FIRST-SESSION', 0, 0, START))
    e.state.population_total = 2000
    e.state.districts.update({'solar_field': 9, key: level} if key != 'solar_field' else {key: level})
    e.state.universe['levels'].update(more.get('levels', {}))
    e.state.construction = [{'id': key, 'job_id': f'work-{n}', 'started_at': START, 'complete_at': START + 900 * (n + 1)} for n in range(more.get('works', 0))]
    state = json.loads(json.dumps(api.state_snapshot(e)))

    def rates(owned):
        """A second of work of this installation alone, so that no store fills and nothing else changes."""
        alone = deepcopy(e)
        alone.state.construction, alone.state.districts[key] = [], owned
        before = dict(alone.state.stocks)
        alone.advance(START + 1)
        science = alone.science()
        return {r: (alone.state.stocks[r] - before[r]) * 60 for r in before} | {'energy': alone.capacities()['energy_generation'], 'research': science['civil']['rate']}

    old, new = rates(level + more.get('works', 0)), rates(level + more.get('works', 0) + 1)
    change = {r: round(new[r] - old[r], 4) for r in new if abs(new[r] - old[r]) > 1e-6}
    fields = ('speed', 'stocks', 'districts', 'construction', 'capacities', 'population', 'empire_levels', 'research', 'unlocked_content', 'observed_at')
    return {'id': key, 'district': json.loads(catalog.get('districts', key).model_dump_json()),
            'state': {name: state[name] for name in fields} | {'economic_districts': [d for d in state['economic_districts'] if d['id'] == key], 'building_quotes': {key: state['building_quotes'][key]}},
            'gives': {r: n for r, n in change.items() if n > 0}, 'uses': {r: -n for r, n in change.items() if n < 0}}


class NextLevel(unittest.TestCase):
    """tests/development_compact.test.tsx asks the screen for the same amounts, from the same answers."""
    def test_what_the_next_level_adds_is_what_the_server_gives(self):
        catalog, cases = Catalog.load('game_data', 'persistent_data'), json.loads(LEVELS.read_text())
        self.assertEqual(list(cases), list(NEXT))
        for name, (key, level, speed, more) in NEXT.items():
            with self.subTest(name), patch.object(pace, 'SPEED', float(speed)):
                self.assertEqual(cases[name], next_level_case(catalog, key, level, more))


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated persistent DB required')
class GuideState(sql_fixtures.Universe):
    def snapshot(self, empire):
        return self.store.run(empire, api.state_snapshot)

    def done(self, empire):
        return self.snapshot(empire)['first_session']

    def survey(self, empire, ship):
        home = self.snapshot(empire)['system']
        return self.send(empire, 'SURVEY', ships=[ship], x=home['x'] + 1, y=home['y'])

    def recall(self, empire, fleet):
        return self.store.transaction(empire, lambda session, row, e: self.store.recall(session, row, e, fleet['id']))

    def until(self, stamp):
        self.now[0] = stamp
        self.store.tick()

    def test_each_order_writes_its_step_and_no_other_order_does(self):
        empire, other = self.player('new'), self.player('neighbour')
        self.assertEqual(self.done(empire), BUILT)
        self.store.run(empire, lambda e: e.state.stocks.update(refined_alloy=20000, components=20000))
        for call, done in ((lambda e: e.build('ore_extractor', now=self.now[0]), BUILT),
                           (lambda e: e.research('energy_engineering', now=self.now[0]), [*BUILT, 'research']),
                           (lambda e: e.build_ship(now=self.now[0]), [*BUILT, 'ship', 'research'])):
            self.store.run(empire, call)
            self.assertEqual(self.done(empire), done)
        self.assertEqual(self.done(other), BUILT)

    def test_another_ship_is_not_the_horizon(self):
        empire = self.player('trader', rich=True)
        self.store.run(empire, lambda e: e.build_ship('wayfarer_hull', now=self.now[0]))
        self.assertEqual(self.done(empire), BUILT)

    def test_a_refused_order_writes_nothing(self):
        empire = self.player('poor')
        self.store.run(empire, lambda e: e.state.stocks.update(refined_alloy=0))
        for call in (lambda e: e.build('processor', now=self.now[0]), lambda e: e.build_ship(now=self.now[0]), lambda e: e.research('energy_engineering', now=self.now[0])):
            with self.assertRaises(DataValidationError):
                self.store.run(empire, call)
        self.assertEqual(self.done(empire), BUILT)

    def test_a_repeated_order_keeps_the_first_time(self):
        # These orders have no operation id: a request that comes twice is two orders. The second finds the step written.
        empire = self.player('twice')
        self.store.run(empire, lambda e: e.state.stocks.update(refined_alloy=20000, components=20000))
        record = lambda: self.state(empire)['universe']['first_session']
        self.store.run(empire, lambda e: e.build('processor', now=self.now[0]))
        first = record()
        self.assertEqual(first, {'processor': self.now[0]})
        self.now[0] += 60
        self.store.run(empire, lambda e: e.build('processor', now=self.now[0]))
        self.assertEqual(record(), first)

    def test_the_first_survey_from_the_order_to_the_return_and_a_later_recall(self):
        empire = self.player('explorer')
        ship, = self.ships(empire, 'scout_hull')
        sent = self.survey(empire, ship)
        state = self.snapshot(empire)
        self.assertEqual((state['first_session'], state['fleets'][0]['operation'], state['fleets'][0]['status']), ([*BUILT, 'ship', 'mission'], 'SURVEY', 'TRANSIT'))
        self.until(sent['arrival_at'])
        state = self.snapshot(empire)
        self.assertEqual((state['first_session'], state['fleets'][0]['operation'], state['fleets'][0]['status']), ([*BUILT, 'ship', 'mission'], 'RETURN', 'TRANSIT'))
        # The guide says the time of the return during the way out: both ways take the same.
        self.assertAlmostEqual(state['fleets'][0]['arrival_at'] - sent['arrival_at'], sent['arrival_at'] - sent['departure_at'], delta=1)
        # It tells a fleet that explored from one that was called back by the place where it is.
        self.assertNotEqual((state['fleets'][0]['x'], state['fleets'][0]['y']), (state['fleets'][0]['destination_x'], state['fleets'][0]['destination_y']))
        self.until(state['fleets'][0]['arrival_at'])
        state = self.snapshot(empire)
        # At home the fleet does nothing: it is not being moved.
        self.assertEqual((state['first_session'], state['fleets'][0]['operation'], state['fleets'][0]['status']), ([*BUILT, 'ship', 'mission', 'return'], 'STATIONED', 'ARRIVED'))
        again = self.survey(empire, ship)
        self.now[0] += 1
        self.recall(empire, again)
        self.assertEqual(self.done(empire), [*BUILT, 'ship', 'mission', 'return'])

    def test_a_survey_called_back_on_its_way_explored_nothing(self):
        empire = self.player('hesitant')
        ship, = self.ships(empire, 'scout_hull')
        sent = self.survey(empire, ship)
        self.now[0] += 2
        home = self.recall(empire, sent)
        fleet, = self.snapshot(empire)['fleets']
        self.assertEqual((fleet['x'], fleet['y']), (fleet['destination_x'], fleet['destination_y']))
        self.assertEqual(self.done(empire), [*BUILT, 'ship'])
        self.until(home['arrival_at'])
        self.assertEqual(self.done(empire), [*BUILT, 'ship'])
        sent = self.survey(empire, ship)
        self.until(sent['arrival_at'])
        self.assertEqual(self.done(empire), [*BUILT, 'ship', 'mission'])

    def test_two_surveys_at_once_tick_the_return_when_the_first_ship_is_home(self):
        empire = self.player('double')
        self.store.run(empire, lambda e: e.state.stocks.update(refined_alloy=20000, components=20000))
        one, = self.ships(empire, 'scout_hull')
        two, = self.ships(empire, 'scout_hull')
        home = self.snapshot(empire)['system']
        near = self.send(empire, 'SURVEY', ships=[one], x=home['x'] + 1, y=home['y'])
        far = self.send(empire, 'SURVEY', ships=[two], x=home['x'] + 2, y=home['y'])
        self.assertLess(near['arrival_at'], far['arrival_at'])
        self.until(near['arrival_at'])
        state = self.snapshot(empire)
        self.assertEqual(({fleet['status'] for fleet in state['fleets']}, state['first_session']), ({'TRANSIT'}, [*BUILT, 'ship', 'mission']))
        self.until(2 * near['arrival_at'] - near['departure_at'])
        self.assertEqual(self.done(empire), [*BUILT, 'ship', 'mission', 'return'])

    def test_a_recall_of_one_survey_leaves_the_other(self):
        empire = self.player('pair')
        self.store.run(empire, lambda e: e.state.stocks.update(refined_alloy=20000, components=20000))
        one, = self.ships(empire, 'scout_hull')
        two, = self.ships(empire, 'scout_hull')
        self.survey(empire, one)
        home = self.snapshot(empire)['system']
        other = self.send(empire, 'SURVEY', ships=[two], x=home['x'], y=home['y'] + 1)
        self.recall(empire, other)
        self.assertEqual(self.done(empire), [*BUILT, 'ship', 'mission'])

    def test_a_survey_whose_order_was_set_aside_still_explored(self):
        empire = self.player('unlucky')
        ship, = self.ships(empire, 'scout_hull')
        sent = self.survey(empire, ship)
        self.now[0] = sent['arrival_at']
        with patch.object(self.store, 'resolve', side_effect=RuntimeError('broken')):
            self.store.tick()
        self.assertEqual(self.done(empire), [*BUILT, 'ship', 'mission'])
        home = self.recall(empire, sent)
        self.until(home['arrival_at'])
        self.assertEqual(self.done(empire), [*BUILT, 'ship', 'mission', 'return'])

    def test_a_demolition_and_a_lost_ship_take_no_step_out(self):
        empire = self.player('unhappy')
        ship, = self.ships(empire, 'scout_hull')
        work = self.store.run(empire, lambda e: e.build('processor', now=self.now[0]))
        self.until(work['complete_at'])
        self.store.run(empire, lambda e: e.demolish('processor', now=self.now[0]))
        self.store.run(empire, lambda e: e.state.ships.clear())
        state = self.snapshot(empire)
        self.assertEqual((state['districts']['processor'], state['ships'], state['first_session']), (1, [], [*BUILT, 'ship']))

    def test_an_empire_without_the_record_gets_none(self):
        empire = self.player('old')
        self.store.run(empire, lambda e: e.state.universe.pop('first_session'))
        ship, = self.ships(empire, 'scout_hull')
        self.store.run(empire, lambda e: e.build('processor', now=self.now[0]))
        self.store.run(empire, lambda e: e.research('energy_engineering', now=self.now[0]))
        sent = self.survey(empire, ship)
        self.assertIsNone(self.done(empire))
        self.until(2 * sent['arrival_at'] - sent['departure_at'])
        self.until(self.now[0] + 5)
        state = self.state(empire)
        self.assertEqual((state['fleets'][0]['status'], len(state['system_knowledge'])), ('ARRIVED', 2))
        self.assertNotIn('first_session', state['universe'])
        self.assertIsNone(self.done(empire))

    def test_an_order_to_move_keeps_its_name_until_it_arrives(self):
        empire = self.player('mover')
        ship, = self.ships(empire, 'scout_hull')
        home = self.snapshot(empire)['system']
        sent = self.send(empire, 'MOVE', ships=[ship], x=home['x'] + 1, y=home['y'])
        self.assertEqual(self.snapshot(empire)['fleets'][0]['operation'], 'MOVE')
        self.now[0] = sent['arrival_at']
        self.store.tick()
        state = self.snapshot(empire)
        self.assertEqual((state['fleets'][0]['operation'], state['first_session']), ('STATIONED', [*BUILT, 'ship']))

    def test_the_empire_after_an_extinction_starts_from_zero(self):
        empire = self.player('lost')
        self.store.run(empire, lambda e: e.build_ship(now=self.now[0]))
        self.assertEqual(self.done(empire), [*BUILT, 'ship'])
        self.extinguish(empire)
        with sql_fixtures.Session(self.db) as session, session.begin():
            again = PersistentStore.create_player(self.store, session, 'lost').id
        state = self.snapshot(again)
        self.assertEqual((state['first_session'], len(state['planets']), sum(state['empire_levels'].values()), state['ships'], state['districts']), ([], 1, 1, [], {}))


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
    CASES.write_text('{\n' + ',\n'.join(f'{json.dumps(name)}: {json.dumps(case)}' for name, case in cases.items()) + '\n}\n')

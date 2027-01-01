"""Recruitment and travel in the pace of the persistent universe: a new account meets no wall and a fleet that left home can return."""
import json
import os
import subprocess
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from sqlalchemy.orm import Session

from starz import economy
from starz.data import DataValidationError
from starz.economy import recruit_cost
from starz.persistent.service import PersistentStore
from starz.progression import effect, level
from starz.universe import colonization_viability, generate_system
from tests import test_persistent_universe as sql_fixtures
from tests.universe_state import ROOT, SettledStore, dispatch, new_engine, universe_catalog

DAY = 86400
# The numbers of 16/11/2026, before this pass.
OLD_REFINERY = {'ion_fuel': 10, 'fusion_fuel': 4}


def recruit(engine, people):
    """What the route does, without the session."""
    engine._pay(recruit_cost(people, effect(engine.catalog, engine.state, 'recruitment')))
    engine.state.population_total += people


def first_steps(engine):
    """Opening stock, real prices: first ship, first survey, then research and economy until the first colony. Returns the days."""
    sys.path.insert(0, str(ROOT / 'scripts/balance'))
    from simulate import Player, remembered_effects
    e, s = engine, engine.state
    ship = e.build_ship(now=0)
    e.advance(ship['ready_at'])
    x, y = s.system_x, s.system_y
    rules = e.colonization_rules
    spots = [(max(abs(dx), abs(dy)), x + dx, y + dy, i) for dx in range(-3, 4) for dy in range(-3, 4) if (dx, dy) != (0, 0)
             for i, p in enumerate(generate_system(s.seed, x + dx, y + dy, e.catalog).planets) if colonization_viability(p, rules) == 'VIABLE']
    _, cx, cy, index = min(spots)
    survey = dispatch(e, cx, cy, [ship['id']], 'SURVEY')
    e.advance(survey['arrival_at'])
    assert e.knowledge_level(cx, cy) == 'SURVEYED'
    # The order that brings the ship back is a row in SQL, which this empire does not have.
    s.fleets.clear()
    surveyed = s.last_updated / DAY
    player, now = Player(e, ['astrophysics']), s.last_updated
    with remembered_effects():
        while level(s, 'astrophysics') < 1:
            now += 300
            if now > 14 * DAY: raise DataValidationError('sem Astrofísica em 14 dias')
            player.step(now, 300)
    while True:
        try:
            if e.capacities()['available_population'] < rules.population: recruit(e, rules.population)
            fleet = dispatch(e, cx, cy, [ship['id']], 'COLONIZE', planet_index=index)
            break
        except DataValidationError:
            now += 3600
            if now > 14 * DAY: raise
            e.advance(now)
    e.advance(fleet['arrival_at'])
    assert len(s.planets) == 2
    return {'survey': surveyed, 'colony': s.last_updated / DAY}


class FirstSteps(unittest.TestCase):
    def test_a_new_account_does_its_first_ship_survey_and_colony(self):
        days = first_steps(new_engine(universe_catalog()))
        self.assertLess(days['survey'], .1)
        self.assertLess(days['colony'], 7)

    def test_numbers_that_are_too_high_are_a_wall(self):
        with self.subTest('fuel'):
            e = new_engine(universe_catalog())
            e.catalog.get('districts', 'fuel_refinery').production = {r: n / 10_000 for r, n in OLD_REFINERY.items()}
            e.state.stocks.update({r: e.state.stocks[r] / 100 for r in OLD_REFINERY})
            with self.assertRaisesRegex(DataValidationError, 'recursos locais insuficientes: Combustível iônico'):
                first_steps(e)
        with self.subTest('recruitment'), patch.dict(economy.RECRUIT_COST, volatiles=4000, components=400):
            with self.assertRaises(DataValidationError):
                first_steps(new_engine(universe_catalog()))


class Prices(unittest.TestCase):
    def test_a_refinery_of_level_1_makes_1_ion_and_0_4_fusion_a_minute(self):
        stocks = {'volatiles': 1000, 'ion_fuel': 0, 'fusion_fuel': 0}
        economy.produce(universe_catalog(), stocks, {'fuel_refinery': 1}, 60, 1)
        self.assertAlmostEqual(stocks['ion_fuel'], 1)
        self.assertAlmostEqual(stocks['fusion_fuel'], .4)

    def paid(self, technology):
        e = new_engine(universe_catalog())
        e.state.universe['levels']['recruitment'] = technology
        e.state.stocks.update(volatiles=1000, components=1000)
        recruit(e, 10)
        return {r: 1000 - e.state.stocks[r] for r in ('volatiles', 'components')}

    def test_the_recruitment_technology_makes_the_volatiles_cheaper(self):
        self.assertAlmostEqual(self.paid(0)['volatiles'], 400)
        self.assertAlmostEqual(self.paid(3)['volatiles'], 400 / 1.24)

    def test_the_recruitment_technology_does_not_make_the_components_cheaper(self):
        self.assertAlmostEqual(self.paid(0)['components'], 40)
        self.assertAlmostEqual(self.paid(3)['components'], 40)

    def test_the_screen_shows_the_price_that_the_server_charges(self):
        """Runs the helper of the screen in Node, with the catalog and the levels that the API sends."""
        e = new_engine(universe_catalog())
        # No technology has a recruitment milestone today; this one keeps the two formulas equal if one gets it.
        e.catalog.get('technologies', 'habitation').milestones = {2: {'recruitment': .05}}
        cases = [{}, {'recruitment': 1}, {'recruitment': 50}, {'habitation': 1}, {'habitation': 2, 'recruitment': 3}]
        script = '''import {readFileSync} from 'node:fs';
            import {RECRUIT_PEOPLE, recruitPrice} from './frontend/src/universe/recruitment.ts';
            const {technologies, cases} = JSON.parse(readFileSync(0, 'utf8'));
            console.log(JSON.stringify({people: RECRUIT_PEOPLE, prices: cases.map(empire_levels => recruitPrice({technologies}, {empire_levels}))}));'''
        technologies = [t.model_dump() for t in e.catalog.items['technologies'].values()]
        run = subprocess.run(['node', '--experimental-strip-types', '--input-type=module', '-e', script], cwd=ROOT, text=True, capture_output=True,
                             input=json.dumps({'technologies': technologies, 'cases': cases}))
        self.assertEqual(run.returncode, 0, run.stderr)
        screen = json.loads(run.stdout)
        for levels, shown in zip(cases, screen['prices'], strict=True):
            with self.subTest(levels=levels):
                e.state.universe['levels'] = levels
                charged = recruit_cost(screen['people'], effect(e.catalog, e.state, 'recruitment'))
                self.assertEqual(shown.keys(), charged.keys())
                for resource, amount in charged.items(): self.assertAlmostEqual(shown[resource], amount)

    def test_the_screen_refuses_only_what_the_server_refuses(self):
        """Stocks around the price, as /api/state sends them: rounded to 0,01. The screen may differ from the server only inside that last cent, and only by letting the order go."""
        e, cases = new_engine(universe_catalog()), []
        for bonus_level in (0, 1, 2, 3, 7, 50):
            e.state.universe['levels'] = {'recruitment': bonus_level}
            price = recruit_cost(10, effect(e.catalog, e.state, 'recruitment'))
            for step in range(-30, 31):
                stocks = {r: n + step / 1000 for r, n in price.items()}
                e.state.stocks.update(stocks)
                try:
                    e._pay(price)
                    paid = True
                except DataValidationError:
                    paid = False
                self.assertEqual(paid, step >= 0)
                cases.append({'levels': {'recruitment': bonus_level}, 'stocks': {r: round(n, 2) for r, n in stocks.items()}, 'step': step, 'paid': paid})
        script = '''import {readFileSync} from 'node:fs';
            import {RECRUIT_PEOPLE, recruitPrice} from './frontend/src/universe/recruitment.ts';
            import {shortage} from './frontend/src/universe/shortage.ts';
            const {technologies, cases} = JSON.parse(readFileSync(0, 'utf8'));
            console.log(JSON.stringify(cases.map(({levels, stocks}) => shortage(stocks, recruitPrice({technologies}, {empire_levels: levels})).length === 0)));'''
        technologies = [t.model_dump() for t in e.catalog.items['technologies'].values()]
        run = subprocess.run(['node', '--experimental-strip-types', '--input-type=module', '-e', script], cwd=ROOT, text=True, capture_output=True,
                             input=json.dumps({'technologies': technologies, 'cases': cases}))
        self.assertEqual(run.returncode, 0, run.stderr)
        for case, allowed in zip(cases, json.loads(run.stdout), strict=True):
            with self.subTest(case=case):
                if case['paid'] or case['step'] < -10:
                    self.assertEqual(allowed, case['paid'])


class WayHome(unittest.TestCase):
    def test_every_hull_comes_home_from_a_flight_out_of_its_own_planet(self):
        catalog = universe_catalog()
        flights = [(hull, drive, fuel, distance, count)
                   for hull in catalog.items['ships'].values() for drive in hull.compatible_propulsion
                   for fuel in catalog.get('propulsion', drive).compatible_fuels for distance in (1, 7, 40) for count in (1, 3)]
        for hull, drive, fuel, distance, count in flights:
            with self.subTest(hull=hull.id, drive=drive, distance=distance, count=count):
                e = new_engine(catalog)
                e.state.stocks[fuel] = 10 ** 6
                e.state.universe['levels'].update(fuel_efficiency=3, maintenance=1)
                ids = [str(uuid4()) for _ in range(count)]
                e.state.ships = [{'id': id, 'hull_id': hull.id, 'propulsion_id': drive, 'fuel_id': fuel, 'crew': 0, 'mass': hull.mass, 'ready_at': 0,
                                  'origin_planet_id': 'home', 'system_x': e.state.system_x, 'system_y': e.state.system_y} for id in ids]
                fleet = dispatch(e, e.state.system_x + distance, e.state.system_y, ids)
                e.advance(fleet['arrival_at'])
                session = SimpleNamespace(add=lambda row: None, scalars=lambda query: [])
                empire = SimpleNamespace(id=uuid4(), universe_id=uuid4())
                PersistentStore(None, catalog).recall(session, empire, e, fleet['id'])
                e.advance(e.state.fleets[0]['arrival_at'])
                self.assertEqual((e.state.fleets[0]['x'], e.state.fleets[0]['y']), (e.state.system_x, e.state.system_y))
                self.assertGreaterEqual(e.state.fleets[0]['fuel_reserve'], 0)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated persistent DB required')
class OrdersFromBefore(unittest.TestCase):
    def setUp(self):
        sql_fixtures.SharedUniverse.setUpClass.__func__(type(self))
        self.addCleanup(sql_fixtures.SharedUniverse.tearDownClass.__func__, type(self))

    def test_what_was_ordered_before_the_change_ends_after_it(self):
        now = [1000.0]
        old = universe_catalog()
        old.get('districts', 'fuel_refinery').production = dict(OLD_REFINERY)
        before, after = (SettledStore(self.db, c, clock=lambda: now[0]) for c in (old, universe_catalog()))
        with Session(self.db) as session, session.begin():
            account = before.create_player(session, 'veteran').id
        before.run(account, lambda e: e.state.stocks.update(refined_alloy=10 ** 5, components=10 ** 5, ion_fuel=4000))
        before.run(account, lambda e: e.state.districts.update(orbital_shipyard=3))
        ships = [before.run(account, lambda e: e.build_ship(now=e.state.last_updated))['id'] for _ in range(3)]
        now[0] += 3500
        home = before.run(account, lambda e: (e.state.system_x, e.state.system_y))

        def send(store, mission, ship, distance):
            return store.transaction(account, lambda session, empire, e: store.dispatch(
                session, empire, e, {'ship_ids': [ship], 'mission': mission, 'x': home[0] + distance, 'y': home[1]}))
        parked = send(before, 'MOVE', ships[0], 2)
        now[0] = parked['arrival_at']
        before.tick()
        flying = send(before, 'MOVE', ships[1], 9)
        send(before, 'SURVEY', ships[2], 5)
        before.run(account, lambda e: (e.build('fuel_refinery', now=e.state.last_updated), e.research('computing', now=e.state.last_updated)))

        # From here on the server runs the new numbers.
        now[0] += 60
        for fleet in (parked, flying):
            after.transaction(account, lambda session, empire, e, id=fleet['id']: after.recall(session, empire, e, id))
        now[0] += 6 * DAY
        after.tick()
        state = after.run(account, lambda e: e.state.to_dict())
        self.assertEqual({f['status'] for f in state['fleets']}, {'ARRIVED'})
        self.assertEqual({(f['x'], f['y']) for f in state['fleets']}, {home})
        self.assertEqual(sum(len(f['ship_ids']) for f in state['fleets']), 3)
        self.assertIn(f"{home[0] + 5}:{home[1]}", state['system_knowledge'])
        self.assertEqual((state['districts']['fuel_refinery'], state['universe']['levels']['computing']), (2, 1))
        self.assertFalse(state['construction'])


if __name__ == '__main__':
    unittest.main()

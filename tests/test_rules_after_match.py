"""The six rules of 31/12/2026, each at its border. The clock of the protection is in test_empire_lifecycle."""
import asyncio
import os
import unittest
from unittest.mock import patch
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz import api, pace
from starz.data import DataValidationError
from starz.db import models as m
from starz.db.store import utc
from starz.defenses import regenerate_shields
from starz.persistent import routes, stargrave
from starz.persistent.combat import defense_units, fleet_units, resolve_missiles, strategic_damage
from starz.persistent.combat_rules import STELLAR_RULES, SUBSYSTEMS
from starz.persistent.service import PersistentStore
from starz.settings import Settings
from tests import test_api, test_persistent_universe as sql_fixtures, test_postgres as sql
from tests.universe_state import new_engine, universe_catalog

ADVANCED = {'civil_district': 8, 'solar_field': 12, 'ore_extractor': 9, 'volatile_well': 6, 'fuel_refinery': 2, 'processor': 14, 'manufacturing': 7,
            'research_lab': 8, 'civil_lab': 7, 'military_lab': 7, 'fundamental_lab': 7, 'orbital_shipyard': 3, 'storage_depot': 4}


def at_speed(test, speed):
    test.addCleanup(pace.configure, pace.SPEED)
    pace.configure(speed)


class Energy(unittest.TestCase):
    def unit(self, energy=0):
        return m.StellarUnit(id=UUID(int=1), state='operational', created_at=utc(1000), stocks={}, payload={
            'hp': 1, 'shield': 0, 'energy': energy, 'energy_at': 1000, 'subsystems': dict.fromkeys(SUBSYSTEMS, 1)})

    def test_the_energy_follows_the_speed_up_to_the_capacity(self):
        for speed, seconds, energy in ((1, 100, 100), (1, 9_999, 9_999), (1, 10_001, 10_000), (1500, 1, 1_500), (1500, 6, 9_000), (1500, 7, 10_000), (.5, 100, 50)):
            with self.subTest(speed=speed, seconds=seconds):
                at_speed(self, speed)
                self.assertEqual(stargrave.settle_energy(self.unit(), 1000 + seconds), energy)

    def test_another_speed_at_the_next_start_never_passes_the_capacity(self):
        row = self.unit()
        at_speed(self, 1500)
        self.assertEqual(stargrave.settle_energy(row, 1004), 6_000)
        pace.configure(1)
        self.assertEqual(stargrave.settle_energy(row, 1104), 6_100)
        pace.configure(1500)
        self.assertEqual(stargrave.settle_energy(row, 1105), 7_600)
        self.assertEqual(stargrave.settle_energy(row, 9999), STELLAR_RULES['energy_capacity'])

    def test_the_answer_tells_the_rate_and_the_real_time(self):
        for speed, text in ((1, 'de 1 por segundo, faltam 1 h.'), (1500, 'de 1500 por segundo, faltam 3 s.'), (.5, 'de 0,5 por segundo, faltam 2 h.')):
            with self.subTest(speed=speed):
                at_speed(self, speed)
                self.assertTrue(stargrave.energy_shortage(1_000, 3_600).endswith(text), stargrave.energy_shortage(1_000, 3_600))


class Combat(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()
        self.a, self.b = self.engine(), self.engine()

    def engine(self, **levels):
        e = new_engine(self.catalog, now=1000)
        e.state.universe['levels'] = levels
        e.state.population_total = 10 ** 6
        e.state.districts = dict(ADVANCED)
        e.state.districts['solar_field'] = 40
        return e

    def defend(self, engine, kind, count, charge=0):
        hp = self.catalog.get('defenses', kind).hull_points
        engine.state.defenses['units'] += [{'id': f'{kind}-{i}', 'type': kind, 'hp': hp, 'charge': charge} for i in range(count)]

    def levels_lost(self, report):
        return sum(report['infrastructure_losses'].values())

    def test_a_missile_volley_at_an_advanced_planet_without_defences(self):
        for count, lost in ((19, 0), (20, 1), (39, 1), (40, 2), (50, 2)):
            with self.subTest(count=count):
                self.assertEqual(self.levels_lost(resolve_missiles(self.a, self.engine(), count)), lost)

    def test_each_interceptor_stops_six_missiles_of_a_volley(self):
        for systems, stopped in ((1, 6), (8, 48), (9, 50)):
            with self.subTest(systems=systems):
                b = self.engine()
                self.defend(b, 'missile_interceptor', systems)
                b.state.defenses['ammunition']['interceptor_missile'] = 100
                report = resolve_missiles(self.a, b, 50)
                self.assertEqual((report['intercepted'], b.state.defenses['ammunition']['interceptor_missile']), (stopped, 100 - stopped))
        self.assertIn('até seis mísseis', self.catalog.get('defenses', 'missile_interceptor').description)

    def test_a_bombardment_is_what_it_was_and_only_the_missiles_changed(self):
        # The same 2,000 of damage: these losses of the bombardment were read at bd2c7cb.
        report = strategic_damage(self.a, self.b, STELLAR_RULES['bombard_damage'])
        self.assertEqual(report['infrastructure_losses'], {'civil_lab': 7, 'fuel_refinery': 2, 'fundamental_lab': 1})
        armored = strategic_damage(self.a, self.engine(armor=5), STELLAR_RULES['bombard_damage'])
        self.assertEqual(armored['infrastructure_losses'], {'civil_lab': 7})
        shielded = self.engine()
        self.defend(shielded, 'planetary_shield', 2, charge=350)
        report = strategic_damage(self.a, shielded, STELLAR_RULES['bombard_damage'])
        self.assertEqual((report['shield_absorbed'], report['hull_damage'], report['infrastructure_losses']), (700, 200, {}))
        self.assertEqual(self.levels_lost(resolve_missiles(self.a, self.engine(), 20)), 1)

    def test_a_strategic_missile_costs_1400_of_metal(self):
        self.assertEqual(self.catalog.get('defenses', 'strategic_missile').cost, {'refined_alloy': 1050, 'components': 350, 'volatiles': 875})

    def test_shields_at_levels_zero_one_and_five(self):
        for level, bonus in ((0, 1), (1, 1.25), (5, 2.25)):
            with self.subTest(level=level):
                e = self.engine(shields=level)
                self.assertEqual(fleet_units(e, [{'id': 'x', 'hull_id': 'dominion_hull'}])[0]['shield'], 350 * bonus)
                self.defend(e, 'planetary_shield', 1, charge=10_000)
                self.assertEqual(defense_units(e)[0]['pool'], 350 * bonus)
                e.state.defenses['units'][0]['charge'] = 0
                regenerate_shields(self.catalog, e.state, 10_000, 1)
                self.assertEqual(e.state.defenses['units'][0]['charge'], 350 * bonus)
        self.assertIn('Bônus por nível: 0.25.', self.catalog.get('technologies', 'shields').description)


@unittest.skipUnless(Settings.from_env().test_database_url, 'TEST_DATABASE_URL required for PostgreSQL integration tests')
class Flights(unittest.TestCase):
    cleanup, new_store, register = sql.PostgresTests.cleanup, sql.PostgresTests.new_store, sql.PostgresTests.register
    settle, snapshot = sql.PostgresTests.settle, sql.PostgresTests.snapshot

    def setUp(self):
        sql.PostgresTests.setUp(self)
        self.home = self.snapshot()['planet_id']

    def ready(self, *hulls, drive='nuclear_drive', **levels):
        def prepare(e):
            e.state.universe['levels'].update(levels)
            for key in ('nuclear_propulsion', 'military_tier_2', 'fundamental_tier_3', 'expedition_science'):
                if key not in e.state.research['completed']:
                    e.state.research['completed'].append(key)
                    e.state.research['completed_at'][key] = e.state.last_updated
            e.state.population_total = 1000
            e.state.districts.update(solar_field=30, orbital_shipyard=5)
            e.state.stocks.update(refined_alloy=50_000, components=50_000, ion_fuel=5_000, fusion_fuel=5_000)
            fuel = self.catalog.get('propulsion', drive).compatible_fuels[0]
            return [e.build_ship(hull, drive, fuel, now=e.state.last_updated) for hull in hulls]
        ships = self.store.run(self.empire_id, prepare)
        self.settle(max(ship['ready_at'] for ship in ships))
        return [ship['id'] for ship in ships]

    def send(self, mission, ships, **data):
        state = self.snapshot()
        order = {'ship_ids': ships, 'mission': mission, 'x': state['system_x'] + 1, 'y': state['system_y'], **data}
        return self.store.transaction(self.empire_id, lambda session, empire, e: self.store.dispatch(session, empire, e, order))

    def test_a_wayfarer_carries_6300_and_not_one_more(self):
        ships = self.ready('wayfarer_hull', drive='chemical_drive')
        with self.assertRaisesRegex(DataValidationError, 'Capacidade de carga insuficiente'):
            self.send('TRANSPORT', ships, target_planet_id=self.home, cargo={'refined_alloy': 6_301})
        self.assertEqual(self.send('TRANSPORT', ships, target_planet_id=self.home, cargo={'refined_alloy': 4_000, 'components': 2_300}, preview=True)['cargo_capacity'], 6_300)
        fleet = self.send('TRANSPORT', ships, target_planet_id=self.home, cargo={'refined_alloy': 4_000, 'components': 2_300})
        self.assertEqual(fleet['status'], 'TRANSIT')

    def haul(self, *hulls, **levels):
        ships = self.ready(*hulls, **levels)
        fleet = self.send('EXPEDITION', ships)
        self.settle(fleet['arrival_at'])
        with Session(self.db) as session:
            orders = session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.empire_id == self.empire_id, m.UniverseOrder.kind == 'mission')).all()
            return next(o.payload['cargo'] for o in orders if o.payload['mission'] == 'RETURN' and o.payload['fleet_id'] == fleet['id'])

    def test_an_expedition_yields_35_times_more_when_the_fleet_can_carry_it(self):
        # 700 x (1 + 5 x 0.1) x (1 + 2 of the Odyssey); before, 20 x 1.5 x 3 = 90.
        self.assertEqual(self.haul('odyssey_hull', 'wayfarer_hull', expedition_science=5), {'raw_ore': 3_150, 'volatiles': 1_575})

    def test_the_hold_limits_an_expedition(self):
        # An Odyssey alone carries 30: it brings what it brought before.
        self.assertEqual(self.haul('odyssey_hull', expedition_science=5), {'raw_ore': 20, 'volatiles': 10})
        haul = self.haul('scout_hull', 'wayfarer_hull', expedition_science=1)
        self.assertEqual((haul['raw_ore'], haul['volatiles']), (771, 385.5))  # 700 x 1.1, rounded up from 770.0000000000001.


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated persistent DB required')
class StuckAccount(unittest.TestCase):
    setUpClass = classmethod(sql_fixtures.SharedUniverse.setUpClass.__func__)
    tearDownClass = classmethod(sql_fixtures.SharedUniverse.tearDownClass.__func__)

    def setUp(self):
        self.now = 1000
        self.store = PersistentStore(self.db, api.catalog, 'STARZ-ALPHA', clock=lambda: self.now)
        override = patch.object(api.app.state, 'store', self.store, create=True)
        override.start()
        self.addCleanup(override.stop)
        routes.attempts.clear()

    def stuck(self, e):
        """Six processors eat what the only well gives, and everybody works."""
        e.state.districts.update(processor=6, ore_extractor=5, solar_field=8, civil_district=3)
        e.state.stocks['volatiles'] = 0
        e.state.population_total = int(e.capacities()['workforce_demand'])
        self.assertEqual(e.capacities()['available_population'], 0)

    def test_an_account_without_volatiles_and_free_workers_gets_out_with_a_well(self):
        async def play():
            async with test_api.client(headers={'x-starz-request': '1'}) as player:
                async def post(path, body, status=200):
                    response = await player.post(path, json=body)
                    self.assertEqual(response.status_code, status, response.text)
                    return response.json()
                async def state():
                    return (await player.get('/api/state')).json()
                await post('/api/auth/register', {'username': 'stuck', 'password': 'twelve-good-characters'})
                with Session(self.db) as session:
                    empire = session.scalar(select(m.Empire.id).where(m.Empire.name == 'stuck'))
                self.store.run(empire, self.stuck)
                self.now += 86_400
                self.assertEqual((await state())['stocks']['volatiles'], 0)  # Waiting does not help.
                self.assertIn('Voláteis', (await post('/api/universe/recruit', {'amount': 1}, 400))['detail'])
                self.assertEqual((await post('/api/build', {'id': 'solar_field'}, 400))['detail'], 'população disponível insuficiente')
                before = (await state())['districts']
                for level in (2, 3):  # The second is an upgrade, with less than zero free workers.
                    self.now = (await post('/api/build', {'id': 'volatile_well'}))['complete_at']
                    self.assertEqual((await state())['districts'], {**before, 'volatile_well': level})
                working = (await state())['capacities']
                self.assertEqual(working['workforce_demand'], working['workforce_supply'] + 8)
                self.now += 86_400
                self.assertGreater((await state())['stocks']['volatiles'], 40 * 20)
                await post('/api/universe/recruit', {'amount': 20})
                self.assertGreater((await state())['capacities']['available_population'], 0)
                await post('/api/build', {'id': 'solar_field'})
        asyncio.run(play())

    def test_only_the_well_is_built_without_free_workers(self):
        self.assertEqual([key for key, item in api.catalog.items['districts'].items() if item.builds_without_free_workers], ['volatile_well'])


if __name__ == '__main__':
    unittest.main()

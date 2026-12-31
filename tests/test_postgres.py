"""Real PostgreSQL tests. Set TEST_DATABASE_URL; every test uses a fresh schema."""
import copy
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from starz.data import DataValidationError
from starz.api import galaxy_snapshot
from starz.db import models as m
from starz.db.store import load, utc
from starz.persistent.service import PersistentStore
from starz.universe import colonization_viability, generate_system
from starz.settings import Settings
from test_persistent_universe import raw_lines
from tests.universe_state import new_engine, universe_catalog


@unittest.skipUnless(Settings.from_env().test_database_url, 'TEST_DATABASE_URL required for PostgreSQL integration tests')
class PostgresTests(unittest.TestCase):
    def setUp(self):
        self.url = Settings.from_env().test_database_url
        self.schema = 'starz_test_' + uuid4().hex
        self.admin = create_engine(self.url)
        with self.admin.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA {self.schema}'))
        self.db = create_engine(self.url, isolation_level='READ COMMITTED', connect_args={'options': f'-csearch_path={self.schema}'})
        self.addCleanup(self.cleanup)
        self.config = Config(str(Path(__file__).parents[1] / 'alembic.ini'))
        with self.db.begin() as connection:
            self.config.attributes['connection'] = connection
            command.upgrade(self.config, 'head')
        self.catalog = universe_catalog()
        self.now = 1000
        self.store = self.new_store()
        self.empire_id = self.register('commander')

    def new_store(self, seed='STARZ-ALPHA'):
        return PersistentStore(self.db, self.catalog, seed, clock=lambda: self.now)

    def register(self, name, store=None):
        with Session(self.db) as session, session.begin():
            return (store or self.store).create_player(session, name).id

    def dispatch(self, ship_id, x, y, mission='MOVE', *, now=None, empire_id=None, planet_id=None, **data):
        self.now = self.now if now is None else now
        order = {'ship_ids': [ship_id], 'mission': mission, 'x': x, 'y': y, **data}
        return self.store.transaction(empire_id or self.empire_id, lambda session, empire, e: self.store.dispatch(session, empire, e, order), planet_id)

    def settle(self, now):
        self.now = now
        self.store.tick()

    def cleanup(self):
        raw = raw_lines(self.db, self.catalog)
        self.db.dispose()
        with self.admin.begin() as connection:
            connection.execute(text(f'DROP SCHEMA {self.schema} CASCADE'))
        self.admin.dispose()
        self.assertEqual(raw, [])

    def snapshot(self):
        with Session(self.db) as session:
            empire = session.get(m.Empire, self.empire_id)
            return load(session, empire).to_dict()

    def restart(self):
        self.db.dispose()
        self.store = self.new_store(seed='ignored-after-the-first-start')

    def viable_target(self):
        state = self.snapshot()
        rules = next(iter(self.catalog.items['colonization'].values()))
        for x in range(state['system_x'] - 2, state['system_x'] + 3):
            for y in range(state['system_y'] - 2, state['system_y'] + 3):
                if (x, y) == (state['system_x'], state['system_y']):
                    continue
                for index, planet in enumerate(generate_system(state['seed'], x, y, self.catalog).planets):
                    if colonization_viability(planet, rules) == 'VIABLE':
                        return x, y, index
        self.fail('no viable colony target')

    def test_opening_state_is_the_one_the_domain_tests_use(self):
        with Session(self.db) as session:
            state = load(session, session.get(m.Empire, self.empire_id), catalog=self.catalog).to_dict()
        expected = new_engine(self.catalog, now=1000).state.to_dict()
        expected['stocks_by_planet'] = {state['planet_id']: expected['stocks_by_planet'].pop('home')}
        expected['planet_id'] = expected['home_planet_id'] = expected['planets'][0]['id'] = state['planet_id']
        # Loading adds the imperial science totals and the empty research work column.
        for key in ('science_global', 'research_rate_global'):
            self.assertIsNotNone(state.pop(key)); expected.pop(key)
        self.assertEqual(state['research'].pop('remaining_work'), 0)
        self.assertEqual(state, expected)

    def test_universe_is_created_once_and_restarts_keep_it(self):
        self.settle(1000)
        before = self.snapshot()
        barrier = Barrier(2)
        def start():
            store = self.new_store(seed='different')
            barrier.wait(timeout=10)
            store.tick()
        with ThreadPoolExecutor(2) as pool:
            list(pool.map(lambda _: start(), range(2)))
        self.assertEqual(before, self.snapshot())
        with Session(self.db) as session:
            for model in (m.Universe, m.Empire, m.Planet, m.StarSystem):
                self.assertEqual(session.scalar(select(func.count()).select_from(model)), 1)
            self.assertEqual(session.scalar(select(m.Universe.seed)), 'STARZ-ALPHA')
            knowledge = session.get(m.SystemKnowledge, (self.empire_id, before['system_x'], before['system_y']))
            self.assertEqual(knowledge.knowledge_level, 'SURVEYED')

    def test_planet_cardinality_and_explicit_homeworld(self):
        with Session(self.db) as session, session.begin():
            empire = session.get(m.Empire, self.empire_id)
            home = session.get(m.Planet, empire.home_planet_id)
            self.assertEqual(home.planet_index, 0)
            self.assertEqual(home.empire_id, empire.id)
            system_id = home.system_id
            second = m.Planet(
                system_id=system_id,
                planet_index=1,
                empire_id=empire.id,
                population_total=5,
                created_at=utc(1000),
                last_updated=utc(1000),
            )
            session.add(second)
            session.flush()
            self.assertEqual(
                session.scalar(select(func.count()).select_from(m.Planet).where(m.Planet.empire_id == empire.id)),
                2,
            )
        with self.assertRaises(IntegrityError), Session(self.db) as session, session.begin():
            session.add(m.Planet(
                system_id=system_id,
                planet_index=1,
                empire_id=self.empire_id,
                population_total=5,
                created_at=utc(1000),
                last_updated=utc(1000),
            ))
            session.flush()
        with Session(self.db) as session:
            empire = session.get(m.Empire, self.empire_id)
            self.assertEqual(session.get(m.Planet, empire.home_planet_id).planet_index, 0)

    def test_planet_stocks_are_local_and_production_isolated(self):
        with Session(self.db) as session, session.begin():
            empire = session.get(m.Empire, self.empire_id)
            home = session.get(m.Planet, empire.home_planet_id)
            second = m.Planet(system_id=home.system_id, planet_index=1, empire_id=empire.id, population_total=20, created_at=utc(1000), last_updated=utc(1000))
            session.add(second)
            session.flush()
            session.add_all([
                m.PlanetStock(planet_id=second.id, resource_id='raw_ore', amount=0),
                m.PlanetStock(planet_id=second.id, resource_id='refined_alloy', amount=0),
                m.PlanetStock(planet_id=second.id, resource_id='components', amount=0),
                m.PlanetStock(planet_id=second.id, resource_id='ion_fuel', amount=0),
                m.District(planet_id=second.id, district_id='civil_district', level=1),
                m.District(planet_id=second.id, district_id='solar_field', level=3),
                m.District(planet_id=second.id, district_id='ore_extractor', level=1),
            ])
            second_id = second.id
        before = self.snapshot()['stocks']['raw_ore']
        self.store.run(self.empire_id, lambda e: None, now=1060)
        self.store.run(self.empire_id, lambda e: None, now=1060, planet_id=second_id)
        with Session(self.db) as session:
            empire = session.get(m.Empire, self.empire_id)
            home = load(session, empire)
            colony = load(session, empire, planet_id=second_id, catalog=self.catalog)
            self.assertGreater(home.stocks['raw_ore'], before)
            self.assertGreater(colony.stocks['raw_ore'], 0)
            self.assertEqual(colony.stocks['refined_alloy'], 0)
            self.assertEqual(colony.stocks['ion_fuel'], 0)
        with self.assertRaisesRegex(DataValidationError, 'locais'):
            self.store.run(self.empire_id, lambda e: e.build('processor', now=e.state.last_updated), now=1060, planet_id=second_id)

    def test_fleet_leaves_only_from_the_planet_where_it_is_stationed(self):
        with Session(self.db) as session, session.begin():
            empire = session.get(m.Empire, self.empire_id)
            home = session.get(m.Planet, empire.home_planet_id)
            second = m.Planet(system_id=home.system_id, planet_index=1, empire_id=empire.id, population_total=20, created_at=utc(1000), last_updated=utc(1000))
            session.add(second)
            session.flush()
            session.add(m.PlanetStock(planet_id=second.id, resource_id='ion_fuel', amount=100))
            second_id = second.id
            home_id = home.id
        ship = self.store.run(self.empire_id, lambda e: e.build_ship(now=e.state.last_updated), planet_id=home_id)
        state = self.snapshot()
        x, y = state['system_x'], state['system_y']
        outbound = self.dispatch(ship['id'], x + 1, y, now=ship['ready_at'], planet_id=home_id)
        self.settle(outbound['arrival_at'])
        back = self.store.transaction(self.empire_id, lambda session, empire, e: self.store.recall(session, empire, e, outbound['id']))
        self.settle(back['arrival_at'])
        with self.assertRaisesRegex(DataValidationError, 'Selecione esse planeta para dar a ordem'):
            self.dispatch(ship['id'], x + 1, y, planet_id=second_id)
        before = self.store.run(self.empire_id, lambda e: copy.deepcopy(e.state.stocks_by_planet))
        mission = self.dispatch(ship['id'], x + 1, y, planet_id=home_id)
        self.assertEqual(mission['status'], 'TRANSIT')
        after = self.store.run(self.empire_id, lambda e: e.state.stocks_by_planet)
        # 10 for the leg and 10 kept for the way back, paid by the homeworld alone.
        self.assertEqual(after[str(home_id)]['ion_fuel'], before[str(home_id)]['ion_fuel'] - 20)
        self.assertEqual(after[str(second_id)]['ion_fuel'], before[str(second_id)]['ion_fuel'])

    def test_store_explicit_ownership_supports_two_empires(self):
        second_id = self.register('neighbour')
        x, y = self.snapshot()['system_x'], self.snapshot()['system_y'] + 3
        self.store.run(self.empire_id, lambda e: e.state.stocks.update(raw_ore=1), now=1000)
        self.store.run(second_id, lambda e: e.state.stocks.update(raw_ore=2), now=1000)
        self.store.run(self.empire_id, lambda e: e._survey(x, y, 1000), now=1000)
        with Session(self.db) as session:
            first = load(session, session.get(m.Empire, self.empire_id))
            second = load(session, session.get(m.Empire, second_id))
            self.assertEqual(first.stocks['raw_ore'], 1)
            self.assertEqual(second.stocks['raw_ore'], 2)
            self.assertNotEqual((first.system_x, first.system_y), (second.system_x, second.system_y))
            self.assertEqual(first.system_knowledge.get(f'{x}:{y}'), 1000)
            self.assertNotIn(f'{x}:{y}', second.system_knowledge)

    def test_survey_knowledge_persists_and_is_unique(self):
        ship = self.store.run(self.empire_id, lambda e: e.build_ship(now=e.state.last_updated))
        state = self.snapshot()
        mission = self.dispatch(ship['id'], state['system_x'] + 1, state['system_y'], 'SURVEY', now=ship['ready_at'])
        self.settle(mission['arrival_at'])
        self.restart()
        surveyed = self.snapshot()
        key = f"{state['system_x'] + 1}:{state['system_y']}"
        self.assertEqual(surveyed['system_knowledge'][key], mission['arrival_at'])
        with self.assertRaises(IntegrityError), Session(self.db) as session, session.begin():
            session.add(m.SystemKnowledge(empire_id=self.empire_id, system_x=state['system_x'] + 1, system_y=state['system_y'], knowledge_level='SURVEYED', surveyed_at=utc(mission['arrival_at'])))
            session.flush()
        # The surveyor comes home by itself; a second survey of the same system changes nothing.
        self.settle(mission['arrival_at'] + 180)
        repeated = self.dispatch(ship['id'], state['system_x'] + 1, state['system_y'], 'SURVEY')
        self.settle(repeated['arrival_at'])
        again = self.snapshot()
        self.assertEqual(again['system_knowledge'], surveyed['system_knowledge'])
        self.assertEqual(again['notices'].count(f'Sistema {key} mapeado.'), 1)

    def test_galaxy_read_does_not_materialize_unknown_systems(self):
        state = self.snapshot()
        systems = self.store.run(
            self.empire_id,
            lambda e: galaxy_snapshot(e, (state['system_x'], state['system_y']), 3),
            now=1000,
        )['systems']
        home = next(item for item in systems if item['home'])
        unknown = next(item for item in systems if item['knowledge_level'] == 'UNKNOWN')
        self.assertIn('planet', home)
        self.assertNotIn('planet', unknown)
        self.assertNotIn('star', unknown)
        with Session(self.db) as session:
            self.assertEqual(session.scalar(select(func.count()).select_from(m.StarSystem)), 1)
            self.assertEqual(session.scalar(select(func.count()).select_from(m.SystemKnowledge)), 1)

    def test_full_flow_reload_offline_and_two_trips(self):
        job = self.store.run(self.empire_id, lambda e: e.build('processor', now=e.state.last_updated))
        # Second level: 980 s x 1.4 and 210 components x 1.6.
        self.assertEqual(job['complete_at'], 1000 + 1372)
        pending = self.snapshot()
        self.assertEqual(len(pending['construction']), 1)
        self.restart()
        self.assertEqual(pending, self.snapshot())
        self.settle(job['complete_at'] + 60)
        state = self.snapshot()
        self.assertEqual(state['districts']['processor'], 2)
        # 3 components a minute from one level, then two levels that each make 8% more.
        self.assertAlmostEqual(state['stocks']['components'], 1800 - 336 + 3 * 1372 / 60 + 2 * 1.08 * 3)
        research = self.store.run(self.empire_id, lambda e: e.research('energy_engineering', now=e.state.last_updated))
        # 2100 units of work; one general lab gives each domain a third of a unit per second.
        self.assertAlmostEqual(research['complete_at'], 2432 + 6300, places=3)
        self.settle(2442)
        self.assertAlmostEqual(self.snapshot()['research']['remaining_work'], 2100 - 10 / 3)
        self.restart()
        self.settle(research['complete_at'] + 1)
        self.assertAlmostEqual(self.snapshot()['research']['completed_at']['energy_engineering'], 8732, places=3)
        job = self.store.run(self.empire_id, lambda e: e.build('orbital_shipyard', now=e.state.last_updated))
        self.settle(job['complete_at'])
        self.assertEqual(self.snapshot()['districts']['orbital_shipyard'], 2)
        ship = self.store.run(self.empire_id, lambda e: e.build_ship(now=e.state.last_updated))
        state = self.snapshot()
        self.assertEqual(state['ships'][0]['id'], ship['id'])
        x, y = state['system_x'], state['system_y']
        self.settle(ship['ready_at'])
        fuel = self.snapshot()['stocks']['ion_fuel']
        first = self.dispatch(ship['id'], x + 1, y)
        # Mass 10 over one system: 10 for the leg and 10 kept as reserve.
        self.assertAlmostEqual(self.snapshot()['stocks']['ion_fuel'], fuel - 20)
        self.restart()
        self.settle(first['arrival_at'])
        state = self.snapshot()
        self.assertEqual(state['fleets'][0]['status'], 'ARRIVED')
        self.assertEqual(state['fleets'][0]['x'], x + 1)
        fuel = state['stocks']['ion_fuel']
        second = self.dispatch(ship['id'], x + 2, y)
        self.assertEqual((second['fuel_cost'], second['fuel_reserve']), (10, 0))
        self.assertEqual(self.snapshot()['stocks']['ion_fuel'], fuel)
        self.restart()
        self.settle(second['arrival_at'])
        state = self.snapshot()
        self.assertEqual([(fleet['x'], fleet['ship_ids']) for fleet in state['fleets']], [(x + 2, [ship['id']])])
        with Session(self.db) as session:
            self.assertEqual(session.scalar(select(func.count()).select_from(m.FleetShip)), 1)
            self.assertEqual(session.scalar(select(func.count()).select_from(m.CompletedTechnology)), 2)

    def test_first_accounts_concurrent_on_an_empty_database(self):
        with self.db.begin() as connection:
            self.config.attributes['connection'] = connection
            command.downgrade(self.config, 'base')
            command.upgrade(self.config, 'head')
        barrier = Barrier(2)
        def join(name):
            store = self.new_store()
            barrier.wait(timeout=10)
            return self.register(name, store)
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(join, ('first', 'second')))
        self.assertNotEqual(results[0], results[1])
        self.empire_id = results[0]
        self.assertEqual(self.snapshot()['population_total'], 100)
        with Session(self.db) as session:
            self.assertEqual(session.scalar(select(func.count()).select_from(m.Universe)), 1)
            self.assertEqual(session.scalar(select(func.count()).select_from(m.Empire)), 2)
            self.assertEqual(session.scalar(select(func.count()).select_from(m.StarSystem)), 2)

    def test_insufficient_fuel_rolls_back_advance_and_order(self):
        ship = self.store.run(self.empire_id, lambda e: e.build_ship(now=e.state.last_updated))
        self.settle(ship['ready_at'])
        self.store.run(self.empire_id, lambda e: (e.state.stocks.update(ion_fuel=0), e.state.districts.update(fuel_refinery=0)))
        before = self.snapshot()
        with self.assertRaisesRegex(DataValidationError, 'recursos locais insuficientes'):
            self.dispatch(ship['id'], before['system_x'] + 1, before['system_y'], now=ship['ready_at'] + 10)
        self.assertEqual(before, self.snapshot())
        with Session(self.db) as session:
            self.assertEqual(session.scalar(select(func.count()).select_from(m.UniverseOrder)), 0)

    def test_rollback_after_mutation_and_database_failure(self):
        before = self.snapshot()
        def fail(e):
            e.build('processor', now=e.state.last_updated)
            raise DataValidationError('failure after resources debited')
        with self.assertRaises(DataValidationError):
            self.store.run(self.empire_id, fail, now=1010)
        self.assertEqual(before, self.snapshot())
        def invalid(e):
            e.state.stocks['raw_ore'] = -1
        with self.assertRaises(IntegrityError):
            self.store.run(self.empire_id, invalid, now=1010)
        self.assertEqual(before, self.snapshot())

    def test_concurrent_construction_cannot_double_spend(self):
        # Exactly one second-level processor: 770 and 210, each x 1.6.
        self.store.run(self.empire_id, lambda e: e.state.stocks.update(refined_alloy=1232, components=336), now=1000)
        barrier = Barrier(2)
        def build():
            barrier.wait(timeout=10)
            try:
                self.store.run(self.empire_id, lambda e: e.build('processor', now=e.state.last_updated), now=1000)
                return 'success'
            except DataValidationError:
                return 'rejected'
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: build(), range(2)))
        self.assertCountEqual(results, ['success', 'rejected'])
        state = self.snapshot()
        self.assertEqual(len(state['construction']), 1)
        self.assertEqual(state['stocks']['refined_alloy'], 0)
        self.assertEqual(state['stocks']['components'], 0)

    def test_concurrent_shipyard_slot(self):
        self.assertEqual(self.snapshot()['districts']['orbital_shipyard'], 1)
        barrier = Barrier(2)
        def build():
            barrier.wait(timeout=10)
            try:
                self.store.run(self.empire_id, lambda e: e.build_ship(now=e.state.last_updated), now=1000)
                return 'success'
            except DataValidationError:
                return 'rejected'
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: build(), range(2)))
        self.assertCountEqual(results, ['success', 'rejected'])
        self.assertEqual(len(self.snapshot()['ships']), 1)

    def test_an_empire_without_its_progress_row_does_not_load(self):
        with Session(self.db) as session, session.begin():
            session.delete(session.get(m.EmpireProgress, self.empire_id))
        with Session(self.db) as session, self.assertRaisesRegex(DataValidationError, 'homeworld persistido inválido'):
            load(session, session.get(m.Empire, self.empire_id))

    def test_invalid_persisted_content_fails_before_any_write(self):
        before = self.snapshot()
        del self.catalog.items['districts']['civil_district']
        with self.assertRaises(DataValidationError):
            self.settle(2000)
        self.assertEqual(before, self.snapshot())

    def test_migration_downgrade_upgrade(self):
        with self.db.begin() as connection:
            self.config.attributes['connection'] = connection
            command.downgrade(self.config, 'base')
            command.upgrade(self.config, 'head')
        self.empire_id = self.register('commander')
        self.assertEqual(self.snapshot()['population_total'], 100)

    def test_local_stock_migration_backfills_homeworld(self):
        with self.db.begin() as connection:
            self.config.attributes['connection'] = connection
            command.downgrade(self.config, '4a6d1c9e8b20')
        with self.db.begin() as connection:
            connection.execute(text("UPDATE empire_stock SET amount = 321 WHERE empire_id = :empire AND resource_id = 'raw_ore'"), {'empire': self.empire_id})
        with self.db.begin() as connection:
            self.config.attributes['connection'] = connection
            command.upgrade(self.config, 'head')
        with Session(self.db) as session:
            empire = session.get(m.Empire, self.empire_id)
            home_stock = session.scalar(select(m.PlanetStock).where(m.PlanetStock.planet_id == empire.home_planet_id, m.PlanetStock.resource_id == 'raw_ore'))
            self.assertEqual(home_stock.amount, 321)
            self.assertEqual(session.scalar(select(func.count()).select_from(m.PlanetStock).where(m.PlanetStock.resource_id == 'raw_ore')), 1)

    def test_exploration_migration_downgrade_upgrade_and_backfill(self):
        fleet_id = uuid4()
        with Session(self.db) as session, session.begin():
            session.add(m.Fleet(id=fleet_id, empire_id=self.empire_id, name='Legacy Fleet', x=0, y=0, destination_x=0, destination_y=0, status='ARRIVED', mission='MOVE', departure_at=utc(1000), arrival_at=utc(1000), propulsion_id='chemical_drive', mode='NORMAL', fuel_cost=0))
        with self.db.begin() as connection:
            self.config.attributes['connection'] = connection
            command.downgrade(self.config, '2c4f8a1b9e77')
            command.upgrade(self.config, 'head')
        with Session(self.db) as session:
            knowledge = session.scalar(select(m.SystemKnowledge).where(m.SystemKnowledge.empire_id == self.empire_id))
            self.assertEqual(knowledge.knowledge_level, 'SURVEYED')
            self.assertEqual(session.get(m.Fleet, fleet_id).mission, 'MOVE')

    def test_database_unique_ownership(self):
        ship = self.store.run(self.empire_id, lambda e: e.build_ship(now=e.state.last_updated))
        state = self.snapshot()
        fleet = self.dispatch(ship['id'], state['system_x'] + 1, state['system_y'], now=ship['ready_at'])
        with self.assertRaises(IntegrityError), Session(self.db) as session, session.begin():
            other = m.Fleet(id=uuid4(), empire_id=self.empire_id, name='Other', x=0, y=0, destination_x=1, destination_y=0, status='TRANSIT', departure_at=utc(1030), arrival_at=utc(1200), propulsion_id='chemical_drive', mode='NORMAL', fuel_cost=10)
            session.add(other)
            session.flush()
            session.add(m.FleetShip(fleet_id=other.id, ship_id=UUID(ship['id']), empire_id=self.empire_id))
        self.assertEqual(self.snapshot()['fleets'][0]['id'], fleet['id'])

    def allow_colonies(self, empire_id=None):
        # Each level of colonial astrophysics allows one world beside the homeworld.
        self.store.run(empire_id or self.empire_id, lambda e: e.state.universe['levels'].update(astrophysics=1))

    def test_colony_materializes_on_arrival_and_planet_state_isolated(self):
        target = self.viable_target()
        self.allow_colonies()
        self.store.run(self.empire_id, lambda e: e._survey(target[0], target[1], e.state.last_updated))
        ship = self.store.run(self.empire_id, lambda e: e.build_ship(now=e.state.last_updated))
        mission = self.dispatch(ship['id'], target[0], target[1], 'COLONIZE', now=ship['ready_at'], planet_index=target[2])
        self.assertEqual(self.snapshot()['population_total'], 80)
        with Session(self.db) as session:
            self.assertEqual(session.scalar(select(func.count()).select_from(m.StarSystem)), 1)
        self.settle(mission['arrival_at'])
        self.restart()
        state = self.snapshot()
        self.assertEqual(len(state['planets']), 2)
        remote = next(item for item in state['planets'] if not item['home'])
        self.assertEqual((remote['x'], remote['y'], remote['planet_index']), target)
        self.assertEqual(remote['population_total'], 20)
        home_districts = dict(state['districts'])
        # The colonial package (24 alloy, 8 components) does not pay for an extractor.
        self.store.run(self.empire_id, lambda e: e.state.stocks.update(refined_alloy=630, components=140), planet_id=remote['id'])
        job = self.store.run(self.empire_id, lambda e: e.build('ore_extractor', now=e.state.last_updated), planet_id=remote['id'])
        self.settle(job['complete_at'])
        with Session(self.db) as session:
            empire = session.get(m.Empire, self.empire_id)
            home = load(session, empire)
            remote_state = load(session, empire, planet_id=remote['id'], catalog=self.catalog)
            self.assertEqual(home.districts, home_districts)
            self.assertEqual(remote_state.districts['ore_extractor'], 1)
            self.assertEqual(remote_state.population_total, 20)
            self.assertEqual(remote_state.stocks['refined_alloy'], 0)
            self.assertEqual(session.scalar(select(func.count()).select_from(m.Planet).where(m.Planet.empire_id == self.empire_id)), 2)

    def test_survey_then_colonize_smoke(self):
        target = self.viable_target()
        self.allow_colonies()
        ship = self.store.run(self.empire_id, lambda e: e.build_ship(now=e.state.last_updated))
        survey = self.dispatch(ship['id'], target[0], target[1], 'SURVEY', now=ship['ready_at'])
        self.settle(survey['arrival_at'])
        state = self.snapshot()
        self.assertIn(f'{target[0]}:{target[1]}', state['system_knowledge'])
        self.assertEqual(state['fleets'][0]['status'], 'TRANSIT')
        self.settle(state['fleets'][0]['arrival_at'])
        mission = self.dispatch(ship['id'], target[0], target[1], 'COLONIZE', planet_index=target[2])
        self.restart()
        self.settle(mission['arrival_at'])
        colony = next(item for item in self.snapshot()['planets'] if not item['home'])
        self.assertEqual((colony['x'], colony['y'], colony['planet_index']), target)

    def test_colonization_target_is_reserved_between_empires(self):
        target = self.viable_target()
        second_id = self.register('rival')
        ships = {}
        for empire_id in (self.empire_id, second_id):
            self.allow_colonies(empire_id)
            self.store.run(empire_id, lambda e: e._survey(target[0], target[1], e.state.last_updated))
            ships[empire_id] = self.store.run(empire_id, lambda e: e.build_ship(now=e.state.last_updated))
        self.settle(max(ship['ready_at'] for ship in ships.values()))
        barrier = Barrier(2)

        def claim(empire_id):
            barrier.wait(timeout=10)
            try:
                self.dispatch(ships[empire_id]['id'], target[0], target[1], 'COLONIZE', empire_id=empire_id, planet_index=target[2])
                return 'success'
            except DataValidationError as exc:
                return str(exc)

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(claim, (self.empire_id, second_id)))
        self.assertCountEqual(results, ['success', 'Outra missão colonial já reivindicou o planeta.'])

    def test_complete_conventional_catalog_build_persistence_and_locality(self):
        def prepare(e):
            done = ['orbital_engineering', 'nuclear_propulsion', *(t.id for t in self.catalog.items['technologies'].values() if t.advances_tier)]
            e.state.research['completed'] = done
            e.state.research['completed_at'] = dict.fromkeys(done, 990)
            e.state.universe['levels'].update(dict.fromkeys(done, 1))
            e.state.districts.update(orbital_shipyard=10, civil_district=20, solar_field=30)
            e.state.population_total = 1000
            e.state.stocks.update(refined_alloy=100000, components=100000, ion_fuel=100000, fusion_fuel=100000)
        self.store.run(self.empire_id, prepare, now=1000)
        built = []
        for hull in self.catalog.items['ships'].values():
            propulsion = hull.compatible_propulsion[0]
            fuel = self.catalog.get('propulsion', propulsion).compatible_fuels[0]
            ship = self.store.run(self.empire_id, lambda e, h=hull, p=propulsion, f=fuel: e.build_ship(h.id, p, f, now=1000), now=1000)
            built.append(ship)
        self.restart()
        state = self.snapshot()
        self.assertEqual({s['hull_id'] for s in state['ships']}, set(self.catalog.items['ships']))
        self.assertEqual(len({s['id'] for s in state['ships']}), 10)
        self.assertTrue(all(s['origin_planet_id'] == str(state['planet_id']) for s in state['ships']))
        ship = built[-1]
        fleet = self.dispatch(ship['id'], state['system_x'] + 1, state['system_y'], now=ship['ready_at'])
        self.settle(fleet['arrival_at'])
        self.restart()
        self.assertEqual(self.snapshot()['fleets'][0]['status'], 'ARRIVED')

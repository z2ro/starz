"""The ships left of a colonizing fleet take orders from their colony and go home, on PostgreSQL."""
import unittest
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz.api import galaxy_snapshot
from starz.data import DataValidationError
from starz.db import models as m
from starz.persistent.combat import local_defenders
from starz.persistent.service import can_colonize
from starz.settings import Settings
from starz.universe import colonization_viability, generate_system
from tests import test_postgres as sql

NO_SHIP = {'eligible': False, 'reason': 'Nenhuma nave de exploração ou logística pronta em um planeta seu.'}


@unittest.skipUnless(Settings.from_env().test_database_url, 'TEST_DATABASE_URL required for PostgreSQL integration tests')
class OrdersAfterColony(unittest.TestCase):
    cleanup, new_store, register = sql.PostgresTests.cleanup, sql.PostgresTests.new_store, sql.PostgresTests.register
    dispatch, settle, snapshot = sql.PostgresTests.dispatch, sql.PostgresTests.settle, sql.PostgresTests.snapshot
    viable_target = sql.PostgresTests.viable_target

    def setUp(self):
        sql.PostgresTests.setUp(self)
        self.home = self.snapshot()['planet_id']

    def run_engine(self, call, planet_id=None):
        return self.store.run(self.empire_id, call, planet_id=planet_id)

    def ready_ship(self, hull='scout_hull'):
        def build(e):
            e.state.universe['levels']['astrophysics'] = 3
            e.state.stocks.update(refined_alloy=50000, components=50000, volatiles=50000, ion_fuel=5000, fusion_fuel=5000)
            motor = self.catalog.get('ships', hull).compatible_propulsion[0]
            return e.build_ship(hull, motor, self.catalog.get('propulsion', motor).compatible_fuels[0], now=e.state.last_updated)
        ship = self.run_engine(build)
        self.settle(ship['ready_at'] + 1)
        return ship['id']

    def found(self, target=None):
        """A colony founded by one scout. The survey is written directly: a flight would leave a fleet."""
        x, y, index = target or self.viable_target()
        ship = self.ready_ship()
        self.run_engine(lambda e: e._survey(x, y, e.state.last_updated))
        fleet = self.dispatch(ship, x, y, 'COLONIZE', planet_id=self.home, planet_index=index)
        self.settle(fleet['arrival_at'])
        colony = next(p for p in self.snapshot()['planets'] if (p['x'], p['y'], p['planet_index']) == (x, y, index))
        return ship, fleet, colony

    def second_world_at_home(self):
        s, rules = self.snapshot(), next(iter(self.catalog.items['colonization'].values()))
        planets = generate_system(s['seed'], s['system_x'], s['system_y'], self.catalog).planets
        fit = [i for i, p in enumerate(planets) if i and colonization_viability(p, rules) == 'VIABLE']
        self.assertTrue(fit, 'the home system of this seed has no second viable planet')
        return s['system_x'], s['system_y'], fit[0]

    def recall(self, fleet_id):
        return self.store.transaction(self.empire_id, lambda session, empire, e: self.store.recall(session, empire, e, fleet_id))

    def reserve(self, fleet_id, amount):
        with Session(self.db) as session, session.begin():
            session.get(m.Fleet, UUID(fleet_id)).fuel_reserve = amount

    def fleet(self, fleet_id):
        return next(f for f in self.snapshot()['fleets'] if f['id'] == fleet_id)

    def on_the_map(self, x, y, index):
        def read(e):
            s = e.state
            before = list(s.fleets)
            sky = galaxy_snapshot(e, (s.system_x, s.system_y), 2)
            self.assertEqual(s.fleets, before)
            planets = next(system['planets'] for system in sky['systems'] if (system['x'], system['y']) == (x, y))
            return {k: planets[index]['colonization'][k] for k in ('eligible', 'reason')}
        return self.run_engine(read)

    def test_the_rest_of_the_fleet_goes_home(self):
        ship, fleet, _ = self.found()
        self.reserve(fleet['id'], fleet['fuel_cost'] - 1)
        with self.assertRaisesRegex(DataValidationError, 'Sem reserva de retorno'):
            self.recall(fleet['id'])
        self.reserve(fleet['id'], fleet['fuel_reserve'])
        arrival = self.recall(fleet['id'])['arrival_at']
        with self.assertRaisesRegex(DataValidationError, 'já comprometidos'):
            self.recall(fleet['id'])
        going = self.fleet(fleet['id'])
        self.assertEqual((going['status'], going['mission'], going['target_planet_index']), ('TRANSIT', 'MOVE', None))
        self.assertEqual(going['fuel_reserve'], fleet['fuel_reserve'] - fleet['fuel_cost'])
        self.settle(arrival)
        home, s = self.fleet(fleet['id']), self.snapshot()
        self.assertEqual((home['status'], home['x'], home['y']), ('ARRIVED', s['system_x'], s['system_y']))
        self.assertEqual(self.dispatch(ship, s['system_x'] + 1, s['system_y'], planet_id=self.home)['status'], 'TRANSIT')

    def test_the_colony_gives_the_next_order_and_pays_for_it(self):
        ship, fleet, colony = self.found()
        x, y = colony['x'] + 1, colony['y']
        with self.assertRaisesRegex(DataValidationError, 'recursos locais insuficientes: Combustível iônico'):
            self.dispatch(ship, x, y, planet_id=colony['id'])
        self.run_engine(lambda e: e.state.stocks.update(ion_fuel=1000), colony['id'])
        move = self.dispatch(ship, x, y, planet_id=colony['id'])
        self.assertEqual(self.snapshot()['stocks_by_planet'][colony['id']]['ion_fuel'], 1000 - 2 * move['fuel_cost'])
        self.settle(move['arrival_at'])
        self.assertEqual([(f['id'], f['x'], f['y']) for f in self.snapshot()['fleets']], [(move['id'], x, y)])

    def test_the_ships_stand_on_the_colony_and_nowhere_else(self):
        ship, _, colony = self.found()
        here = lambda planet: self.run_engine(lambda e: [s['id'] for s in local_defenders(e, planet)])
        self.assertEqual((here(colony['id']), here(self.home)), ([ship], []))

    def test_a_fleet_saved_by_the_version_before_works(self):
        ship, fleet, colony = self.found()
        # What d4131bd leaves in the database after a colony: the target on the fleet and no planet for it.
        with Session(self.db) as session, session.begin():
            row = session.get(m.Fleet, UUID(fleet['id']))
            row.mission, row.target_planet_index, row.colonization_population = 'COLONIZE', colony['planet_index'], 20
            row.colonization_origin_planet_id = UUID(self.home)
            progress = session.get(m.EmpireProgress, self.empire_id)
            progress.payload = {**progress.payload, 'fleet_planets': {fleet['id']: None}}
        self.run_engine(lambda e: e.state.stocks.update(ion_fuel=1000), colony['id'])
        preview = self.dispatch(ship, colony['x'] + 1, colony['y'], planet_id=colony['id'], preview=True)
        self.assertEqual(preview['origin'], [colony['x'], colony['y']])
        self.settle(self.recall(fleet['id'])['arrival_at'])
        self.assertEqual(self.fleet(fleet['id'])['status'], 'ARRIVED')
        self.assertEqual(self.run_engine(lambda e: [s['id'] for s in local_defenders(e, self.home)]), [ship])

    def test_the_answer_names_the_planet_of_the_ships(self):
        target = self.second_world_at_home()
        ship, _, colony = self.found(target)
        stay = self.ready_ship()
        s = self.snapshot()
        names = [p.name for p in generate_system(s['seed'], s['system_x'], s['system_y'], self.catalog).planets]
        def order(ids, planet):
            data = {'ship_ids': ids, 'mission': 'MOVE', 'x': s['system_x'] + 1, 'y': s['system_y']}
            return self.store.transaction(self.empire_id, lambda session, empire, e: self.store.dispatch(session, empire, e, data), planet)
        with self.assertRaisesRegex(DataValidationError, f'estão em {names[target[2]]}\\. Selecione esse planeta'):
            order([ship], self.home)
        with self.assertRaisesRegex(DataValidationError, f'estão em {names[0]}\\. Selecione esse planeta'):
            order([stay], colony['id'])
        with self.assertRaisesRegex(DataValidationError, 'planetas diferentes: .*Dê uma ordem em cada planeta'):
            order([ship, stay], self.home)

    def test_ships_in_open_space_are_told_to_go_home_and_can(self):
        ship, s = self.ready_ship(), self.snapshot()
        move = self.dispatch(ship, s['system_x'], s['system_y'], planet_id=self.home)  # Coordinates, no planet.
        self.settle(move['arrival_at'])
        with self.assertRaisesRegex(DataValidationError, 'fora dos seus planetas. Mande a frota delas retornar à origem'):
            self.dispatch(ship, s['system_x'] + 1, s['system_y'], planet_id=self.home)
        self.settle(self.recall(move['id'])['arrival_at'])
        self.assertEqual(self.dispatch(ship, s['system_x'] + 1, s['system_y'], planet_id=self.home)['status'], 'TRANSIT')

    def test_ships_in_open_space_without_reserve_go_home_with_another_fleet(self):
        helper, _, colony = self.found()
        ship, s = self.ready_ship(), self.snapshot()
        home = {'x': s['system_x'], 'y': s['system_y']}
        for x in (home['x'] + 1, home['x']):  # Out and back to the coordinates, on no planet.
            move = self.dispatch(ship, x, home['y'], planet_id=self.home)
            self.settle(move['arrival_at'])
        self.assertEqual(self.fleet(move['id'])['fuel_reserve'], 0)
        with self.assertRaisesRegex(DataValidationError, 'sem reserva para retornar à origem. Traga de um planeta seu em outro sistema'):
            self.dispatch(ship, home['x'] + 1, home['y'], planet_id=self.home)
        with self.assertRaisesRegex(DataValidationError, 'Sem reserva de retorno'):
            self.recall(move['id'])
        # What the answer says to do.
        self.run_engine(lambda e: e.state.stocks.update(ion_fuel=1000), colony['id'])
        reinforce = {**home, 'mission': 'REINFORCE', 'planet_id': colony['id'], 'target_planet_id': self.home}
        self.settle(self.dispatch(helper, **reinforce)['arrival_at'])
        self.settle(self.dispatch(ship, **reinforce, ship_ids=[ship, helper])['arrival_at'])
        self.assertEqual(self.dispatch(ship, home['x'] + 1, home['y'], planet_id=self.home)['status'], 'TRANSIT')

    def defenders(self, planet):
        return self.run_engine(lambda e: [ship['id'] for ship in local_defenders(e, planet)])

    def order_of(self, fleet_id, before=False, **changes):
        """The open order of a fleet, with these changes in its payload; before: in the form that 0373c76 writes."""
        with Session(self.db) as session, session.begin():
            order = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.resolved == False,
                                                                 m.UniverseOrder.payload['fleet_id'].astext == fleet_id))
            payload = {**order.payload, **changes}
            if before:
                payload.pop('departure_planet', None)
                payload['origin_planet'] = self.home
            order.payload = payload
            return payload

    def stock(self, planet, resource='raw_ore'):
        return self.snapshot()['stocks_by_planet'][planet].get(resource, 0)

    def survey_and_back(self, ship, x, y, **changes):
        """Out and back with the home planet selected."""
        survey = self.dispatch(ship, x, y, 'SURVEY', planet_id=self.home)
        self.settle(survey['arrival_at'])
        self.order_of(survey['id'], **changes)
        self.settle(self.fleet(survey['id'])['arrival_at'])
        return self.fleet(survey['id'])

    def test_a_survey_from_the_colony_comes_back_to_the_colony(self):
        ship, fleet, colony = self.found()
        self.reserve(fleet['id'], 500)
        back = self.survey_and_back(ship, colony['x'] + 1, colony['y'])
        self.assertEqual((back['x'], back['y']), (colony['x'], colony['y']))
        self.assertEqual((self.defenders(colony['id']), self.defenders(self.home)), ([ship], []))
        self.assertTrue(self.run_engine(can_colonize))
        self.run_engine(lambda e: e.state.stocks.update(ion_fuel=1000), colony['id'])
        self.assertEqual(self.dispatch(ship, colony['x'] + 1, colony['y'], planet_id=colony['id'])['status'], 'TRANSIT')

    def science_ship(self):
        def research(e):
            for technology in self.catalog.items['technologies']:
                e.state.universe['levels'][technology] = max(1, e.state.universe['levels'].get(technology, 0))
                if technology not in e.state.research['completed']:
                    e.state.research['completed'].append(technology)
                    e.state.research['completed_at'][technology] = e.state.last_updated
            e.state.population_total = 1000
            e.state.districts['solar_field'] = 30
        self.run_engine(research)
        return self.ready_ship('odyssey_hull')

    def test_an_expedition_from_the_colony_brings_its_cargo_to_the_colony(self):
        _, _, colony = self.found()
        ship = self.science_ship()
        there = self.dispatch(ship, 0, 0, 'REINFORCE', planet_id=self.home, target_planet_id=colony['id'])
        self.settle(there['arrival_at'])
        self.reserve(there['id'], 5000)
        out = self.dispatch(ship, colony['x'] + 1, colony['y'], 'EXPEDITION', planet_id=self.home)
        self.settle(out['arrival_at'])
        cargo = self.order_of(out['id'])['cargo']['raw_ore']
        arrival = self.fleet(out['id'])['arrival_at']
        self.settle(arrival - 1)
        home, there = self.stock(self.home), self.stock(colony['id'])
        self.settle(arrival)
        self.assertGreater(cargo, 1)
        self.assertGreaterEqual(self.stock(colony['id']) - there, cargo - .01)
        self.assertLess(self.stock(self.home) - home, cargo / 2)  # One second of production.
        self.assertIn(ship, self.defenders(colony['id']))

    def test_an_order_of_the_version_before_comes_back_to_the_colony_with_its_cargo(self):
        ship, fleet, colony = self.found()
        self.reserve(fleet['id'], 500)
        before = self.stock(colony['id'])
        self.survey_and_back(ship, colony['x'] + 1, colony['y'], before=True, cargo={'raw_ore': 5000})
        self.assertGreaterEqual(self.stock(colony['id']), before + 5000)
        self.assertEqual((self.defenders(colony['id']), self.defenders(self.home)), ([ship], []))

    def in_open_space(self, ship):
        """The ship waits in a system without a planet of the player."""
        home = self.snapshot()
        away = self.dispatch(ship, home['system_x'] + 1, home['system_y'], planet_id=self.home)
        self.settle(away['arrival_at'])
        self.reserve(away['id'], 5000)
        return home['system_x'] + 1, home['system_y']

    def comes_back_to_open_space(self, fleet_id, place, cargo):
        """The planet of origin gets this cargo at the arrival, once, and the fleet stands on no planet."""
        arrival = self.fleet(fleet_id)['arrival_at']
        self.settle(arrival - 1)
        before = self.stock(self.home)
        self.settle(arrival)
        after = self.stock(self.home)
        self.assertAlmostEqual(after - before, cargo, delta=1)  # One second of production.
        self.settle(arrival + 1)
        self.assertAlmostEqual(self.stock(self.home), after, delta=1)
        back = self.fleet(fleet_id)
        self.assertEqual((back['status'], back['x'], back['y']), ('ARRIVED', *place))
        self.assertEqual(self.defenders(self.home), [])
        self.assertIsNone(self.snapshot()['universe']['fleet_planets'][fleet_id])

    def expedition_from_open_space(self, before):
        ship = self.science_ship()
        x, y = self.in_open_space(ship)
        out = self.dispatch(ship, x + 1, y, 'EXPEDITION', planet_id=self.home)
        self.order_of(out['id'], before)
        self.settle(out['arrival_at'])
        cargo = self.order_of(out['id'])['cargo']['raw_ore']
        self.assertGreater(cargo, 5)
        self.comes_back_to_open_space(out['id'], (x, y), cargo)

    def transport_called_back_to_open_space(self, before):
        """No order loads cargo in open space, so the cargo is written on the order of a flight."""
        ship = self.ready_ship()
        x, y = self.in_open_space(ship)
        out = self.dispatch(ship, x + 1, y, 'SURVEY', planet_id=self.home)
        self.order_of(out['id'], before, mission='TRANSPORT', target=self.home, cargo={'raw_ore': 5000})
        self.settle(out['arrival_at'] - 1)
        self.recall(out['id'])
        self.comes_back_to_open_space(out['id'], (x, y), 5000)

    def test_an_expedition_from_open_space_brings_its_cargo_to_the_planet_of_origin(self):
        self.expedition_from_open_space(before=False)

    def test_an_expedition_of_the_version_before_brings_its_cargo_to_the_planet_of_origin(self):
        self.expedition_from_open_space(before=True)

    def test_a_transport_called_back_to_open_space_brings_its_cargo_to_the_planet_of_origin(self):
        self.transport_called_back_to_open_space(before=False)

    def test_a_transport_of_the_version_before_called_back_brings_its_cargo_to_the_planet_of_origin(self):
        self.transport_called_back_to_open_space(before=True)

    def test_a_fleet_recorded_on_the_wrong_planet_is_read_where_it_stands(self):
        ship, fleet, colony = self.found()
        self.reserve(fleet['id'], 500)
        back = self.survey_and_back(ship, colony['x'] + 1, colony['y'])
        def record(**place):
            # What 0373c76 leaves in the database after the return.
            with Session(self.db) as session, session.begin():
                progress = session.get(m.EmpireProgress, self.empire_id)
                progress.payload = {**progress.payload, 'fleet_planets': {back['id']: self.home}}
                for key, value in place.items():
                    setattr(session.get(m.Fleet, UUID(back['id'])), key, value)
        record()
        self.assertEqual((self.defenders(colony['id']), self.defenders(self.home)), ([ship], []))
        self.assertIn('eta_seconds', self.dispatch(ship, colony['x'] + 1, colony['y'], planet_id=colony['id'], preview=True))
        record(x=colony['x'] + 50)
        self.assertEqual((self.defenders(colony['id']), self.defenders(self.home)), ([], []))

    def test_the_map_looks_at_the_ready_ships_as_the_order_does(self):
        x, y, index = self.viable_target()
        def prepare(e):
            e.state.universe['levels']['astrophysics'] = 1
            e._survey(x, y, e.state.last_updated)
            return e.build_ship(now=e.state.last_updated)
        ship = self.run_engine(prepare)
        self.assertEqual(self.on_the_map(x, y, index), NO_SHIP)  # Still in the shipyard.
        self.settle(ship['ready_at'] + 1)
        self.assertEqual(self.snapshot()['fleets'], [])
        self.assertEqual(self.on_the_map(x, y, index), {'eligible': True, 'reason': None})
        self.assertIn('eta_seconds', self.dispatch(ship['id'], x, y, 'COLONIZE', planet_id=self.home, planet_index=index, preview=True))
        move = self.dispatch(ship['id'], x + 1, y, planet_id=self.home)
        self.settle(move['arrival_at'])
        self.assertEqual(self.on_the_map(x, y, index), NO_SHIP)  # Arrived, but on no planet: the order is refused too.
        with self.assertRaisesRegex(DataValidationError, 'deve partir do mundo próprio'):
            self.dispatch(ship['id'], x, y, 'COLONIZE', planet_id=self.home, planet_index=index)

    def test_the_map_does_not_count_a_ship_that_may_not_found_a_colony(self):
        x, y, index = self.viable_target()
        def research(e):
            for technology in ('orbital_engineering', 'military_tier_2'):
                e.state.research['completed'].append(technology)
                e.state.research['completed_at'][technology] = e.state.last_updated
        self.run_engine(research)
        ship = self.ready_ship('vanguard_hull')
        self.run_engine(lambda e: e._survey(x, y, e.state.last_updated))
        self.assertEqual([s['id'] for s in self.snapshot()['ships']], [ship])
        self.assertEqual(self.on_the_map(x, y, index), NO_SHIP)
        with self.assertRaisesRegex(DataValidationError, 'exige exploração ou logística'):
            self.dispatch(ship, x, y, 'COLONIZE', planet_id=self.home, planet_index=index)

    def test_the_map_counts_a_ship_that_stands_on_a_colony(self):
        ship, _, colony = self.found()
        x, y, index = self.second_world_at_home()
        def supply(e):
            e.state.population_total = 100
            e.state.stocks.update(refined_alloy=5000, components=5000, volatiles=5000, ion_fuel=1000)
        self.run_engine(supply, colony['id'])
        self.assertEqual([s['id'] for s in self.snapshot()['ships']], [ship])
        self.assertEqual(self.on_the_map(x, y, index), {'eligible': True, 'reason': None})
        preview = self.dispatch(ship, x, y, 'COLONIZE', planet_id=colony['id'], planet_index=index, preview=True)
        self.assertEqual(preview['origin'], [colony['x'], colony['y']])


if __name__ == '__main__':
    unittest.main()

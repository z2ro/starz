"""A star that was given back is used again, and an order that raises an error is set aside, on PostgreSQL."""
import io
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stdout, redirect_stderr
from threading import Barrier
from time import monotonic, sleep
from unittest.mock import patch
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from starz import api, orders
from starz.data import DataValidationError
from starz.db import models as m
from starz.db.store import epoch, utc
from starz.persistent import lifecycle, routes, stellar
from starz.persistent.service import PersistentStore
from starz.persistent.set_aside import KEY
from starz.progression import effect
from starz.universe import colonization_viability, generate_system, star_count
import test_empire_lifecycle as fixtures
import test_rules_from_war as war_fixtures

DAY = 86400


class Universe(fixtures.Universe):
    def migrate(self, call, revision):
        config = Config('alembic.ini')
        with self.db.begin() as connection:
            config.attributes['connection'] = connection
            call(config, revision)

    def restart(self):
        self.store = PersistentStore(self.db, self.catalog, clock=lambda: self.now[0])


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class ReturnedStar(Universe):
    prepare = fixtures.Stars.prepare
    commission = fixtures.Stars.commission
    wreck = fixtures.Stars.wreck
    act = fixtures.Stars.act
    adopt = fixtures.Stars.adopt
    unit = fixtures.Stars.unit
    tow = fixtures.Stars.tow
    reserve = fixtures.Stars.reserve

    def viable(self, seed, x, y):
        rules = next(iter(self.catalog.items['colonization'].values()))
        return next((index for index, planet in enumerate(generate_system(seed, x, y, self.catalog).planets)
                     if colonization_viability(planet, rules) == 'VIABLE'), None)

    def in_tow(self, meanwhile=lambda: None):
        """The core of a defeated Stargrave of ``a`` on its last leg to the system of its star."""
        single = lambda seed, x, y, catalog: star_count(seed, x, y, catalog) if self.viable(seed, x, y) is not None else 0
        with patch('test_stellar_delivery.star_count', single):
            store, now, self.a, self.b, self.project, self.old, home = self.wreck()
        self.adopt(store, now, self.a, self.b)
        source = self.one(m.StellarSource, m.StellarSource.id == UUID(self.project['source_id']))
        system = self.one(m.StarSystem, m.StarSystem.id == source.origin_system_id)
        self.place = {'system_x': system.x, 'system_y': system.y}
        now[0] = self.act(store, self.a, self.old, 'claim')['complete_at']
        store.tick()
        ready = meanwhile()
        towed = self.tow(self.a, self.old)
        self.arrival = epoch(self.one(m.StellarOperation, m.StellarOperation.id == UUID(towed['operation_id'])).due_at)
        return ready

    def give_back(self):
        self.in_tow()
        self.now[0] = self.arrival
        self.store.tick()
        self.assertEqual(self.unit(self.old).state, 'reinstalled')

    def star(self, actor):
        x, y = self.place['system_x'], self.place['system_y']
        self.store.run(actor, lambda e: e.state.system_knowledge.update({f'{x}:{y}': self.now[0]}))
        return self.store.run(actor, lambda e: e.state.stellar_states[f'{x}:{y}'])

    def settlers(self, actor):
        self.store.run(actor, self.enrich)
        x, y = self.place['system_x'], self.place['system_y']
        index = self.viable(self.state(actor)['seed'], x, y)
        ship = self.ships(actor, 'wayfarer_hull')
        self.star(actor)
        return lambda: self.send(actor, 'COLONIZE', None, ship, x=x, y=y, planet_index=index)

    def build(self, actor, project):
        """The five modules, their delivery and the five phases, all by orders."""
        self.store.run(actor, self.enrich)
        ships = self.ships(actor, 'wayfarer_hull', 'wayfarer_hull')
        made = [self.store.transaction(actor, lambda session, empire, e: stellar.manufacture(session, empire, e, kind, uuid4().hex))
                for kind in stellar.MODULE_KINDS]
        self.now[0] = max(module['complete_at'] for module in made)
        self.store.tick()
        self.store.run(actor, self.enrich)
        self.now[0] = self.send(actor, 'STELLAR_DELIVERY', None, ships, x=self.place['system_x'], y=self.place['system_y'],
                                stellar_project_id=project, module_ids=[module['module_id'] for module in made])['arrival_at']
        self.store.tick()
        for _ in range(5):
            self.now[0] = self.store.transaction(actor, lambda session, empire, e: stellar.start_phase(
                session, empire, e, project, uuid4().hex))['complete_at']
            self.store.tick()
        return self.one(m.StellarUnit, m.StellarUnit.project_id == UUID(project))

    def assert_history(self):
        view = self.store.transaction(self.a, stellar.snapshot)
        project = next(p for p in view['projects'] if p['id'] == self.project['project_id'])
        self.assertEqual((project['status'], project['completed_phases'], len(project['phase_records'])), ('reinstalled', 5, 5))
        old = next(unit for unit in view['units'] if unit['id'] == self.old)
        self.assertEqual((old['state'], old['source_id']), ('reinstalled', self.project['source_id']))

    def assert_new_stargrave(self, actor):
        project = self.reserve(actor, self.place)
        self.assertEqual(project['source_id'], self.project['source_id'])
        self.assertEqual(self.star(self.a)['lifecycle'], 'reserved')
        unit = self.build(actor, project['project_id'])
        self.assertEqual((unit.state, unit.empire_id, str(unit.source_id)), ('operational', actor, self.project['source_id']))
        self.assertNotEqual(str(unit.id), self.old)
        self.assertEqual(self.star(self.a)['lifecycle'], 'absent')
        self.assert_history()

    def test_another_empire_settles_there_and_not_before_the_core_is_back(self):
        settle = self.in_tow(lambda: self.settlers(self.b))
        self.assertLess(self.now[0], self.arrival)
        with self.assertRaisesRegex(DataValidationError, 'Sistema comprometido por operação estelar'):
            settle()
        with self.assertRaisesRegex(DataValidationError, 'Estrela já removida'):
            self.reserve(self.b, self.place)
        self.now[0] = self.arrival
        self.store.tick()
        self.assertEqual(self.star(self.b), {'canonical_star_id': self.project['source_id'], 'present': True, 'reserved': False,
                                             'lifecycle': 'available'})
        self.assert_history()
        self.now[0] = settle()['arrival_at']
        self.store.tick()
        self.assertIn((self.place['system_x'], self.place['system_y']), [(p['x'], p['y']) for p in self.state(self.b)['planets']])
        with self.assertRaisesRegex(DataValidationError, 'habitado'):
            self.reserve(self.a, self.place)

    def test_another_empire_builds_a_stargrave_from_the_same_star(self):
        self.give_back()
        self.assert_new_stargrave(self.b)

    def test_the_old_owner_builds_a_second_stargrave_from_the_same_star(self):
        self.give_back()
        self.assert_new_stargrave(self.a)

    def test_of_two_empires_that_reserve_at_the_same_moment_one_wins(self):
        self.give_back()
        for actor in (self.a, self.b):
            self.store.run(actor, self.enrich)
            self.star(actor)
        barrier = Barrier(2)
        def take(actor):
            barrier.wait(timeout=10)
            try:
                return self.reserve(actor, self.place)['status']
            except DataValidationError as refused:
                return str(refused)
        with ThreadPoolExecutor(2) as pool:
            self.assertCountEqual(pool.map(take, (self.a, self.b)), ['reserved', 'Estrela já reservada.'])
        with Session(self.db) as session, self.assertRaises(IntegrityError):
            held = session.scalar(select(m.StellarProject).where(m.StellarProject.status == 'reserved'))
            session.add(m.StellarProject(id=uuid4(), universe_id=held.universe_id, source_id=held.source_id, empire_id=self.a,
                status='reserved', completed_phases=0, phase_records=[], stocks={}, created_at=utc(1), updated_at=utc(1)))
            session.flush()

    def test_the_end_of_the_next_owner_frees_the_star_and_leaves_the_first_history(self):
        self.give_back()
        before = self.unit(self.old)
        self.reserve(self.b, self.place)
        self.expire(self.a, self.now[0] + 9999 * DAY)
        self.extinguish(self.b)
        self.assertEqual(self.star(self.a)['lifecycle'], 'available')
        self.assertEqual(self.unit(self.old).payload, before.payload)
        self.assert_history()
        self.assertEqual(self.reserve(self.a, self.place)['source_id'], self.project['source_id'])

    def test_wrecks_cores_in_custody_and_relics_are_not_free(self):
        store, now, a, b, project, unit, home = self.wreck()
        self.adopt(store, now, a, b)
        source = self.one(m.StellarSource, m.StellarSource.id == UUID(project['source_id']))
        system = self.one(m.StarSystem, m.StarSystem.id == source.origin_system_id)
        self.place = {'system_x': system.x, 'system_y': system.y}
        def refused(state):
            self.assertEqual(self.unit(unit).state, state)
            self.assertEqual(self.star(b)['lifecycle'], 'absent')
            with self.assertRaisesRegex(DataValidationError, 'Estrela já removida'):
                self.reserve(b, self.place)
            self.migrate(command.downgrade, 'd12000000001-1')
            self.migrate(command.upgrade, 'head')
            self.assertEqual(self.one(m.StellarProject).status, 'commissioned')
        refused('sealed_wreck')
        for action, state in (('claim', 'sealed_wreck'), ('decommission', 'sealed_relic')):
            now[0] = self.act(store, a, unit, action)['complete_at']
            store.tick()
            refused(state)

    def test_the_migration_frees_an_older_return_and_goes_back_with_the_star_in_use(self):
        self.give_back()
        after = self.dump()
        self.migrate(command.downgrade, 'd12000000001-1')
        self.assertEqual(self.one(m.StellarProject).status, 'commissioned')
        self.migrate(command.upgrade, 'head')
        self.assertEqual(self.dump(), after)
        project = self.reserve(self.b, self.place)
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarProject, UUID(project['project_id']))
            old = session.get(m.StellarUnit, UUID(self.old))
            row.status, row.completed_phases = 'commissioned', 5
            session.flush()
            session.add(m.StellarUnit(id=uuid4(), universe_id=row.universe_id, source_id=row.source_id, project_id=row.id, empire_id=self.b,
                                      system_id=old.system_id, state='operational', stocks={}, payload=old.payload, created_at=utc(1)))
        used = self.dump()
        self.migrate(command.downgrade, 'd12000000001-1')
        self.assertEqual({name: rows for name, rows in self.dump().items() if name != 'stellar_project'},
                         {name: rows for name, rows in used.items() if name != 'stellar_project'})
        self.migrate(command.upgrade, 'head')
        self.assertEqual(self.dump(), used)


class Three(Universe):
    """Three empires and what the tests of broken orders share."""
    def setUp(self):
        super().setUp()
        self.a, self.b, self.c = self.player('a', rich=True), self.player('b', rich=True), self.player('c', rich=True)

    def delivery(self, empire, due, *broken):
        """A courier with 50 of ore for the home of this empire, and then for the planets in ``broken``."""
        home = self.home(empire)
        with Session(self.db) as session, session.begin():
            order = m.UniverseOrder(universe_id=session.get(m.Empire, empire).universe_id, empire_id=empire, kind='trade_delivery',
                payload={'deliveries': [[home, {'raw_ore': 50}], *([str(planet), {'raw_ore': 50}] for planet in broken)]}, due_at=utc(due))
            session.add(order)
            session.flush()
            return order.id

    def order(self, identity):
        return self.one(m.UniverseOrder, m.UniverseOrder.id == identity)

    def got(self, empire):
        return sum('Contrato comercial entregue' in text for text in self.reports(empire))

    def main(self, *arguments):
        url = os.environ['PERSISTENT_TEST_DATABASE_URL'] + '?options=-csearch_path%3D' + self.schema
        out = io.StringIO()
        with patch.dict(os.environ, DATABASE_URL=url), patch('starz.orders.time', lambda: self.now[0]), redirect_stdout(out), redirect_stderr(out):
            return orders.main([str(argument) for argument in arguments]), out.getvalue()

    def play(self, places, *owners):
        """Six good deliveries and broken ones at these places among them. Three heartbeats, a restart and three more."""
        start = self.now[0]
        good = [self.delivery(empire, start + 10 * index + 5) for index, empire in enumerate((self.a, self.b, self.c) * 2)]
        broken = [self.delivery(empire, start + 10 * place, uuid4()) for place, empire in zip(places, owners)]
        broken = [str(identity) for identity in broken]
        self.now[0] = start + 100
        with self.assertLogs('starz.orders', 'ERROR') as log:
            for _ in range(3):
                self.store.tick()
        self.assertEqual(len(log.records), len(broken))
        for record, identity in zip(log.records, broken):
            self.assertIn(identity, record.getMessage())
            self.assertIsNotNone(record.exc_info)
        self.assertEqual([self.got(empire) for empire in (self.a, self.b, self.c)], [2, 2, 2])
        before = self.dump()['universe_order']
        self.restart()
        self.now[0] += 100
        with self.assertNoLogs('starz.orders', 'ERROR'):
            for _ in range(3):
                self.store.tick()
        self.assertEqual(self.dump()['universe_order'], before)
        self.assertTrue(all(self.order(identity).resolved for identity in good))
        for identity in broken:
            row = self.order(UUID(identity))
            self.assertFalse(row.resolved)
            self.assertIn('AttributeError', row.payload[KEY]['error'])
        self.assertTrue(all(self.empire(empire).last_updated == utc(self.now[0]) for empire in (self.a, self.b, self.c)))
        return broken

    def transport(self):
        """A transport from a to b whose arrival raises an error after the cargo was credited."""
        ship = self.ships(self.a, 'wayfarer_hull')
        sent = self.send(self.a, 'TRANSPORT', self.home(self.b), ship, {'components': 7})
        self.now[0] = sent['arrival_at']
        with patch('starz.persistent.service.wording.cargo', side_effect=KeyError('broken')), self.assertLogs('starz.orders', 'ERROR'):
            for _ in 'abcd':
                self.store.tick()
        order = self.one(m.UniverseOrder, m.UniverseOrder.kind == 'mission')
        self.assertIn(KEY, order.payload)
        fleet, = self.state(self.a)['fleets']
        self.assertEqual((fleet['id'], fleet['status']), (sent['id'], 'ARRIVED'))
        self.assertFalse(any('Carga recebida' in text for text in self.reports(self.b)))
        return ship, sent, order.id


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class BrokenOrders(Three):
    def test_the_broken_order_is_the_first(self):
        self.play([0], self.a)

    def test_the_broken_order_is_in_the_middle(self):
        self.play([3], self.b)

    def test_the_broken_order_is_the_last(self):
        self.play([9], self.c)

    def test_two_broken_orders_of_one_empire(self):
        self.play([1, 4], self.a, self.a)

    def test_the_end_of_an_empire_ends_its_broken_order_and_stops_nobody(self):
        broken, = self.play([3], self.b)
        good = self.delivery(self.c, self.now[0] + 5)
        self.now[0] += 10
        self.extinguish(self.b)
        self.assertTrue(self.order(UUID(broken)).resolved)
        self.assertTrue(self.order(good).resolved)
        self.assertIn('Ordens postas de lado: 0', self.main()[1])

    def test_the_administrator_sees_the_order_and_repeats_it(self):
        broken, = self.play([3], self.b)
        code, text = self.main()
        self.assertEqual(code, 0)
        self.assertIn(f'{broken}  trade_delivery  b  venceu', text)
        self.assertIn('Ordens postas de lado: 1', text)
        with self.assertLogs('starz.orders', 'ERROR') as log:  # Nothing was repaired: it is set aside again.
            self.assertEqual(self.main('repeat', broken)[0], 0)
            self.store.tick()
            self.store.tick()
        self.assertEqual(len(log.records), 1)
        with Session(self.db) as session, session.begin():
            row = session.get(m.UniverseOrder, UUID(broken))
            row.payload = {**row.payload, 'deliveries': row.payload['deliveries'][:1]}
        self.now[0] += 50
        self.assertIn('devolvida ao próximo heartbeat', self.main('repeat', broken)[1])
        self.store.tick()
        self.store.tick()
        self.assertEqual((self.got(self.b), self.order(UUID(broken)).resolved), (3, True))
        self.assertIn('Ordens postas de lado: 0', self.main()[1])
        code, text = self.main('repeat', broken)
        self.assertEqual(code, 1)
        self.assertIn('Nenhuma ordem posta de lado', text)

    def test_a_refused_request_does_not_write_the_log_and_the_next_heartbeat_does(self):
        broken = self.delivery(self.a, self.now[0] + 5, uuid4())
        self.delivery(self.c, self.now[0] + 6)  # The end of its savepoint is not the end of the transaction.
        self.now[0] += 10
        with self.assertNoLogs('starz.orders', 'ERROR'), self.assertRaises(DataValidationError):
            self.store.run(self.b, lambda e: e.build('unknown', now=e.state.last_updated))
        self.assertNotIn(KEY, self.order(broken).payload)
        with self.assertLogs('starz.orders', 'ERROR') as log:
            self.store.tick()
            self.state(self.b)
        self.assertEqual(len(log.records), 1)

    def test_after_a_broken_order_the_same_transaction_goes_on_from_the_database(self):
        ship = self.ships(self.a, 'wayfarer_hull')
        self.now[0] = self.send(self.a, 'TRANSPORT', self.home(self.b), ship, {'components': 7})['arrival_at']
        with patch('starz.persistent.service.wording.cargo', side_effect=KeyError('broken')), self.assertLogs('starz.orders', 'ERROR'):
            self.state(self.b)
        self.assertEqual(self.empire(self.b).last_updated, utc(self.now[0]))

    def test_a_connection_that_dies_sets_nothing_aside(self):
        start = self.now[0]
        good = [self.delivery(empire, start + index + 1) for index, empire in enumerate((self.a, self.b, self.c))]
        before = self.dump()
        self.now[0] += 10
        resolve, seen = self.store.resolve, []
        def die(session, order, engines):
            resolve(session, order, engines)
            seen.append(order.id)
            if len(seen) == 2:
                pid = session.scalar(select(func.pg_backend_pid()))
                with self.admin.begin() as other:
                    other.execute(text('SELECT pg_terminate_backend(:pid)'), {'pid': pid})
                session.execute(text('SELECT 1'))
        with patch.object(self.store, 'resolve', die), self.assertNoLogs('starz.orders', 'ERROR'), self.assertRaises(DBAPIError):
            self.store.tick()
        self.assertEqual(seen, good[:2])
        self.assertEqual(self.dump(), before)
        self.store.tick()
        self.assertEqual([self.got(empire) for empire in (self.a, self.b, self.c)], [1, 1, 1])

    def test_a_deadlock_sets_nothing_aside_and_a_refused_row_does(self):
        def fail(sql):
            return patch.object(self.store, 'resolve', lambda session, order, engines: session.execute(text(sql)))
        order = self.delivery(self.a, self.now[0] + 1)
        self.now[0] += 10
        before = self.dump()
        with fail("DO $$ BEGIN RAISE EXCEPTION 'x' USING ERRCODE = 'deadlock_detected'; END $$"), self.assertRaises(DBAPIError):
            self.store.tick()
        self.assertEqual(self.dump(), before)
        with fail("UPDATE planet_stock SET amount = -1"), self.assertLogs('starz.orders', 'ERROR'):
            self.store.tick()
        self.assertIn('IntegrityError', self.order(order).payload[KEY]['error'])

    def test_the_fleet_of_a_broken_order_waits_with_its_cargo_until_the_order_is_repeated(self):
        ship, sent, order = self.transport()
        with self.assertRaisesRegex(DataValidationError, 'Frota retida'):
            self.send(self.a, 'MOVE', None, ship, x=1, y=1)
        mission, = self.store.transaction(self.a, self.store.overview)['missions']
        self.assertEqual((mission['id'], mission['cargo'], KEY in mission), (str(order), {'components': 7}, False))
        self.now[0] += 3600
        self.main('repeat', order)
        for _ in range(2):
            self.store.tick()
        self.assertEqual(sum('Carga recebida' in text for text in self.reports(self.b)), 1)
        self.assertEqual(self.state(self.a)['fleets'][0]['arrival_at'], self.now[0] + sent['arrival_at'] - sent['departure_at'])

    def test_the_player_calls_the_fleet_of_a_broken_order_back(self):
        ship, sent, order = self.transport()
        self.now[0] += 30 * DAY
        back = self.store.transaction(self.a, lambda session, empire, e: self.store.recall(session, empire, e, sent['id']))
        self.assertEqual(back['arrival_at'], self.now[0] + sent['arrival_at'] - sent['departure_at'])
        self.now[0] = back['arrival_at']
        self.store.tick()
        self.assertIn('Ordens postas de lado: 0', self.main()[1])
        self.assertTrue(any('Frota retornou' in text for text in self.reports(self.a)))
        self.send(self.a, 'MOVE', None, ship, x=1, y=1)

    def places(self):
        """Free and viable planets, each in a system of its own."""
        seed, rules = self.state(self.a)['seed'], next(iter(self.catalog.items['colonization'].values()))
        for x in range(-9, 10):
            for y in range(-9, 10):
                if self.one(m.StarSystem, m.StarSystem.x == x, m.StarSystem.y == y) is None:
                    index = next((index for index, planet in enumerate(generate_system(seed, x, y, self.catalog).planets)
                                  if colonization_viability(planet, rules) == 'VIABLE'), None)
                    if index is not None:
                        yield x, y, index

    def colonize(self, place, ship):
        x, y, index = place
        self.store.run(self.a, lambda e: e.state.system_knowledge.update({f'{x}:{y}': self.now[0]}))
        return self.send(self.a, 'COLONIZE', None, ship, x=x, y=y, planet_index=index)

    def test_a_colony_that_was_not_founded_counts_for_the_limit(self):
        first, second, third = self.ships(self.a, *['wayfarer_hull'] * 3)
        places = self.places()
        limit = lambda count: patch('starz.simulation.effect', lambda catalog, state, key: count if key == 'colonies' else effect(catalog, state, key))
        with limit(1):
            self.now[0] = self.colonize(next(places), [first])['arrival_at']
            with patch('starz.simulation.Engine._found_colony', side_effect=DataValidationError('broken')), self.assertLogs('starz.orders', 'ERROR'):
                self.store.tick()
                with self.assertRaisesRegex(DataValidationError, 'limite de colônias'):
                    self.colonize(next(places), [second])
            self.main('repeat', self.one(m.UniverseOrder, m.UniverseOrder.kind == 'mission').id)
            self.store.tick()
            self.assertEqual(len(self.state(self.a)['planets']), 2)
            with self.assertRaisesRegex(DataValidationError, 'limite de colônias'):
                self.colonize(next(places), [second])
        with limit(2):  # The fleet of the founded colony does not count a second time.
            self.now[0] = self.colonize(next(places), [second])['arrival_at']
            self.store.tick()
            self.assertEqual(len(self.state(self.a)['planets']), 3)
            with self.assertRaisesRegex(DataValidationError, 'limite de colônias'):
                self.colonize(next(places), [third])

    def test_a_colony_that_cannot_be_founded_does_not_stop_its_empire(self):
        x, y, index = next(self.places())
        ship = self.ships(self.a, 'wayfarer_hull')
        self.store.run(self.a, lambda e: e.state.system_knowledge.update({f'{x}:{y}': self.now[0]}))
        sent = self.send(self.a, 'COLONIZE', None, ship, x=x, y=y, planet_index=index)
        good = self.delivery(self.a, sent['arrival_at'] + 5)
        with Session(self.db) as session, session.begin():
            system = m.StarSystem(universe_id=session.get(m.Empire, self.b).universe_id, x=x, y=y, created_at=utc(1))
            session.add(system)
            session.flush()
            taken = m.Planet(system_id=system.id, planet_index=index, empire_id=self.b, population_total=5, created_at=utc(1000),
                             last_updated=utc(self.now[0]))
            session.add(taken)
            session.flush()
            taken = taken.id
        self.now[0] = sent['arrival_at'] + 10
        with self.assertLogs('starz.orders', 'ERROR') as log:
            for _ in 'abcd':
                self.store.tick()
        self.assertEqual(len(log.records), 1)
        self.assertIn('planeta já colonizado', log.records[0].getMessage())
        self.assertTrue(self.order(good).resolved)
        self.assertEqual((self.empire(self.a).last_updated, len(self.state(self.a)['planets'])), (utc(self.now[0]), 1))
        with Session(self.db) as session, session.begin():
            planet = session.get(m.Planet, taken)
            for model in (m.PlanetStock, m.District, m.PlanetDefenseState):
                for row in session.scalars(select(model).where(model.planet_id == taken)):
                    session.delete(row)
            planet.empire_id, planet.population_total = None, 0
        self.now[0] += 60
        self.main('repeat', log.records[0].getMessage().split()[1])
        for _ in range(4):
            self.store.tick()
        self.assertIn(str(taken), [planet['id'] for planet in self.state(self.a)['planets']])

    def test_an_empire_that_cannot_be_brought_forward_does_not_stop_the_others(self):
        with Session(self.db) as session, session.begin():
            home = session.get(m.Empire, self.a).home_planet_id
            session.add(m.District(planet_id=home, district_id='no_such_district', level=1))
        good = self.delivery(self.b, self.now[0] + 5)
        def heartbeats():
            failures = 0
            for _ in range(4):
                self.now[0] += 10
                try:
                    self.store.tick()
                except DataValidationError as error:
                    self.assertIn(str(self.a), error.__notes__[0])
                    failures += 1
            return failures
        self.assertEqual(heartbeats(), 1)
        self.assertTrue(self.order(good).resolved)
        self.assertGreater(self.empire(self.c).last_updated, utc(self.now[0] - 30))
        self.restart()
        self.assertEqual(heartbeats(), 1)

    def test_a_broken_attack_does_not_dispute_an_orbit_for_ever(self):
        from starz.persistent.stellar_custody import _hostile_arrival_due
        ship = self.ships(self.b, 'vanguard_hull')
        self.war_in_database(self.a, self.b)
        with Session(self.db) as session, session.begin():
            for empire in (self.a, self.b):
                session.get(m.Empire, empire).protection_ended_at = utc(1)
        self.now[0] = self.send(self.b, 'ATTACK', self.home(self.a), ship)['arrival_at']
        with Session(self.db) as session:
            order = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'mission'))
            planet = session.get(m.Planet, UUID(order.payload['target']))
            row = m.StellarUnit(planet_id=planet.id, system_id=planet.system_id, universe_id=order.universe_id)
            empire = session.get(m.Empire, self.a)
            e = self.store.engines(session, empire.universe_id, self.now[0], only={self.a})[str(self.a)]
            self.assertTrue(_hostile_arrival_due(self.store, session, empire, e, row))
            order.payload = {**order.payload, KEY: {'at': 1, 'error': 'x'}}
            self.assertFalse(_hostile_arrival_due(self.store, session, empire, e, row))

    def test_a_salvo_that_was_set_aside_is_not_on_its_way(self):
        self.arm(self.a)
        self.war_in_database(self.a, self.b)
        with Session(self.db) as session, session.begin():
            session.get(m.Empire, self.b).protection_ended_at = utc(1)
        arrival = self.missiles(self.a, self.home(self.b))['arrival_at']
        strikes = lambda: [len(self.store.transaction(empire, self.store.overview)['defenses']['strikes']) for empire in (self.a, self.b)]
        self.assertEqual(strikes(), [1, 1])
        self.now[0] = arrival
        with patch.object(self.store, 'resolve', side_effect=KeyError('broken')), self.assertLogs('starz.orders', 'ERROR'):
            self.store.tick()
        self.assertEqual(strikes(), [0, 0])

    def test_a_repeat_waits_for_the_universe_and_sees_what_happened_meanwhile(self):
        broken, = self.play([3], self.b)
        database = create_engine(self.db.url, connect_args={'options': '-csearch_path=' + self.schema, 'application_name': self.schema})
        self.addCleanup(database.dispose)
        with ThreadPoolExecutor(1) as pool:
            with Session(self.db) as session, session.begin():
                self.store.lock(session)
                session.get(m.UniverseOrder, UUID(broken)).resolved = True
                session.flush()
                given = pool.submit(orders.repeat, database, UUID(broken), self.now[0])
                end = monotonic() + 20
                with self.admin.connect() as other:
                    while not other.scalar(text("SELECT count(*) FROM pg_stat_activity WHERE application_name = :name AND wait_event_type = 'Lock'"),
                                           {'name': self.schema}):
                        self.assertLess(monotonic(), end)
                        other.rollback()
                        sleep(.02)
            self.assertFalse(given.result(timeout=20))
        self.assertIn(KEY, self.order(UUID(broken)).payload)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class ExtinctionAmongFaults(Three):
    """``b`` becomes extinct while something is broken. ``c`` has nothing to do with it and plays on."""
    def break_empire(self, empire):
        with Session(self.db) as session, session.begin():
            session.add(m.District(planet_id=session.get(m.Empire, empire).home_planet_id, district_id='no_such_district', level=1))

    def repair(self, empire):
        with Session(self.db) as session, session.begin():
            session.delete(session.get(m.District, (session.get(m.Empire, empire).home_planet_id, 'no_such_district')))

    def heartbeats(self, broken=None):
        """Three after each of two starts, each with an order and a request of ``c``. Only a broken empire may complain, once per start."""
        for _ in range(2):
            self.restart()
            complaints = []
            for _ in range(3):
                self.now[0] += 10
                good = self.delivery(self.c, self.now[0] - 5)
                try:
                    self.store.tick()
                except DataValidationError as error:
                    complaints += error.__notes__
                self.assertTrue(self.order(good).resolved)
                self.assertEqual(self.state(self.c)['last_updated'], self.now[0])
            self.assertEqual([str(broken) in note for note in complaints], [True] if broken else [])

    def end_b(self, broken=None):
        self.expire(self.b, self.now[0] + 1)
        self.heartbeats(broken)
        self.assertIsNotNone(self.empire(self.b).extinct_at)

    def aside(self):
        with Session(self.db) as session:
            return list(session.scalars(select(m.UniverseOrder.id).where(m.UniverseOrder.payload.has_key(KEY))))

    def count(self, empire, words):
        return sum(words in line for line in self.reports(empire))

    def comes_home(self, sent, arrival):
        """The fleet of ``a`` and its cargo are at home at this instant, and once."""
        self.now[0] = arrival - 1
        before = self.state(self.a)['stocks']['fusion_fuel']
        self.now[0] = arrival
        self.assertAlmostEqual(self.state(self.a)['stocks']['fusion_fuel'] - before, 100, delta=5)
        self.store.tick()
        self.assertEqual(self.count(self.a, 'Frota retornou'), 1)
        self.assertIn('Ordens postas de lado: 0', self.main()[1])
        self.assertEqual(self.one(m.UniverseOrder, m.UniverseOrder.kind == 'mission', m.UniverseOrder.resolved == False), None)
        self.now[0] += 60
        self.send(self.a, 'MOVE', None, sent['ship_ids'], x=1, y=1)

    def broken_owner(self, due):
        """``a`` is broken with a transport to ``b``, set aside or still on its way. Then ``b`` ends."""
        ship = self.ships(self.a, 'wayfarer_hull')
        sent = self.send(self.a, 'TRANSPORT', self.home(self.b), ship, {'fusion_fuel': 100})
        order = self.one(m.UniverseOrder, m.UniverseOrder.kind == 'mission').id
        self.break_empire(self.a)
        if due:
            self.now[0] = sent['arrival_at']
            with self.assertLogs('starz.orders', 'ERROR') as log:
                self.heartbeats(self.a)
            self.assertEqual(len(log.records), 1)
        else:
            self.assertGreater(sent['arrival_at'], self.now[0] + 61)
        with self.assertNoLogs('starz.orders', 'ERROR'):
            self.end_b(self.a)
        if not due:
            self.assertNotIn(KEY, self.order(order).payload)
            self.now[0] = sent['arrival_at']
            with self.assertLogs('starz.orders', 'ERROR') as log:
                self.heartbeats(self.a)
            self.assertEqual(len(log.records), 1)
        row = self.order(order)
        self.assertEqual((KEY in row.payload, row.resolved, row.payload['cargo']), (True, False, {'fusion_fuel': 100}))
        self.assertIsNotNone(self.one(m.Fleet, m.Fleet.id == UUID(sent['id'])))
        self.repair(self.a)
        return sent, order

    def test_a_broken_empire_whose_order_was_set_aside_and_the_administrator_repeats_it(self):
        sent, order = self.broken_owner(due=True)
        self.main('repeat', order)
        self.store.tick()
        self.assertEqual(self.count(self.a, 'O império b foi extinto'), 1)
        self.comes_home(sent, self.now[0] + sent['arrival_at'] - sent['departure_at'])

    def test_a_broken_empire_whose_order_is_on_its_way_and_the_player_calls_the_fleet_back(self):
        sent, order = self.broken_owner(due=False)
        back = self.store.transaction(self.a, lambda session, empire, e: self.store.recall(session, empire, e, sent['id']))
        self.comes_home(sent, back['arrival_at'])
        self.assertEqual(self.count(self.a, 'foi extinto'), 0)

    def test_an_empire_repaired_before_the_arrival_turns_back_without_the_administrator(self):
        ship = self.ships(self.a, 'wayfarer_hull')
        sent = self.send(self.a, 'TRANSPORT', self.home(self.b), ship, {'fusion_fuel': 100})
        self.break_empire(self.a)
        self.end_b(self.a)
        self.repair(self.a)
        self.now[0] = sent['arrival_at']
        self.store.tick()
        self.comes_home(sent, 2 * sent['arrival_at'] - sent['departure_at'])

    def test_an_order_that_cannot_turn_back_waits_and_the_other_of_its_empire_turns_back_on_arrival(self):
        ships = self.ships(self.a, 'wayfarer_hull', 'wayfarer_hull')
        planet = self.home(self.b)
        broken = self.send(self.a, 'TRANSPORT', planet, ships[:1], {'components': 7})
        with Session(self.db) as session, session.begin():
            row = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'mission'))
            order, whole = row.id, row.payload
            row.payload = {key: value for key, value in whole.items() if key != 'fuel'}
        good = self.send(self.a, 'TRANSPORT', planet, ships[1:], {'fusion_fuel': 100})
        self.end_b()
        self.assertEqual([(row.resolved, row.payload['mission']) for row in self.missions()], [(False, 'TRANSPORT')] * 2)
        self.now[0] = good['arrival_at']
        with self.assertLogs('starz.orders', 'ERROR') as log:
            self.heartbeats()
        self.assertEqual((len(log.records), self.aside()), (1, [order]))
        self.assertEqual(self.count(self.a, 'O império b foi extinto'), 1)
        with Session(self.db) as session, session.begin():
            row = session.get(m.UniverseOrder, order)
            row.payload = {**row.payload, 'fuel': whole['fuel']}
        self.main('repeat', order)
        self.store.tick()
        self.assertEqual(self.count(self.a, 'O império b foi extinto'), 2)
        self.assertCountEqual([row.payload['cargo'] for row in self.missions() if row.payload['mission'] == 'RETURN'],
                              [{'components': 7}, {'fusion_fuel': 100}])
        self.now[0] += 2 * (broken['arrival_at'] - broken['departure_at'])
        self.assertEqual(self.count(self.a, 'Frota retornou'), 2)

    def missions(self):
        with Session(self.db) as session:
            return list(session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'mission')))

    def test_a_broken_order_of_a_whole_empire_ends_with_the_extinction(self):
        ship, sent, order = self.transport()
        self.end_b()
        self.assertTrue(self.order(order).resolved)
        self.assertEqual(self.count(self.a, 'O império b foi extinto'), 1)
        self.assertEqual(self.one(m.UniverseOrder, m.UniverseOrder.payload['mission'].astext == 'RETURN').payload['cargo'], {'components': 7})
        self.assertEqual(self.main('repeat', order)[0], 1)

    def test_the_old_planet_has_a_new_owner_when_the_orders_are_repeated(self):
        self.arm(self.a)
        ship = self.ships(self.a, 'wayfarer_hull')
        planet = self.home(self.b)
        self.war_in_database(self.a, self.b)
        self.war_in_database(self.a, self.c)
        with Session(self.db) as session, session.begin():
            for empire in (self.a, self.b, self.c):
                session.get(m.Empire, empire).protection_ended_at = utc(1)
        arrivals = self.send(self.a, 'TRANSPORT', planet, ship, {'fusion_fuel': 100})['arrival_at'], self.missiles(self.a, planet)['arrival_at']
        self.break_empire(self.a)
        self.end_b(self.a)
        with Session(self.db) as session, session.begin():
            session.get(m.Planet, UUID(planet)).empire_id = self.c
        self.break_empire(self.c)  # The new owner has nothing to do with these orders.
        self.repair(self.a)
        self.now[0] = max(self.now[0], *arrivals)
        for order in self.aside():
            self.main('repeat', order)
        with Session(self.db) as session:
            self.assertEqual([self.store.parties(session, order) for order in session.scalars(select(m.UniverseOrder).where(
                m.UniverseOrder.kind.in_(('mission', 'strategic_missile'))))], [{self.a}, {self.a}])
        with self.assertNoLogs('starz.orders', 'ERROR'), self.assertRaises(DataValidationError):  # Only of the empire of c.
            self.store.tick()
        self.repair(self.c)
        self.assertEqual((self.count(self.a, 'retorna à origem'), self.count(self.a, 'Mísseis autodestruídos: o império b foi extinto')), (1, 1))
        self.assertEqual((self.count(self.c, 'Carga recebida'), self.count(self.c, 'Batalha')), (0, 0))

    def test_an_order_that_cannot_be_read_stays_as_it_is(self):
        home = self.home(self.b)
        good = {'mission': 'ATTACK', 'fleet_id': str(uuid4()), 'target': home}
        payloads = [('strategic_missile', {'target': 'not-an-id', 'origin_planet': home, 'count': 1}),
                    ('strategic_missile', {'target': 7, 'origin_planet': home, 'count': 1}),
                    ('mission', {'target': home, 'combat': None}),
                    ('mission', {**good, 'combat': None}), ('mission', {**good, 'combat': {'target_stellar_id': 'x'}}),
                    ('trade_delivery', {}), ('trade_delivery', {'deliveries': [[home, {'raw_ore': 'x'}], [self.home(self.a), {}]]})]
        def add(due):
            with Session(self.db) as session, session.begin():
                rows = [m.UniverseOrder(id=uuid4(), universe_id=session.get(m.Empire, self.a).universe_id, empire_id=self.a, kind=kind,
                                        payload=payload, due_at=utc(due), resolved=False) for kind, payload in payloads]
                session.add_all(rows)
                return [row.id for row in rows]
        aside = add(self.now[0])
        with self.assertLogs('starz.orders', 'ERROR') as log:
            self.store.tick()
        self.assertEqual(len(log.records), len(payloads))
        coming = add(self.now[0] + 9999)
        before = [(self.order(identity).payload, False) for identity in aside + coming]
        with self.assertLogs('starz.orders', 'ERROR') as log:
            self.expire(self.b, self.now[0])
            self.store.tick()
        self.assertIsNotNone(self.empire(self.b).extinct_at)
        # One entry for each order whose target cannot be read: the first five, twice.
        unread = aside[:5] + coming[:5]
        self.assertCountEqual([line.split(' ')[1] for line in (record.getMessage() for record in log.records)], map(str, unread))
        self.assertTrue(all('target that cannot be read' in record.getMessage() and record.exc_info for record in log.records))
        later = self.player('later')
        with self.assertNoLogs('starz.orders', 'ERROR'):  # The next extinction meets the same orders.
            self.expire(later, self.now[0])
            self.store.tick()
        self.assertIsNotNone(self.empire(later).extinct_at)
        self.assertEqual([(self.order(identity).payload, self.order(identity).resolved) for identity in aside + coming], before)
        self.now[0] += 9999
        with self.assertLogs('starz.orders', 'ERROR') as log:
            self.heartbeats()
        self.assertEqual(len(log.records), len(payloads))

    def test_the_contract_of_a_broken_empire_is_paid_back_after_the_repair(self):
        with Session(self.db) as session, session.begin():
            homes = [str(session.get(m.Empire, empire).home_planet_id) for empire in (self.a, self.b)]
            session.add(m.UniverseOrder(universe_id=session.get(m.Empire, self.a).universe_id, empire_id=self.b, kind='trade_delivery',
                payload={'deliveries': [[homes[0], {'raw_ore': 9}], [homes[1], {'fusion_fuel': 90}]]}, due_at=utc(self.now[0])))
        self.break_empire(self.a)
        with self.assertLogs('starz.orders', 'ERROR') as log:
            self.end_b(self.a)
        self.assertEqual(len(log.records), 2)  # The contract, and then what it gives back.
        waiting = self.one(m.UniverseOrder, m.UniverseOrder.kind == 'trade_delivery', m.UniverseOrder.resolved == False)
        (planet, goods), = waiting.payload['deliveries']
        self.assertEqual((planet, waiting.empire_id), (homes[0], self.a))
        self.assertAlmostEqual(goods['fusion_fuel'], 100)
        self.repair(self.a)
        self.main('repeat', waiting.id)
        self.store.tick()
        self.assertEqual(self.count(self.a, 'Contrato desfeito'), 1)

    def failing(self):
        """An extinction that raises an error after its last write."""
        extinguish = lifecycle.extinguish
        def fail(store, session, account, now):
            extinguish(store, session, account, now)
            rows = session.scalars(select(m.Empire)).all()  # Held by the traceback, as they are before the rollback.
            raise RuntimeError(f'broken with {len(rows)} empires')
        return patch.object(lifecycle, 'extinguish', fail)

    def test_an_extinction_that_fails_is_undone_logged_once_and_tried_again_after_a_restart(self):
        ship = self.ships(self.a, 'wayfarer_hull')
        self.send(self.a, 'TRANSPORT', self.home(self.b), ship, {'fusion_fuel': 100})
        for empire in (self.a, self.b, self.c):
            self.state(empire)
        self.expire(self.b, self.now[0])
        before = self.dump()
        for start in range(2):
            with self.failing(), self.assertLogs('starz.orders', 'ERROR') as log:
                with self.assertRaises(DataValidationError):  # Also when the first who meets it is refused.
                    self.store.run(self.c, lambda e: e.build('unknown', now=e.state.last_updated))
                for _ in range(3):
                    self.store.tick()
                    self.assertEqual(self.dump(), before)
            self.assertEqual(len(log.records), 1)
            self.assertIn(f'Empire {self.b} cannot become extinct', log.records[0].getMessage())
            self.assertIsNotNone(log.records[0].exc_info)
            self.restart()
        with self.failing(), self.assertLogs('starz.orders', 'ERROR') as log:
            self.heartbeats()
        self.assertEqual(len(log.records), 2)  # One for each start.
        self.assertIsNone(self.empire(self.b).extinct_at)
        self.restart()
        self.store.tick()
        self.assertIsNotNone(self.empire(self.b).extinct_at)
        self.assertEqual(self.count(self.a, 'O império b foi extinto'), 1)

    def test_after_an_extinction_that_fails_the_same_transaction_goes_on_from_the_database(self):
        ship = self.ships(self.a, 'wayfarer_hull')
        self.send(self.a, 'TRANSPORT', self.home(self.b), ship, {'fusion_fuel': 100})
        before = self.state(self.b)
        self.expire(self.b, self.now[0])
        with self.failing(), self.assertLogs('starz.orders', 'ERROR'):
            self.assertEqual(self.state(self.b), before)
        self.restart()
        self.now[0] += 10
        self.expire(self.b, self.now[0])
        with self.failing(), self.assertLogs('starz.orders', 'ERROR'):
            self.state(self.a)
        self.assertEqual(self.empire(self.a).last_updated, utc(self.now[0]))

    def test_the_player_of_an_extinction_that_failed_finds_the_old_empire_and_a_new_count(self):
        self.now[0] += 1
        self.expire(self.b, self.now[0])
        self.expire(self.a, self.now[0] + 9999 * DAY)
        self.expire(self.c, self.now[0] + 9999 * DAY)
        with Session(self.db) as session, session.begin():
            session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.empire_id == self.b)).username = 'someone'
        routes.attempts.clear()
        visitor = TestClient(api.app, headers={'x-starz-request': '1'})
        with patch.object(api.app.state, 'store', self.store, create=True):
            with self.failing(), self.assertLogs('starz.orders', 'ERROR'):
                self.store.tick()
                account = visitor.post('/api/auth/login', json={'username': 'someone', 'password': fixtures.PASSWORD})
        self.assertEqual((account.status_code, account.json()['empire_id'], account.json()['extinction_notice_at']), (200, str(self.b), None))
        self.now[0] += 365 * DAY - 1
        self.store.tick()
        self.assertIsNone(self.empire(self.b).extinct_at)
        self.now[0] += 1
        self.store.tick()
        self.assertIsNotNone(self.empire(self.b).extinct_at)

    def test_a_database_that_fails_in_an_extinction_is_no_fault_of_it(self):
        ship = self.ships(self.a, 'wayfarer_hull')
        self.send(self.a, 'TRANSPORT', self.home(self.b), ship, {'fusion_fuel': 100})
        self.expire(self.b, self.now[0])
        before = self.dump()
        def deadlock(*_, **__):
            with Session(self.db) as session:
                session.execute(text("DO $$ BEGIN RAISE EXCEPTION 'x' USING ERRCODE = 'deadlock_detected'; END $$"))
        for place in ('_seal_stars', 'turn_back'):
            with patch.object(lifecycle, place, deadlock), self.assertNoLogs('starz.orders', 'ERROR'), self.assertRaises(DBAPIError):
                self.store.tick()
            self.assertEqual(self.dump(), before)
        self.store.tick()
        self.assertIsNotNone(self.empire(self.b).extinct_at)
        self.assertEqual(self.count(self.a, 'retorna à origem'), 1)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class BrokenBombardment(Universe):
    Fixture = war_fixtures.Preparation
    prepare, commission, adopt, order, besieged = Fixture.prepare, Fixture.commission, Fixture.adopt, Fixture.order, Fixture.besieged
    unit, cancel, peace, seen = Fixture.unit, Fixture.cancel, Fixture.peace, Fixture.seen

    def test_the_owner_cancels_a_broken_bombardment_and_the_peace_ends_one(self):
        a, b, unit, planet = self.besieged()
        for end in (lambda order: self.cancel(a, unit, order), lambda order: self.peace(a, b)):
            order = self.order(a, 'bombard', unit, planet)
            self.now[0] = order['arrival_at']
            with patch.object(self.store, 'resolve', side_effect=KeyError('broken')), self.assertLogs('starz.orders', 'ERROR'):
                self.store.tick()
            row = self.one(m.UniverseOrder, m.UniverseOrder.id == UUID(order['order_id']))
            self.assertEqual((KEY in row.payload, row.resolved), (True, False))
            self.assertEqual(self.unit(unit).payload['active_order_id'], order['order_id'])
            # The screen knows by this that the order was set aside: an answer after the end still has it.
            view = self.seen(a, unit)
            self.assertGreaterEqual(view['payload']['energy_at'], view['cancellable']['until'])
            end(order['order_id'])
            self.assertTrue(self.one(m.UniverseOrder, m.UniverseOrder.id == row.id).resolved)
            self.assertIsNone(self.unit(unit).payload['active_order_id'])

    def test_the_stargrave_of_a_broken_empire_ends_its_operation_without_a_fight(self):
        a, b, unit, planet = self.besieged()
        order = self.order(a, 'bombard', unit, planet)
        battles = len(self.state(a)['universe'].get('battles', []))
        with Session(self.db) as session, session.begin():
            home = session.get(m.Empire, a).home_planet_id
            session.add(m.District(planet_id=home, district_id='no_such_district', level=1))
        self.expire(a, self.now[0] + 9999 * DAY)
        self.expire(b, self.now[0])
        with self.assertRaises(DataValidationError):  # The heartbeat names the broken empire.
            self.store.tick()
        self.assertIsNotNone(self.empire(b).extinct_at)
        self.assertEqual(self.one(m.UniverseOrder, m.UniverseOrder.id == UUID(order['order_id'])).payload['mission'], 'move')
        with Session(self.db) as session, session.begin():
            session.delete(session.get(m.District, (home, 'no_such_district')))
        self.now[0] = order['arrival_at']
        self.store.tick()
        self.assertTrue(self.one(m.UniverseOrder, m.UniverseOrder.id == UUID(order['order_id'])).resolved)
        self.assertIsNone(self.unit(unit).payload['active_order_id'])
        self.assertEqual(sum('A Stargrave conclui a manobra sem combate' in line for line in self.reports(a)), 1)
        self.assertEqual(len(self.state(a)['universe'].get('battles', [])), battles)


if __name__ == '__main__':
    unittest.main()

"""Scenarios of docs/development/starz-3-acceptance.md that no other test shows.

The cores are synthetic wrecks with a paid history, as in the custody fixture; orders, battles, journeys and
payments are real, but T24 empties a fuel reserve and T58 adds a colony by hand. ``CoresAndOrders`` has a simulated
clock, ``ServerProcess`` a server that is killed.
"""
import http.client
import json
import os
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from copy import deepcopy
from math import ceil
from threading import Barrier
from unittest.mock import patch
from uuid import UUID, uuid4

import httpx
import psycopg
from alembic import command as alembic
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select, text, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from starz.api import app, galaxy_snapshot
from starz.data import Catalog, DataValidationError
from starz.db import models as m
from starz.db.store import epoch, utc
from starz.defenses import build_defense, set_platform_mode
from starz.persistent import stellar, stellar_custody as custody
from starz.persistent.combat import ESCORTS, resolve_battle
from starz.persistent.combat_rules import STELLAR_RULES, SUBSYSTEMS
from starz.persistent.security import password_hash
from starz.persistent.service import PersistentStore
from starz.persistent.stargrave import combat_units, command as stargrave_command
from starz.universe import colonization_viability, generate_system, star_count
import test_combat3 as combat
import test_persistent_universe as sql_fixtures

DAY = 86400
PASSWORD = 'twelve-good-characters'
STELLAR = (m.StellarSource, m.StellarProject, m.StellarModule, m.StellarUnit, m.StellarOperation, m.StellarLedger)
WAR_FLEET = ('leviathan_hull', 'nuclear_drive', 'fusion_fuel')
NEW_FIELDS = ('combat', 'chain_id', 'interdiction_applied', 'departure_planet')
# The server of the tests. It ends when its standard input closes, so also when the process of the tests is killed.
SERVER = '''import os, sys, threading, uvicorn
threading.Thread(target=lambda: (sys.stdin.read(), os._exit(1)), daemon=True).start()
uvicorn.run('starz.api:app', host='127.0.0.1', port=int(sys.argv[1]))'''


def together(*calls):
    """Start the calls at the same instant, each on its own connection. A refused one gives None."""
    gate = Barrier(len(calls))

    def run(call):
        gate.wait()
        try:
            return call()
        except DataValidationError:
            return None
    with ThreadPoolExecutor(len(calls)) as pool:
        return list(pool.map(run, calls))


class Cores(unittest.TestCase):
    """Two empires and their cores in one schema for the class; each test makes its own empires."""
    start = 1000.0

    @classmethod
    def setUpClass(cls):
        sql_fixtures.SharedUniverse.setUpClass.__func__(cls)
        cls.now = [cls.start]
        cls.store = PersistentStore(cls.db, cls.catalog, clock=lambda: cls.now[0])

    @classmethod
    def tearDownClass(cls):
        sql_fixtures.SharedUniverse.tearDownClass.__func__(cls)

    def go(self, when):
        self.now[0] = max(self.now[0], when)
        self.store.tick()

    def player(self):
        """An empire with every technology, stock and yards, and its home planet."""
        with Session(self.db) as session, session.begin():
            empire = self.store.create_player(session, 'accept_' + uuid4().hex[:12])
            empire.protection_ended_at = utc(self.now[0])
            identity, home = empire.id, str(empire.home_planet_id)
        self.store.run(identity, self.enrich)
        return identity, home

    def enrich(self, e):
        technologies = self.catalog.items['technologies'].values()
        e.state.universe['levels'] = {t.id: 1 if t.kind == 'breakthrough' else 5 for t in technologies}
        e.state.research['completed'] = [t.id for t in technologies]
        e.state.research['completed_at'] = {t.id: self.now[0] for t in technologies}
        e.state.population_total = 5000
        e.state.districts.update(civil_district=50, solar_field=100, processor=3, manufacturing=3, orbital_shipyard=48, fuel_refinery=0)
        e.state.stocks.update(refined_alloy=10_000_000, components=10_000_000, ion_fuel=100_000, fusion_fuel=100_000)

    def ships(self, empire, count, *design):
        built = [self.store.run(empire, lambda e: e.build_ship(*design, now=e.state.last_updated)) for _ in range(count)]
        self.go(max(ship['ready_at'] for ship in built))
        return [ship['id'] for ship in built]

    def modules(self, empire, *kinds):
        jobs = [self.store.transaction(empire, lambda s, a, e, kind=kind: stellar.manufacture(s, a, e, kind, uuid4().hex)) for kind in kinds]
        self.go(max(job['complete_at'] for job in jobs))
        return [job['module_id'] for job in jobs]

    def free_star(self, empire):
        """A free system near home with one star and a planet where people can live."""
        state = self.store.run(empire, lambda e: e.state.to_dict())
        with Session(self.db) as session:
            taken = {(s.x, s.y) for s in session.scalars(select(m.StarSystem))}
        rules = next(iter(self.catalog.items['colonization'].values()))
        for x in range(state['system_x'] - 3, state['system_x'] + 4):
            for y in range(state['system_y'] - 3, state['system_y'] + 4):
                if ((x, y) not in taken and star_count(state['seed'], x, y, self.catalog) == 1
                        and colonization_viability(generate_system(state['seed'], x, y, self.catalog).planets[0], rules) == 'VIABLE'):
                    self.store.run(empire, lambda e: e.state.system_knowledge.update({f'{x}:{y}': self.now[0]}))
                    return x, y
        self.fail('No free star near home.')

    def core(self, owner, planet, custodian=None):
        """A sealed core in this orbit whose stabilization is over, with the five paid modules that it consumed."""
        x, y = self.free_star(owner)
        with Session(self.db) as session, session.begin():
            self.store.lock(session)
            empire, now = session.get(m.Empire, owner), utc(self.now[0])
            universe = empire.universe_id
            system = m.StarSystem(universe_id=universe, x=x, y=y, created_at=now)
            session.add(system)
            session.flush()
            session.add(m.Planet(system_id=system.id, planet_index=0, population_total=0, created_at=now, last_updated=now))
            source = m.StellarSource(id=stellar.canonical_source_id(system.id), universe_id=universe,
                                     origin_system_id=system.id, removed_at=now, created_at=now)
            session.add(source)
            session.flush()
            project = m.StellarProject(id=uuid4(), universe_id=universe, source_id=source.id, empire_id=owner, status='commissioned',
                                       completed_phases=5, phase_records=[], stocks={}, created_at=now, updated_at=now)
            session.add(project)
            session.flush()
            for kind in stellar.MODULE_KINDS:
                order = m.UniverseOrder(id=uuid4(), universe_id=universe, empire_id=owner, kind='stellar_module',
                                        payload={'cost': dict(stellar.MODULE_COST)}, resolved=True)
                session.add(order)
                session.flush()
                session.add(m.StellarModule(id=uuid4(), universe_id=universe, empire_id=owner, kind=kind, status='consumed',
                                            origin_planet_id=empire.home_planet_id, project_id=project.id, manufacture_order_id=order.id,
                                            created_at=now, updated_at=now))
            anchor = session.get(m.Planet, UUID(planet))
            unit = m.StellarUnit(id=uuid4(), universe_id=universe, source_id=source.id, project_id=project.id, empire_id=owner,
                                 custodian_empire_id=custodian, custody_version=int(custodian is not None), system_id=anchor.system_id,
                                 planet_id=anchor.id, state='sealed_wreck', stocks={'fusion_fuel': 30}, created_at=now,
                                 payload={'hp': 0, 'shield': 0, 'energy': 0, 'subsystems': dict.fromkeys(stellar.MODULE_KINDS, 0),
                                          'defeated_at': self.now[0] - custody.STABILIZATION_SECONDS, 'original_owner_id': str(owner)})
            session.add(unit)
            return str(unit.id)

    def act(self, actor, unit, action, planet_id=None, key=None, **extra):
        data = {'unit_id': unit, 'action': action, 'idempotency_key': key or uuid4().hex, **extra}
        return self.store.transaction(actor, lambda s, empire, e: custody.command(self.store, s, empire, e, data), planet_id=planet_id)

    def send(self, actor, mission, planet, ships, order_id=None, **extra):
        request = {'mission': mission, 'ship_ids': ships, 'target_planet_id': planet, 'cargo': {}, 'x': 0, 'y': 0, **extra}

        def dispatch(s, empire, e):
            with patch('starz.persistent.service.uuid4', side_effect=[uuid4(), order_id or uuid4()]):  # Fleet, order.
                return self.store.dispatch(s, empire, e, request)
        return self.store.transaction(actor, dispatch)

    def journey(self, empire, *dropped, after_battle=None):
        """What becomes of the one pending order of this empire without these fields, until no order is left.

        The transaction is given up, so each journey starts from the same rows.
        """
        pending = select(m.UniverseOrder).where(m.UniverseOrder.empire_id == empire, m.UniverseOrder.resolved == False)
        with Session(self.db) as session:
            self.store.lock(session)
            order, steps = session.scalars(pending).one(), []
            order.payload = {key: value for key, value in order.payload.items() if key not in dropped}
            while order is not None and len(steps) < 6:
                mission, due = order.payload['mission'], epoch(order.due_at)
                for _ in range(2):  # The second time finds nothing to do.
                    self.store.settle(session, self.store.universe(session), due)
                battles = deepcopy(session.get(m.EmpireProgress, empire).payload.get('battles', []))
                steps.append((mission, due, len(battles)))
                if battles and after_battle:
                    after_battle(session)
                    after_battle = None
                order = session.scalars(pending).one_or_none()
            _, e = self.store.current(session, empire, None, due)
            delays = [notice for notice in e.state.universe['reports'] if notice['message'].startswith('Interdição na chegada')]
            result = {'steps': steps, 'battles': battles, 'delays': len(delays), 'fleets': deepcopy(e.state.fleets),
                      'stocks': dict(e.state.stocks), 'ships': deepcopy(e.state.ships)}
            session.rollback()
            return result

    def intent(self, actor, other, intent):
        return self.store.transaction(actor, lambda s, empire, e: self.store.diplomacy(s, empire, e, str(other), intent))

    def row(self, model, identity):
        with Session(self.db) as session:
            return session.get(model, UUID(str(identity)))

    def rows(self, model, *where):
        with Session(self.db) as session:
            return list(session.scalars(select(model).where(*where)))

    def custodian(self, unit):
        row = self.row(m.StellarUnit, unit)
        return row.custodian_empire_id, row.custody_version, row.state

    def status(self, result):
        return self.row(m.StellarOperation, result['operation_id']).status

    def effects(self, unit, effect):
        return len(self.rows(m.StellarLedger, m.StellarLedger.unit_id == UUID(unit), m.StellarLedger.effect == effect))

    def dump(self, *models):
        tables = [model.__table__ for model in models] or m.Base.metadata.sorted_tables
        with self.db.connect() as connection:
            return {table.name: sorted(map(repr, connection.execute(table.select()))) for table in tables}

    def refused(self, call, pattern=''):
        """The order is refused and leaves every table as it was."""
        before = self.dump()
        with self.assertRaisesRegex(DataValidationError, pattern):
            call()
        self.assertEqual(self.dump(), before)

    @contextmanager
    def commit_dies(self, table):
        """PostgreSQL ends the connection inside the COMMIT of a transaction that updated this table."""
        with self.db.begin() as connection:
            connection.execute(text('CREATE FUNCTION die() RETURNS trigger LANGUAGE plpgsql AS '
                                    "$$ BEGIN PERFORM pg_terminate_backend(pg_backend_pid()); PERFORM pg_sleep(5); RETURN NULL; END $$"))
            connection.execute(text(f'CREATE CONSTRAINT TRIGGER die AFTER UPDATE ON {table} DEFERRABLE INITIALLY DEFERRED '
                                    'FOR EACH ROW EXECUTE FUNCTION die()'))
        try:
            with self.assertRaises(OperationalError):
                yield
        finally:
            with self.db.begin() as connection:
                connection.execute(text('DROP FUNCTION die() CASCADE'))

    @contextmanager
    def answer_lost(self):
        """COMMIT succeeds in PostgreSQL, and the connection dies before the answer is read."""
        def commit(connection):
            connection.commit()
            connection.dbapi_connection.close()
            raise psycopg.OperationalError('connection lost after COMMIT')
        with patch.object(self.db.dialect, 'do_commit', commit), self.assertRaises(OperationalError):
            yield


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class CoresAndOrders(Cores):
    def test_T01_an_attack_without_the_new_fields_is_a_conventional_battle_and_comes_back(self):
        a, _ = self.player()
        b, target = self.player()
        self.ships(b, 2, 'scout_hull')
        attackers = self.ships(a, 3, 'vanguard_hull')
        self.intent(a, b, 'war')
        fleet = self.send(a, 'ATTACK', target, attackers)
        self.now[0] = fleet['arrival_at']

        whole, old = self.journey(a), self.journey(a, *NEW_FIELDS)
        self.assertEqual(old, whole)
        arrival, way = fleet['arrival_at'], fleet['arrival_at'] - fleet['departure_at']
        self.assertEqual(old['steps'], [('ATTACK', arrival, 1), ('RETURN', arrival + way, 1)])
        self.assertEqual(old['battles'][0]['combat_config']['doctrine'], 'balanced')
        self.go(arrival + way)

    def test_T01_an_attack_without_the_new_fields_is_interdicted_once_and_only_on_arrival(self):
        a, _ = self.player()
        b, target = self.player()
        self.go(self.store.run(b, lambda e: build_defense(e, 'orbital_platform'))['complete_at'])
        platform = self.store.run(b, lambda e: e.state.defenses['units'][0]['id'])
        attackers = self.ships(a, 4, 'vanguard_hull')  # Too few to destroy the platform.
        self.intent(a, b, 'war')
        fleet = self.send(a, 'ATTACK', target, attackers)
        departure, arrival = fleet['departure_at'], fleet['arrival_at']
        way = arrival - departure
        delay = ceil(way / 4)
        direct = [('ATTACK', arrival, 1), ('RETURN', arrival + way, 1)]
        late = [('ATTACK', arrival, 0), ('ATTACK', arrival + delay, 1), ('RETURN', arrival + delay + way, 1)]

        def switch(session, mode, now):
            _, e = self.store.current(session, b, None, now)
            set_platform_mode(e, platform, mode)
            self.store.save(session, b, e)
        # The platform stands but does not interdict; then it is switched on when the battle is over.
        plain = self.journey(a, *NEW_FIELDS)
        self.assertEqual((plain['steps'], plain['delays']), (direct, 0))
        self.assertEqual(self.journey(a, *NEW_FIELDS, after_battle=lambda session: switch(session, 'interdiction', arrival)), plain)
        with Session(self.db) as session, session.begin():
            switch(session, 'interdiction', departure)
        whole, old = self.journey(a), self.journey(a, *NEW_FIELDS)
        self.assertEqual((old['steps'], old['delays']), (late, 1))
        self.assertEqual(old, whole)
        for journey in (plain, old):
            self.assertEqual([unit['id'] for unit in journey['battles'][0]['defenses_after']], [platform])
        self.go(late[-1][1])

    def test_T12_a_connection_that_dies_in_the_commit_of_a_delivery_delivers_once(self):
        a, _ = self.player()
        x, y = self.free_star(a)
        project = self.store.transaction(a, lambda s, empire, e: stellar.reserve(s, empire, e, x, y, uuid4().hex))['project_id']
        module, = self.modules(a, 'containment')
        fleet = self.send(a, 'STELLAR_DELIVERY', None, self.ships(a, 1, 'wayfarer_hull'), stellar_project_id=project,
                          module_ids=[module], cargo={'fusion_fuel': 100})
        self.now[0] = fleet['arrival_at']
        before = self.dump()
        with self.commit_dies('stellar_module'):
            self.store.tick()
        self.assertEqual(self.dump(), before)
        self.store.tick()
        self.store.tick()
        self.assertEqual(self.row(m.StellarModule, module).status, 'delivered')
        self.assertEqual(self.row(m.StellarProject, project).stocks, {'fusion_fuel': 100})
        self.assertEqual(self.row(m.Fleet, fleet['id']).status, 'TRANSIT')

    def test_T20_two_empires_that_claim_one_core_at_the_same_instant(self):
        a, home = self.player()
        b, other = self.player()
        self.ships(a, 1, 'vanguard_hull')
        self.ships(b, 1, 'vanguard_hull')
        self.intent(b, a, 'war')
        unit = self.core(a, home)
        mine, theirs = together(lambda: self.act(a, unit, 'claim'), lambda: self.act(b, unit, 'claim'))
        self.assertIsNone(theirs)
        self.assertEqual(len(self.rows(m.StellarOperation, m.StellarOperation.unit_id == UUID(unit))), 1)
        self.assertEqual(self.custodian(unit), (None, 0, 'sealed_wreck'))
        self.refused(lambda: self.act(b, unit, 'claim', planet_id=home), 'não pertence ao império')
        self.go(mine['complete_at'])
        self.assertEqual(self.custodian(unit), (a, 1, 'sealed_wreck'))

    def test_T22_T45_two_destinations_at_the_same_instant_move_one_core(self):
        a, home = self.player()
        self.ships(a, 1, 'vanguard_hull')
        unit = self.core(a, home, custodian=a)
        parts = self.modules(a, *stellar.MODULE_KINDS, 'propulsion', 'propulsion')
        tugs = self.ships(a, 4, 'wayfarer_hull')

        def tow(action, number):
            return lambda: self.act(a, unit, action, module_ids=[parts[5 + number]], ship_ids=tugs[2 * number:2 * number + 2])

        for calls in ((lambda: self.act(a, unit, 'rebuild', module_ids=parts[:5]), tow('repatriate', 0)),
                      (tow('repatriate', 0), tow('withdraw', 1))):
            fuel = self.store.run(a, lambda e: e.state.stocks['ion_fuel'])
            won, = [result for result in together(*calls) if result]
            active = self.rows(m.StellarOperation, m.StellarOperation.unit_id == UUID(unit), m.StellarOperation.status.in_(custody.ACTIVE))
            self.assertEqual([str(op.id) for op in active], [won['operation_id']])
            held = [str(module.id) for module in self.rows(m.StellarModule, m.StellarModule.empire_id == a, m.StellarModule.operation_id.is_not(None))]
            self.assertEqual(sorted(held), sorted(active[0].payload['module_ids']))
            towing = self.rows(m.UniverseOrder, m.UniverseOrder.empire_id == a, m.UniverseOrder.kind == 'mission', m.UniverseOrder.resolved == False)
            self.assertEqual(len(towing), int('fleet' in won))
            paid = active[0].payload['transport']['total_fuel'] if 'fleet' in won else 0
            self.assertEqual(fuel - self.store.run(a, lambda e: e.state.stocks['ion_fuel']), paid)
            self.now[0] += 1
            self.act(a, unit, 'cancel', operation_id=won['operation_id'])
            self.go(self.now[0] + DAY / 24)
            self.assertEqual(self.status(won), 'cancelled')
        self.assertEqual(self.custodian(unit), (a, 1, 'sealed_wreck'))

    def test_T24_T25_T41_T46_T60_a_journey_that_fails_twice_and_then_gives_the_star_back(self):
        a, home = self.player()
        self.ships(a, 1, 'vanguard_hull')
        unit = self.core(a, home, custodian=a)
        core = self.row(m.StellarUnit, unit)
        origin = self.row(m.StarSystem, self.row(m.StellarSource, core.source_id).origin_system_id)
        spare = self.modules(a, 'propulsion', 'propulsion')
        tugs = self.ships(a, 2, 'wayfarer_hull')

        def sky():
            view = self.store.run(a, lambda e: galaxy_snapshot(e, (e.state.system_x, e.state.system_y), 3))
            return next(s for s in view['systems'] if (s['x'], s['y']) == (origin.x, origin.y))

        def place():
            return self.dump(m.StarSystem, m.Planet)['star_system'], self.rows(m.Planet, m.Planet.system_id == origin.id)[0].id

        absent, before = sky(), place()
        self.assertFalse(absent['star']['present'])
        # T24: the connection dies in the commit of the pickup, and the next tick picks the core up once.
        first = self.act(a, unit, 'repatriate', module_ids=spare[:1], ship_ids=tugs)
        self.now[0] = first['fleet']['arrival_at']
        with self.commit_dies('stellar_unit'):
            self.store.tick()
        self.assertEqual((self.custodian(unit)[2], self.row(m.StellarModule, spare[0]).status), ('sealed_wreck', 'transit'))
        self.store.tick()
        self.assertEqual((self.custodian(unit)[2], self.row(m.StellarModule, spare[0]).status), ('core_transit', 'consumed'))
        # Called back with the core on board and without fuel for the way home, the carrier is held.
        fuel = self.store.run(a, lambda e: e.state.stocks['ion_fuel'])
        self.now[0] += 1
        self.act(a, unit, 'cancel', operation_id=first['operation_id'])
        fleet = UUID(first['fleet']['id'])

        def reserve(amount):
            with Session(self.db) as session, session.begin():
                self.store.lock(session)
                row = session.get(m.Fleet, fleet)
                left, row.fuel_reserve = row.fuel_reserve, amount
                return left
        left = reserve(0)
        self.go(epoch(self.row(m.Fleet, fleet).arrival_at))
        self.assertEqual(self.row(m.StellarOperation, first['operation_id']).payload['held_reason'], 'no_reachable_owned_anchor')
        self.refused(lambda: self.act(a, unit, 'cancel', operation_id=first['operation_id']), 'âncora própria alcançável')
        reserve(left)
        self.act(a, unit, 'cancel', operation_id=first['operation_id'])
        self.go(epoch(self.row(m.StellarOperation, first['operation_id']).due_at))
        self.assertEqual((self.status(first), self.custodian(unit)), ('cancelled', (a, 1, 'sealed_wreck')))
        self.assertEqual(str(self.row(m.StellarUnit, unit).planet_id), home)
        # T41: neither the tug nor the fuel comes back, and nothing is paid again.
        self.assertEqual(self.row(m.StellarModule, spare[0]).status, 'consumed')
        self.assertEqual(self.store.run(a, lambda e: e.state.stocks['ion_fuel']), fuel)
        # T25 and T46: the second journey gives back the same star, over the same planets.
        second = self.act(a, unit, 'repatriate', module_ids=spare[1:], ship_ids=tugs)
        self.go(second['fleet']['arrival_at'])
        self.go(epoch(self.row(m.StellarOperation, second['operation_id']).due_at))
        final = self.row(m.StellarUnit, unit)
        self.assertEqual((final.state, final.system_id, final.planet_id, final.stocks), ('reinstalled', origin.id, None, core.stocks))
        self.assertEqual(place(), before)
        present = sky()
        self.assertEqual({**present['star'], 'lifecycle': None}, {**absent['star'], 'present': True, 'reserved': False, 'lifecycle': None})
        # A colony can be founded there again: the galaxy tells how viable each planet is, and did not without the star.
        rules = next(iter(self.catalog.items['colonization'].values()))
        worlds = generate_system(self.store.run(a, lambda e: e.state.seed), origin.x, origin.y, self.catalog).planets
        self.assertEqual([{**planet, 'colonization': None} for planet in present['planets']],
                         [{**planet, 'colonization': None, 'viability': colonization_viability(world, rules)}
                          for planet, world in zip(absent['planets'], worlds, strict=True)])
        self.assertEqual(len(self.rows(m.StellarSource, m.StellarSource.origin_system_id == origin.id)), 1)
        # T60: the arrival comes a second time, as a new order.
        with Session(self.db) as session, session.begin():
            arrival = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.payload['operation_id'].astext == second['operation_id'],
                                                                   m.UniverseOrder.payload['mission'].astext == 'CORE_TRANSPORT'))
            payload = {key: value for key, value in arrival.payload.items() if key != 'applied'}
            session.add(m.UniverseOrder(id=(again := uuid4()), universe_id=arrival.universe_id, empire_id=a, kind='mission',
                                        payload=payload, due_at=arrival.due_at, resolved=False))
        try:
            kept = self.dump()
            # What a heartbeat does with the orders. It also brings an empire forward, that may be one of another test.
            with self.assertLogs('starz.orders', 'ERROR'), Session(self.db) as session, session.begin():
                self.store.lock(session)
                self.store.settle(session, self.store.universe(session), self.now[0])
            after = self.dump()
            self.assertIn('não está ativa', self.row(m.UniverseOrder, again).payload['set_aside']['error'])
            for tables in (kept, after):  # Only the mark of this order is new.
                tables['universe_order'] = [row for row in tables['universe_order'] if str(again) not in row]
            self.assertEqual(after, kept)
            with self.assertRaises(IntegrityError), Session(self.db) as session, session.begin():
                session.get(m.StellarUnit, UUID(unit)).planet_id = UUID(home)  # The system stays the one of the star.
        finally:
            with Session(self.db) as session, session.begin():
                session.delete(session.get(m.UniverseOrder, again))

    def test_T30_a_conquest_ends_without_custody_after_peace_or_without_ships(self):
        a, home = self.player()
        b, _ = self.player()
        guard = self.ships(a, 1, 'vanguard_hull')
        unit = self.core(b, home, custodian=b)
        self.intent(a, b, 'war')
        conquest = self.act(a, unit, 'conquer')
        self.now[0] = conquest['complete_at'] - 1
        self.intent(a, b, 'neutral')
        self.intent(b, a, 'accept')
        self.go(conquest['complete_at'])
        self.assertEqual((self.status(conquest), self.custodian(unit)), ('failed', (b, 1, 'sealed_wreck')))
        self.refused(lambda: self.act(a, unit, 'conquer'), 'guerra')
        self.intent(a, b, 'war')
        conquest = self.act(a, unit, 'conquer')
        x, y = self.free_star(a)
        self.now[0] = conquest['complete_at'] - 1
        self.send(a, 'MOVE', None, guard, x=x, y=y)
        self.go(conquest['complete_at'])
        self.assertEqual((self.status(conquest), self.custodian(unit)), ('failed', (b, 1, 'sealed_wreck')))

    def test_T38_T49_T50_T52_battles_over_cores_in_custody(self):
        a, home = self.player()
        b, _ = self.player()
        self.ships(a, 1, 'vanguard_hull')
        kept, disputed = self.core(a, home, custodian=a), self.core(b, home, custodian=b)
        squadron = self.ships(b, 6, *WAR_FLEET)
        self.intent(a, b, 'war')

        def raid(when, identity=None):
            """An attack of the old custodian that arrives at this instant."""
            wait = self.send(b, 'ATTACK', home, squadron, preview=True)['eta_seconds']
            self.go(when - wait)
            self.assertEqual(self.send(b, 'ATTACK', home, squadron, identity)['arrival_at'], when)

        conquest = self.act(a, disputed, 'conquer')
        sources = self.dump(m.StellarSource)
        raid(conquest['complete_at'] - DAY / 4)
        self.go(conquest['complete_at'] - DAY / 4)
        battle = self.store.run(b, lambda e: e.state.universe['battles'][0])
        self.assertEqual((battle['outcome'], battle['defending_fleet_after']), ('attacker', []))
        # T49: the winner gets neither the core, nor a Stargrave, nor a star.
        self.assertEqual(self.custodian(kept), (a, 1, 'sealed_wreck'))
        self.assertEqual([str(row.id) for row in self.rows(m.StellarUnit, m.StellarUnit.empire_id == b)], [disputed])
        self.assertEqual(self.dump(m.StellarSource), sources)
        # T38: custody stays without ships in orbit, and a new operation asks for them.
        self.refused(lambda: self.act(a, kept, 'decommission'), 'naves militares')
        # T52: the orbit was lost before the end of the window.
        self.go(conquest['complete_at'])
        self.assertEqual((self.status(conquest), self.custodian(disputed)), ('failed', (b, 1, 'sealed_wreck')))
        # T50: the old custodian arrives at the very end of the window, after the claim in the order of the ids.
        self.ships(a, 1, 'vanguard_hull')
        self.go(self.now[0] + DAY / 4)
        conquest = self.act(a, disputed, 'conquer')
        raid(conquest['complete_at'], UUID(int=(1 << 128) - 1))
        self.go(conquest['complete_at'])
        self.assertEqual((self.status(conquest), self.custodian(disputed)), ('contested', (b, 1, 'sealed_wreck')))
        self.assertEqual(self.custodian(kept), (a, 1, 'sealed_wreck'))

    def test_T26_T42_T54_an_old_offer_a_lost_answer_and_a_relic(self):
        a, home = self.player()
        b, _ = self.player()
        self.ships(a, 1, 'vanguard_hull')
        unit = self.core(a, home, custodian=a)
        # T54: accepting and cancelling at the same instant end in one of the two.
        rival = self.core(a, home, custodian=a)
        offer = self.act(a, rival, 'offer', recipient_id=str(b))
        accepted, cancelled = together(lambda: self.act(b, rival, 'accept', operation_id=offer['operation_id']),
                                       lambda: self.act(a, rival, 'cancel', operation_id=offer['operation_id']))
        self.assertEqual((accepted is None) + (cancelled is None), 1)
        self.assertEqual(self.custodian(rival)[:2], (b, 2) if accepted else (a, 1))
        # An offer that was withdrawn is not accepted after another destination began.
        offer = self.act(a, unit, 'offer', recipient_id=str(b))
        self.refused(lambda: self.act(a, unit, 'decommission'), 'incompatível')
        self.act(a, unit, 'cancel', operation_id=offer['operation_id'])
        # T42: the answers to the order and to its end are both lost after the commit.
        metal, key = self.store.run(a, lambda e: e.state.stocks['refined_alloy']), uuid4().hex
        with self.answer_lost():
            self.act(a, unit, 'decommission', key=key)
        relic = self.act(a, unit, 'decommission', key=key)
        self.assertEqual(len(self.rows(m.StellarOperation, m.StellarOperation.unit_id == UUID(unit), m.StellarOperation.kind == 'decommission')), 1)
        self.refused(lambda: self.act(b, unit, 'accept', operation_id=offer['operation_id']), 'encerrada')
        self.now[0] = relic['complete_at']
        with self.answer_lost():
            self.store.tick()
        self.assertEqual(self.custodian(unit), (a, 1, 'sealed_relic'))
        self.store.tick()
        self.assertEqual(self.effects(unit, 'material_recovery'), 1)
        produced = self.store.run(a, lambda e: e.state.stocks['refined_alloy']) - metal
        self.assertEqual(produced, 5 * stellar.MODULE_COST['refined_alloy'] * custody.SALVAGE_FRACTION)
        # T26: no action of the owner or of an enemy brings a relic back.
        self.intent(b, a, 'war')
        parts = self.modules(a, *stellar.MODULE_KINDS)
        for actor, planet in ((a, home), (b, None)):
            for action in custody.ACTIONS:
                with self.subTest(owner=actor == a, action=action):
                    self.refused(lambda: self.act(actor, unit, action, recipient_id=str(b), operation_id=relic['operation_id'],
                                                  module_ids=parts if action == 'rebuild' else parts[3:4]))
            for action in ('move', 'attack', 'bombard'):
                with self.subTest(owner=actor == a, action=action):
                    self.refused(lambda: self.store.transaction(actor, lambda s, empire, e: stargrave_command(self.store, s, empire, e, {
                        'action': action, 'unit_id': unit, 'target_planet_id': home, 'idempotency_key': uuid4().hex})))
        self.go(self.now[0] + 30 * DAY)
        row = self.row(m.StellarUnit, unit)
        self.assertEqual((row.state, row.payload['energy']), ('sealed_relic', 0))
        self.assertIsNotNone(self.row(m.StellarSource, row.source_id).removed_at)

    def test_T43_the_composite_keys_refuse_a_row_of_another_universe(self):
        a, home = self.player()
        b, _ = self.player()
        self.ships(a, 1, 'vanguard_hull')
        unit = self.core(a, home, custodian=a)
        self.act(a, unit, 'offer', recipient_id=str(b))
        self.now[0] += 1
        with Session(self.db) as session, session.begin():
            foreign = m.Universe(id=uuid4(), name='foreign ' + uuid4().hex, seed='T43', created_at=utc(self.now[0]))
            session.add(foreign)
            session.flush()
            other = foreign.id
        op, = self.rows(m.StellarOperation, m.StellarOperation.unit_id == UUID(unit))
        with Session(self.db) as session, session.begin():
            custody.record_effect(session, session.get(m.StellarOperation, op.id), 'T43', 'probe', {}, self.now[0])
        with patch.object(self.store, 'universe', lambda session: session.get(m.Universe, other)):
            c, theirs = self.player()
            self.ships(c, 1, 'vanguard_hull')
            twin = self.core(c, theirs, custodian=c)
            self.act(c, twin, 'offer', recipient_id=str(self.player()[0]))
            # A star, a project and a core that nothing uses yet, so that no unique index answers first.
            self.core(c, theirs)
            x, y = self.free_star(c)
            free = self.store.transaction(c, lambda s, empire, e: stellar.reserve(s, empire, e, x, y, uuid4().hex))['project_id']
            self.store.transaction(c, lambda s, empire, e: stellar.cancel_project(s, empire, e, free, uuid4().hex))
        before, checked = self.dump(*STELLAR), 0
        for model in STELLAR:
            table = model.__table__
            mine = select(table.c.id).where(table.c.universe_id != other).limit(1)
            for key in table.foreign_key_constraints:
                if 'universe_id' not in key.column_keys or len(key.elements) == 1:
                    continue
                target = key.referred_table
                with self.subTest(table=table.name, columns=key.column_keys):
                    with self.db.connect() as connection:
                        identity = connection.scalar(mine)
                        abroad = connection.execute(select(target).where(target.c.universe_id == other)).mappings().all()
                    states = set()
                    for row in abroad:
                        # The other columns of the key follow the foreign row; only the universe stays.
                        values = {link.parent.name: row[link.column.name] for link in key.elements if link.parent.name != 'universe_id'}
                        with self.assertRaises(IntegrityError) as error, self.db.begin() as connection:
                            connection.execute(update(table).where(table.c.id == identity).values(values))
                        states.add(error.exception.orig.sqlstate)
                    self.assertIn('23503', states)  # Foreign key violation.
                    checked += 1
        self.assertEqual(self.dump(*STELLAR), before)
        self.assertEqual(checked, 18)

    def test_T48_a_downgrade_with_a_pending_operation_changes_nothing(self):
        a, home = self.player()
        self.ships(a, 1, 'vanguard_hull')
        unit = self.core(a, home)
        claim = self.act(a, unit, 'claim')

        def schema():
            with self.db.connect() as connection:
                return (connection.scalar(text('SELECT version_num FROM alembic_version')), list(connection.execute(text(
                    'SELECT table_name, column_name, is_nullable FROM information_schema.columns WHERE table_schema = current_schema() ORDER BY 1, 2'))))
        before = self.dump(), schema()
        for revision in ('d05e00000001', 'base'):
            with self.subTest(revision=revision), self.assertRaisesRegex(RuntimeError, 'preserve operations'):
                config = Config('alembic.ini')
                with self.db.begin() as connection:
                    config.attributes['connection'] = connection
                    alembic.downgrade(config, revision)
            self.assertEqual((self.dump(), schema()), before)
        self.go(claim['complete_at'])
        self.assertEqual((self.status(claim), self.custodian(unit)), ('completed', (a, 1, 'sealed_wreck')))

    def test_T58_a_fleet_at_another_planet_of_the_same_system_claims_nothing(self):
        a, home = self.player()
        guard = self.ships(a, 1, 'vanguard_hull')
        with Session(self.db) as session, session.begin():
            self.store.lock(session)
            stamp = session.get(m.Empire, a).last_updated
            colony = m.Planet(system_id=session.get(m.Planet, UUID(home)).system_id, planet_index=1, empire_id=a,
                              population_total=100, created_at=stamp, last_updated=stamp)
            session.add(colony)
            session.flush()
            session.add(m.District(planet_id=colony.id, district_id='civil_district', level=2))
            place = str(colony.id)
        unit = self.core(a, place)
        self.refused(lambda: self.act(a, unit, 'claim', planet_id=place), 'naves militares')
        self.refused(lambda: self.act(a, unit, 'claim', planet_id=home), 'órbita do planeta próprio')
        self.go(self.send(a, 'REINFORCE', place, guard)['arrival_at'])
        claim = self.act(a, unit, 'claim', planet_id=place)
        self.go(claim['complete_at'])
        self.assertEqual(self.custodian(unit), (a, 1, 'sealed_wreck'))


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class ServerProcess(Cores):
    """The real server on the real clock, killed with SIGKILL. What the test prepares lies in the last sixty days."""
    start = time.time() - 60 * DAY

    @contextmanager
    def server(self):
        with socket.socket() as probe:
            probe.bind(('127.0.0.1', 0))
            port = probe.getsockname()[1]
        env = {**os.environ, 'DATABASE_URL': os.environ['PERSISTENT_TEST_DATABASE_URL'], 'PGOPTIONS': '-csearch_path=' + self.schema,
               'PGAPPNAME': 'server-under-test'}
        with tempfile.TemporaryFile('w+') as log:
            process = subprocess.Popen([sys.executable, '-c', SERVER, str(port)], env=env,
                                       stdin=subprocess.PIPE, stdout=log, stderr=subprocess.STDOUT)

            def read():
                log.seek(0)
                return log.read()

            def client():
                return httpx.Client(base_url=f'http://127.0.0.1:{port}', headers={'x-starz-request': '1'}, timeout=30)
            try:
                def healthy():
                    self.assertIsNone(process.poll(), 'the server ended')
                    try:
                        with client() as probe:
                            return probe.get('/health').is_success
                    except httpx.TransportError:
                        return False
                self.until(healthy)
                yield client, read
            finally:
                process.send_signal(signal.SIGKILL)
                process.communicate()

    def until(self, condition):
        limit = time.monotonic() + 30
        while not condition():
            self.assertLess(time.monotonic(), limit, 'waited 30 s')
            time.sleep(.05)

    def connections(self, *where):
        with self.admin.connect() as connection:
            return connection.scalar(text("SELECT count(*) FROM pg_stat_activity WHERE application_name = 'server-under-test' "
                                          "AND datname = current_database() " + ' '.join(where)))

    def account(self, empire):
        """The last access was 300 days ago."""
        name = 'gap' + uuid4().hex[:12]
        with Session(self.db) as session, session.begin():
            stamp = utc(time.time() - 300 * DAY)
            session.add(m.PlayerAccount(username=name, password_hash=password_hash(PASSWORD), empire_id=empire, created_at=stamp, last_access_at=stamp))
        return name

    def login(self, client, name):
        self.assertEqual(client.post('/api/auth/login', json={'username': name, 'password': PASSWORD}).status_code, 200)

    def test_T15_T18_T42_T44_B18_a_killed_server_ends_each_order_once(self):
        a, home = self.player()
        b, other = self.player()
        self.ships(a, 1, 'vanguard_hull')
        self.ships(b, 1, 'vanguard_hull')
        relic, wreck = self.core(a, home, custodian=a), self.core(b, other)
        name = self.account(b)
        self.account(a)
        lorry = self.ships(a, 1, 'wayfarer_hull')
        self.send(a, 'TRANSPORT', other, lorry, cargo={'components': 100})
        job = self.act(a, relic, 'decommission')
        self.assertLess(job['complete_at'], time.time())
        before = self.dump()

        def stock(empire, key):
            planet = self.row(m.Empire, empire).home_planet_id
            return self.rows(m.PlanetStock, m.PlanetStock.planet_id == planet, m.PlanetStock.resource_id == key)[0].amount
        metal, parts = stock(a, 'refined_alloy'), stock(b, 'components')
        # The heartbeat finds both orders due. It is killed inside its transaction, while it waits for the row of the core.
        with self.db.connect() as holder:
            holder.execute(select(m.StellarUnit.id).where(m.StellarUnit.id == UUID(relic)).with_for_update())
            with self.server():
                self.until(lambda: self.connections("AND wait_event_type = 'Lock'"))
        self.until(lambda: not self.connections())
        self.assertEqual(self.dump(), before)
        # Three more lives: the orders end in the first, and no later one repeats them or touches the wreck.
        for life in range(3):
            with self.server():
                self.until(lambda: self.custodian(relic)[2] == 'sealed_relic')
                seen = self.row(m.Empire, b).last_updated
                self.until(lambda: self.row(m.Empire, b).last_updated > seen)
            self.assertEqual(self.effects(relic, 'material_recovery'), 1)
            self.assertEqual(stock(a, 'refined_alloy') - metal, 5 * stellar.MODULE_COST['refined_alloy'] * custody.SALVAGE_FRACTION)
            self.assertEqual(stock(b, 'components') - parts, 100)
            self.assertEqual(len(self.rows(m.Notice, m.Notice.empire_id == b, m.Notice.message.startswith('Carga recebida'))), 1)
            state = self.dump(*STELLAR)
            self.assertEqual(state, first := state if life == 0 else first)
            alone, = [row for row in state['stellar_unit'] if row.startswith(f"({UUID(wreck)!r}")]
            self.assertIn(alone, before['stellar_unit'])
        # The player sends an order, loses the connection before the answer, and the server dies after the commit.
        body = {'action': 'claim', 'unit_id': wreck, 'idempotency_key': uuid4().hex}

        def claims():
            return self.rows(m.StellarOperation, m.StellarOperation.unit_id == UUID(wreck))
        with self.server() as (client, _), client() as player:
            self.login(player, name)
            with Session(self.db) as session:
                self.store.lock(session)
                wire = http.client.HTTPConnection(player.base_url.host, player.base_url.port)
                wire.request('POST', '/api/universe/stellar/custody', json.dumps(body), {
                    'content-type': 'application/json', 'x-starz-request': '1',
                    'cookie': 'starz_universe_session=' + player.cookies['starz_universe_session']})
                self.until(lambda: self.connections("AND wait_event = 'advisory'") == 2)  # The heartbeat and the order.
                wire.close()
            self.until(claims)
        with self.server() as (client, _), client() as player:
            self.login(player, name)
            again = player.post('/api/universe/stellar/custody', json=body)
            self.assertEqual(again.status_code, 200, again.text)
        self.assertEqual([str(op.id) for op in claims()], [again.json()['operation_id']])

    def test_T16_neither_the_log_nor_an_answer_shows_the_technology_of_an_enemy(self):
        a, home = self.player()
        b, target = self.player()
        secrets = ('electronic_warfare', 'counter_intelligence', 'sensor_array', 'computing')
        # Levels that no game has, one for each technology and side: the number alone shows a leak, in any field or text.
        levels = {empire: {key: round(base + (100 + index) / 1e5, 5) for index, key in enumerate(sorted(self.catalog.items['technologies']))}
                  for empire, base in ((a, 5), (b, 9))}
        for empire, chosen in levels.items():
            self.store.run(empire, lambda e: e.state.universe['levels'].update(chosen))
        self.ships(b, 1, 'odyssey_hull', 'nuclear_drive', 'fusion_fuel')
        probe, attackers = self.ships(a, 1, 'odyssey_hull', 'nuclear_drive', 'fusion_fuel'), self.ships(a, 3, 'vanguard_hull')
        self.intent(a, b, 'war')
        self.send(a, 'ESPIONAGE', target, probe)
        self.send(a, 'ATTACK', target, attackers, doctrine='rupture')
        names = self.account(a), self.account(b)
        # The first heartbeats fail while they write the levels of both empires.
        with self.db.begin() as connection:
            connection.execute(text("CREATE FUNCTION fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'probe'; END $$"))
            connection.execute(text('CREATE TRIGGER fail BEFORE UPDATE ON empire_progress FOR EACH ROW EXECUTE FUNCTION fail()'))
        with self.server() as (client, log), client() as attacker, client() as defender:
            self.until(lambda: 'heartbeat failed' in log() and 'probe' in log())
            with self.db.begin() as connection:
                connection.execute(text('DROP FUNCTION fail() CASCADE'))
            self.login(attacker, names[0])
            self.login(defender, names[1])
            reads = [path for path, methods in app.openapi()['paths'].items() if path.startswith('/api/') and 'get' in methods]
            stolen = [attacker.get(path, params={'planet_id': target}) for path in ('/api/state', '/api/universe', '/api/universe/stellar')]
            answers = {(empire, path): player.get(path.format(planet_id=planet))
                       for empire, planet, player in ((a, home, attacker), (b, target, defender)) for path in reads}
            preview = '/api/universe/mission-preview'
            answers[a, preview] = attacker.post(preview, json={'mission': 'ATTACK', 'ship_ids': attackers, 'target_planet_id': target})
            mine, theirs = (answers[empire, '/api/universe'].json() for empire in (a, b))
            written = log()
        def shows(text, empire):
            return [key for key, value in levels[empire].items() if re.search(rf'(?<![\d.]){re.escape(str(value))}(?!\d)', text)]
        self.assertIn('UPDATE empire_progress', written)
        self.assertEqual([shows(written, empire) for empire in (a, b)], [[], []])
        self.assertNotIn('[parameters:', written)  # SQLAlchemy cuts long values, so a name could hide in the part left out.
        for secret in (*secrets, PASSWORD, attacker.cookies['starz_universe_session']):
            self.assertNotIn(secret, written)
        for answer in stolen:
            self.assertEqual(answer.status_code, 400)
            self.assertFalse([secret for secret in secrets if secret in answer.text])
        self.assertGreaterEqual(set(reads), {'/api/state', '/api/planets', '/api/planets/{planet_id}', '/api/galaxy', '/api/universe',
                                             '/api/universe/stellar', '/api/universe/stellar/custody'})
        for (empire, path), answer in answers.items():
            with self.subTest(path=path, side='attacker' if empire == a else 'defender'):
                self.assertEqual(answer.status_code, 200, answer.text)
                self.assertEqual(shows(answer.text, b if empire == a else a), [])
        for empire in (a, b):  # The search does find levels: these are the player's own.
            self.assertEqual(set(shows(answers[empire, '/api/state'].text, empire)), set(levels[empire]))
        report, = mine['intelligence']
        self.assertTrue(report['interference'])
        self.assertIn('odyssey_hull', report['ships']['value'])  # The source is in the observation.
        self.assertEqual(report['technology']['status'], 'UNKNOWN')
        for view, side in ((mine, 'attacker'), (theirs, 'defender')):
            battle, = view['battles']
            self.assertEqual(set(battle['technology']), {side})
            own, enemy = ('attacking', 'defending') if side == 'attacker' else ('defending', 'attacking')
            ships = battle[f'{enemy}_fleet_before'] + battle[f'{enemy}_fleet_after']
            self.assertEqual({tuple(sorted(ship)) for ship in ships}, {('class', 'hp', 'id', 'kind', 'type')})  # Of the enemy, only these.
            self.assertIn('shield', battle[f'{own}_fleet_before'][0])
            shown = json.dumps([view[key] for key in ('battles', 'intelligence', 'reports', 'players')])
            self.assertFalse([secret for secret in secrets if secret in shown])
        battle = mine['battles'][0]
        self.assertEqual(battle['rounds'][0]['targeting']['attacker']['doctrine'], 'balanced')  # The warfare worked,
        self.assertEqual([ship['type'] for ship in battle['defending_fleet_before']], ['odyssey_hull'])  # and its source was seen.

    def test_T16_a_report_without_ships_is_the_same_with_and_without_electronic_warfare(self):
        a, home = self.player()
        b, target = self.player()
        self.ships(b, 1, 'odyssey_hull', 'nuclear_drive', 'fusion_fuel')
        probes = {mission: self.ships(a, 1, 'scout_hull') for mission in ('RECON', 'ESPIONAGE')}
        name = self.account(a)
        known = repr(self.dump())

        def answers(mission, warfare, counter):
            """What the application answers in this process after the mission, against these levels of the enemy.

            The transaction is given up, so each mission starts from the same rows.
            """
            with self.db.connect() as connection, connection.begin() as given_up:
                store = PersistentStore(connection, self.catalog, clock=lambda: self.now[0])
                with patch.object(app.state, 'store', store, create=True):
                    store.run(b, lambda e: e.state.universe['levels'].update(electronic_warfare=warfare, counter_intelligence=counter,
                                                                             sensor_array=9))
                    start = self.now[0]
                    self.now[0] = store.transaction(a, lambda s, empire, e: store.dispatch(s, empire, e, {
                        'mission': mission, 'ship_ids': probes[mission], 'target_planet_id': target, 'cargo': {}, 'x': 0, 'y': 0}))['arrival_at']
                    try:
                        store.tick()
                        client = TestClient(app, headers={'x-starz-request': '1'})
                        self.login(client, name)
                        read = {path: client.get(path.format(planet_id=home)) for path, methods in app.openapi()['paths'].items()
                                if path.startswith('/api/') and 'get' in methods}
                        read['preview'] = client.post('/api/universe/mission-preview', json={
                            'mission': 'RECON', 'ship_ids': probes['ESPIONAGE' if mission == 'RECON' else 'RECON'], 'target_planet_id': target})
                        stored = store.run(a, lambda e: deepcopy(e.state.universe['intelligence'][0]))
                    finally:
                        self.now[0] = start
                        given_up.rollback()
            for path, answer in read.items():
                self.assertEqual(answer.status_code, 200, (path, answer.text))
            read = {path: answer.json() for path, answer in read.items()}
            read['/api/universe']['players'].sort(key=lambda player: player['id'])  # The game gives them in no fixed order.
            # An order or a report that this mission made has a random id: it becomes its place among the new ids.
            places = {}
            whole = re.sub(r'[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', lambda found: found[0] if found[0] in known
                           else f'new {places.setdefault(found[0], len(places))}', json.dumps(read))
            return json.loads(whole), stored
        for mission in probes:
            with self.subTest(mission=mission):
                plain, before = answers(mission, 0, 50)
                jammed, after = answers(mission, 5, 50)
                self.assertEqual([(r['quality'], r['ships']['status'], r['interference']) for r in (before, after)],
                                 [(0, 'UNKNOWN', False), (0, 'UNKNOWN', True)])  # What is stored does tell them apart.
                self.assertEqual(jammed, plain)
                self.assertIsNone(jammed['/api/universe']['intelligence'][0]['interference'])
                # The warfare alone takes the ships out of this report: it is the same as one that was too weak.
                _, seen = answers(mission, 0, 10)
                fallen, _ = answers(mission, 5, 10)
                self.assertEqual(seen['quality'], 1)
                self.assertEqual(fallen, plain)


class Balance(unittest.TestCase):
    """The rules behind B02-B05, B13 and B17. None of them says that a number is balanced."""
    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load('game_data', 'persistent_data')

    def side(self, name, levels, units):
        e = combat.engine(self.catalog, name, levels)
        for kind, count in units.items():
            for index in range(count):
                if kind in self.catalog.items['ships']:
                    combat.ship(e, kind, f'{name}-{kind}-{index:02}')
                else:
                    combat.defense(e, kind, f'{name}-{kind}-{index:02}', getattr(self.catalog.get('defenses', kind), 'shield', 0))
        return e

    def fight(self, attack, defend, levels=None, **config):
        a, b = self.side('a', levels, attack), self.side('b', levels, defend)
        return resolve_battle(a, a.state.ships[:], b, 'b', config=config or None, allow_loot=False)

    def edited(self, hull, **fields):
        return patch.dict(self.catalog.items['ships'], {hull: self.catalog.get('ships', hull).model_copy(update=fields)})

    @staticmethod
    def left(report, side):
        fleet = [unit['type'] for unit in report[side + '_fleet_after']]
        return {kind: fleet.count(kind) for kind in fleet}

    @staticmethod
    def cost(report, side):
        return sum(report['economic_losses'][side].values())

    def test_B02_the_modifiers_decide_without_a_doctrine(self):
        scouts, vanguards = {'scout_hull': 10}, {'vanguard_hull': 3}
        for attack, defend, light in ((scouts, vanguards, 'attacking'), (vanguards, scouts, 'defending')):
            self.assertEqual(self.left(self.fight(attack, defend), light), {'scout_hull': 4})
            with self.edited('vanguard_hull', weapon_modifiers={}):
                self.assertEqual(self.left(self.fight(attack, defend), light), {'scout_hull': 7})

    def test_B03_a_doctrine_costs_only_where_there_is_a_choice(self):
        science = {'fire_control_doctrine': 1}

        def results(attack, defend):
            reports = [self.fight(attack, defend, science, doctrine=name) for name in ('balanced', 'interception', 'rupture')]
            return [(self.cost(report, 'defender'), self.cost(report, 'attacker')) for report in reports]
        one_class = results({'vanguard_hull': 6}, {'aegis_hull': 2})
        self.assertEqual(one_class, one_class[:1] * 3)
        mixed = {'dominion_hull': 3, 'leviathan_hull': 4, 'atlas_hull': 2, 'aegis_hull': 8, 'vanguard_hull': 25}
        balanced, interception, rupture = results(mixed, mixed)
        for focus in (interception, rupture):
            self.assertLess(focus[0], balanced[0])
            self.assertGreaterEqual(focus[1], balanced[1])
        larger = self.fight({'vanguard_hull': 9}, {'aegis_hull': 2}, science)
        self.assertGreater(self.cost(larger, 'defender'), one_class[0][0])

    def test_B04_the_class_decides_and_the_name_does_not(self):
        sentinels, leviathan = {'sentinel_hull': 4}, {'leviathan_hull': 1}

        def hull(report):
            return sum(unit['hp'] for side in ('attacking', 'defending') for unit in report[side + '_fleet_after'] if unit['class'] != 'medium')
        for attack, defend in ((sentinels, leviathan), (leviathan, sentinels)):
            normal = hull(self.fight(attack, defend))
            with self.edited('leviathan_hull', name='Horizon'):
                self.assertEqual(hull(self.fight(attack, defend)), normal)
            with self.edited('leviathan_hull', combat_class='light'):  # Sentinel: 0.7 against capital ships, 1.5 against light ones.
                self.assertLess(hull(self.fight(attack, defend)), normal)

    def test_B05_escorts_take_the_shots_and_the_science_ship_lives(self):
        left, right = {'vanguard_hull': 3, 'odyssey_hull': 1}, {'sentinel_hull': 2, 'odyssey_hull': 1}
        for attack, defend, side in ((left, right, 'defending'), (right, left, 'attacking')):
            alone = self.fight(attack, defend, {'fleet_coordination': 0})
            covered = self.fight(attack, defend, {'fleet_coordination': 1})
            self.assertEqual((self.left(alone, side), self.left(covered, side)), ({'sentinel_hull': 2}, {'sentinel_hull': 2, 'odyssey_hull': 1}))
            loser = 'defender' if side == 'defending' else 'attacker'
            self.assertEqual((self.cost(alone, loser), self.cost(covered, loser)), (sum(self.catalog.get('ships', 'odyssey_hull').cost.values()), 0))

    def test_B13_the_anti_shield_profile_pays_only_against_planetary_shields(self):
        fleet = {'dominion_hull': 3, 'leviathan_hull': 4, 'atlas_hull': 2, 'aegis_hull': 8, 'vanguard_hull': 25}
        for defend, better in (({'planetary_shield': 40, 'heavy_em_cannon': 20}, True), ({'heavy_em_cannon': 40}, False), (fleet, False)):
            standard, special = (self.cost(self.fight(fleet, defend, {'shield_disruption': 1}, weapon_profile=profile), 'defender')
                                 for profile in ('standard', 'anti_shield'))
            with self.subTest(defend=defend):
                (self.assertGreater if better else self.assertLess)(special, standard)

    def test_B17_no_escort_takes_a_shot_for_a_stargrave(self):
        row = m.StellarUnit(id=uuid4(), state='operational', payload={
            'hp': STELLAR_RULES['structural_hp'], 'shield': STELLAR_RULES['shield_capacity'], 'energy': STELLAR_RULES['energy_capacity'],
            'energy_at': 1000, 'subsystems': dict.fromkeys(SUBSYSTEMS, STELLAR_RULES['subsystem_hp'])})
        science = {'fleet_coordination': 1, 'containment_warfare': 1}
        escorts = {hull: 2 for hull in ESCORTS}
        for aimed in (True, False):
            a, b = self.side('a', science, {'dominion_hull': 4}), self.side('b', science, {**escorts, 'dominion_hull': 1, 'odyssey_hull': 1})
            config = {'target_stellar_id': str(row.id), 'target_subsystem': 'weapons'} if aimed else None
            report = resolve_battle(a, a.state.ships[:], b, 'b', config=config, allow_loot=False,
                                    stellar_defenders=combat_units([deepcopy(row)], b, 1000))
            shots = [shot for salvo in report['rounds'] for shot in salvo['targeting']['attacker']['shots']]
            at_it = [shot for shot in shots if shot['intended_target_id'] == str(row.id)]
            self.assertEqual(bool(at_it), aimed)
            self.assertFalse(any(shot['redirected'] for shot in at_it))
            self.assertEqual(any(shot['redirected'] for shot in shots), not aimed)  # The same escorts cover common hulls.


if __name__ == '__main__':
    unittest.main()

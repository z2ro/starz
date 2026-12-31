"""The cost of a request does not grow with the empires, and an empire that nobody touched loses nothing, on PostgreSQL."""
import os
import unittest
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID

from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from starz import api
from starz.data import DataValidationError
from starz.db import models as m
from starz.db.store import epoch, utc
from starz.defenses import build_defense
from starz.persistent.service import PersistentStore
import test_empire_lifecycle as lifecycle_fixtures
import test_stellar_custody as stellar_fixtures


class Universe(lifecycle_fixtures.Universe):
    def updated(self, empire):
        return epoch(self.empire(empire).last_updated)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class ManyEmpires(Universe):
    def queries(self, call):
        seen = []
        listener = lambda *args: seen.append(args[2])
        event.listen(self.db, 'after_cursor_execute', listener)
        try:
            call()
        finally:
            event.remove(self.db, 'after_cursor_execute', listener)
        return len(seen)

    def freighter(self, empire):
        return self.ships(empire, 'wayfarer_hull')

    def test_a_repeated_request_makes_as_many_queries_with_nine_empires_as_with_one(self):
        first = self.player('first', rich=True)
        scout = self.ships(first, 'scout_hull')
        planet = self.home(first)
        order = {'mission': 'REINFORCE', 'ship_ids': scout, 'target_planet_id': planet, 'x': 0, 'y': 0, 'preview': True}
        requests = {
            'state': lambda: self.store.run(first, api.state_snapshot),
            'universe': lambda: self.store.transaction(first, self.store.overview),
            'galaxy': lambda: self.store.run(first, lambda e: api.galaxy_snapshot(e, (e.state.system_x, e.state.system_y), 2)),
            'mission preview': lambda: self.store.transaction(first, lambda session, empire, e: self.store.dispatch(session, empire, e, order)),
            'heartbeat': self.store.tick}
        def measure():
            result = {}
            for name, call in requests.items():
                self.now[0] += 10  # Something was produced since the last one.
                result[name] = self.queries(call)
            return result
        measure()
        alone = measure()
        for index in range(8):
            self.war_in_database(first, self.player(f'other{index}'))
        for _ in range(9):  # Each empire once: the first save of a new one adds rows.
            self.now[0] += 10
            self.store.tick()
        crowded = measure()
        # The heartbeat takes another empire now, with less to load than the first one.
        self.assertLessEqual(crowded.pop('heartbeat'), alone.pop('heartbeat'))
        self.assertEqual(crowded, alone)

    def test_the_heartbeat_brings_the_empires_forward_in_turn(self):
        empires = {self.player(name) for name in 'abc'}
        self.now[0] += 100
        for left in (2, 1, 0):
            self.store.tick()
            self.assertEqual(sum(self.updated(empire) < self.now[0] for empire in empires), left)

    def test_an_order_brings_its_target_to_the_arrival_and_leaves_the_others(self):
        a, b, c = self.player('a', rich=True), self.player('b'), self.player('c')
        ship = self.freighter(a)
        for _ in 'abc':
            self.store.tick()
        before = self.updated(c)
        move = self.send(a, 'TRANSPORT', self.home(b), ship, {'raw_ore': 5})
        self.now[0] = move['arrival_at'] + 10
        self.home(a)
        self.assertEqual((self.updated(a), self.updated(b), self.updated(c)), (self.now[0], move['arrival_at'], before))
        self.assertEqual(sum('Carga recebida' in text for text in self.reports(b)), 1)

    def test_an_empire_that_waited_is_as_if_it_had_been_read_all_the_time(self):
        """A laboratory of the colony ends the research earlier than it was saved, and the colony produces more from then on."""
        empire = self.player('a')
        self.store.run(empire, self.enrich)
        with Session(self.db) as session, session.begin():
            home = session.get(m.Planet, session.get(m.Empire, empire).home_planet_id)
            colony = m.Planet(system_id=home.system_id, planet_index=1, empire_id=empire, population_total=900,
                              created_at=utc(self.now[0]), last_updated=utc(self.now[0]))
            session.add(colony)
            session.flush()
            colony = str(colony.id)
            for district, level in {'solar_field': 30, 'ore_extractor': 5, 'orbital_shipyard': 1, 'civil_district': 2, 'research_lab': 1, 'processor': 1}.items():
                session.add(m.District(planet_id=UUID(colony), district_id=district, level=level))
            for resource in ('refined_alloy', 'components', 'volatiles'):
                session.add(m.PlanetStock(planet_id=UUID(colony), resource_id=resource, amount=100000))
        research = self.store.run(empire, lambda e: e.research('extraction', now=e.state.last_updated))
        lab = self.store.run(empire, lambda e: e.build('research_lab', now=e.state.last_updated), planet_id=colony)
        self.assertLess(lab['complete_at'], research['complete_at'])
        start, end = self.now[0], research['complete_at'] + 20000
        def play(steps):
            """Undone at the end: the sessions of this store join the outer transaction."""
            with self.db.connect() as connection:
                outer = connection.begin()
                now = [start]
                store = PersistentStore(connection, self.catalog, clock=lambda: now[0])
                for step in range(1, steps + 1):
                    now[0] = start + (end - start) * step / steps
                    state = store.run(empire, lambda e: e.state.to_dict(), planet_id=colony)
                outer.rollback()
            return state
        often, once = play(40), play(1)
        self.assertEqual(once['universe']['levels'], often['universe']['levels'])
        self.assertEqual(once['districts'], often['districts'])
        self.assertAlmostEqual(once['stocks']['raw_ore'] / often['stocks']['raw_ore'], 1, places=4)

    def test_an_order_that_falls_due_during_reads_counts_once(self):
        a, b, c = self.player('a', rich=True), self.player('b'), self.player('c')
        ship, target = self.freighter(a), self.home(b)
        move = self.send(a, 'TRANSPORT', target, ship, {'components': 7})
        self.now[0] = move['arrival_at'] - 1
        before = self.state(b)['stocks']['components']
        self.now[0] = move['arrival_at']
        calls = [lambda: self.state(b), lambda: self.state(a), lambda: self.state(c), self.store.tick] * 2
        barrier = Barrier(len(calls))
        def start(call):
            barrier.wait(timeout=10)
            call()
        with ThreadPoolExecutor(len(calls)) as pool:
            list(pool.map(start, calls))
        self.assertAlmostEqual(self.state(b)['stocks']['components'], before + 7, delta=.5)  # One second of industry.
        self.assertEqual(sum('Carga recebida' in text for text in self.reports(b)), 1)
        with Session(self.db) as session:
            back = session.scalar(select(func.count()).select_from(m.UniverseOrder).where(
                m.UniverseOrder.empire_id == a, m.UniverseOrder.resolved == False))
        self.assertEqual(back, 1)

    def test_two_orders_at_once(self):
        """The same ship twice: one order counts. Two empires: both count."""
        a, b = self.player('a', rich=True), self.player('b', rich=True)
        ships = {a: self.ships(a, 'scout_hull'), b: self.ships(b, 'scout_hull')}
        fuel = self.state(a)['stocks']['ion_fuel']
        barrier = Barrier(3)
        def order(empire):
            barrier.wait(timeout=10)
            try:
                return empire, self.send(empire, 'MOVE', ships=ships[empire], x=5, y=5)
            except DataValidationError:
                return empire, None
        with ThreadPoolExecutor(3) as pool:
            done = [(empire, fleet) for empire, fleet in pool.map(order, (a, a, b)) if fleet]
        self.assertEqual(sorted(str(empire) for empire, _ in done), sorted(map(str, (a, b))))
        cost = next(fleet['fuel_cost'] for empire, fleet in done if empire == a)
        self.assertAlmostEqual(self.state(a)['stocks']['ion_fuel'], fuel - 2 * cost)
        self.assertEqual([len(self.state(empire)['fleets']) for empire in (a, b)], [1, 1])


if __name__ == '__main__':
    unittest.main()


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class PartiesOfAnOrder(Universe):
    """A due order first advances each empire that it touches, however long ago that empire was read."""
    prepare = stellar_fixtures.CustodyPersistence.prepare
    commission = stellar_fixtures.CustodyPersistence.commission
    adopt = lifecycle_fixtures.Stars.adopt
    order = lifecycle_fixtures.Stars.order

    def besieged(self):
        """A Stargrave of the first empire above the home planet of the second."""
        store, now, a, b, _, unit = self.commission()
        self.adopt(store, now, a, b)
        planet = self.home(b)
        self.intent(a, b, 'war')
        self.now[0] = self.order(a, 'attack', unit, planet)['arrival_at']
        self.state(a)
        return a, b, unit, planet

    def test_a_stargrave_meets_the_cannon_that_its_target_finished_meanwhile(self):
        store, now, a, b, _, unit = self.commission()
        self.adopt(store, now, a, b)
        planet = self.home(b)
        cannon = self.store.run(b, lambda e: build_defense(e, 'point_defense'))
        now[0] = cannon['complete_at'] - 1
        self.intent(a, b, 'war')
        attack = self.order(a, 'attack', unit, planet)
        self.assertLess(self.updated(b), cannon['complete_at'])
        now[0] = attack['arrival_at']
        battle = self.state(a)['universe']['battles'][0]
        self.assertEqual([defense['id'] for defense in battle['defenses_before']], cannon['unit_ids'])

    def test_the_owner_of_an_attacked_stargrave_reads_of_it_at_the_time_of_the_battle(self):
        a, b, unit, planet = self.besieged()
        ship = self.store.run(b, lambda e: e.build_ship('vanguard_hull', now=e.state.last_updated))
        self.now[0] = ship['ready_at']
        attack = self.send(b, 'ATTACK', planet, [ship['id']], target_stellar_id=unit)
        self.assertLess(self.updated(a), attack['arrival_at'])
        self.now[0] = attack['arrival_at']
        self.state(b)
        self.now[0] += 5000
        report = self.state(a)['universe']['reports'][0]
        self.assertIn('Batalha', report['message'])
        self.assertEqual(report['at'], attack['arrival_at'])

    def test_a_bombardment_is_refused_by_the_cannon_that_the_target_finished_meanwhile(self):
        a, b, unit, planet = self.besieged()
        cannon = self.store.run(b, lambda e: build_defense(e, 'point_defense'))
        self.now[0] = cannon['complete_at'] + 5000
        self.assertLess(self.updated(b), cannon['complete_at'])
        with self.assertRaisesRegex(DataValidationError, 'Sem superioridade orbital'):
            self.order(a, 'bombard', unit, planet)

    def test_a_trade_adds_its_cargo_to_what_both_sides_have_when_it_is_delivered(self):
        """Ore that came too early would be processed before it was there."""
        seller, buyer, other = self.player('seller', rich=True), self.player('buyer', rich=True), self.player('other')
        for empire, stocks in ((seller, {'raw_ore': 0, 'volatiles': 500}), (buyer, {'raw_ore': 500, 'volatiles': 0})):
            self.store.run(empire, lambda e: e.state.stocks.update(stocks))
        market = lambda actor, **data: self.store.transaction(actor, lambda session, empire, e: self.store.market(session, empire, e, data))
        offer = market(seller, action='offer', give='volatiles', give_amount=500, want='raw_ore', want_amount=500)
        market(buyer, action='accept', order_id=offer['id'])
        due = epoch(self.one(m.UniverseOrder, m.UniverseOrder.kind == 'trade_delivery').due_at)
        def forecast(e):
            e = deepcopy(e)
            e.advance(due)
            return e.state.stocks
        expected = {empire: self.store.run(empire, forecast) for empire in (seller, buyer)}
        expected[seller]['raw_ore'] += 450
        expected[buyer]['volatiles'] += 450
        self.now[0] = due
        self.state(other)
        for empire, stocks in expected.items():
            found = self.state(empire)['stocks']
            for resource, amount in stocks.items():
                self.assertAlmostEqual(found[resource], amount, places=3, msg=resource)

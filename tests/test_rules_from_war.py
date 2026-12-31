"""Rules that a played war asked for: the end of a bombardment under preparation, looting in proportion and the last well."""
import asyncio
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from threading import Barrier
from unittest.mock import patch
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz import api, pace
from starz.data import Catalog, DataValidationError
from starz.db import models as m
from starz.db.store import utc
from starz.economy import RECRUIT_COST
from starz.persistent import routes
from starz.persistent.combat import MISSILE_LEVEL_DAMAGE, damage_installations, plans, resolve_battle
from starz.persistent.stargrave import command as stargrave_command
from starz.simulation import Engine
import test_api
import test_empire_lifecycle as lifecycle_fixtures
import test_many_empires as many_fixtures
import test_persistent_universe as sql_fixtures
from test_combat3 import engine, ship, unit
from test_stargrave_shot import star

HOUR = 3600
PEACE = ('Operação Stargrave: sem bombardeio, porque a guerra acabou.',
         'O bombardeio estelar detectado não aconteceu, porque a guerra acabou.')
CANCELLED = ('Operação Stargrave: sem bombardeio, porque você cancelou a ordem.',
             'O bombardeio estelar detectado não aconteceu, porque o atacante cancelou a ordem.')


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Preparation(many_fixtures.Universe):
    prepare = many_fixtures.PartiesOfAnOrder.prepare
    commission = many_fixtures.PartiesOfAnOrder.commission
    adopt = many_fixtures.PartiesOfAnOrder.adopt
    order = many_fixtures.PartiesOfAnOrder.order
    besieged = many_fixtures.PartiesOfAnOrder.besieged
    second = lifecycle_fixtures.Stars.second
    unit = lifecycle_fixtures.Stars.unit

    def setUp(self):
        super().setUp()
        self.addCleanup(pace.configure, pace.SPEED)

    def cancel(self, actor, unit, order_id, key=None, **extra):
        return self.store.transaction(actor, lambda session, empire, e: stargrave_command(self.store, session, empire, e, {
            'action': 'cancel', 'unit_id': unit, 'order_id': order_id, 'idempotency_key': key or uuid4().hex, **extra}))

    def seen(self, empire, unit):
        """The unit as the screen of its owner reads it."""
        from starz.persistent.stellar import snapshot
        units = self.store.transaction(empire, lambda session, row, e: snapshot(session, row, e))['units']
        return next(u for u in units if u['id'] == unit)

    def since(self, before):
        lines = []
        for empire, old in before.items():
            new = self.reports(empire)
            self.assertEqual(new[len(new) - len(old):], old)
            lines.append(new[:len(new) - len(old)])
        return lines

    def diaries(self, *empires):
        return {empire: self.reports(empire) for empire in empires}

    def peace(self, a, b):
        self.intent(a, b, 'neutral')
        self.intent(b, a, 'accept')

    def above(self, unit, planet):
        """Puts a unit in the orbit of this planet."""
        with Session(self.db) as session, session.begin():
            row, anchor = session.get(m.StellarUnit, UUID(unit)), session.get(m.Planet, UUID(planet))
            row.system_id, row.planet_id = anchor.system_id, anchor.id

    def test_the_preparation_follows_the_speed_and_an_order_keeps_the_time_it_was_given(self):
        a, b, unit, planet = self.besieged()
        for speed, wait in ((1, 18 * HOUR), (600, 108), (1500, 44)):
            pace.configure(speed)
            with self.subTest(speed=speed):
                order = self.order(a, 'bombard', unit, planet)
                self.assertEqual(order['arrival_at'] - order['departure_at'], wait)
                self.cancel(a, unit, order['order_id'])
        pace.configure(1)
        order = self.order(a, 'bombard', unit, planet)
        pace.configure(1500)
        levels = self.state(b)['districts']
        self.now[0] = order['arrival_at'] - 1
        self.store.tick()
        self.assertEqual(self.seen(a, unit)['cancellable'], {'order_id': order['order_id'], 'target_planet_id': planet, 'until': order['arrival_at']})
        self.assertEqual(self.state(b)['districts'], levels)
        self.now[0] += 1
        self.assertIsNone(self.seen(a, unit)['cancellable'])
        self.assertLess(sum(self.state(b)['districts'].values()), sum(levels.values()))

    def test_a_cancelled_bombardment_frees_the_unit_at_once_and_keeps_the_energy(self):
        a, b, unit, planet = self.besieged()
        full = self.unit(unit).payload['energy']
        order = self.order(a, 'bombard', unit, planet)
        with self.assertRaisesRegex(DataValidationError, 'operação ativa'):
            self.order(a, 'move', unit, self.home(a))
        before, key, levels = self.diaries(a, b), uuid4().hex, self.state(b)['districts']
        preview = self.cancel(a, unit, order['order_id'], preview=True)
        self.assertIsNotNone(self.seen(a, unit)['cancellable'])
        self.assertEqual(self.since(before), [[], []])
        done = self.cancel(a, unit, order['order_id'], key)
        self.assertEqual(done, preview)
        self.assertEqual(done, {'unit_id': unit, 'action': 'cancel', 'order_id': order['order_id'], 'target_planet_id': planet, 'cancelled_at': self.now[0]})
        self.assertEqual(self.since(before), [[CANCELLED[0]], [CANCELLED[1]]])
        view = self.seen(a, unit)
        self.assertEqual((view['cancellable'], view['payload']['active_order_id'], view['payload']['energy']), (None, None, full - 2000))
        # The same request again is the same answer; another one has nothing to cancel.
        self.assertEqual(self.cancel(a, unit, order['order_id'], key), done)
        with self.assertRaisesRegex(DataValidationError, 'não está mais em preparação'):
            self.cancel(a, unit, order['order_id'])
        move = self.order(a, 'move', unit, self.home(a))
        self.now[0] = max(move['arrival_at'], order['arrival_at'])
        self.store.tick()
        self.assertEqual(self.since(before), [['Operação Stargrave: concluída.', CANCELLED[0]], [CANCELLED[1]]])
        self.assertEqual(self.state(b)['districts'], levels)
        self.assertEqual(str(self.unit(unit).planet_id), self.home(a))

    def test_only_the_owner_cancels_and_only_this_bombardment(self):
        a, b, unit, planet = self.besieged()
        first = self.order(a, 'bombard', unit, planet)
        with self.assertRaisesRegex(DataValidationError, 'não pertence ao império'):
            self.cancel(b, unit, first['order_id'])
        other, _ = self.second(unit, a, 9)
        for wrong in ((other, first['order_id']), (unit, str(uuid4()))):
            with self.assertRaisesRegex(DataValidationError, 'não é um bombardeio desta unidade'):
                self.cancel(a, *wrong)
        self.cancel(a, unit, first['order_id'])
        # An old screen does not cancel the next bombardment, and a journey cannot be cancelled.
        second = self.order(a, 'bombard', unit, planet)
        with self.assertRaisesRegex(DataValidationError, 'não está mais em preparação'):
            self.cancel(a, unit, first['order_id'])
        self.assertEqual(self.seen(a, unit)['cancellable']['order_id'], second['order_id'])
        self.cancel(a, unit, second['order_id'])
        move = self.order(a, 'move', unit, self.home(a))
        self.assertIsNone(self.seen(a, unit)['cancellable'])
        with self.assertRaisesRegex(DataValidationError, 'não é um bombardeio desta unidade'):
            self.cancel(a, unit, move['order_id'])

    def test_what_is_due_comes_before_the_cancellation(self):
        for late in (0, 5):
            with self.subTest(late=late):
                if late:
                    self.doCleanups()
                    self.setUp()
                a, b, unit, planet = self.besieged()
                order, levels = self.order(a, 'bombard', unit, planet), self.state(b)['districts']
                self.now[0] = order['arrival_at'] + late
                with self.assertRaisesRegex(DataValidationError, 'não está mais em preparação'):
                    self.cancel(a, unit, order['order_id'])
                self.assertLess(sum(self.state(b)['districts'].values()), sum(levels.values()))
                self.assertEqual(self.reports(a)[0], 'Operação Stargrave: concluída.')
                self.assertNotIn(CANCELLED[0], self.reports(a))

    def test_two_cancellations_at_once_count_as_one(self):
        a, b, unit, planet = self.besieged()
        order, before, barrier = self.order(a, 'bombard', unit, planet), self.diaries(a, b), Barrier(4)
        def send(_):
            barrier.wait(timeout=10)
            try:
                return self.cancel(a, unit, order['order_id'])
            except DataValidationError:
                return None
        with ThreadPoolExecutor(4) as pool:
            self.assertEqual(sum(done is not None for done in pool.map(send, range(4))), 1)
        self.assertEqual(self.since(before), [[CANCELLED[0]], [CANCELLED[1]]])

    def test_peace_ends_the_bombardment_at_once_whoever_accepts_it(self):
        for proposes in ('attacker', 'target'):
            with self.subTest(proposes=proposes):
                if proposes == 'target':
                    self.doCleanups()
                    self.setUp()
                a, b, unit, planet = self.besieged()
                order = self.order(a, 'bombard', unit, planet)
                self.now[0] += 60
                self.intent(*((a, b) if proposes == 'attacker' else (b, a)), 'neutral')
                self.assertIsNotNone(self.seen(a, unit)['cancellable'])
                self.intent(*((b, a) if proposes == 'attacker' else (a, b)), 'accept')
                self.assertIsNone(self.seen(a, unit)['cancellable'])
                self.assertEqual([self.reports(a)[0], self.reports(b)[0]], list(PEACE))
                move = self.order(a, 'move', unit, self.home(a))
                self.now[0] = max(order['arrival_at'], move['arrival_at'])
                self.store.tick()
                for empire, line in zip((a, b), PEACE):
                    self.assertEqual(sum('bombardeio' in text and 'guerra acabou' in text for text in self.reports(empire)), 1)
                    self.assertIn(line, self.reports(empire))

    def test_peace_ends_only_the_bombardments_between_these_two(self):
        a, b, unit, planet = self.besieged()
        third = self.player('third', rich=True)
        self.now[0] += 8 * lifecycle_fixtures.DAY
        self.intent(a, third, 'war')
        extra, _ = self.second(unit, a, 9)
        self.above(extra, self.home(third))
        back, _ = self.second(unit, b, 8)
        self.above(back, self.home(a))
        self.store.run(a, lambda e: e.state.__dict__.update(ships=[], fleets=[]))  # Nothing guards its home planet.
        ended = [self.order(a, 'bombard', unit, planet), self.order(b, 'bombard', back, self.home(a))]
        kept = self.order(a, 'bombard', extra, self.home(third))
        self.peace(a, b)
        with Session(self.db) as session:
            self.assertEqual([session.get(m.UniverseOrder, UUID(o['order_id'])).resolved for o in (*ended, kept)], [True, True, False])
        self.assertEqual((self.seen(a, unit)['cancellable'], self.seen(b, back)['cancellable']), (None, None))
        self.assertEqual(self.seen(a, extra)['cancellable']['order_id'], kept['order_id'])
        for empire in (a, b):  # Each one attacked and was attacked.
            self.assertEqual([self.reports(empire).count(line) for line in PEACE], [1, 1])
        self.assertFalse([line for line in self.reports(third) if 'não aconteceu' in line])
        levels = self.state(third)['districts']
        self.now[0] = kept['arrival_at']
        self.store.tick()
        self.assertLess(sum(self.state(third)['districts'].values()), sum(levels.values()))

    def test_peace_leaves_a_journey_and_what_the_stargrave_lost(self):
        a, b, unit, planet = self.besieged()
        other, _ = self.second(unit, a, 9)
        attack = self.order(a, 'attack', other, planet)
        order = self.order(a, 'bombard', unit, planet)
        with Session(self.db) as session, session.begin():  # As a lost battle leaves it.
            row = session.get(m.StellarUnit, UUID(unit))
            row.payload = {**row.payload, 'subsystems': {**row.payload['subsystems'], 'weapons': 0}, 'active_order_id': None, 'active_action': None,
                           'cancelled_operations': [order['order_id']]}
        with self.assertRaisesRegex(DataValidationError, 'não está mais em preparação'):
            self.cancel(a, unit, order['order_id'])
        self.peace(a, b)
        self.assertEqual(self.unit(other).payload['active_order_id'], attack['order_id'])
        self.now[0] = max(attack['arrival_at'], order['arrival_at'])
        self.store.tick()
        told = [line for line in self.reports(b) if 'não aconteceu' in line]
        self.assertEqual(told, ['O bombardeio estelar detectado não aconteceu, porque a Stargrave perdeu a capacidade de bombardear.'])

    def test_an_order_of_the_version_before(self):
        """It has 18 real hours at any speed. It can be cancelled, and one that was already at peace ends when it is due."""
        a, b, unit, planet = self.besieged()
        pace.configure(1500)
        def old():
            order = self.order(a, 'bombard', unit, planet)
            with Session(self.db) as session, session.begin():
                session.get(m.UniverseOrder, UUID(order['order_id'])).due_at = utc(self.now[0] + 18 * HOUR)
            return order['order_id'], self.now[0] + 18 * HOUR
        order, due = old()
        self.assertEqual(self.seen(a, unit)['cancellable']['until'], due)
        self.cancel(a, unit, order)
        order, due = old()
        with patch('starz.persistent.stargrave.end_war'):  # The peace of that version left it.
            self.peace(a, b)
        self.assertEqual(self.seen(a, unit)['cancellable']['order_id'], order)
        self.now[0] = due
        self.store.tick()
        self.assertIsNone(self.seen(a, unit)['cancellable'])
        self.assertEqual(self.reports(b)[0], PEACE[1])

    def test_a_bombardment_of_an_extinct_empire_can_be_cancelled(self):
        a, b, unit, planet = self.besieged()
        order = self.order(a, 'bombard', unit, planet)
        self.extinguish(b)
        c = self.player('next', rich=True)
        with Session(self.db) as session, session.begin():  # Somebody else settles there; the preparation was never told to them.
            session.get(m.Planet, UUID(planet)).empire_id = c
        self.cancel(a, unit, order['order_id'])
        self.assertEqual(self.reports(a)[0], CANCELLED[0])
        self.assertFalse([line for line in self.reports(c) if 'bombardeio' in line])

    def test_the_route(self):
        a, b, unit, planet = self.besieged()
        order = self.order(a, 'bombard', unit, planet)
        override = patch.object(api.app.state, 'store', self.store, create=True)
        override.start()
        self.addCleanup(override.stop)
        routes.attempts.clear()
        with Session(self.db) as session, session.begin():
            session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.empire_id == a)).username = 'ana'
        async def play():
            async with test_api.client(headers={'x-starz-request': '1'}) as player:
                await player.post('/api/auth/login', json={'username': 'ana', 'password': lifecycle_fixtures.PASSWORD})
                async def post(status, **body):
                    response = await player.post('/api/universe/stargrave', json={'unit_id': unit, 'idempotency_key': str(uuid4()), **body})
                    self.assertEqual(response.status_code, status, response.text)
                    return response.json()
                self.assertEqual((await post(422, action='cancel'))['detail'], 'Informe order_id.')
                self.assertEqual((await post(422, action='move'))['detail'], 'Informe target_planet_id.')
                shown = next(u for u in (await player.get('/api/universe/stellar')).json()['units'] if u['id'] == unit)['cancellable']
                self.assertEqual(shown, {'order_id': order['order_id'], 'target_planet_id': planet, 'until': order['arrival_at']})
                self.assertEqual((await post(200, action='cancel', order_id=shown['order_id']))['action'], 'cancel')
                self.assertIn('não está mais em preparação', (await post(400, action='cancel', order_id=shown['order_id']))['detail'])
        asyncio.run(play())


class Looting(unittest.TestCase):
    STOCKS = {'raw_ore': 40_000, 'volatiles': 1_234.567, 'refined_alloy': 20_000.1, 'components': 8_000, 'ion_fuel': 0, 'fusion_fuel': 333.3}

    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load('game_data', 'persistent_data')

    def raid(self, stocks, freighters, **options):
        a, d = engine(self.catalog, 'a'), engine(self.catalog, 'd')
        for i in range(freighters):
            ship(a, 'wayfarer_hull', f'w{i}')
        ship(a, 'dominion_hull', 'guard')
        d.state.stocks = dict(stocks)
        hold = sum(self.catalog.get('ships', s['hull_id']).cargo_capacity for s in a.state.ships)
        report = resolve_battle(a, list(a.state.ships), d, 'd', **options)
        self.assertEqual(report['outcome'], 'draw' if options else 'attacker')
        for r, n in stocks.items():  # Without any rounding: what one side has more, the other has less.
            self.assertEqual(Fraction(d.state.stocks[r]) + Fraction(report['loot'].get(r, 0)), Fraction(n), r)
        return report['loot'], hold

    def setUp(self):
        # An empty planet has no battle: one ship without weapons is the defender.
        real = resolve_battle.__globals__['fleet_units']
        def units(e, ships):
            return real(e, ships) or [unit('target', hp=1, damage=0)]
        override = patch.dict(resolve_battle.__globals__, fleet_units=units)
        override.start()
        self.addCleanup(override.stop)

    def test_a_great_hold_takes_a_quarter_of_each(self):
        loot, hold = self.raid(self.STOCKS, 5)
        self.assertGreater(hold, sum(self.STOCKS.values()) / 4)
        self.assertEqual(set(loot), set(self.STOCKS) - {'ion_fuel'})
        for r, n in loot.items():
            self.assertAlmostEqual(n, self.STOCKS[r] / 4, places=6)

    def test_a_small_hold_is_full_and_each_resource_is_cut_by_the_same_factor(self):
        loot, hold = self.raid(self.STOCKS, 1)
        self.assertLess(hold, sum(self.STOCKS.values()) / 4)
        self.assertAlmostEqual(sum(loot.values()), hold, places=6)
        self.assertEqual(set(loot), set(self.STOCKS) - {'ion_fuel'})
        factor = hold / sum(self.STOCKS.values())
        for r, n in loot.items():
            self.assertAlmostEqual(n / self.STOCKS[r], factor, places=9)

    def test_nothing_to_take_or_nowhere_to_put_it(self):
        self.assertEqual(self.raid(dict.fromkeys(self.STOCKS, 0), 1)[0], {})
        with patch.object(self.catalog.get('ships', 'dominion_hull'), 'cargo_capacity', 0):
            self.assertEqual(self.raid(self.STOCKS, 0)[0], {})


class LastWell(unittest.TestCase):
    REFUSAL = ('Este é o último Poço de voláteis do planeta. Sem ele, o planeta não produz Voláteis, '
               'necessários para acolher habitantes e fabricar liga.')

    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load('game_data', 'persistent_data')

    def colony(self, wells):
        e = Engine.new(self.catalog, 'seed', 0, 0, 0)
        e.state.districts['volatile_well'] = wells
        return e

    def test_the_last_one_stays_and_the_last_but_one_goes(self):
        e = self.colony(2)
        self.assertEqual(e.demolish('volatile_well', now=0), {'id': 'volatile_well', 'level': 1})
        before = e.state.to_dict()
        with self.assertRaises(DataValidationError) as refused:
            e.demolish('volatile_well', now=0)
        self.assertEqual(str(refused.exception), self.REFUSAL)
        self.assertEqual(e.state.to_dict(), before)

    def test_a_planet_without_a_well_is_as_before(self):
        e = self.colony(0)
        with self.assertRaisesRegex(DataValidationError, 'instalação não construída'):
            e.demolish('volatile_well', now=0)
        e.demolish('ore_extractor', now=0)

    def test_war_still_destroys_the_last_one(self):
        e = self.colony(1)
        damage_installations(e.state, MISSILE_LEVEL_DAMAGE * 99, MISSILE_LEVEL_DAMAGE)
        self.assertEqual(e.state.districts['volatile_well'], 0)

    def test_the_catalog_has_the_flag_and_the_reason_is_true(self):
        districts = self.catalog.items['districts']
        self.assertEqual([key for key, item in districts.items() if item.last_level_stays], ['volatile_well'])
        self.assertEqual([key for key, item in districts.items() if 'volatiles' in item.production], ['volatile_well'])
        self.assertIn('volatiles', RECRUIT_COST)
        self.assertEqual([key for key, item in districts.items() if 'refined_alloy' in item.production], ['processor'])
        self.assertIn('volatiles', districts['processor'].processing)
        self.assertTrue(next(d for d in api.game_catalog()['districts'] if d['id'] == 'volatile_well')['last_level_stays'])


class ShipsAfterAStargrave(unittest.TestCase):
    def test_they_do_not_aim_at_a_ship_that_is_already_dead(self):
        """With armor 2 the simple projection still counts half of the shield of a dead ship."""
        targets = [unit(i, hp=100 + n, shield=400, armor=2) for n, i in enumerate('abcdef')]
        guns = [unit(f'g{i}', damage=700) for i in range(4)]
        hits = plans([star(damage=1_300), *guns], targets, {})
        # The Stargrave destroys two and damages the third; each gun is enough for one ship.
        self.assertEqual([hit[0]['id'] for hit in hits], ['a', 'b', 'c', 'c', 'd', 'e', 'f'])


if __name__ == '__main__':
    unittest.main()

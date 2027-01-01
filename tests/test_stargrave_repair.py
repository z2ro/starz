"""The owner repairs a damaged Stargrave in the orbit of an own planet."""
import asyncio
import os
import re
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz import api, pace
from starz.data import DataValidationError
from starz.db import models as m
from starz.db.store import utc
from starz.persistent import routes, stellar, stellar_custody
from starz.persistent.combat_rules import STELLAR_RULES, SUBSYSTEMS
from starz.persistent.stargrave import command as stargrave_command, damage, repair_price
from starz.persistent.stellar import MODULE_COST, PHASE_SECONDS
import test_api
import test_empire_lifecycle as lifecycle_fixtures
import test_rules_from_war as war_fixtures

HULL, SHIELD, PART = (STELLAR_RULES[key] for key in ('structural_hp', 'shield_capacity', 'subsystem_hp'))
FULL = {'hp': HULL, 'shield': SHIELD, 'subsystem': PART}
DAY = 86400


def strength(hp=HULL, shield=SHIELD, **parts):
    return {'hp': hp, 'shield': shield, 'subsystems': {**dict.fromkeys(SUBSYSTEMS, PART), **parts}}


class Price(unittest.TestCase):
    def setUp(self):
        self.addCleanup(pace.configure, pace.SPEED)
        pace.configure(1)

    def test_the_measure_is_the_mean_of_hull_shield_and_subsystems(self):
        for payload, share in ((strength(), 0), (strength(hp=0), 1 / 3), (strength(shield=0), 1 / 3), (strength(weapons=0), 1 / 15),
                               (strength(HULL / 2, SHIELD / 4, control=0, weapons=PART / 2), (1 / 2 + 3 / 4 + 1.5 / 5) / 3),
                               (strength(0, 0, **dict.fromkeys(SUBSYSTEMS, 0)), 1)):
            with self.subTest(payload=payload):
                self.assertAlmostEqual(float(damage(payload)), share)

    def test_the_worst_pays_half_of_the_five_modules_and_one_phase(self):
        worst = strength(0, 0, **dict.fromkeys(SUBSYSTEMS, 0))
        self.assertEqual(repair_price(worst), ({key: amount * 5 / 2 for key, amount in MODULE_COST.items()}, PHASE_SECONDS))

    def test_the_price_is_rounded_up_and_the_time_follows_the_speed(self):
        self.assertEqual(repair_price(strength(weapons=0)), ({'refined_alloy': 29167, 'components': 18334}, PHASE_SECONDS / 15))
        self.assertEqual(repair_price(strength(hp=HULL - .001))[0], {'refined_alloy': 1, 'components': 1})
        pace.configure(600)
        self.assertEqual(repair_price(strength(weapons=0))[1], 29)  # 28.8 s


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Repair(war_fixtures.Preparation):
    def home_with(self, **lost):
        """A damaged Stargrave of the first empire above its home planet, at war with the second."""
        a, b = self.player('ana', rich=True), self.player('bia', rich=True)
        self.now[0] += 8 * DAY
        self.store.tick()
        unit, planet = self.first(a), self.home(a)
        self.above(unit, planet)
        self.hurt(unit, **lost)
        self.intent(b, a, 'war')
        self.give(a, 600000)
        return a, b, unit, planet

    def first(self, empire):
        """A whole Stargrave, without its construction, which test_stargrave_operations plays."""
        with Session(self.db) as session, session.begin():
            now, universe = utc(self.now[0]), session.get(m.Empire, empire).universe_id
            system = m.StarSystem(universe_id=universe, x=7, y=7, created_at=now)
            session.add(system)
            session.flush()
            source = m.StellarSource(id=stellar.canonical_source_id(system.id), universe_id=universe, origin_system_id=system.id, removed_at=now, created_at=now)
            session.add(source)
            session.flush()
            project = m.StellarProject(id=uuid4(), universe_id=universe, source_id=source.id, empire_id=empire, status='commissioned',
                                       completed_phases=5, phase_records=[], stocks={}, created_at=now, updated_at=now)
            session.add(project)
            session.flush()
            session.add(m.StellarUnit(id=project.id, universe_id=universe, source_id=source.id, project_id=project.id, empire_id=empire, system_id=system.id,
                                      planet_id=None, state='operational', stocks={}, created_at=now, payload={
                                          **strength(), 'original_owner_id': str(empire), 'energy': STELLAR_RULES['energy_capacity'], 'energy_at': self.now[0]}))
            return str(project.id)

    def hurt(self, unit, state='damaged', **lost):
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarUnit, UUID(unit))
            row.payload, row.state = {**row.payload, **strength(**lost)}, state

    def give(self, empire, amount):
        self.store.run(empire, lambda e: e.state.stocks.update(refined_alloy=amount, components=amount))

    def still(self, empire):
        """Stop the industry, so that only the repair moves the stocks."""
        self.store.run(empire, lambda e: e.state.districts.update({key: 0 for key in e.state.districts if key != 'civil_district'}))

    def metal(self, empire, planet=None):
        stocks = self.store.transaction(empire, lambda session, row, e: dict(e.state.stocks), planet_id=planet)
        return stocks.get('refined_alloy', 0), stocks.get('components', 0)

    def repair(self, actor, unit, key=None, planet=None, **extra):
        return self.store.transaction(actor, lambda session, empire, e: stargrave_command(self.store, session, empire, e, {
            'action': 'repair', 'unit_id': unit, 'idempotency_key': key or uuid4().hex, **extra}), planet_id=planet)

    def parts(self, unit):
        payload = self.unit(unit).payload
        return payload['hp'], payload['shield'], payload['subsystems']

    def attack(self, attacker, planet, unit=None, hull='vanguard_hull'):
        """A ship of the attacker on its way, and the time of its arrival."""
        ships = self.ships(attacker, hull)
        return self.send(attacker, 'ATTACK', planet, ships, **({'target_stellar_id': unit} if unit else {}))['arrival_at']

    def place(self, empire):
        return re.escape(self.store.run(empire, lambda e: f'{e.system().planet.name} ({e.state.system_x}:{e.state.system_y})'))

    def told(self, empire):
        return [line for line in self.reports(empire) if 'onserto' in line]

    def test_everything_comes_back_at_the_end_and_nothing_before(self):
        a, b, unit, planet = self.home_with(hp=HULL / 2, shield=0, weapons=0)
        self.still(a)
        before, broken = self.metal(a), self.parts(unit)
        shown = self.seen(a, unit)['repair']
        done = self.repair(a, unit)
        self.assertEqual((shown['cost'], shown['seconds'], shown['reason']), (done['cost'], done['until'] - done['started_at'], None))
        self.assertEqual(done['cost'], repair_price(strength(HULL / 2, 0, weapons=0))[0])
        self.assertEqual(self.metal(a), (before[0] - done['cost']['refined_alloy'], before[1] - done['cost']['components']))
        self.assertEqual(self.seen(a, unit)['repair'], {key: done[key] for key in ('order_id', 'planet_id', 'cost', 'started_at', 'until')} | {'full': FULL})
        self.now[0] = done['until'] - 1
        self.store.tick()
        self.assertEqual(self.parts(unit), broken)
        self.now[0] += 1
        self.store.tick()
        self.assertEqual(self.parts(unit), tuple(strength().values()))
        row = self.unit(unit)
        self.assertEqual((row.state, row.payload['active_order_id'], row.payload['active_action']), ('operational', None, None))
        self.assertEqual(self.metal(a), (before[0] - done['cost']['refined_alloy'], before[1] - done['cost']['components']))
        self.assertEqual(self.seen(a, unit)['repair']['reason'], 'A Stargrave está inteira: não há o que consertar.')
        lines = self.told(a)
        self.assertEqual(len(lines), 2)
        self.assertRegex(lines[1], r'^Conserto da Stargrave iniciado em .+: termina em 40 h 48 min\. Pago: Liga refinada 247\.917, Componentes 155\.834\.$')
        self.assertRegex(lines[0], r'^Conserto da Stargrave concluído em .+: casco, escudos e subsistemas estão inteiros\.$')
        self.assertEqual(self.told(b), [])

    def test_an_incapacitated_unit_is_repaired_and_gains_no_energy_for_the_time_without_control(self):
        a, _, unit, _ = self.home_with(control=0, state='incapacitated')
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarUnit, UUID(unit))
            row.payload = {**row.payload, 'energy': 1500, 'energy_at': self.now[0]}
        done = self.repair(a, unit)
        self.now[0] = done['until']
        self.store.tick()
        row = self.unit(unit)
        self.assertEqual((row.state, row.payload['energy'], row.payload['energy_at']), ('operational', 1500, done['until']))
        self.now[0] += 10
        self.assertEqual(self.seen(a, unit)['payload']['energy'], 1510)

    def test_weapons_at_zero_bombard_again_after_the_repair(self):
        a, b, unit, planet = self.home_with(weapons=0)
        target = self.home(b)
        with self.assertRaisesRegex(DataValidationError, 'Armamento incapacitado'):
            self.order(a, 'attack', unit, target)
        self.now[0] = self.repair(a, unit)['until']
        self.now[0] = self.order(a, 'attack', unit, target)['arrival_at']
        levels = self.state(b)['districts']
        self.now[0] = self.order(a, 'bombard', unit, target)['arrival_at']
        self.assertLess(sum(self.state(b)['districts'].values()), sum(levels.values()))

    def test_who_cannot_be_repaired_reads_why_and_pays_nothing(self):
        a, b, unit, planet = self.home_with(weapons=0)
        self.still(a)
        before = self.metal(a)
        def refused(text, actor=a):
            with self.assertRaisesRegex(DataValidationError, text):
                self.repair(actor, unit)
            if actor == a:
                self.assertRegex(self.seen(a, unit)['repair']['reason'], text)
        refused('não pertence ao império', b)
        self.above(unit, self.home(b))
        refused('órbita de um planeta seu')
        with Session(self.db) as session, session.begin():
            session.get(m.StellarUnit, UUID(unit)).planet_id = None
        refused('órbita de um planeta seu')
        self.above(unit, planet)
        self.hurt(unit, state='operational')
        refused('está inteira')
        self.hurt(unit, weapons=0)
        self.assertEqual(self.metal(a), before)
        self.give(a, 20000)
        refused(r'Estoque insuficiente no planeta em órbita: faltam [^,]+ 9\.167\.$')
        self.assertEqual(self.metal(a), (20000, 20000))
        self.give(a, 29167)
        self.order(a, 'move', unit, planet)
        refused('em viagem')
        self.assertEqual(self.told(a), [])
        self.hurt(unit, hp=0, state='sealed_wreck')
        with self.assertRaisesRegex(DataValidationError, 'destruída'):
            self.repair(a, unit)
        self.assertEqual(self.metal(a), (29167, 29167))

    def test_the_planet_in_orbit_pays_and_gets_back_whatever_planet_is_selected(self):
        a, _, unit, planet = self.home_with(weapons=0)
        with Session(self.db) as session, session.begin():
            home = session.get(m.Planet, UUID(planet))
            colony = m.Planet(system_id=home.system_id, planet_index=1, empire_id=a, population_total=10, created_at=utc(self.now[0]), last_updated=utc(self.now[0]))
            session.add(colony)
            session.flush()
            colony = str(colony.id)
        self.still(a)
        self.store.transaction(a, lambda session, row, e: e.state.stocks.update(refined_alloy=50000, components=50000), planet_id=colony)
        home_metal = self.metal(a)
        for pays, other, rich, poor in ((planet, colony, home_metal, (50000, 50000)), (colony, planet, (50000, 50000), home_metal)):
            with self.subTest(pays=pays):
                self.above(unit, pays)
                done = self.repair(a, unit, planet=other)
                self.assertEqual(done['planet_id'], pays)
                self.assertEqual((self.metal(a, pays), self.metal(a, other)), ((rich[0] - 29167, rich[1] - 18334), poor))
                self.store.transaction(a, lambda session, empire, e: stargrave_command(self.store, session, empire, e, {
                    'action': 'cancel', 'unit_id': unit, 'order_id': done['order_id'], 'idempotency_key': uuid4().hex}), planet_id=other)
                self.assertEqual((self.metal(a, pays), self.metal(a, other)), (rich, poor))

    def test_a_cancelled_repair_gives_back_the_price_of_the_time_that_was_left(self):
        a, b, unit, _ = self.home_with(weapons=0)
        self.still(a)
        before, broken = self.metal(a), self.parts(unit)
        first = self.repair(a, unit)
        self.assertEqual(self.cancel(a, unit, first['order_id'])['returned'], first['cost'])
        self.assertEqual(self.metal(a), before)
        done = self.repair(a, unit)
        self.now[0] += (done['until'] - done['started_at']) / 4
        key, preview = uuid4().hex, self.cancel(a, unit, done['order_id'], preview=True)
        self.assertNotIn('returned', preview)
        ended = self.cancel(a, unit, done['order_id'], key)
        self.assertEqual(ended['returned'], {'refined_alloy': 21875, 'components': 13750})
        self.assertEqual(self.cancel(a, unit, done['order_id'], key), ended)
        self.assertEqual(self.metal(a), (before[0] - 29167 + 21875, before[1] - 18334 + 13750))
        self.assertEqual(self.parts(unit), broken)
        with self.assertRaisesRegex(DataValidationError, 'já terminou'):
            self.cancel(a, unit, done['order_id'])
        with self.assertRaisesRegex(DataValidationError, 'não pertence ao império'):
            self.cancel(b, unit, done['order_id'])
        self.assertRegex(self.told(a)[0], rf'^Conserto da Stargrave em {self.place(a)} cancelado por você: nada foi restaurado\. Devolvido: Componentes 13\.750, Liga refinada 21\.875\.$')
        self.now[0] = done['until'] + 5
        self.store.tick()
        self.assertEqual((self.parts(unit), len(self.told(a)), self.told(b)), (broken, 4, []))

    def test_a_move_ends_the_repair_and_an_attack_is_refused(self):
        a, b, unit, planet = self.home_with(weapons=PART / 2)
        self.still(a)
        before, broken = self.metal(a), self.parts(unit)
        done = self.repair(a, unit)
        for action in ('attack', 'bombard'):
            with self.assertRaisesRegex(DataValidationError, 'está em conserto: cancele'):
                self.order(a, action, unit, self.home(b))
        self.now[0] += (done['until'] - done['started_at']) / 2
        request = {'action': 'move', 'unit_id': unit, 'target_planet_id': planet, 'idempotency_key': uuid4().hex}
        move = lambda **extra: self.store.transaction(a, lambda session, empire, e: stargrave_command(self.store, session, empire, e, {**request, **extra}))
        move(preview=True)
        self.assertEqual(self.seen(a, unit)['repair']['order_id'], done['order_id'])
        sent = move()
        self.assertEqual(self.metal(a), (before[0] - done['cost']['refined_alloy'] // 2, before[1] - done['cost']['components'] // 2))
        self.assertRegex(self.told(a)[0], rf'^Conserto da Stargrave em {self.place(a)} encerrado pela partida da unidade: nada foi restaurado\.')
        self.now[0] = max(sent['arrival_at'], done['until'])
        self.store.tick()
        self.assertEqual((self.parts(unit), self.unit(unit).state, str(self.unit(unit).planet_id)), (broken, 'damaged', planet))
        self.assertEqual(len(self.told(a)), 2)

    def test_a_battle_ends_the_repair_of_each_unit_that_takes_part(self):
        for aimed in (True, False):
            with self.subTest(aimed=aimed):
                if not aimed:
                    self.doCleanups()
                    self.setUp()
                a, b, unit, planet = self.home_with(weapons=0)
                other, _ = self.second(unit, a, 9)
                self.above(other, planet)
                arrival = self.attack(b, planet, unit if aimed else None)
                self.still(a)
                before = self.metal(a)
                done, kept = self.repair(a, unit), self.repair(a, other)
                self.assertLess(arrival, done['until'])
                left = (done['until'] - arrival) / (done['until'] - done['started_at'])
                self.now[0] = arrival
                self.store.tick()
                self.assertGreater(left, 0)
                self.assertEqual(self.unit(unit).payload['subsystems']['weapons'], 0)
                back = {key: round(paid * left) for key, paid in done['cost'].items()}
                lines = [line for line in self.reports(a) if 'onserto' in line or 'Batalha' in line]
                self.assertIn('Batalha', lines[0])
                ended = [line for line in lines if re.match(rf'Conserto da Stargrave em {self.place(a)} interrompido por uma batalha: nada foi restaurado', line)]
                # A battle about one unit leaves the repair of the other.
                self.assertEqual(len(ended), 1 if aimed else 2)
                self.assertEqual(self.unit(other).payload['active_action'], 'repair' if aimed else None)
                paid = [done['cost'][key] * 2 - back[key] * len(ended) for key in ('refined_alloy', 'components')]
                loot = self.store.run(a, lambda e: e.state.universe['battles'][0])['loot']
                for found, had, spent, key in zip(self.metal(a), before, paid, ('refined_alloy', 'components')):
                    self.assertAlmostEqual(found, had - spent - loot.get(key, 0), places=3)
                self.assertEqual(self.told(b), [])
                self.now[0] = max(done['until'], kept['until'])
                self.store.tick()
                self.assertEqual(self.unit(unit).payload['subsystems']['weapons'], 0)
                self.assertEqual(self.unit(other).payload['subsystems']['weapons'], PART if aimed else 0)

    def test_the_attack_of_another_stargrave_ends_it_too(self):
        a, b, unit, planet = self.home_with(weapons=0)
        rival, _ = self.second(unit, b, 9)
        self.hurt(rival, state='operational')
        sent = self.order(b, 'attack', rival, planet)
        self.hurt(unit, hp=HULL / 2, shield=0, weapons=0)
        done = self.repair(a, unit)
        self.assertLess(sent['arrival_at'], done['until'])
        self.now[0] = sent['arrival_at']
        self.store.tick()
        self.assertIn('interrompido por uma batalha', self.told(a)[0])
        self.assertIsNone(self.unit(unit).payload['active_order_id'])
        self.assertLess(self.unit(unit).payload['hp'], HULL / 2)
        self.assertEqual(self.told(b), [])

    def test_an_attack_that_arrives_without_war_leaves_the_repair(self):
        a, b, unit, planet = self.home_with(weapons=0)
        arrival = self.attack(b, planet)
        done = self.repair(a, unit)
        self.peace(a, b)
        self.now[0] = arrival
        self.store.tick()
        self.assertEqual(self.seen(a, unit)['repair']['order_id'], done['order_id'])
        self.now[0] = done['until']
        self.store.tick()
        self.assertEqual(self.unit(unit).state, 'operational')

    def test_an_attack_at_the_very_moment_of_the_end_meets_a_whole_stargrave(self):
        """Whichever of the two orders has the lower id."""
        for battle_first in (True, False):
            with self.subTest(battle_first=battle_first):
                if not battle_first:
                    self.doCleanups()
                    self.setUp()
                a, b, unit, planet = self.home_with(shield=0, weapons=0)
                arrival = self.attack(b, planet, unit)
                done = self.repair(a, unit)
                with Session(self.db) as session, session.begin():
                    mission = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'mission', m.UniverseOrder.resolved == False))
                    values = {column.name: getattr(mission, column.name) for column in m.UniverseOrder.__table__.columns}
                    session.delete(mission)
                    session.flush()
                    session.add(m.UniverseOrder(**{**values, 'id': UUID(int=1 if battle_first else 2**128 - 1), 'due_at': utc(done['until'])}))
                    fleet = session.scalar(select(m.Fleet).where(m.Fleet.empire_id == b, m.Fleet.status == 'TRANSIT'))
                    fleet.arrival_at = utc(done['until'])
                self.assertLess(arrival, done['until'])
                self.now[0] = done['until']
                self.store.tick()
                battle = self.store.run(a, lambda e: e.state.universe['battles'][0])
                self.assertEqual(battle['defender_stellar_before'][0]['shield'], SHIELD)
                self.assertEqual(self.unit(unit).payload['subsystems']['weapons'], PART)
                lines = self.reports(a)[:3]
                self.assertIn('Batalha', lines[0])
                self.assertIn('concluído', lines[1])
                self.assertEqual(len(self.told(a)), 2)

    def test_two_requests_at_once_and_a_repeated_one_make_one_repair(self):
        a, _, unit, _ = self.home_with(weapons=0)
        self.still(a)
        before, key = self.metal(a), uuid4().hex
        for keys, made in (([key] * 4, 4), ([uuid4().hex for _ in range(4)], 1)):
            barrier = Barrier(4)
            def send(key):
                barrier.wait(timeout=10)
                try:
                    return self.repair(a, unit, key)
                except DataValidationError as error:
                    self.assertIn('já está em conserto', str(error))
            with ThreadPoolExecutor(4) as pool:
                done = [answer for answer in pool.map(send, keys) if answer]
            self.assertEqual(len(done), made)
            self.assertEqual(len({answer['order_id'] for answer in done}), 1)
            self.assertEqual(self.metal(a), (before[0] - 29167, before[1] - 18334))
            self.cancel(a, unit, done[0]['order_id'])
        # The key of an ended repair gives its old answer and begins nothing.
        self.assertEqual(self.repair(a, unit, key)['order_id'], self.repair(a, unit, key)['order_id'])
        self.assertIsNone(self.unit(unit).payload['active_order_id'])
        self.assertEqual(self.metal(a), before)

    def test_nobody_else_sees_the_repair(self):
        a, b, unit, planet = self.home_with(weapons=0)
        done = self.repair(a, unit)
        self.above(unit, self.home(b))  # Where the other empire sees that there is a unit.
        seen = self.store.transaction(b, lambda session, row, e: [self.store.overview(session, row, e), stellar_custody.snapshot(session, row, e)])
        self.assertEqual([view['roles']['operational_owner'] for view in seen[1]['units']], [False])
        self.assertNotIn("'repair': ", str(seen[1]))
        self.assertNotIn(done['order_id'], str(seen))
        self.assertEqual(self.told(b), [])

    def test_the_extinction_of_the_owner_ends_it_without_a_word(self):
        a, b, unit, planet = self.home_with(weapons=0)
        done = self.repair(a, unit)
        self.extinguish(a)
        row = self.unit(unit)
        self.assertEqual((row.state, row.payload['active_order_id'], str(row.planet_id)), ('sealed_wreck', None, planet))
        self.now[0] = max(self.now[0], done['until'])
        self.store.tick()
        self.assertEqual((self.unit(unit).state, self.unit(unit).payload['hp']), ('sealed_wreck', 0))

    def test_the_extinction_of_an_enemy_leaves_it(self):
        a, b, unit, _ = self.home_with(weapons=0)
        done = self.repair(a, unit)
        with Session(self.db) as session, session.begin():
            session.get(m.UniverseOrder, UUID(done['order_id'])).due_at = utc(self.now[0] + 9999 * DAY)
        self.extinguish(b)
        self.assertEqual(self.unit(unit).payload['active_order_id'], done['order_id'])
        with Session(self.db) as session:
            order = session.get(m.UniverseOrder, UUID(done['order_id']))
            self.assertEqual((order.payload['mission'], order.resolved), ('repair', False))

    def test_a_planet_that_is_no_longer_own_restores_nothing(self):
        a, b, unit, planet = self.home_with(weapons=0)
        done = self.repair(a, unit)
        self.above(unit, self.home(b))
        self.now[0] = done['until']
        self.store.tick()
        self.assertEqual(self.unit(unit).payload['subsystems']['weapons'], 0)
        self.assertIsNone(self.unit(unit).payload['active_order_id'])
        self.assertRegex(self.told(a)[0], rf'^Conserto da Stargrave em {self.place(a)} encerrado, porque a unidade não está mais na órbita de um planeta seu: nada foi restaurado\. Devolvido: nada\.$')

    def test_a_repair_that_was_set_aside_can_be_cancelled_and_does_not_stop_a_battle(self):
        for way in ('cancel', 'battle'):
            with self.subTest(way=way):
                if way == 'battle':
                    self.doCleanups()
                    self.setUp()
                a, b, unit, planet = self.home_with(weapons=0)
                done = self.repair(a, unit)
                with patch('starz.persistent.stargrave.restore', side_effect=RuntimeError('broken')), self.assertLogs('starz.orders', 'ERROR'):
                    self.now[0] = done['until']
                    self.store.tick()
                self.assertEqual(self.unit(unit).payload['active_order_id'], done['order_id'])
                if way == 'cancel':
                    # The screen knows by this that the order was set aside: an answer after the end still has it.
                    view = self.seen(a, unit)
                    self.assertGreaterEqual(view['payload']['energy_at'], view['repair']['until'])
                    self.assertEqual(self.cancel(a, unit, done['order_id'])['returned'], {})
                else:
                    self.now[0] = self.attack(b, planet, unit)
                    self.store.tick()
                    self.assertIn('Batalha', self.reports(a)[0])
                self.assertIsNone(self.unit(unit).payload['active_order_id'])
                self.assertEqual(self.unit(unit).payload['subsystems']['weapons'], 0)

    def test_the_repair_follows_the_speed_and_keeps_the_time_it_was_given(self):
        a, _, unit, _ = self.home_with(weapons=0)
        pace.configure(600)
        done = self.repair(a, unit)
        self.assertEqual(done['until'] - done['started_at'], 29)
        pace.configure(1)
        self.assertEqual(self.seen(a, unit)['repair']['until'], done['until'])
        self.now[0] = done['until']
        self.store.tick()
        self.assertEqual(self.unit(unit).state, 'operational')

    def test_the_route_of_the_repair(self):
        a, _, unit, planet = self.home_with(weapons=0)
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
                async def shown():
                    return next(u for u in (await player.get('/api/universe/stellar')).json()['units'] if u['id'] == unit)['repair']
                self.assertEqual(await shown(), {'full': FULL, 'cost': {'refined_alloy': 29167, 'components': 18334}, 'seconds': PHASE_SECONDS // 15, 'reason': None})
                done = await post(200, action='repair')
                self.assertEqual((await shown())['order_id'], done['order_id'])
                self.assertIn('já está em conserto', (await post(400, action='repair'))['detail'])
                self.assertEqual((await post(200, action='cancel', order_id=done['order_id']))['returned'], done['cost'])
        asyncio.run(play())

    def test_a_core_says_how_long_it_is_still_unstable(self):
        a, b, unit, planet = self.home_with(weapons=0)
        self.hurt(unit, hp=0, state='sealed_wreck')
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarUnit, UUID(unit))
            row.payload = {**row.payload, 'defeated_at': self.now[0] - 3600}
        guard = self.ships(a, 'vanguard_hull')
        self.assertTrue(guard)
        stable = self.unit(unit).payload['defeated_at'] + stellar_custody.STABILIZATION_SECONDS
        self.assertEqual(self.seen(a, unit)['stable_at'], stable)
        left = stable - self.now[0]
        claim = lambda: self.store.transaction(a, lambda session, empire, e: stellar_custody.command(self.store, session, empire, e, {
            'action': 'claim', 'unit_id': unit, 'idempotency_key': uuid4().hex}))
        from starz.wording import duration
        with self.assertRaisesRegex(DataValidationError, f'^Núcleo ainda em estabilização: faltam {duration(left)}\\.$'):
            claim()
        self.now[0] = stable
        self.assertEqual(claim()['status'], 'pending')


# The inherited cases run in their own module.
for name in [name for name in dir(war_fixtures.Preparation) if name.startswith('test_')]:
    setattr(Repair, name, None)
del name


if __name__ == '__main__':
    unittest.main()

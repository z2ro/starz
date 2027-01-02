"""Beginner protection, extinction by inactivity and the home planet, on PostgreSQL with a simulated clock."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from time import sleep
from unittest.mock import patch
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from starz import api, pace
from starz.data import DataValidationError
from starz.db import models as m
from starz.db.store import epoch, utc
from starz.defenses import build_defense
from starz.persistent import lifecycle, routes, stellar, stellar_custody as custody
from starz.persistent.security import password_hash
from tests.universe_state import SettledStore
from starz.persistent.stargrave import command as stargrave_command
import test_persistent_universe as sql_fixtures
import test_stellar_custody as stellar_fixtures

DAY = 86400
PASSWORD = 'twelve-good-characters'
ENCODED = password_hash(PASSWORD)
PRIVATE = (m.Research, m.CompletedTechnology, m.Notice, m.SystemKnowledge, m.EmpireProgress, m.Fleet, m.FleetShip, m.Ship)
LOCAL = (m.PlanetStock, m.District, m.Construction, m.PlanetDefenseState)


class Universe(unittest.TestCase):
    """One schema for each test, because an extinction moves the clock of the whole universe."""
    def setUp(self):
        sql_fixtures.SharedUniverse.setUpClass.__func__(type(self))
        self.addCleanup(sql_fixtures.SharedUniverse.tearDownClass.__func__, type(self))
        self.now = [1000.0]
        self.store = SettledStore(self.db, self.catalog, clock=lambda: self.now[0])

    def player(self, name, rich=False):
        with Session(self.db) as session, session.begin():
            empire = self.store.create_player(session, name).id
        self.account(empire, name)
        if rich:
            self.store.run(empire, self.enrich)
        return empire

    def account(self, empire, name):
        with Session(self.db) as session, session.begin():
            session.add(m.PlayerAccount(username=name, password_hash=ENCODED, empire_id=empire,
                                        created_at=utc(self.now[0]), last_access_at=utc(self.now[0])))

    def enrich(self, e):
        e.state.universe['levels'] = {t.id: 1 if t.kind == 'breakthrough' else 5 for t in self.catalog.items['technologies'].values()}
        e.state.research['completed'] = list(e.state.universe['levels'])
        e.state.research['completed_at'] = {key: self.now[0] for key in e.state.research['completed']}
        e.state.population_total = 500
        e.state.districts.update(solar_field=100, processor=3, manufacturing=3, orbital_shipyard=8)
        e.state.stocks.update(refined_alloy=1000000, components=1000000, volatiles=10000, ion_fuel=100000, fusion_fuel=100000)

    def ships(self, empire, *hulls):
        built = [self.store.run(empire, lambda e: e.build_ship(hull, now=e.state.last_updated)) for hull in hulls]
        self.now[0] = max(ship['ready_at'] for ship in built)
        self.store.tick()
        return [ship['id'] for ship in built]

    @staticmethod
    def protect(session, identity, at):
        """Begins the protection again, also for an empire that a war left without it: only the database can do that."""
        empire = session.get(m.Empire, UUID(str(identity)))
        empire.created_at, empire.protection_ended_at = utc(at), None

    def expire(self, empire, at):
        """The last access of this account was 365 days before ``at``."""
        with Session(self.db) as session, session.begin():
            account = session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.empire_id == empire))
            account.last_access_at = utc(at) - timedelta(days=365)

    def extinguish(self, empire):
        self.expire(empire, self.now[0])
        self.store.tick()
        self.assertIsNotNone(self.empire(empire).extinct_at)

    def empire(self, identity):
        with Session(self.db) as session:
            return session.get(m.Empire, identity)

    def one(self, model, *where):
        with Session(self.db) as session:
            return session.scalar(select(model).where(*where))

    def home(self, empire):
        return self.store.run(empire, lambda e: e.state.planet_id)

    def state(self, empire):
        return self.store.run(empire, lambda e: e.state.to_dict())

    def reports(self, empire):
        return [report['message'] for report in self.state(empire)['universe']['reports']]

    def intent(self, actor, target, intent):
        return self.store.transaction(actor, lambda session, empire, e: self.store.diplomacy(session, empire, e, str(target), intent))

    def relation(self, a, b):
        with Session(self.db) as session:
            return self.store.relation(session, a, b)['status']

    def war_in_database(self, a, b):
        """A war that no route can make today: against an empire that is still protected."""
        with Session(self.db) as session, session.begin():
            session.add(m.UniverseOrder(universe_id=session.get(m.Empire, a).universe_id, empire_id=a, kind='diplomacy',
                payload={'parties': sorted([str(a), str(b)]), 'status': 'war', 'proposal': None}, resolved=True))

    def send(self, actor, mission, planet=None, ships=(), cargo=None, **extra):
        request = {'mission': mission, 'ship_ids': list(ships), 'target_planet_id': planet, 'planet_index': None,
                   'cargo': cargo or {}, 'x': 0, 'y': 0, **extra}
        return self.store.transaction(actor, lambda session, empire, e: self.store.dispatch(session, empire, e, request))

    def missiles(self, actor, planet, count=2):
        return self.store.transaction(actor, lambda session, empire, e: self.store.launch_missiles(session, empire, e, planet, count))

    def arm(self, empire):
        self.store.run(empire, lambda e: build_defense(e, 'orbital_missile_battery'))
        job = self.store.run(empire, lambda e: build_defense(e, 'strategic_missile', 4))
        self.now[0] = max(self.now[0] + 35000, job['complete_at'])
        self.store.tick()

    def dump(self):
        with self.db.connect() as connection:
            return {table.name: sorted(map(repr, connection.execute(table.select()))) for table in m.Base.metadata.sorted_tables}


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Protection(Universe):
    def test_nobody_declares_war_one_second_before_the_end_of_the_protection(self):
        old = self.player('old')
        self.now[0] += 30 * DAY
        self.addCleanup(pace.configure, pace.SPEED)
        for speed, seconds in ((1, 7 * DAY), (1500, 404)):  # 604,800 / 1500 = 403.2, rounded up.
            with self.subTest(speed=speed):
                pace.configure(speed)
                new, start = self.player(f'new{speed}'), self.now[0]
                self.now[0] = start + seconds - 1
                with self.assertRaisesRegex(DataValidationError, f'new{speed} está sob proteção'):
                    self.intent(old, new, 'war')
                self.assertEqual((self.relation(old, new), self.protected_until(old, new)), ('neutral', start + seconds))
                self.now[0] = start + seconds + 1
                self.assertIsNone(self.protected_until(old, new))
                self.intent(old, new, 'war')
                self.assertEqual(self.relation(old, new), 'war')

    def protected_until(self, actor, empire):
        view = self.store.transaction(actor, self.store.overview)
        return next(player['protected_until'] for player in view['players'] if player['id'] == str(empire))

    def test_a_slower_universe_gives_the_protection_back_only_to_who_had_no_war(self):
        a, b, c = (self.player(name) for name in 'abc')
        start = self.now[0]
        self.addCleanup(pace.configure, pace.SPEED)
        pace.configure(1500)
        self.now[0] = start + 500
        self.intent(a, b, 'war')
        pace.configure(1)
        # Both sides of the war stay without protection, also after a peace; c had no war and is protected again.
        self.assertEqual([self.protected_until(a, empire) for empire in (a, b, c)], [None, None, start + 7 * DAY])
        self.intent(a, b, 'neutral')
        self.intent(b, a, 'accept')
        self.intent(c, b, 'war')
        self.assertEqual(self.protected_until(a, c), None)

    def test_a_faster_universe_ends_the_protection_earlier(self):
        a, b = self.player('a'), self.player('b')
        self.now[0] += 500
        self.assertIsNotNone(self.protected_until(a, b))
        self.addCleanup(pace.configure, pace.SPEED)
        pace.configure(1500)
        self.assertIsNone(self.protected_until(a, b))
        self.intent(a, b, 'war')

    def test_the_protection_is_over_at_seven_days(self):
        old = self.player('old')
        self.now[0] += 30 * DAY
        new = self.player('new')
        self.now[0] += 7 * DAY
        self.intent(old, new, 'war')

    def test_declaring_war_ends_the_own_protection_at_once_and_for_everybody(self):
        self.player('old')
        third = self.player('third')
        self.now[0] += 30 * DAY
        new = self.player('new')
        old = self.one(m.Empire, m.Empire.name == 'old').id
        for intent in ('propose', 'neutral'):
            self.intent(new, old, intent)
            with self.assertRaisesRegex(DataValidationError, 'proteção'):
                self.intent(third, new, 'war')
        self.intent(old, new, 'propose')
        self.intent(new, old, 'accept')
        with self.assertRaisesRegex(DataValidationError, 'proteção'):
            self.intent(third, new, 'war')
        self.intent(new, old, 'war')
        self.assertEqual(sum('proteção de iniciante terminou' in text for text in self.reports(new)), 1)
        self.intent(third, new, 'war')
        self.assertEqual(self.relation(third, new), 'war')
        # Peace does not give the protection back.
        self.intent(old, new, 'propose')
        self.intent(new, old, 'accept')
        self.intent(old, new, 'war')
        self.assertEqual(self.relation(old, new), 'war')

    def test_a_refused_declaration_does_not_end_the_protection_of_who_tried(self):
        a, b, c = self.player('a'), self.player('b'), self.player('c')
        with self.assertRaisesRegex(DataValidationError, 'b está sob proteção'):
            self.intent(a, b, 'war')
        with self.assertRaisesRegex(DataValidationError, 'a está sob proteção'):
            self.intent(c, a, 'war')

    def test_attack_and_missile_are_refused_while_espionage_and_recon_go(self):
        old = self.player('old', rich=True)
        fighters = self.ships(old, 'vanguard_hull')
        scouts = self.ships(old, 'scout_hull', 'scout_hull')
        self.arm(old)
        self.now[0] += 30 * DAY
        new = self.player('new')
        planet = self.home(new)
        self.war_in_database(old, new)
        with self.assertRaisesRegex(DataValidationError, 'Ataque exige guerra'):
            self.send(old, 'ATTACK', planet, fighters)
        with self.assertRaisesRegex(DataValidationError, 'Lançamento exige guerra'):
            self.missiles(old, planet)
        for mission, ship in zip(('ESPIONAGE', 'RECON'), scouts):
            self.now[0] = self.send(old, mission, planet, [ship])['arrival_at']
        self.store.tick()
        self.assertEqual(sum('Inteligência de' in text for text in self.reports(old)), 2)
        self.now[0] = epoch(self.empire(new).created_at) + 7 * DAY
        self.send(old, 'ATTACK', planet, fighters)
        self.missiles(old, planet)

    def test_an_order_that_arrives_under_the_protection_does_nothing(self):
        old, new = self.player('old', rich=True), self.player('new')
        fighters = self.ships(old, 'vanguard_hull')
        self.arm(old)
        self.now[0] += 8 * DAY
        planet = self.home(new)
        self.intent(old, new, 'war')
        fleet = self.send(old, 'ATTACK', planet, fighters)
        strike = self.missiles(old, planet)
        with Session(self.db) as session, session.begin():
            self.protect(session, new, self.now[0])
        self.now[0] = max(fleet['arrival_at'], strike['arrival_at'])
        self.store.tick()
        for empire in (old, new):
            self.assertEqual(self.state(empire)['universe'].get('battles', []), [])
        self.now[0] += 2 * DAY
        self.assertEqual([ship['id'] for ship in self.state(old)['ships']], fighters)

    def test_players_show_until_when_an_empire_is_protected(self):
        old = self.player('old')
        self.now[0] += 30 * DAY
        new = self.player('new')
        until = self.now[0] + 7 * DAY
        def seen(actor):
            view = self.store.transaction(actor, self.store.overview)
            return {player['name']: player['protected_until'] for player in view['players']}
        self.assertEqual(seen(old), {'old': None, 'new': until})
        self.assertEqual(seen(new), {'old': None, 'new': until})
        self.intent(new, old, 'war')
        self.assertEqual(seen(old), {'old': None, 'new': None})


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Extinction(Universe):
    def test_edge_of_365_days_and_everything_that_ends(self):
        gone, other = self.player('gone', rich=True), self.player('other')
        self.ships(gone, 'vanguard_hull')
        self.store.run(gone, lambda e: build_defense(e, 'point_defense'))
        self.store.run(gone, lambda e: e.build('civil_district'))
        self.store.transaction(gone, lambda session, empire, e: self.store.market(session, empire, e,
            {'action': 'offer', 'give': 'components', 'want': 'raw_ore', 'give_amount': 10, 'want_amount': 10}))
        self.intent(gone, other, 'propose')
        planet, start = UUID(self.home(gone)), self.now[0]
        self.expire(gone, start + 365 * DAY)
        self.expire(other, start + 9999 * DAY)
        self.now[0] = start + 365 * DAY - 1
        self.store.tick()
        self.assertIsNone(self.empire(gone).extinct_at)
        self.assertEqual(self.one(m.Planet, m.Planet.id == planet).empire_id, gone)
        self.now[0] = start + 365 * DAY + 1
        self.store.tick()
        row = self.empire(gone)
        self.assertEqual((epoch(row.extinct_at), row.home_planet_id), (start + 365 * DAY, None))
        free = self.one(m.Planet, m.Planet.id == planet)
        self.assertEqual((free.empire_id, free.population_total), (None, 0))
        with Session(self.db) as session:
            for model in PRIVATE:
                self.assertEqual(session.scalar(select(func.count()).select_from(model).where(model.empire_id == gone)), 0, model)
            for model in LOCAL:
                self.assertEqual(session.scalar(select(func.count()).select_from(model).where(model.planet_id == planet)), 0, model)
            self.assertEqual(session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.empire_id == gone,
                m.UniverseOrder.resolved == False)).all(), [])
            self.assertEqual(session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'diplomacy')).all(), [])
            offer = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'market'))
            self.assertEqual(offer.payload['status'], 'cancelled')
        view = self.store.transaction(other, self.store.overview)
        self.assertEqual([player['name'] for player in view['players']], ['other'])
        with self.assertRaisesRegex(DataValidationError, 'não autorizado'):
            self.store.run(gone, lambda e: None)
        for intent in ('war', 'propose'):
            with self.assertRaisesRegex(DataValidationError, 'Alvo diplomático inválido'):
                self.intent(other, gone, intent)
        before = self.dump()
        self.store.tick()
        self.assertEqual(self.dump(), before)

    def test_extinct_exactly_at_365_days(self):
        gone = self.player('gone')
        self.now[0] += 365 * DAY
        self.store.tick()
        self.assertIsNotNone(self.empire(gone).extinct_at)

    def test_two_ticks_at_once_extinguish_once(self):
        gone, other = self.player('gone'), self.player('other', rich=True)
        fleet = self.ships(other, 'wayfarer_hull')
        self.expire(other, self.now[0] + 9999 * DAY)
        sent = self.send(other, 'TRANSPORT', self.home(gone), fleet, {'components': 5})
        self.expire(gone, self.now[0] + 1)
        self.now[0] = min(self.now[0] + 2, sent['arrival_at'] - 1)
        with ThreadPoolExecutor(2) as pool:
            list(pool.map(lambda _: self.store.tick(), range(2)))
        self.assertIsNotNone(self.empire(gone).extinct_at)
        self.assertEqual(sum('extinto' in text for text in self.reports(other)), 1)
        self.assertEqual(sum(fleet['mission'] == 'MOVE' for fleet in self.state(other)['fleets']), 1)
        with Session(self.db) as session:
            self.assertEqual(session.scalar(select(func.count()).select_from(m.UniverseOrder).where(
                m.UniverseOrder.payload['mission'].astext == 'RETURN')), 1)

    def test_an_order_due_before_or_at_the_extinction_counts_and_a_later_one_does_not(self):
        for delay, arrives in ((1, True), (0, True), (-1, False)):
            with self.subTest(delay=delay):
                gone, other = self.player(f'gone{delay}', rich=True), self.player(f'other{delay}')
                self.expire(other, self.now[0] + 9999 * DAY)
                carrier = self.ships(gone, 'wayfarer_hull')
                sent = self.send(gone, 'TRANSPORT', self.home(other), carrier, {'fusion_fuel': 7})
                self.expire(gone, sent['arrival_at'] + delay)
                self.now[0] = sent['arrival_at'] + 10
                self.store.tick()
                self.assertIsNotNone(self.empire(gone).extinct_at)
                self.assertEqual(sum('Carga recebida' in text for text in self.reports(other)), arrives)

    def test_what_others_have_on_the_way_comes_back(self):
        gone, other = self.player('gone', rich=True), self.player('other', rich=True)
        self.now[0] += 8 * DAY
        fighter, hauler, scout, spy, explorer = self.ships(other, 'vanguard_hull', 'wayfarer_hull', 'scout_hull', 'scout_hull', 'scout_hull')
        self.arm(other)
        self.intent(other, gone, 'war')
        planet, place = self.home(gone), self.state(gone)
        stock = self.state(other)['stocks']['fusion_fuel']
        sent = [self.send(other, 'ATTACK', planet, [fighter]),
                self.send(other, 'TRANSPORT', planet, [hauler], {'fusion_fuel': 100}),
                self.send(other, 'RECON', planet, [scout]),
                self.send(other, 'ESPIONAGE', planet, [spy]),
                self.send(other, 'SURVEY', None, [explorer], x=place['system_x'], y=place['system_y'])]
        strike = self.missiles(other, planet)
        self.assertEqual(self.state(other)['stocks']['fusion_fuel'], stock - 100)
        at = min(item['arrival_at'] for item in [*sent, strike]) - 1
        launched = self.now[0]
        self.expire(gone, at)
        self.expire(other, at + 9999 * DAY)
        self.now[0] = at
        self.store.tick()
        messages = self.reports(other)
        self.assertEqual(sum('retorna à origem' in text for text in messages), 4)
        self.assertEqual(sum('Mísseis autodestruídos' in text for text in messages), 1)
        returning = [fleet for fleet in self.state(other)['fleets'] if fleet['arrival_at'] == at + (at - launched)]
        self.assertEqual(len(returning), 4)
        self.now[0] = at + (at - launched) - 1
        waiting = self.state(other)['stocks']['fusion_fuel']
        self.now[0] += 1
        self.assertAlmostEqual(self.state(other)['stocks']['fusion_fuel'] - waiting, 100, delta=5)
        self.now[0] = max(item['arrival_at'] for item in sent) + 10 * DAY
        self.store.tick()
        state = self.state(other)
        self.assertEqual({ship['id'] for ship in state['ships']}, {fighter, hauler, scout, spy, explorer})
        self.assertEqual(state['universe'].get('battles', []), [])
        self.assertIn(f"{place['system_x']}:{place['system_y']}", state['system_knowledge'])

    def test_a_mission_that_only_uses_the_position_of_a_planet_goes_on(self):
        gone, other = self.player('gone', rich=True), self.player('other', rich=True)
        mover, surveyor, explorer, hauler = self.ships(other, 'vanguard_hull', 'scout_hull', 'scout_hull', 'wayfarer_hull')
        planet = self.home(gone)
        sent = [self.send(other, mission, planet, ships) for mission, ships in
                (('MOVE', [mover]), ('SURVEY', [surveyor]), ('EXPEDITION', [explorer, hauler]))]
        def orders():
            with Session(self.db) as session:
                return {(row.payload['fleet_id'], row.payload['mission'], row.payload['target'], epoch(row.due_at), row.resolved)
                        for row in session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'mission'))}
        before = orders()
        self.assertEqual({target for _, _, target, _, _ in before}, {planet})
        self.extinguish(gone)
        self.assertEqual(orders(), before)
        with self.assertNoLogs('starz.orders', 'ERROR'):
            for fleet in sorted(sent, key=lambda fleet: fleet['arrival_at']):
                self.now[0] = fleet['arrival_at']
                self.store.tick()
        self.assertTrue({(*order[:4], True) for order in before} <= orders())
        fleet = next(fleet for fleet in self.state(other)['fleets'] if fleet['ship_ids'] == [mover])
        self.assertEqual((fleet['status'], fleet['x'], fleet['y']), ('ARRIVED', sent[0]['destination_x'], sent[0]['destination_y']))
        self.assertEqual(sum('foi extinto' in text for text in self.reports(other)), 0)

    def test_a_contract_is_undone_for_the_other_party_only(self):
        for seller_gone in (True, False):
            with self.subTest(seller_gone=seller_gone):
                seller, buyer = self.player(f'seller{seller_gone}', rich=True), self.player(f'buyer{seller_gone}', rich=True)
                kept, gone = (buyer, seller) if seller_gone else (seller, buyer)
                paid = 'components' if seller_gone else 'ion_fuel'
                before = self.state(kept)['stocks'][paid]
                offer = self.store.transaction(seller, lambda session, empire, e: self.store.market(session, empire, e,
                    {'action': 'offer', 'give': 'ion_fuel', 'want': 'components', 'give_amount': 10000, 'want_amount': 3000}))
                self.store.transaction(buyer, lambda session, empire, e: self.store.market(session, empire, e,
                    {'action': 'accept', 'order_id': offer['id']}))
                with Session(self.db) as session:
                    due = epoch(session.scalar(select(m.UniverseOrder.due_at).where(m.UniverseOrder.kind == 'trade_delivery',
                                                                                   m.UniverseOrder.resolved == False)))
                spent = self.state(kept)['stocks'][paid]
                self.assertLess(spent, before)
                self.expire(kept, due + 9999 * DAY)
                self.expire(gone, due - 1)
                self.now[0] = due - 1
                self.store.tick()
                waiting = self.state(kept)['stocks'][paid]
                self.now[0] = due
                self.store.tick()
                returned = self.state(kept)['stocks'][paid] - waiting
                self.assertAlmostEqual(returned, 3000 if seller_gone else 10000, delta=5)
                self.assertEqual(sum('Contrato desfeito' in text for text in self.reports(kept)), 1)
                self.store.tick()
                self.assertEqual(sum('Contrato desfeito' in text for text in self.reports(kept)), 1)

    def test_a_freed_planet_is_colonized_as_if_never_owned(self):
        gone, other = self.player('gone', rich=True), self.player('other', rich=True)
        place = self.state(gone)
        self.expire(other, self.now[0] + 9999 * DAY)
        self.extinguish(gone)
        carrier = self.ships(other, 'wayfarer_hull')
        self.store.run(other, lambda e: e.state.system_knowledge.update({f"{place['system_x']}:{place['system_y']}": self.now[0]}))
        sent = self.send(other, 'COLONIZE', None, carrier, x=place['system_x'], y=place['system_y'], planet_index=place['planet_index'])
        self.now[0] = sent['arrival_at']
        self.store.tick()
        row = self.one(m.Planet, m.Planet.id == UUID(place['planet_id']))
        self.assertEqual((row.empire_id, epoch(row.created_at)), (other, sent['arrival_at']))
        rules = next(iter(self.catalog.items['colonization'].values()))
        colony = self.store.run(other, lambda e: e.state.to_dict(), planet_id=place['planet_id'])
        self.assertEqual({key: level for key, level in colony['districts'].items() if level}, dict(rules.initial_districts))
        for resource in ('components', 'refined_alloy', 'ion_fuel'):
            self.assertLessEqual(colony['stocks'].get(resource, 0), rules.initial_stocks.get(resource, 0))
        self.assertEqual(colony['defenses']['units'], [])
        # The place is taken again.
        third = self.player('third', rich=True)
        carrier = self.ships(third, 'wayfarer_hull')
        self.store.run(third, lambda e: e.state.system_knowledge.update({f"{place['system_x']}:{place['system_y']}": self.now[0]}))
        with self.assertRaises(DataValidationError):
            self.send(third, 'COLONIZE', None, carrier, x=place['system_x'], y=place['system_y'], planet_index=place['planet_index'])

    def test_an_error_in_the_middle_leaves_nothing_done_and_the_next_start_finishes(self):
        gone = self.player('gone', rich=True)
        self.expire(gone, self.now[0])
        before = self.dump()
        with patch.object(lifecycle, '_seal_stars', side_effect=RuntimeError('broken')), self.assertLogs('starz.orders', 'ERROR'):
            self.store.tick()
        self.assertEqual(self.dump(), before)
        self.store = SettledStore(self.db, self.catalog, clock=lambda: self.now[0])
        self.store.tick()
        self.assertIsNotNone(self.empire(gone).extinct_at)

    def test_many_extinctions_in_one_tick(self):
        empires = [self.player(f'gone{number}') for number in range(12)]
        self.now[0] += 366 * DAY
        self.store.tick()
        with Session(self.db) as session:
            self.assertEqual(session.scalar(select(func.count()).select_from(m.Empire).where(m.Empire.extinct_at.is_not(None))), len(empires))


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Access(Universe):
    def setUp(self):
        super().setUp()
        override = patch.object(api.app.state, 'store', self.store, create=True)
        override.start()
        self.addCleanup(override.stop)
        routes.attempts.clear()

    def visitor(self):
        return TestClient(api.app, headers={'x-starz-request': '1'})

    def enter(self, name, action='login', status=200):
        visitor = self.visitor()
        response = visitor.post(f'/api/auth/{action}', json={'username': name, 'password': PASSWORD})
        self.assertEqual(response.status_code, status, response.text)
        return visitor, response.json()

    def last_access(self, name):
        return epoch(self.one(m.PlayerAccount, m.PlayerAccount.username == name).last_access_at)

    def test_a_request_on_day_364_starts_the_count_again(self):
        visitor, account = self.enter('someone', 'register')
        start, empire = self.now[0], UUID(account['empire_id'])
        self.now[0] = start + 364 * DAY
        self.assertEqual(visitor.get('/api/auth/me').status_code, 200)
        self.now[0] = start + (364 + 365) * DAY - 1
        self.store.tick()
        self.assertIsNone(self.empire(empire).extinct_at)
        # The record is rounded up by one step at the most.
        self.now[0] = start + (364 + 365) * DAY + lifecycle.ACCESS_STEP.total_seconds()
        self.store.tick()
        self.assertIsNotNone(self.empire(empire).extinct_at)

    def test_a_login_on_day_364_starts_the_count_again(self):
        _, account = self.enter('someone', 'register')
        self.now[0] += 364 * DAY
        self.enter('someone')
        self.now[0] += 365 * DAY - 1
        self.store.tick()
        self.assertIsNone(self.empire(UUID(account['empire_id'])).extinct_at)
        self.now[0] += 1
        self.store.tick()
        self.assertIsNotNone(self.empire(UUID(account['empire_id'])).extinct_at)

    def test_the_access_is_not_written_on_each_request_and_a_failed_login_is_no_access(self):
        visitor, _ = self.enter('someone', 'register')
        self.now[0] += 10
        visitor.get('/api/auth/me')
        written = self.last_access('someone')
        self.assertEqual(written, self.now[0] + 3600)
        self.now[0] += 3600
        visitor.get('/api/auth/me')
        self.assertEqual(self.last_access('someone'), written)
        self.assertEqual(self.visitor().post('/api/auth/login', json={'username': 'someone', 'password': 'wrong-password-x'}).status_code, 401)
        self.assertEqual(self.last_access('someone'), written)
        self.now[0] += 1
        visitor.get('/api/auth/me')
        self.assertEqual(self.last_access('someone'), self.now[0] + 3600)

    def test_login_on_day_366_without_a_tick_starts_a_new_empire_once(self):
        old_visitor, account = self.enter('someone', 'register')
        old, start = UUID(account['empire_id']), self.now[0]
        opening = self.state(old)
        self.assertIsNone(account['extinction_notice_at'])
        self.now[0] = start + 366 * DAY
        self.assertIsNone(self.empire(old).extinct_at)
        for path in ('/api/auth/me', '/api/universe', '/api/state'):
            response = old_visitor.get(path)
            self.assertEqual(response.status_code, 401, path)
        visitor, account = self.enter('someone')
        new = UUID(account['empire_id'])
        self.assertNotEqual(new, old)
        self.assertEqual(epoch(self.empire(old).extinct_at), start + 365 * DAY)
        self.assertEqual(account['extinction_notice_at'], start + 365 * DAY)
        self.assertEqual((self.empire(old).name, self.empire(new).name), ('someone', 'someone'))
        fresh = self.state(new)
        for key in ('stocks', 'districts', 'population_total', 'ships', 'fleets'):
            self.assertEqual(fresh[key], opening[key], key)
        view = visitor.get('/api/universe').json()
        self.assertEqual([(player['self'], player['protected_until']) for player in view['players']], [(True, self.now[0] + 7 * DAY)])
        self.assertEqual(old_visitor.get('/api/universe').status_code, 401)
        self.assertEqual(old_visitor.post('/api/build', json={'district_id': 'solar_field'}).status_code, 401)
        # The message stays until it is read, then it is over.
        self.assertEqual(visitor.get('/api/auth/me').json()['extinction_notice_at'], start + 365 * DAY)
        self.assertEqual(visitor.post('/api/auth/extinction-notice').status_code, 200)
        self.assertIsNone(visitor.get('/api/auth/me').json()['extinction_notice_at'])
        _, again = self.enter('someone')
        self.assertEqual((again['empire_id'], again['extinction_notice_at']), (str(new), None))

    def test_a_new_empire_after_the_extinction_is_protected_again(self):
        _, account = self.enter('someone', 'register')
        rival, _ = self.enter('rival', 'register')
        self.now[0] += 364 * DAY
        rival.get('/api/auth/me')
        self.now[0] += 2 * DAY
        _, account = self.enter('someone')
        target = {'target': account['empire_id'], 'intent': 'war'}
        response = rival.post('/api/universe/diplomacy', json=target)
        self.assertEqual((response.status_code, 'proteção' in response.text), (400, True))
        self.now[0] += 7 * DAY
        self.assertEqual(rival.post('/api/universe/diplomacy', json=target).status_code, 200)

    def test_an_open_session_does_not_reach_an_empire_that_a_tick_ended(self):
        visitor, _ = self.enter('someone', 'register')
        self.now[0] += 366 * DAY
        self.store.tick()
        self.assertEqual(visitor.get('/api/universe').status_code, 401)
        self.assertIsNone(self.one(m.PlayerSession))

    def test_an_open_session_goes_on_in_an_empire_whose_extinction_failed(self):
        visitor, account = self.enter('someone', 'register')
        empire = UUID(account['empire_id'])
        self.now[0] += 2 * DAY
        other, rival = self.enter('other', 'register')
        self.now[0] += 364 * DAY
        with patch.object(lifecycle, '_seal_stars', side_effect=RuntimeError('broken')), self.assertLogs('starz.orders', 'ERROR'):
            self.store.tick()
            # The other account is due only now, and no tick has seen it.
            self.now[0] += 2 * DAY
            # Its request tries the extinction at once, which fails too.
            self.assertEqual(other.get('/api/auth/me').status_code, 200)
            self.assertIsNone(self.empire(UUID(rival['empire_id'])).extinct_at)
            # The empire is there, and a login gives it back: no answer may say that it is extinct.
            response = visitor.get('/api/auth/me')
            self.assertEqual((response.status_code, response.json().get('empire_id')), (200, str(empire)), response.text)
            self.assertIsNone(response.json()['extinction_notice_at'])
            self.assertEqual(self.enter('someone')[1]['empire_id'], str(empire))
        self.assertEqual(self.last_access('someone'), self.now[0] + 3600)
        self.store = api.app.state.store = SettledStore(self.db, self.catalog, clock=lambda: self.now[0])
        self.store.tick()
        self.assertIsNone(self.empire(empire).extinct_at)
        self.assertEqual(visitor.get('/api/universe').status_code, 200)

    def test_an_open_session_that_comes_before_the_tick_reads_of_an_extinction_that_is_done(self):
        visitor, account = self.enter('someone', 'register')
        self.now[0] += 366 * DAY
        self.assert_extinct(visitor.get('/api/auth/me'))
        self.assertIsNotNone(self.empire(UUID(account['empire_id'])).extinct_at)

    def assert_extinct(self, response):
        self.assertEqual((response.status_code, 'extinto por inatividade' in response.text), (401, True), response.text)

    def test_an_access_just_before_the_limit_loses_to_a_tick_that_ended_the_empire_first(self):
        visitor, account = self.enter('someone', 'register')
        limit, written = self.now[0] + 365 * DAY, self.last_access('someone')
        ticker = SettledStore(self.db, self.catalog, clock=lambda: limit)
        def clock():
            # The request reads its time once; the tick commits before the request writes.
            self.store.clock = lambda: limit - 1
            ticker.tick()
            return limit - 1
        self.store.clock = clock
        response = visitor.get('/api/universe')
        self.assertIsNotNone(self.empire(UUID(account['empire_id'])).extinct_at)
        self.assert_extinct(response)
        self.assertEqual(self.last_access('someone'), written)

    def test_an_access_that_waits_for_a_tick_sees_that_the_empire_ended(self):
        visitor, account = self.enter('someone', 'register')
        limit = self.now[0] + 365 * DAY
        self.now[0] = limit - 1
        with ThreadPoolExecutor(1) as pool:
            with Session(self.db) as session, session.begin():
                self.store.lock(session)
                self.store.settle(session, self.store.universe(session), limit)
                tick = session.scalar(text('SELECT pg_backend_pid()'))
                request = pool.submit(visitor.get, '/api/universe')
                waiting = text('SELECT count(*) FROM pg_stat_activity WHERE :tick = ANY(pg_blocking_pids(pid))')
                for _ in range(1000):
                    with self.db.connect() as connection:
                        if connection.scalar(waiting, {'tick': tick}):
                            break
                    sleep(.01)
                else:
                    self.fail('the request did not wait for the tick')
            self.assert_extinct(request.result())
        self.assertIsNotNone(self.empire(UUID(account['empire_id'])).extinct_at)

    def test_down_and_up_again_after_an_extinct_player_returned(self):
        extinct = []
        self.enter('someone', 'register')
        for _ in range(2):
            self.now[0] += 366 * DAY
            extinct.append(self.one(m.Empire, m.Empire.extinct_at.is_(None)).id)
            self.enter('someone')
        # A name that already ends like the mark of the downgrade.
        with Session(self.db) as session, session.begin():
            session.get(m.Empire, extinct[0]).name = f'someone (extinto {extinct[0]})'
        before = self.dump()['empire']
        self.assertEqual(len(before), 3)
        config = Config('alembic.ini')
        for call, revision in ((command.downgrade, 'd07000000001'), (command.upgrade, 'head')) * 2:
            with self.db.begin() as connection:
                config.attributes['connection'] = connection
                call(config, revision)
        self.assertEqual(self.dump()['empire'], before)
        with self.db.begin() as connection:
            config.attributes['connection'] = connection
            command.check(config)

    def test_two_logins_at_once_make_one_new_empire(self):
        self.enter('someone', 'register')
        self.now[0] += 366 * DAY
        with ThreadPoolExecutor(2) as pool:
            entered = list(pool.map(lambda _: self.enter('someone')[1], range(2)))
        self.assertEqual(entered[0]['empire_id'], entered[1]['empire_id'])
        with Session(self.db) as session:
            self.assertEqual(session.scalar(select(func.count()).select_from(m.Empire)), 2)

    def test_the_name_of_an_extinct_empire_can_be_used_again(self):
        self.enter('someone', 'register')
        self.now[0] += 366 * DAY
        self.store.tick()
        with Session(self.db) as session, session.begin():
            self.store.create_player(session, 'someone')

    def test_a_full_universe_refuses_the_login_and_keeps_the_account(self):
        _, account = self.enter('someone', 'register')
        self.now[0] += 366 * DAY
        with patch.object(self.store, 'create_player', side_effect=DataValidationError('Universo cheio.')):
            self.enter('someone', status=409)
        _, entered = self.enter('someone')
        self.assertNotEqual(entered['empire_id'], account['empire_id'])

    def test_no_request_can_choose_a_date(self):
        visitor, account = self.enter('someone', 'register')
        before = self.last_access('someone')
        visitor.post('/api/auth/extinction-notice', json={'last_access_at': 9e9, 'now': 9e9})
        response = self.visitor().post('/api/auth/login', json={'username': 'someone', 'password': PASSWORD, 'last_access_at': 9e9, 'now': 9e9})
        self.assertIn(response.status_code, (200, 422))
        self.assertLessEqual(self.last_access('someone'), before + 3600)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Stars(Universe):
    """Extinction and the home planet with real Stargraves of the custody fixture."""
    prepare = stellar_fixtures.CustodyPersistence.prepare
    commission = stellar_fixtures.CustodyPersistence.commission
    wreck = stellar_fixtures.CustodyPersistence.wreck
    act = stellar_fixtures.CustodyPersistence.act

    def adopt(self, store, now, *empires):
        """Use the store and clock of the fixture, and give accounts to its empires."""
        self.store, self.now = store, now
        for empire in empires:
            self.account(empire, self.empire(empire).name)

    def order(self, actor, action, unit, planet):
        return self.store.transaction(actor, lambda session, empire, e: stargrave_command(self.store, session, empire, e,
            {'action': action, 'unit_id': unit, 'target_planet_id': planet, 'idempotency_key': uuid4().hex}))

    def unit(self, identity):
        return self.one(m.StellarUnit, m.StellarUnit.id == UUID(identity))

    def assert_sealed_at(self, unit, planet, project):
        row = self.unit(unit)
        self.assertEqual((row.state, str(row.planet_id), row.custodian_empire_id), ('sealed_wreck', planet, None))
        self.assertIsNone(row.payload.get('active_order_id'))
        self.assertIsNotNone(self.one(m.StellarSource, m.StellarSource.id == UUID(project['source_id'])).removed_at)
        return row

    def second(self, unit, empire, x):
        """Another Stargrave of this empire that never moved, in a system of its own."""
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarUnit, UUID(unit))
            now, universe = utc(self.now[0]), row.universe_id
            system = m.StarSystem(universe_id=universe, x=x, y=9, created_at=now)
            session.add(system)
            session.flush()
            source = m.StellarSource(id=stellar.canonical_source_id(system.id), universe_id=universe, origin_system_id=system.id,
                                     removed_at=now, created_at=now)
            session.add(source)
            session.flush()
            project = m.StellarProject(id=uuid4(), universe_id=universe, source_id=source.id, empire_id=empire, status='commissioned',
                                       completed_phases=5, phase_records=[], stocks={}, created_at=now, updated_at=now)
            session.add(project)
            session.flush()
            session.add(m.StellarUnit(id=project.id, universe_id=universe, source_id=source.id, project_id=project.id, empire_id=empire,
                                      system_id=system.id, planet_id=None, state='operational', stocks={}, created_at=now,
                                      payload={**row.payload, 'original_owner_id': str(empire)}))
            return str(project.id), {'source_id': str(source.id)}

    def claim_to_the_end(self, actor, unit, place, *others):
        """Settle the freed planet, bring a military ship there and claim the core, and the others in the same orbit."""
        self.expire(actor, self.now[0] + 9999 * DAY)
        key = f"{place['system_x']}:{place['system_y']}"
        self.store.run(actor, self.enrich)
        carrier = self.ships(actor, 'wayfarer_hull')
        self.store.run(actor, lambda e: e.state.system_knowledge.update({key: self.now[0]}))
        sent = self.send(actor, 'COLONIZE', None, carrier, x=place['system_x'], y=place['system_y'], planet_index=place['planet_index'])
        self.now[0] = sent['arrival_at']
        self.store.tick()
        planet = place['planet_id']
        def industry(e):
            e.state.districts.update(solar_field=100, orbital_shipyard=2)
            e.state.population_total = 500
            e.state.stocks.update(refined_alloy=1000000, components=1000000, ion_fuel=10000)
        self.store.run(actor, industry, planet_id=planet)
        guard = self.store.run(actor, lambda e: e.build_ship('vanguard_hull', now=e.state.last_updated), planet_id=planet)
        self.now[0] = max(guard['ready_at'], self.unit(unit).payload['defeated_at'] + custody.STABILIZATION_SECONDS)
        self.store.tick()
        claims = [self.act(self.store, actor, core, 'claim', planet_id=planet) for core in (unit, *others)]
        self.assertIsNone(self.unit(unit).custodian_empire_id)
        self.now[0] = claims[-1]['complete_at']
        self.store.tick()
        for core in (unit, *others):
            self.assertEqual(self.unit(core).custodian_empire_id, actor)

    def test_a_sealed_core_stays_and_another_empire_claims_it(self):
        store, now, a, b, project, unit, home = self.wreck()
        self.adopt(store, now, a, b)
        now[0] = self.act(store, a, unit, 'claim')['complete_at']
        store.tick()
        self.assertEqual(self.unit(unit).custodian_empire_id, a)
        offer = self.act(store, a, unit, 'offer', recipient_id=str(b))
        place, history = self.state(a), self.one(m.StellarLedger, m.StellarLedger.unit_id == UUID(unit)).id
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        self.assert_sealed_at(unit, home, project)
        self.assertEqual(self.one(m.StellarOperation, m.StellarOperation.id == UUID(offer['operation_id'])).status, 'cancelled')
        self.assertIsNotNone(self.one(m.StellarLedger, m.StellarLedger.id == history))
        with self.assertRaises(DataValidationError):
            self.act(store, b, unit, 'accept', operation_id=offer['operation_id'])
        self.claim_to_the_end(b, unit, place)

    def test_an_operational_stargrave_becomes_a_wreck_that_another_empire_claims(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        place = self.state(a)
        now[0] = self.order(a, 'move', unit, place['planet_id'])['arrival_at']
        store.tick()
        self.assertEqual(self.unit(unit).state, 'operational')
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        row = self.assert_sealed_at(unit, place['planet_id'], project)
        self.assertEqual((row.payload['hp'], row.payload['defeated_at']), (0, now[0]))
        self.claim_to_the_end(b, unit, place)

    def test_a_stargrave_on_the_way_is_sealed_at_its_destination(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        home = self.home(a)
        arrival = self.order(a, 'move', unit, home)['arrival_at']
        self.expire(b, now[0] + 9999 * DAY)
        now[0] = arrival - 1
        self.extinguish(a)
        self.assert_sealed_at(unit, home, project)
        now[0] = arrival + 1
        before = self.dump()
        store.tick()
        self.assertEqual(self.dump()['stellar_unit'], before['stellar_unit'])

    def test_the_core_of_a_stargrave_that_never_moved_is_claimed_at_the_old_home_planet(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        place, before = self.state(a), self.unit(unit)
        home = self.one(m.Planet, m.Planet.id == UUID(place['planet_id']))
        self.assertEqual((before.state, before.planet_id), ('operational', None))
        self.assertNotEqual(before.system_id, home.system_id)
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        row = self.assert_sealed_at(unit, place['planet_id'], project)
        self.assertEqual((row.system_id, row.payload['defeated_at']), (home.system_id, now[0]))
        with self.assertRaisesRegex(DataValidationError, 'em órbita'):
            self.reserve(b, place)
        self.claim_to_the_end(b, unit, place)

    def test_a_stargrave_whose_journey_failed_goes_to_the_old_home_planet(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        wreck, wreck_project = self.second(unit, a, 9)
        now[0] += DAY
        place = self.state(a)
        arrival = max(self.order(a, 'move', key, place['planet_id'])['arrival_at'] for key in (unit, wreck))
        # No action reaches a Stargrave in transit today; the code of the arrival foresees it.
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarUnit, UUID(unit))
            row.payload = {**row.payload, 'subsystems': {**row.payload['subsystems'], 'control': 0}}
            row = session.get(m.StellarUnit, UUID(wreck))
            row.payload = {**row.payload, 'hp': 0}
        now[0] = arrival
        store.tick()
        self.assertEqual([(self.unit(key).state, self.unit(key).planet_id) for key in (unit, wreck)],
                         [('incapacitated', None), ('sealed_wreck', None)])
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        self.assert_sealed_at(unit, place['planet_id'], project)
        self.assert_sealed_at(wreck, place['planet_id'], wreck_project)
        self.claim_to_the_end(b, unit, place, wreck)

    def test_two_cores_in_the_orbit_of_the_old_home_planet_are_both_claimed(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        unmoved, unmoved_project = self.second(unit, a, 9)
        place = self.state(a)
        now[0] = self.order(a, 'move', unit, place['planet_id'])['arrival_at']
        store.tick()
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        self.assert_sealed_at(unit, place['planet_id'], project)
        self.assert_sealed_at(unmoved, place['planet_id'], unmoved_project)
        self.claim_to_the_end(b, unit, place, unmoved)

    def test_an_unmoved_stargrave_of_another_empire_stays_where_it_is(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        other, _ = self.second(unit, b, 9)
        sealed, _ = self.second(unit, b, 10)
        with Session(self.db) as session, session.begin():
            session.get(m.StellarUnit, UUID(sealed)).state = 'sealed_wreck'
        def places():
            return [(row.state, row.system_id, row.planet_id, row.custody_version) for row in map(self.unit, (other, sealed))]
        before = places()
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        self.assertIsNotNone(self.unit(unit).planet_id)
        self.assertEqual(places(), before)
        self.assertEqual([row[2] for row in before], [None, None])

    def test_the_migration_moves_the_wreck_of_an_older_extinction(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        living, _ = self.second(unit, b, 9)
        place, built_in = self.state(a), self.unit(unit).system_id
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        after = self.dump()
        # As the version before left it: a wreck in deep space, where the Stargrave was built.
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarUnit, UUID(unit))
            row.system_id, row.planet_id = built_in, None
            session.get(m.StellarUnit, UUID(living)).state = 'sealed_wreck'
        kept = self.unit(living)
        config = Config('alembic.ini')
        for call, revision in ((command.downgrade, 'd10000000001-1'), (command.upgrade, 'head')):
            with self.db.begin() as connection:
                config.attributes['connection'] = connection
                call(config, revision)
        self.assert_sealed_at(unit, place['planet_id'], project)
        self.assertEqual((self.unit(living).system_id, self.unit(living).planet_id), (kept.system_id, None))
        with Session(self.db) as session, session.begin():
            session.get(m.StellarUnit, UUID(living)).state = 'operational'
        self.assertEqual(self.dump(), after)
        self.claim_to_the_end(b, unit, place)

    def test_the_universe_goes_on_and_the_same_player_claims_the_core_after_the_return(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        place, name = self.state(a), self.empire(a).name
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        with Session(self.db) as session, session.begin():
            new = store.create_player(session, name).id
            account = session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.username == name))
            account.empire_id, account.last_access_at = new, utc(now[0])
        self.assertNotEqual(self.home(new), place['planet_id'])
        self.claim_to_the_end(new, unit, place)
        haulers = self.ships(b, 'wayfarer_hull')
        def grow(e):
            e.state.stocks.update(refined_alloy=10 ** 9, components=10 ** 9, ion_fuel=100000)
            if e.capacities()['construction_slots_available']:
                e.build('civil_district', now=e.state.last_updated)
        def play(days):
            now[0] += days * DAY
            for actor in (new, b):
                self.expire(actor, now[0] + 99999 * DAY)
                store.run(actor, grow)
        for month in range(24):
            play(30)
        for journey in range(3):
            sent = self.send(b, 'TRANSPORT', place['planet_id'], haulers, {'components': 5})
            now[0] = 2 * sent['arrival_at'] - sent['departure_at']
            store.tick()
            play(30)
        self.assertEqual(sum('Carga recebida' in text for text in self.reports(new)), 3)
        self.assertEqual(self.unit(unit).custodian_empire_id, new)
        # The second empire ends too. The core keeps its orbit, and the next owner of the planet claims it.
        self.extinguish(new)
        self.assert_sealed_at(unit, place['planet_id'], project)
        self.claim_to_the_end(b, unit, place)

    def tow(self, actor, unit):
        """Collect the core to take the star back to its system."""
        self.store.run(actor, self.enrich)
        tugs = self.ships(actor, 'wayfarer_hull', 'wayfarer_hull')
        module = self.store.transaction(actor, lambda session, empire, e: stellar.manufacture(session, empire, e, 'propulsion', uuid4().hex))
        self.now[0] = module['complete_at']
        self.store.tick()
        self.store.run(actor, lambda e: e.state.stocks.update(ion_fuel=1000000, fusion_fuel=1000000))
        towed = self.act(self.store, actor, unit, 'repatriate', ship_ids=tugs, module_ids=[module['module_id']])
        self.now[0] = towed['fleet']['arrival_at']
        self.store.tick()
        self.assertEqual((self.unit(unit).state, self.unit(unit).planet_id), ('core_transit', None))
        return towed

    def test_a_star_that_was_given_back_stays_in_its_system(self):
        store, now, a, b, project, unit, home = self.wreck()
        self.adopt(store, now, a, b)
        now[0] = self.act(store, a, unit, 'claim')['complete_at']
        store.tick()
        towed = self.tow(a, unit)
        now[0] = epoch(self.one(m.StellarOperation, m.StellarOperation.id == UUID(towed['operation_id'])).due_at)
        store.tick()
        before = self.unit(unit)
        self.assertEqual((before.state, before.planet_id), ('reinstalled', None))
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        after = self.unit(unit)
        self.assertEqual((after.state, after.system_id, after.planet_id, after.payload), (before.state, before.system_id, None, before.payload))
        self.assertIsNone(self.one(m.StellarSource, m.StellarSource.id == UUID(project['source_id'])).removed_at)

    def test_a_core_in_tow_goes_back_to_the_orbit_where_it_was(self):
        store, now, a, b, project, unit, home = self.wreck()
        self.adopt(store, now, a, b)
        now[0] = self.act(store, a, unit, 'claim')['complete_at']
        store.tick()
        self.tow(a, unit)
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        self.assert_sealed_at(unit, home, project)
        now[0] += 30 * DAY
        store.tick()
        self.assert_sealed_at(unit, home, project)

    def test_a_relic_stays_a_relic(self):
        store, now, a, b, project, unit, home = self.wreck()
        self.adopt(store, now, a, b)
        for action in ('claim', 'decommission'):
            now[0] = self.act(store, a, unit, action)['complete_at']
            store.tick()
        before = self.unit(unit)
        self.assertEqual(before.state, 'sealed_relic')
        self.extinguish(a)
        after = self.unit(unit)
        self.assertEqual((after.state, after.planet_id, after.payload), (before.state, before.planet_id, before.payload))

    def reserve(self, actor, place):
        x, y = place['system_x'], place['system_y']
        self.store.run(actor, lambda e: e.state.system_knowledge.update({f'{x}:{y}': self.now[0]}))
        return self.store.transaction(actor, lambda session, empire, e: stellar.reserve(session, empire, e, x, y, uuid4().hex))

    def test_a_star_with_a_core_in_orbit_is_not_captured(self):
        store, now, a, b, project, unit, home = self.wreck()
        self.adopt(store, now, a, b)
        place = self.state(a)
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        self.assert_sealed_at(unit, home, project)
        with self.assertRaisesRegex(DataValidationError, 'em órbita'):
            self.reserve(b, place)

    def test_a_star_is_not_captured_while_a_stargrave_flies_to_its_system(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        place = self.state(b)
        self.intent(a, b, 'war')
        arrival = self.order(a, 'attack', unit, place['planet_id'])['arrival_at']
        self.expire(a, now[0] + 9999 * DAY)
        now[0] = arrival - 1
        self.extinguish(b)
        with self.assertRaisesRegex(DataValidationError, 'a caminho'):
            self.reserve(a, place)
        now[0] = arrival
        store.tick()
        with self.assertRaisesRegex(DataValidationError, 'em órbita'):
            self.reserve(a, place)

    def test_a_star_is_not_captured_while_a_core_in_tow_may_come_back(self):
        store, now, a, b, project, unit, home = self.wreck()
        self.adopt(store, now, a, b)
        place = self.state(a)
        now[0] = self.act(store, a, unit, 'claim')['complete_at']
        store.tick()
        offer = self.act(store, a, unit, 'offer', recipient_id=str(b))
        self.act(store, b, unit, 'accept', operation_id=offer['operation_id'])
        store.run(b, self.enrich)
        tugs = self.ships(b, 'wayfarer_hull', 'wayfarer_hull')
        module = store.transaction(b, lambda session, empire, e: stellar.manufacture(session, empire, e, 'propulsion', uuid4().hex))
        now[0] = module['complete_at']
        store.tick()
        store.run(b, lambda e: e.state.stocks.update(ion_fuel=1000000, fusion_fuel=1000000))
        towed = self.act(store, b, unit, 'withdraw', ship_ids=tugs, module_ids=[module['module_id']])
        now[0] = towed['fleet']['arrival_at']
        store.tick()
        self.assertEqual((self.unit(unit).state, self.unit(unit).planet_id), ('core_transit', None))
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        with self.assertRaisesRegex(DataValidationError, 'a caminho'):
            self.reserve(b, place)
        # Delivered to another system, the core does not hold this star any more.
        now[0] = epoch(self.one(m.StellarOperation, m.StellarOperation.id == UUID(towed['operation_id'])).due_at)
        store.tick()
        self.assertEqual(str(self.unit(unit).planet_id), self.home(b))
        self.assertEqual(self.reserve(b, place)['status'], 'reserved')

    def test_the_star_of_a_project_in_the_last_phase_is_given_back(self):
        store, now, a, b, project, request = self.prepare()
        self.adopt(store, now, a, b)
        now[0] = self.send(a, 'STELLAR_DELIVERY', None, request['ship_ids'],
                           **{key: request[key] for key in ('stellar_project_id', 'module_ids', 'cargo', 'x', 'y')})['arrival_at']
        store.tick()
        for phase in range(1, 6):
            job = store.transaction(a, lambda session, empire, e: stellar.start_phase(session, empire, e, project['project_id'], uuid4().hex))
            self.assertEqual(job['phase'], phase)
            if phase < 5:
                now[0] = job['complete_at']
                store.tick()
        source = m.StellarSource.id == UUID(project['source_id'])
        self.assertIsNotNone(self.one(m.StellarSource, source).removed_at)
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        self.assertIsNone(self.one(m.StellarSource, source).removed_at)
        now[0] = job['complete_at']
        store.tick()
        self.assertIsNone(self.one(m.StellarUnit))
        self.assertEqual(self.reserve(b, {'system_x': request['x'], 'system_y': request['y']})['source_id'], project['source_id'])

    def test_an_open_project_is_cancelled_and_its_star_is_free_again(self):
        store, now, a, b, project, request = self.prepare()
        self.adopt(store, now, a, b)
        now[0] = self.send(a, 'STELLAR_DELIVERY', None, request['ship_ids'],
                           **{key: request[key] for key in ('stellar_project_id', 'module_ids', 'cargo', 'x', 'y')})['arrival_at']
        store.tick()
        store.transaction(a, lambda session, empire, e: stellar.start_phase(session, empire, e, project['project_id'], uuid4().hex))
        self.expire(b, now[0] + 9999 * DAY)
        self.extinguish(a)
        row = self.one(m.StellarProject, m.StellarProject.id == UUID(project['project_id']))
        self.assertEqual((row.status, row.stocks), ('cancelled', {}))
        self.assertIsNone(self.one(m.StellarSource, m.StellarSource.id == row.source_id).removed_at)
        self.assertIsNone(self.one(m.StellarModule, m.StellarModule.empire_id == a))
        now[0] += 60 * DAY
        store.tick()
        store.run(b, lambda e: e.state.system_knowledge.update({f"{request['x']}:{request['y']}": now[0]}))
        second = store.transaction(b, lambda session, empire, e: stellar.reserve(session, empire, e, request['x'], request['y'], uuid4().hex))
        self.assertEqual(second['source_id'], project['source_id'])

    def test_a_stargrave_of_another_empire_on_the_way_arrives_without_a_fight(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        planet = self.home(b)
        self.intent(a, b, 'war')
        arrival = self.order(a, 'attack', unit, planet)['arrival_at']
        self.expire(a, now[0] + 9999 * DAY)
        now[0] = arrival - 1
        self.extinguish(b)
        now[0] = arrival
        store.tick()
        row = self.unit(unit)
        self.assertEqual((row.state, str(row.planet_id), row.empire_id), ('operational', planet, a))
        self.assertEqual(self.state(a)['universe'].get('battles', []), [])

    def test_stargrave_and_conquest_are_refused_against_a_protected_empire(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        planet = self.home(b)
        self.intent(a, b, 'war')
        now[0] = self.order(a, 'attack', unit, planet)['arrival_at']
        store.tick()
        with Session(self.db) as session, session.begin():
            self.protect(session, b, now[0])
        for action in ('attack', 'bombard'):
            with self.assertRaises(DataValidationError):
                self.order(a, action, unit, planet)
        guard = store.run(a, lambda e: e.build_ship('vanguard_hull', now=e.state.last_updated))
        now[0] = guard['ready_at']
        store.tick()
        # A core in the orbit of the attacker that the protected empire keeps.
        with Session(self.db) as session, session.begin():
            self.protect(session, b, now[0])
            row, anchor = session.get(m.StellarUnit, UUID(unit)), session.get(m.Planet, UUID(self.home(a)))
            row.state, row.custodian_empire_id, row.planet_id, row.system_id = 'sealed_wreck', b, anchor.id, anchor.system_id
            row.payload = {**row.payload, 'hp': 0, 'defeated_at': now[0] - custody.STABILIZATION_SECONDS}
        with self.assertRaisesRegex(DataValidationError, 'Conquista exige guerra'):
            self.act(store, a, unit, 'conquer')
        now[0] += 7 * DAY
        store.tick()
        conquest = self.act(store, a, unit, 'conquer')
        # The same check when the conquest is due.
        with Session(self.db) as session, session.begin():
            self.protect(session, b, now[0])
        now[0] = conquest['complete_at']
        store.tick()
        self.assertEqual(self.unit(unit).custodian_empire_id, b)

    def test_no_hostile_action_takes_the_home_planet_or_a_colony(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        for empire in (a, b):
            self.expire(empire, now[0] + 9999 * DAY)
        home, place = self.home(b), self.state(b)
        with Session(self.db) as session, session.begin():
            colony = m.Planet(system_id=session.get(m.Planet, UUID(home)).system_id, planet_index=place['planet_index'] + 1, empire_id=b,
                              population_total=100, created_at=utc(now[0]), last_updated=utc(now[0]))
            session.add(colony)
            session.flush()
            colony = str(colony.id)
            for district in ('solar_field', 'civil_district', 'processor'):
                session.add(m.District(planet_id=UUID(colony), district_id=district, level=5))
            for resource in ('raw_ore', 'components'):
                session.add(m.PlanetStock(planet_id=UUID(colony), resource_id=resource, amount=1000))
        def fort(e):
            return build_defense(e, 'point_defense')
        for planet in (home, colony):
            store.run(b, lambda e: e.state.stocks.update(refined_alloy=100000, components=100000), planet_id=planet)
            store.run(b, fort, planet_id=planet)
        self.ships(b, 'vanguard_hull')
        def navy(e):
            e.state.population_total = 5000
            e.state.districts.update(civil_district=50, solar_field=100, orbital_shipyard=48)
            e.state.stocks.update(refined_alloy=10000000, components=10000000, fusion_fuel=1000000, ion_fuel=1000000)
            return [e.build_ship('leviathan_hull', 'nuclear_drive', 'fusion_fuel', now=e.state.last_updated)['id'] for _ in range(24)]
        navy = store.run(a, navy)
        now[0] += 350000
        store.tick()
        self.arm(a)
        self.intent(a, b, 'war')

        def owners():
            return self.one(m.Empire, m.Empire.id == b).home_planet_id, {str(self.one(m.Planet, m.Planet.id == UUID(p)).empire_id) for p in (home, colony)}
        kept = (UUID(home), {str(b)})

        for planet in (home, colony):
            sent = self.send(a, 'ATTACK', planet, navy)
            now[0] = sent['arrival_at']
            store.tick()
            self.assertEqual(owners(), kept)
            defenders = store.run(b, lambda e: e.state.defenses['units'], planet_id=planet)
            self.assertEqual([item for item in defenders if item['hp'] > 0], [])
            now[0] += 10 * DAY
            store.tick()
        self.assertEqual(self.state(b)['ships'], [])
        for planet in (home, colony):
            strike = self.missiles(a, planet)
            now[0] = strike['arrival_at']
            store.tick()
            self.assertEqual(self.state(a)['universe']['battles'][0]['kind'], 'missile')
            self.assertEqual(owners(), kept)
        for planet in (home, colony):
            for action in ('attack', 'bombard'):
                store.run(a, lambda e: e.state.stocks.update(fusion_fuel=1000000))
                now[0] = self.order(a, action, unit, planet)['arrival_at']
                store.tick()
                self.assertEqual(owners(), kept, action)
            self.assertEqual(self.state(a)['universe']['battles'][0]['kind'], 'stellar_bombardment')
        # The core of the defender, in the orbit of the attacker, is the only thing that a conquest takes.
        with Session(self.db) as session, session.begin():
            row, anchor = session.get(m.StellarUnit, UUID(unit)), session.get(m.Planet, UUID(self.home(a)))
            row.state, row.custodian_empire_id, row.planet_id, row.system_id = 'sealed_wreck', b, anchor.id, anchor.system_id
            row.payload = {**row.payload, 'hp': 0, 'active_order_id': None, 'defeated_at': now[0] - custody.STABILIZATION_SECONDS}
        now[0] = self.act(store, a, unit, 'conquer')['complete_at']
        store.tick()
        self.assertEqual(self.unit(unit).custodian_empire_id, a)
        self.assertEqual(owners(), kept)


if __name__ == '__main__':
    unittest.main()

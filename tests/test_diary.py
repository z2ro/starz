"""What the diary tells: the work on a Stargrave and its loss, the wars of an ally, a fleet that comes home. On PostgreSQL."""
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from uuid import UUID

from sqlalchemy import delete, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from starz import api
from starz.data import DataValidationError
from starz.db import models as m
from starz.db.store import epoch, utc
from starz.persistent import stellar
from starz.persistent.service import PersistentStore
from starz.persistent.set_aside import KEY
import test_empire_lifecycle as lifecycle_fixtures
import test_many_empires as many_fixtures
import test_own_planets as own_fixtures

CORE = 'O núcleo selado ficou em órbita: depois de 24 h, o dono do planeta pode reivindicar ou conquistar a custódia dele.'


class Diaries:
    def place(self, empire, planet=None):
        return self.store.run(empire, lambda e: f'{e.system().planet.name} ({e.state.system_x}:{e.state.system_y})', planet_id=planet)

    def since(self, before):
        """The new lines of each empire, the newest first. The lines from before stay as they are."""
        lines = []
        for empire, old in before.items():
            new = self.reports(empire)
            self.assertEqual(new[len(new) - len(old):], old)
            lines.append(new[:len(new) - len(old)])
        return lines

    def diaries(self, *empires):
        return {empire: self.reports(empire) for empire in empires}

    def at_once(self, *calls):
        barrier = Barrier(len(calls))

        def send(call):
            barrier.wait(timeout=60)
            try:
                call()
            except DataValidationError:
                pass
        with ThreadPoolExecutor(len(calls)) as pool:
            list(pool.map(send, calls))


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Allies(Diaries, lifecycle_fixtures.Universe):
    """Ana is the ally of bia. Caio is the enemy of bia, and davi is nobody's ally."""
    def setUp(self):
        super().setUp()
        self.ana, self.bia, self.caio, self.davi = self.all = [self.player(name) for name in ('ana', 'bia', 'caio', 'davi')]
        self.now[0] += 8 * lifecycle_fixtures.DAY  # After the protection.
        self.ally(self.ana, self.bia)

    def ally(self, a, b):
        self.intent(a, b, 'propose')
        self.intent(b, a, 'accept')

    def peace(self, a, b):
        self.intent(a, b, 'neutral')
        self.intent(b, a, 'accept')

    def test_an_ally_reads_of_the_war_and_of_the_peace_and_nobody_else_does(self):
        # The one that declares the war, and the one that it is declared to.
        for first, second in ((self.bia, self.caio), (self.caio, self.bia)):
            before = self.diaries(*self.all)
            self.intent(first, second, 'war')
            self.store.tick()
            ana, bia, caio, davi = self.since(before)
            self.assertEqual((ana, len(bia), len(caio), davi), (['Seu aliado bia entrou em guerra com caio.'], 1, 1, []))
            before = self.diaries(*self.all)
            self.intent(first, second, 'neutral')
            self.assertEqual(self.since(before)[0], [])
            self.intent(second, first, 'accept')
            ana, bia, caio, davi = self.since(before)
            self.assertEqual((ana, len(bia), len(caio), davi), (['Seu aliado bia fez as pazes com caio.'], 2, 2, []))

    def test_a_repeated_declaration_is_no_new_war(self):
        self.intent(self.bia, self.caio, 'war')
        before = self.diaries(self.ana)
        self.intent(self.caio, self.bia, 'neutral')
        self.intent(self.bia, self.caio, 'war')  # Refuses the peace.
        self.assertEqual(self.since(before), [[]])

    def test_two_requests_at_once_are_one_war_and_one_peace(self):
        before = self.diaries(self.ana)
        self.at_once(*[lambda: self.intent(self.bia, self.caio, 'war'), lambda: self.intent(self.caio, self.bia, 'war')] * 2)
        self.intent(self.bia, self.caio, 'neutral')
        self.at_once(*[lambda: self.intent(self.caio, self.bia, 'accept')] * 3)
        self.assertEqual(self.since(before), [['Seu aliado bia fez as pazes com caio.', 'Seu aliado bia entrou em guerra com caio.']])

    def test_an_ally_of_both_sides_reads_one_line(self):
        self.ally(self.caio, self.ana)
        before = self.diaries(self.ana)
        self.intent(self.bia, self.caio, 'war')
        self.peace(self.caio, self.bia)
        self.assertEqual(self.since(before), [['Seus aliados bia e caio fizeram as pazes.',
                                               'Seus aliados bia e caio entraram em guerra.']])

    def test_a_broken_alliance_is_told_to_the_other_allies_and_a_former_ally_reads_nothing(self):
        self.ally(self.bia, self.davi)
        before = self.diaries(self.davi)
        self.intent(self.ana, self.bia, 'war')
        self.assertEqual(self.since(before), [['Seu aliado bia entrou em guerra com ana.']])
        before = self.diaries(self.ana)
        self.intent(self.bia, self.caio, 'war')
        self.assertEqual(self.since(before), [[]])

    def test_an_ally_reads_of_the_extinction_once(self):
        self.intent(self.bia, self.caio, 'war')
        before = self.diaries(self.ana, self.caio, self.davi)
        self.extinguish(self.bia)
        self.store.tick()
        self.assertEqual(self.since(before), [
            ['O império de bia, seu aliado, foi extinto.'],
            ['O império de bia, com quem você estava em guerra, foi extinto. A guerra acabou.'], []])

    def test_an_enemy_with_an_order_under_way_reads_once_that_the_war_is_over(self):
        self.store.run(self.caio, self.enrich)
        self.intent(self.bia, self.caio, 'war')
        self.send(self.caio, 'RECON', self.home(self.bia), self.ships(self.caio, 'scout_hull'))
        before = self.diaries(self.caio)
        self.extinguish(self.bia)
        self.store.tick()
        lines = self.since(before)[0]
        self.assertEqual(lines[0], 'O império de bia, com quem você estava em guerra, foi extinto. A guerra acabou.')
        self.assertEqual((sum('guerra' in line for line in lines), sum('retorna à origem' in line for line in lines)), (1, 1), lines)

    def test_an_enemy_that_made_peace_reads_nothing_of_the_extinction(self):
        self.intent(self.bia, self.caio, 'war')
        self.peace(self.bia, self.caio)
        before = self.diaries(self.caio)
        self.extinguish(self.bia)
        self.assertEqual(self.since(before), [[]])

    def test_an_ally_that_cannot_be_brought_forward_stops_neither_a_war_nor_an_extinction(self):
        self.ally(self.davi, self.bia)
        before, engines = self.diaries(self.davi), self.store.engines

        def broken(session, universe_id, stamp, only=None):
            if only == {self.ana}:  # The heartbeat left her before: it would stop at her when she is the oldest.
                raise RuntimeError('broken empire')
            return engines(session, universe_id, stamp, only)
        self.store.halted.add(self.ana)
        with patch.object(self.store, 'engines', broken), self.assertLogs('starz.orders', 'ERROR') as logs:
            self.intent(self.bia, self.caio, 'war')
            self.expire(self.bia, self.now[0])
            self.store.tick()
        self.assertEqual(sum('cannot read a line of its diary' in line for line in logs.output), 2)
        self.assertEqual(self.relation(self.bia, self.caio), 'neutral')
        self.assertIsNotNone(self.empire(self.bia).extinct_at)
        self.assertEqual(self.since(before), [['O império de bia, seu aliado, foi extinto.', 'Seu aliado bia entrou em guerra com caio.']])

    def test_a_database_that_fails_while_an_ally_is_told_undoes_the_war(self):
        def deadlock(e, message):
            if 'aliado' in message:
                with Session(self.db) as session:
                    session.execute(text("DO $$ BEGIN RAISE EXCEPTION 'x' USING ERRCODE = 'deadlock_detected'; END $$"))
        with patch.object(self.store, 'report', deadlock), self.assertNoLogs('starz.orders', 'ERROR'), self.assertRaises(DBAPIError):
            self.intent(self.bia, self.caio, 'war')
        self.assertEqual(self.relation(self.bia, self.caio), 'neutral')


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class OneDiary(Diaries, lifecycle_fixtures.Universe):
    def setUp(self):
        super().setUp()
        self.a = self.player('ana', rich=True)

    def shown(self, empire):
        """Registros, and Relatórios > Diário, without the welcome that neither of the two shows."""
        records = [line for line in self.store.run(empire, api.state_snapshot)['notices'] if not line.startswith('Universo persistente:')]
        return records, self.store.transaction(empire, self.store.overview)['reports']

    def test_an_arrival_and_a_building_stand_in_both_with_their_time(self):
        sent = self.send(self.a, 'SURVEY', None, self.ships(self.a, 'scout_hull'), x=1, y=0)
        self.now[0] = sent['arrival_at'] + 50
        records, diary = self.shown(self.a)
        self.assertEqual(records, [line['message'] for line in diary][:5])
        arrival = next(line for line in diary if 'chegou ao sistema de destino' in line['message'])
        self.assertEqual(arrival['at'], sent['arrival_at'])
        self.assertFalse(any(line['message'].startswith('Universo persistente:') for line in diary))

    def test_a_recon_names_the_planet_and_its_system_to_both(self):
        b = self.player('bia', rich=True)
        recon = self.send(self.a, 'RECON', self.home(b), self.ships(self.a, 'scout_hull'))
        before, self.now[0] = self.diaries(self.a, b), recon['arrival_at']
        self.store.tick()
        mine, theirs = self.since(before)
        quality = self.state(self.a)['universe']['intelligence'][0]['quality']
        self.assertIn(f'Inteligência de {self.place(b)}: qualidade {quality}/3. Consulte Registros.', mine)
        self.assertEqual(theirs, [f'Reconhecimento de ana detectado em {self.place(b)}. Reveja suas defesas.'])

    def test_the_target_of_an_espionage_reads_that_it_was_an_espionage(self):
        b = self.player('bia', rich=True)
        sent = self.send(self.a, 'ESPIONAGE', self.home(b), self.ships(self.a, 'scout_hull'))
        before, self.now[0] = self.diaries(b), sent['arrival_at']
        self.store.tick()
        self.assertEqual(self.since(before), [[f'Espionagem de ana detectada em {self.place(b)}. Reveja suas defesas.']])

    def test_the_state_says_when_each_of_its_notices_was_written(self):
        sent = self.send(self.a, 'SURVEY', None, self.ships(self.a, 'scout_hull'), x=1, y=0)
        self.now[0] = sent['arrival_at'] + 50
        token = api.current_empire.set(self.a)
        self.addCleanup(api.current_empire.reset, token)
        with patch.object(api.app.state, 'store', self.store, create=True):
            state = api.state()
        diary = self.store.transaction(self.a, self.store.overview)['reports']
        self.assertEqual(len(state['notice_times']), len(state['notices']))
        times = dict(zip(state['notices'], state['notice_times']))
        self.assertEqual(times['Sistema 1:0 mapeado.'], sent['arrival_at'])
        for line in diary[:len(state['notices'])]:
            self.assertEqual(times[line['message']], line['at'])

    def test_a_proposal_that_comes_again_moves_to_the_top_of_both(self):
        b = self.player('bia')
        for intent in ('propose', 'neutral', 'propose'):
            self.now[0] += 1
            self.intent(b, self.a, intent)
        records, diary = self.shown(self.a)
        self.assertEqual(records, ['bia propôs uma aliança.', 'bia propôs a paz.'])
        self.assertEqual(diary, [{'at': self.now[0], 'message': records[0]}, {'at': self.now[0] - 1, 'message': records[1]}])
        # The next line comes after it, with a number of its own.
        self.store.run(self.a, lambda e: self.store.report(e, 'Uma linha nova.'))
        self.assertEqual(self.shown(self.a)[0][0], 'Uma linha nova.')

    def test_a_report_without_its_notice_stays_and_comes_again(self):
        b = self.player('bia')
        self.intent(b, self.a, 'propose')
        with Session(self.db) as session, session.begin():
            session.execute(delete(m.Notice).where(m.Notice.empire_id == self.a))
        line = {'at': self.now[0], 'message': 'bia propôs uma aliança.'}
        self.assertEqual(self.shown(self.a), ([], [line]))
        for intent in ('neutral', 'propose'):
            self.intent(b, self.a, intent)
        self.assertEqual(self.store.run(self.a, lambda e: e.state.universe['reports'][0]), line)

    def test_a_report_that_is_older_than_the_last_hundred_lines_stays(self):
        self.store.run(self.a, lambda e: self.store.report(e, 'Batalha antiga.'))
        self.now[0] += 1
        with Session(self.db) as session, session.begin():
            last = session.scalar(select(m.Notice.sequence).where(m.Notice.empire_id == self.a).order_by(m.Notice.sequence.desc()).limit(1))
            session.add_all(m.Notice(empire_id=self.a, message=f'Linha {n}.', sequence=last + n, created_at=utc(self.now[0])) for n in range(1, 101))
        diary = self.shown(self.a)[1]
        self.assertEqual((len(diary), diary[0]['message'], diary[-1]), (101, 'Linha 100.', {'at': self.now[0] - 1, 'message': 'Batalha antiga.'}))


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Homecoming(Diaries, lifecycle_fixtures.Universe):
    colony = own_fixtures.Universe.colony

    def come_home(self, fleet, lost=()):
        self.now[0] = fleet['arrival_at']
        self.store.tick()
        if lost:
            with Session(self.db) as session, session.begin():
                for ship in lost:
                    session.delete(session.get(m.FleetShip, {'fleet_id': UUID(fleet['id']), 'ship_id': UUID(ship)}))
                    session.flush()
                    session.delete(session.get(m.Ship, UUID(ship)))
        back = self.one(m.UniverseOrder, m.UniverseOrder.kind == 'mission', m.UniverseOrder.resolved == False)
        self.now[0] = epoch(back.due_at)
        self.store.tick()
        self.store.tick()

    def test_a_fleet_says_how_many_ships_return_and_where(self):
        a = self.player('ana', rich=True)
        self.store.run(a, lambda e: e.state.system_knowledge.update({'1:0': self.now[0]}))
        for hulls, lost, text in ((1, 0, '1 nave'), (3, 0, '3 naves'), (3, 1, '2 de 3 naves'), (3, 2, '1 de 3 naves')):
            with self.subTest(text):
                ships, before = self.ships(a, *['scout_hull'] * hulls), self.diaries(a)
                self.come_home(self.send(a, 'SURVEY', None, ships, x=1, y=0), ships[:lost])
                self.assertEqual(self.since(before), [[f'Frota de exploração retornou a {self.place(a)} com {text}.']])

    def test_the_notices_of_a_fleet_that_returns_have_only_the_place_where_it_came_home(self):
        a = self.player('ana', rich=True)
        self.store.run(a, lambda e: e.state.system_knowledge.update({'1:0': self.now[0]}))
        sent = self.send(a, 'SURVEY', None, self.ships(a, 'scout_hull'), x=1, y=0)
        seen = len(self.state(a)['notices'])
        self.come_home(sent)
        notices = self.state(a)['notices']
        self.assertEqual(notices[:len(notices) - seen], [f'Frota de exploração retornou a {self.place(a)} com 1 nave.',
                                                         'Frota de exploração (1 nave) chegou ao sistema de destino.'])

    def test_a_fleet_and_a_module_of_a_colony_name_the_colony(self):
        a = self.player('ana', rich=True)
        colony = self.colony(a)
        self.store.run(a, self.enrich, planet_id=colony)
        self.store.run(a, lambda e: e.state.system_knowledge.update({'1:0': self.now[0]}))
        place = self.place(a, colony)
        self.assertNotEqual(place, self.place(a))
        ship = self.store.run(a, lambda e: e.build_ship('scout_hull', now=e.state.last_updated), planet_id=colony)
        self.now[0] = ship['ready_at']
        before = self.diaries(a)
        request = {'mission': 'SURVEY', 'ship_ids': [ship['id']], 'target_planet_id': None, 'planet_index': None, 'cargo': {}, 'x': 1, 'y': 0}
        self.come_home(self.store.transaction(a, lambda session, empire, e: self.store.dispatch(session, empire, e, request), colony))
        self.assertEqual(self.since(before), [[f'Frota de exploração retornou a {place} com 1 nave.']])
        before = self.diaries(a)
        module = self.store.transaction(a, lambda session, empire, e: stellar.manufacture(session, empire, e, 'propulsion', 'module'), colony)
        self.now[0] = module['complete_at']
        self.store.tick()
        self.assertEqual(self.since(before), [[f'Módulo estelar de Propulsão pronto em {place}.']])

    def test_a_fleet_whose_planet_was_lost_names_the_system(self):
        a = self.player('ana', rich=True)
        fleet, before = self.send(a, 'SURVEY', None, self.ships(a, 'scout_hull'), x=1, y=0), self.diaries(a)
        with Session(self.db) as session, session.begin():
            order = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'mission'))
            order.payload = {**order.payload, 'departure_planet': str(UUID(int=1))}
            x, y = order.payload['origin']
        self.come_home(fleet)
        self.assertEqual(self.since(before), [[f'Frota de exploração retornou ao sistema {x}:{y} com 1 nave.']])

    def test_a_fleet_that_was_on_its_way_before_this_rule_says_only_how_many_return(self):
        a = self.player('ana', rich=True)
        fleet, before = self.send(a, 'SURVEY', None, self.ships(a, 'scout_hull', 'scout_hull'), x=1, y=0), self.diaries(a)
        with Session(self.db) as session, session.begin():
            order = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.kind == 'mission'))
            order.payload = {key: value for key, value in order.payload.items() if key != 'ships'}
        self.come_home(fleet)
        self.assertEqual(self.since(before), [[f'Frota de exploração retornou a {self.place(a)} com 2 naves.']])


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Stargraves(Diaries, many_fixtures.Universe):
    prepare = many_fixtures.PartiesOfAnOrder.prepare
    commission = many_fixtures.PartiesOfAnOrder.commission
    adopt = many_fixtures.PartiesOfAnOrder.adopt
    order = many_fixtures.PartiesOfAnOrder.order
    besieged = many_fixtures.PartiesOfAnOrder.besieged

    def test_the_owner_reads_of_each_phase_and_of_the_commissioning_once(self):
        store, now, a, b, project, unit = self.commission()
        self.adopt(store, now, a, b)
        self.store.tick()
        system = self.one(m.StarSystem, m.StarSystem.id == self.one(m.StellarUnit, m.StellarUnit.id == UUID(unit)).system_id)
        kinds = ('Contenção', 'Escudos', 'Controle', 'Propulsão', 'Armamentos')
        lines = [f'Projeto estelar {system.x}:{system.y}: fase {n} de 5 ({kind}) concluída.' for n, kind in enumerate(kinds, 1)]
        lines[-1] += ' A Stargrave foi comissionada.'
        self.assertEqual([line for line in self.reports(a) if 'Projeto' in line or 'comission' in line], lines[::-1])
        self.assertFalse(any('Projeto' in line or 'Stargrave' in line for line in self.reports(b)))

    def test_the_owner_reads_once_where_each_module_is_ready(self):
        store, now, a, b, *_ = self.prepare()
        self.adopt(store, now, a, b)
        self.store.tick()
        kinds = ('Contenção', 'Escudos', 'Controle', 'Propulsão', 'Armamentos')
        self.assertEqual(sorted(line for line in self.reports(a) if 'Módulo' in line),
                         sorted(f'Módulo estelar de {kind} pronto em {self.place(a)}.' for kind in kinds))
        self.assertFalse(any('Módulo' in line for line in self.reports(b)))

    def test_a_phase_whose_line_cannot_be_written_is_done(self):
        report = PersistentStore.report

        def broken(store, e, message):
            if message.startswith(('Projeto estelar', 'Módulo estelar')):
                raise RuntimeError('broken diary')
            report(store, e, message)
        with patch.object(PersistentStore, 'report', broken), self.assertLogs('starz.orders', 'ERROR') as logs:
            store, now, a, b, project, unit = self.commission()
        self.assertEqual(sum('cannot read a line of its diary' in line for line in logs.output), 10)
        self.assertEqual(self.one(m.StellarUnit, m.StellarUnit.id == UUID(unit)).state, 'operational')
        self.assertIsNone(self.one(m.UniverseOrder, m.UniverseOrder.payload.has_key(KEY)))

    def test_a_bombardment_of_an_empire_that_ends_says_so_as_a_bombardment(self):
        a, b, unit, planet = self.besieged()
        place, name = self.place(b), self.empire(b).name
        order, before = self.order(a, 'bombard', unit, planet), self.diaries(a)
        self.extinguish(b)
        self.now[0] = order['arrival_at']
        self.store.tick()
        self.store.tick()
        self.assertEqual(self.since(before), [[
            f'Operação Stargrave: bombardeio em {place} não realizado, porque o império do alvo foi extinto.',
            f'O império de {name}, com quem você estava em guerra, foi extinto. A guerra acabou.',
            f'O império {name} foi extinto. A Stargrave conclui a manobra sem combate.']])

    def test_an_attack_whose_target_left_the_war_says_so(self):
        store, now, a, b, _, unit = self.commission()
        self.adopt(store, now, a, b)
        self.intent(a, b, 'war')
        attack = self.order(a, 'attack', unit, self.home(b))
        self.intent(a, b, 'neutral')
        self.intent(b, a, 'accept')
        before, self.now[0] = self.diaries(a, b), attack['arrival_at']
        self.store.tick()
        self.store.tick()
        self.assertEqual(self.since(before), [[
            f'Operação Stargrave: ataque orbital em {self.place(b)} não realizado, '
            'porque o alvo saiu do alcance ou da guerra, ou o armamento foi perdido.'], []])

    def weaken(self, unit):
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarUnit, UUID(unit))
            row.payload = {**row.payload, 'hp': 1, 'shield': 0, 'subsystems': {**row.payload['subsystems'], 'shielding': 0}}

    def destroy(self, **extra):
        """Bia destroys the Stargrave of ana above her planet, and carla looks on."""
        a, b, unit, planet = self.besieged()
        other = self.player('carla')
        self.weaken(unit)
        ship = self.store.run(b, lambda e: e.build_ship('vanguard_hull', now=e.state.last_updated))
        self.now[0] = ship['ready_at']
        sent, before = self.send(b, 'ATTACK', planet, [ship['id']], target_stellar_id=unit, **extra), self.diaries(a, b, other)
        self.now[0] = sent['arrival_at']
        self.at_once(*[self.store.tick] * 3)
        self.assertEqual(self.one(m.StellarUnit, m.StellarUnit.id == UUID(unit)).state, 'sealed_wreck')
        return a, b, unit, before

    def test_both_sides_read_that_a_stargrave_was_destroyed_and_nobody_else_does(self):
        a, b, unit, before = self.destroy()
        place, names = self.place(b), [self.empire(empire).name for empire in (a, b)]
        battle = f'Batalha em {place}: sem vencedor. Consulte o relatório detalhado.'
        self.assertEqual(self.since(before), [
            [f'Sua Stargrave foi destruída por {names[1]} em {place}. {CORE}', battle],
            [f'Você destruiu a Stargrave de {names[0]} em {place}. {CORE}', battle], []])

    def test_a_stargrave_that_dies_in_its_own_attack_and_what_its_operations_say(self):
        store, now, a, b, _, unit = self.commission()
        self.adopt(store, now, a, b)
        home = self.home(a)
        move, before = self.order(a, 'move', unit, home), self.diaries(a)
        self.now[0] = move['arrival_at']
        self.store.tick()
        self.assertEqual(self.since(before), [[f'Operação Stargrave: movimento para {self.place(a)} concluído.']])
        self.store.run(b, self.enrich)
        self.ships(b, *['vanguard_hull'] * 5)
        self.intent(a, b, 'war')
        attack = self.order(a, 'attack', unit, self.home(b))
        self.weaken(unit)
        before, self.now[0] = self.diaries(a, b), attack['arrival_at']
        self.store.tick()
        place, (ana, bia) = self.place(b), [self.empire(empire).name for empire in (a, b)]
        mine, theirs = self.since(before)
        self.assertEqual(mine[:2], [f'Operação Stargrave: ataque orbital em {place} concluído.', f'Sua Stargrave foi destruída por {bia} em {place}. {CORE}'])
        self.assertEqual(theirs[0], f'Você destruiu a Stargrave de {ana} em {place}. {CORE}')
        self.assertEqual((len(mine), len(theirs)), (3, 2))


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Cores(Diaries, lifecycle_fixtures.Universe):
    Fixture = lifecycle_fixtures.Stars
    prepare, commission, wreck, act, adopt = Fixture.prepare, Fixture.commission, Fixture.wreck, Fixture.act, Fixture.adopt

    def test_an_order_about_a_core_that_the_end_of_an_empire_ends(self):
        store, now, a, b, _, unit, _ = self.wreck()
        self.adopt(store, now, a, b)
        c, d, place = self.player('carla'), self.player('davi'), self.place(a)
        with Session(self.db) as session, session.begin():
            session.get(m.StellarUnit, UUID(unit)).custodian_empire_id = b
        self.war_in_database(a, b)
        self.act(store, a, unit, 'conquer')
        before, name = self.diaries(a, c, d), self.empire(b).name
        self.extinguish(b)
        self.assertEqual(self.since(before), [[
            f'O império de {name}, com quem você estava em guerra, foi extinto. A guerra acabou.',
            f'Conquista do núcleo em {place} encerrada, porque o império que tinha a custódia foi extinto.'], [], []])
        now[0] = self.act(store, a, unit, 'claim')['complete_at']
        store.tick()
        self.act(store, a, unit, 'offer', recipient_id=str(c))
        before = self.diaries(a, d)
        self.extinguish(c)
        self.assertEqual(self.since(before), [[f'Transferência do núcleo em {place} encerrada, porque o império carla foi extinto.'], []])
        # The end of the one who gave the order is told to nobody.
        self.act(store, a, unit, 'offer', recipient_id=str(d))
        before = self.diaries(d)
        with patch.object(self.store, 'tell_each', wraps=self.store.tell_each) as told:
            self.extinguish(a)
        told.assert_called()
        self.assertEqual([empire for call in told.call_args_list for empire in call.args[3]], [])
        self.assertEqual(self.since(before), [[]])

    def test_an_accepted_core_is_told_with_the_place_of_the_core(self):
        store, now, a, b, _, unit, _ = self.wreck()
        self.adopt(store, now, a, b)
        now[0] = self.act(store, a, unit, 'claim')['complete_at']
        store.tick()
        c = self.player('carla')
        offer, before = self.act(store, a, unit, 'offer', recipient_id=str(c)), self.diaries(a, b, c)
        self.act(store, c, unit, 'accept', operation_id=offer['operation_id'])
        self.assertNotEqual(self.place(a), self.place(c))
        self.assertEqual(self.since(before), [[f'Transferência do núcleo em {self.place(a)} concluída: carla aceitou.'], [], []])


if __name__ == '__main__':
    unittest.main()

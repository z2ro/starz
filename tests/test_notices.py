"""What the other side reads of diplomacy and of a bombardment, on PostgreSQL."""
import os
import unittest
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz.db import models as m
from starz.db.store import epoch
from starz.defenses import build_defense
from starz.persistent.stargrave import apply_result, combat_units
import test_empire_lifecycle as lifecycle_fixtures
import test_many_empires as many_fixtures


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Diplomacy(lifecycle_fixtures.Universe):
    def setUp(self):
        super().setUp()
        self.a, self.b = self.player('ana', rich=True), self.player('bia', rich=True)
        self.now[0] += 8 * lifecycle_fixtures.DAY  # After the protection.

    def act(self, actor, intent):
        """The new lines of the actor and of the other side, the newest first."""
        other = self.b if actor == self.a else self.a
        self.now[0] += 1
        before = {empire: self.reports(empire) for empire in (actor, other)}
        self.intent(actor, other, intent)
        lines = []
        for empire, old in before.items():
            new = self.reports(empire)
            self.assertEqual(new[len(new) - len(old):], old)
            lines.append(new[:len(new) - len(old)])
        return lines

    def play(self, *acts):
        for actor, intent, own, told in acts:
            with self.subTest(actor='ana' if actor == self.a else 'bia', intent=intent, told=told):
                mine, theirs = self.act(actor, intent)
                self.assertEqual(mine, [own])
                self.assertEqual(theirs, told)

    def test_war_and_the_peace_after_it(self):
        self.play(
            (self.a, 'war', 'Diplomacia com bia: você declarou guerra.', ['ana declarou guerra a você.']),
            (self.b, 'neutral', 'Diplomacia com ana: você propôs a paz.', ['bia propôs a paz.']),
            (self.a, 'war', 'Diplomacia com bia: você recusou a proposta de paz. A guerra continua.', ['ana recusou a sua proposta de paz. A guerra continua.']),
            (self.b, 'neutral', 'Diplomacia com ana: você propôs a paz.', ['bia propôs a paz.']),
            (self.b, 'war', 'Diplomacia com ana: você retirou a proposta de paz. A guerra continua.', ['bia retirou a proposta de paz. A guerra continua.']),
            (self.a, 'neutral', 'Diplomacia com bia: você propôs a paz.', ['ana propôs a paz.']),
            (self.b, 'accept', 'Diplomacia com ana: você aceitou a proposta de paz. A guerra acabou.', ['bia aceitou a sua proposta de paz. A guerra acabou.']))

    def test_an_alliance_from_the_proposal_to_its_end(self):
        self.play(
            (self.a, 'propose', 'Diplomacia com bia: você propôs uma aliança.', ['ana propôs uma aliança.']),
            (self.b, 'neutral', 'Diplomacia com ana: você propôs a paz, no lugar da proposta de aliança.', ['bia propôs a paz, no lugar da sua proposta de aliança.']),
            (self.a, 'propose', 'Diplomacia com bia: você propôs uma aliança, no lugar da proposta de paz.', ['ana propôs uma aliança, no lugar da sua proposta de paz.']),
            (self.b, 'accept', 'Diplomacia com ana: você aceitou a proposta de aliança.', ['bia aceitou a sua proposta de aliança.']),
            (self.b, 'neutral', 'Diplomacia com ana: você propôs o fim da aliança.', ['bia propôs o fim da aliança.']),
            (self.a, 'accept', 'Diplomacia com bia: você aceitou a proposta de fim da aliança. A aliança acabou.', ['ana aceitou a sua proposta de fim da aliança. A aliança acabou.']),
            (self.a, 'propose', 'Diplomacia com bia: você propôs uma aliança.', ['ana propôs uma aliança.']),
            (self.b, 'accept', 'Diplomacia com ana: você aceitou a proposta de aliança.', ['bia aceitou a sua proposta de aliança.']),
            (self.b, 'war', 'Diplomacia com ana: você rompeu a aliança e declarou guerra.', ['bia rompeu a aliança e declarou guerra a você.']),
            (self.a, 'propose', 'Diplomacia com bia: você propôs uma aliança.', ['ana propôs uma aliança.']),
            (self.b, 'accept', 'Diplomacia com ana: você aceitou a proposta de aliança. A guerra acabou.', ['bia aceitou a sua proposta de aliança. A guerra acabou.']))

    def test_the_same_act_twice_is_told_once(self):
        for intent, told in (('propose', 'ana propôs uma aliança.'), ('neutral', 'ana propôs a paz.'), ('war', 'ana declarou guerra a você.')):
            with self.subTest(intent):
                self.assertEqual(self.act(self.a, intent)[1], [told])
                mine, theirs = self.act(self.a, intent)
                self.assertEqual((mine, theirs), ([], []))

    def test_one_empire_cannot_fill_the_diary_of_another(self):
        self.store.run(self.b, lambda e: self.store.report(e, 'Uma linha antiga.'))
        for _ in range(20):
            for intent in ('propose', 'neutral'):
                self.now[0] += 1
                self.intent(self.a, self.b, intent)
        told = ['ana propôs a paz.', 'ana propôs uma aliança.']
        self.assertEqual(self.reports(self.b), [*told, 'Uma linha antiga.'])
        self.assertEqual(self.state(self.b)['universe']['reports'][0]['at'], self.now[0])
        with Session(self.db) as session:
            notices = session.scalars(select(m.Notice.message).where(m.Notice.empire_id == self.b)).all()
        self.assertEqual(sorted(line for line in notices if line.startswith('ana ')), sorted(told))
        # After an answer the same words are a new act.
        self.play((self.b, 'war', 'Diplomacia com ana: você declarou guerra.', ['bia declarou guerra a você.']),
                  (self.a, 'neutral', 'Diplomacia com bia: você propôs a paz.', ['ana propôs a paz.']))

    def test_an_act_while_the_other_side_has_an_order_that_is_due(self):
        """A fleet of each side arrives and a building of the other ends, all before the act and in the same transaction."""
        ships = {empire: self.ships(empire, 'wayfarer_hull') for empire in (self.a, self.b)}
        homes = {empire: self.home(empire) for empire in (self.a, self.b)}
        sent = [self.send(actor, 'TRANSPORT', homes[target], ships[actor], {'components': 7})
                for actor, target in ((self.a, self.b), (self.b, self.a))]
        built = self.store.run(self.b, lambda e: e.build('ore_extractor', now=e.state.last_updated))
        self.now[0] = max(built['complete_at'], *(move['arrival_at'] for move in sent)) + 5
        self.intent(self.a, self.b, 'war')
        self.assertEqual(epoch(self.empire(self.b).last_updated), self.now[0])
        self.assertEqual(self.reports(self.b)[0], 'ana declarou guerra a você.')
        for empire, line in ((self.a, 'Diplomacia com bia: você declarou guerra.'), (self.b, 'ana declarou guerra a você.')):
            with Session(self.db) as session:
                notices = session.scalars(select(m.Notice.message).where(m.Notice.empire_id == empire)).all()
            for diary in (self.reports(empire), notices):
                self.assertEqual([sum(text in entry for entry in diary) for text in ('Carga recebida: ', line)], [1, 1], diary)
        self.assertEqual(sum('Construção concluída' in line for line in self.state(self.b)['notices']), 1)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Bombardment(many_fixtures.Universe):
    prepare = many_fixtures.PartiesOfAnOrder.prepare
    commission = many_fixtures.PartiesOfAnOrder.commission
    adopt = many_fixtures.PartiesOfAnOrder.adopt
    order = many_fixtures.PartiesOfAnOrder.order
    besieged = many_fixtures.PartiesOfAnOrder.besieged

    def prepared(self):
        a, b, unit, planet = self.besieged()
        old = self.reports(b)
        order = self.order(a, 'bombard', unit, planet)
        new = self.reports(b)
        self.assertEqual(new, ['Preparação de bombardeio estelar detectada; faltam 18 h para a conclusão.', *old])
        return a, b, unit, order, {empire: self.reports(empire) for empire in (a, b)}

    def place(self, empire):
        return self.store.run(empire, lambda e: f'{e.system().planet.name} ({e.state.system_x}:{e.state.system_y})')

    def finish(self, order, before):
        """The new lines of each side when the bombardment was due."""
        self.now[0] = order['arrival_at']
        self.store.tick()
        self.store.tick()
        lines = []
        for empire, old in before.items():
            new = self.reports(empire)
            self.assertEqual(new[len(new) - len(old):], old)
            lines.append(new[:len(new) - len(old)])
        return lines

    def test_a_stargrave_without_weapons_or_destroyed(self):
        for loss in ('weapons', 'hp'):
            with self.subTest(loss):
                if loss == 'hp':
                    self.doCleanups()
                    self.setUp()
                a, b, unit, order, before = self.prepared()
                with Session(self.db) as session, session.begin():
                    row = session.get(m.StellarUnit, UUID(unit))
                    snapshots = combat_units([row], None, self.now[0])
                    if loss == 'hp':
                        snapshots[0]['hp'] = 0
                    else:
                        snapshots[0]['subsystems']['weapons'] = 0
                    apply_result([row], snapshots, self.now[0])
                self.assertEqual(self.finish(order, before), [
                    [f'Operação Stargrave: bombardeio em {self.place(b)} não realizado, porque a unidade foi destruída ou perdeu a contenção, o controle ou os armamentos.'],
                    ['O bombardeio estelar detectado não aconteceu, porque a Stargrave perdeu a capacidade de bombardear.']])

    def test_a_cannon_that_the_target_finished(self):
        a, b, unit, order, before = self.prepared()
        self.store.run(b, lambda e: build_defense(e, 'point_defense'))
        self.assertEqual(self.finish(order, before), [
            [f'Operação Stargrave: bombardeio em {self.place(b)} não realizado, porque a superioridade orbital foi perdida.'],
            ['O bombardeio estelar detectado não aconteceu, porque a Stargrave não tinha mais superioridade orbital.']])

    def test_a_peace(self):
        a, b, unit, order, before = self.prepared()
        self.intent(a, b, 'neutral')
        self.intent(b, a, 'accept')
        self.assertEqual([self.reports(empire)[0] for empire in (a, b)], [
            f'Operação Stargrave: bombardeio em {self.place(b)} não realizado, porque a guerra acabou.',
            'O bombardeio estelar detectado não aconteceu, porque a guerra acabou.'])
        before = {empire: self.reports(empire) for empire in (a, b)}
        self.assertEqual(self.finish(order, before), [[], []])

    def test_a_bombardment_that_comes_names_the_planet_and_is_told_once(self):
        a, b, unit, order, before = self.prepared()
        battle = f'Batalha em {self.place(b)}: salva resolvida. Consulte o relatório detalhado.'
        self.assertEqual(self.finish(order, before), [[f'Operação Stargrave: bombardeio em {self.place(b)} concluído.', battle], [battle]])


if __name__ == '__main__':
    unittest.main()

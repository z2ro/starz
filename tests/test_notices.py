"""What the other side reads of diplomacy, on PostgreSQL."""
import os
import unittest

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz.db import models as m
from starz.db.store import epoch
import test_empire_lifecycle as lifecycle_fixtures


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Diplomacy(lifecycle_fixtures.Universe):
    def setUp(self):
        super().setUp()
        self.a, self.b = self.player('ana', rich=True), self.player('bia', rich=True)
        self.now[0] += 8 * lifecycle_fixtures.DAY  # After the protection.

    def act(self, actor, intent):
        """The new lines of the actor and of the other side, the newest first."""
        other = self.b if actor == self.a else self.a
        before = {empire: self.reports(empire) for empire in (actor, other)}
        self.now[0] += 1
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
                self.assertIn(own, mine[0])
                self.assertEqual(theirs, told)

    def test_war_and_the_peace_after_it(self):
        self.play(
            (self.a, 'war', 'Diplomacia com bia: em guerra.', ['ana declarou guerra a você.']),
            (self.b, 'neutral', 'Diplomacia com ana: em guerra.', ['bia propôs a paz.']),
            (self.a, 'war', 'Diplomacia com bia: em guerra.', ['ana recusou a sua proposta de paz. A guerra continua.']),
            (self.b, 'neutral', 'Diplomacia com ana: em guerra.', ['bia propôs a paz.']),
            (self.b, 'war', 'Diplomacia com ana: em guerra.', ['bia retirou a proposta de paz. A guerra continua.']),
            (self.a, 'neutral', 'Diplomacia com bia: em guerra.', ['ana propôs a paz.']),
            (self.b, 'accept', 'Diplomacia com ana: neutro.', ['bia aceitou a sua proposta de paz. A guerra acabou.']))

    def test_an_alliance_from_the_proposal_to_its_end(self):
        self.play(
            (self.a, 'propose', 'Diplomacia com bia: neutro.', ['ana propôs uma aliança.']),
            (self.b, 'neutral', 'Diplomacia com ana: neutro.', ['bia propôs a paz, no lugar da sua proposta de aliança.']),
            (self.a, 'propose', 'Diplomacia com bia: neutro.', ['ana propôs uma aliança, no lugar da sua proposta de paz.']),
            (self.b, 'accept', 'Diplomacia com ana: aliança.', ['bia aceitou a sua proposta de aliança.']),
            (self.b, 'neutral', 'Diplomacia com ana: aliança.', ['bia propôs o fim da aliança.']),
            (self.a, 'accept', 'Diplomacia com bia: neutro.', ['ana aceitou a sua proposta de fim da aliança. A aliança acabou.']),
            (self.a, 'propose', 'Diplomacia com bia: neutro.', ['ana propôs uma aliança.']),
            (self.b, 'accept', 'Diplomacia com ana: aliança.', ['bia aceitou a sua proposta de aliança.']),
            (self.b, 'war', 'Diplomacia com ana: em guerra.', ['bia rompeu a aliança e declarou guerra a você.']),
            (self.a, 'propose', 'Diplomacia com bia: em guerra.', ['ana propôs uma aliança.']),
            (self.b, 'accept', 'Diplomacia com ana: aliança.', ['bia aceitou a sua proposta de aliança. A guerra acabou.']))

    def test_the_same_act_twice_is_told_once(self):
        for intent, told in (('propose', 'ana propôs uma aliança.'), ('neutral', 'ana propôs a paz.'), ('war', 'ana declarou guerra a você.')):
            with self.subTest(intent):
                self.assertEqual(self.act(self.a, intent)[1], [told])
                mine, theirs = self.act(self.a, intent)
                self.assertEqual((len(mine), theirs), (1, []))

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
        self.play((self.b, 'war', 'Diplomacia com ana: em guerra.', ['bia declarou guerra a você.']),
                  (self.a, 'neutral', 'Diplomacia com bia: em guerra.', ['ana propôs a paz.']))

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
        for empire, line in ((self.a, 'Diplomacia com bia: em guerra.'), (self.b, 'ana declarou guerra a você.')):
            with Session(self.db) as session:
                notices = session.scalars(select(m.Notice.message).where(m.Notice.empire_id == empire)).all()
            for diary in (self.reports(empire), notices):
                self.assertEqual([sum(text in entry for entry in diary) for text in ('Carga recebida: ', line)], [1, 1], diary)
        self.assertEqual(sum('Construção concluída' in line for line in self.state(self.b)['notices']), 1)


if __name__ == '__main__':
    unittest.main()

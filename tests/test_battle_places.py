"""The reports of the battles of a Stargrave say who fought and where, to both sides, as those of the other battles."""
import os
import unittest
from uuid import UUID, uuid4

from sqlalchemy.orm import Session

from starz import api
from starz.db import models as m
from starz.persistent.stargrave import command as stargrave_command
import test_empire_lifecycle as lifecycle_fixtures
import test_many_empires as many_fixtures


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class BattlePlaces(many_fixtures.Universe):
    prepare = many_fixtures.PartiesOfAnOrder.prepare
    commission = many_fixtures.PartiesOfAnOrder.commission
    adopt = many_fixtures.PartiesOfAnOrder.adopt
    order = many_fixtures.PartiesOfAnOrder.order
    besieged = many_fixtures.PartiesOfAnOrder.besieged
    second = lifecycle_fixtures.Stars.second

    def world(self, planet):
        """The name of a planet as its owner sees it, and its coordinates."""
        with Session(self.db) as session:
            row = session.get(m.Planet, UUID(planet))
            system = session.get(m.StarSystem, row.system_id)
            owner, place = row.empire_id, [system.x, system.y, row.planet_index]
        return next(p['name'] for p in self.store.run(owner, api.state_snapshot)['planets'] if p['id'] == planet), place

    def assert_told(self, kind, a, b, planet, name, place):
        expected = {'kind': kind, 'planet_id': planet, 'attacker': str(a), 'defender': str(b), 'attacker_name': self.empire(a).name,
                    'defender_name': self.empire(b).name, 'planet_name': name, 'coordinates': place}
        for empire in (a, b):
            universe = self.state(empire)['universe']
            self.assertEqual({key: universe['battles'][0].get(key) for key in expected}, expected)
            self.assertTrue(any(f'Batalha em {name} ({place[0]}:{place[1]}):' in line['message'] for line in universe['reports']))

    def test_an_attack_and_a_bombardment_of_a_planet(self):
        a, b, unit, planet = self.besieged()
        name, place = self.world(planet)
        self.assert_told('fleet', a, b, planet, name, place)
        self.now[0] = self.order(a, 'bombard', unit, planet)['arrival_at']
        self.assert_told('stellar_bombardment', a, b, planet, name, place)

    def test_an_attack_on_a_stargrave_names_only_a_planet_of_the_two(self):
        store, now, a, b, _, unit = self.commission()
        self.adopt(store, now, a, b)
        self.intent(a, b, 'war')
        other = self.player('other')
        for x, planet, named in ((41, self.home(other), False), (42, self.home(a), True)):
            with self.subTest(named=named):
                enemy, _ = self.second(unit, b, x)
                with Session(self.db) as session, session.begin():
                    row, anchor = session.get(m.StellarUnit, UUID(enemy)), session.get(m.Planet, UUID(planet))
                    row.system_id, row.planet_id = anchor.system_id, anchor.id
                sent = self.store.transaction(a, lambda session, empire, e: stargrave_command(self.store, session, empire, e, {
                    'action': 'attack', 'unit_id': unit, 'target_planet_id': planet, 'target_stellar_id': enemy, 'idempotency_key': uuid4().hex}))
                now[0] = sent['arrival_at']
                name, place = self.world(planet)
                self.assert_told('fleet', a, b, planet, name if named else 'órbita planetária', place)
                now[0] += 400000  # The energy of the next journey.


if __name__ == '__main__':
    unittest.main()

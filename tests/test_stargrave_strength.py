"""The strength of the Stargrave: battles with the real code, and the units that existed before it, on PostgreSQL."""
import os
import sys
import unittest
from uuid import UUID, uuid4

from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.orm import Session

from starz.db import models as m
from starz.db.store import utc
from starz.persistent import stellar
from starz.persistent.stargrave import command as stargrave_command, settle_energy
from tests.universe_state import ROOT
import test_stellar_custody as fixtures

KINDS = stellar.MODULE_KINDS
WORN = {'containment': 999.9999999999999, 'shielding': 1000, 'control': 0.1, 'propulsion': 250, 'weapons': 0}
# What the units stored with the old maxima (5,000 / 2,000 / 1,000): state, structure, shield, subsystems.
STORED = [('operational', 5000, 2000, dict.fromkeys(KINDS, 1000)), ('operational', 5000, 1876.5, dict.fromkeys(KINDS, 1000)),
          ('damaged', 1234.5, 0, WORN), ('transit', 4999.9, 2000, WORN), ('incapacitated', 2500, 0, {**WORN, 'control': 0}),
          *((state, 0, 0, WORN) for state in ('sealed_wreck', 'rebuilding', 'repatriating', 'core_transit', 'sealed_relic', 'reinstalled'))]


class Battles(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(ROOT / 'scripts/balance'))
        import stargrave
        cls.probe = stargrave

    def test_six_dominion_no_longer_destroy_it(self):
        rounds, lost, state, row, _ = self.probe.campaign({'dominion_hull': 1}, 6)
        self.assertEqual((rounds, lost, state, row.payload['hp']), (6, 1, 'operational', 160_000))

    def test_a_prepared_mixed_fleet_of_22_dominion_ends_it_in_four_battles_and_ten_are_lost(self):
        fleet = self.probe.HULLS['mista']
        rounds, lost, state, row, crowded = self.probe.campaign(fleet, 22, prepared=True)
        self.assertEqual((rounds, state, row.payload['subsystems']['containment'], crowded), (24, 'incapacitated', 0, ''))
        self.assertAlmostEqual(lost * 22, 13.2, delta=.05)
        self.assertEqual(self.probe.campaign(fleet, 10, prepared=True)[1:3], (1, 'operational'))
        self.assertEqual(self.probe.campaign(fleet, 22)[1:3], (1, 'damaged'), 'without countermeasures the fleet is lost')

    def test_44_dominion_without_countermeasures_leave_a_sealed_wreck_and_30_are_lost(self):
        rounds, lost, state, row, crowded = self.probe.campaign({'dominion_hull': 1}, 44)
        self.assertEqual((rounds, state, row.payload['hp'], crowded), (34, 'sealed_wreck', 0, ''))
        self.assertAlmostEqual(lost * 44, 35)
        rounds, lost, state, row, _ = self.probe.campaign({'dominion_hull': 1}, 30)
        self.assertEqual((rounds, lost, state), (29, 1, 'damaged'))
        self.assertGreater(row.payload['hp'], 80_000)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class StoredUnits(unittest.TestCase):
    setUp = fixtures.CustodyPersistence.setUp
    tearDown = fixtures.CustodyPersistence.tearDown
    prepare = fixtures.CustodyPersistence.prepare
    commission = fixtures.CustodyPersistence.commission
    wreck = fixtures.CustodyPersistence.wreck
    act = fixtures.CustodyPersistence.act

    def migrate(self, call, revision):
        config = Config('alembic.ini')
        with self.db.begin() as connection:
            config.attributes['connection'] = connection
            call(config, revision)

    def rows(self, *models):
        with self.db.connect() as connection:
            # The columns that the database has: an older revision has fewer than the model.
            return {model: sorted(map(repr, connection.execute(text(f'SELECT * FROM {model.__tablename__}')))) for model in models}

    def store_old_units(self, template):
        """One more unit for each case, with its own star, in the universe of ``template``."""
        result = {}
        with Session(self.db) as session, session.begin():
            unit = session.get(m.StellarUnit, UUID(template))
            for index, (state, hp, shield, modules) in enumerate(STORED):
                ids = [uuid4() for _ in range(4)]
                system, source, project, copy = ids
                session.add(m.StarSystem(id=system, universe_id=unit.universe_id, x=900 + index, y=900, created_at=utc(1000)))
                session.flush()
                session.add(m.StellarSource(id=source, universe_id=unit.universe_id, origin_system_id=system, removed_at=utc(1000), created_at=utc(1000)))
                session.flush()
                session.add(m.StellarProject(id=project, universe_id=unit.universe_id, source_id=source, empire_id=unit.empire_id, status='commissioned',
                                             completed_phases=5, phase_records=[], stocks={}, created_at=utc(1000), updated_at=utc(1000)))
                session.flush()
                session.add(m.StellarUnit(id=copy, universe_id=unit.universe_id, source_id=source, project_id=project, empire_id=unit.empire_id,
                                          system_id=system, planet_id=None, state=state, stocks={}, created_at=utc(1000),
                                          payload={'hp': hp, 'shield': shield, 'subsystems': modules, 'energy': 4321.5, 'energy_at': 1000, 'defeated_at': 900}))
                result[copy] = (state, hp, shield, modules)
        return result

    def assert_shares(self, stored):
        with Session(self.db) as session:
            for identity, (state, hp, shield, modules) in stored.items():
                with self.subTest(state=state, hp=hp):
                    row = session.get(m.StellarUnit, identity)
                    p = row.payload
                    self.assertEqual(row.state, state)
                    self.assertAlmostEqual(p['hp'] / 160_000, hp / 5_000, places=12)
                    self.assertAlmostEqual(p['shield'] / 40_000, shield / 2_000, places=12)
                    for kind, value in modules.items():
                        self.assertAlmostEqual(p['subsystems'][kind] / 12_000, value / 1_000, places=12)
                        self.assertEqual((p['subsystems'][kind] == 12_000, p['subsystems'][kind] > 0), (value == 1_000, value > 0))
                    self.assertEqual((p['energy'], p['energy_at'], p['defeated_at']), (4321.5, 1000, 900))
                    self.assertEqual(settle_energy(row, 1000), 4321.5)

    def test_every_state_keeps_its_share_and_a_running_journey_ends_intact(self):
        store, now, a, b, project, unit = self.commission()
        home = store.run(a, lambda e: e.state.planet_id)
        journey = store.transaction(a, lambda session, empire, e: stargrave_command(store, session, empire, e,
            {'action': 'move', 'unit_id': unit, 'target_planet_id': home, 'idempotency_key': uuid4().hex}))
        self.migrate(command.downgrade, 'd08000000001')
        with Session(self.db) as session:
            p = session.get(m.StellarUnit, UUID(unit)).payload
            self.assertEqual((p['hp'], p['shield'], p['subsystems']), (5_000, 2_000, dict.fromkeys(KINDS, 1_000)))
        stored = self.store_old_units(unit)
        others = [mapper.class_ for mapper in m.Base.registry.mappers if mapper.class_ not in (m.StellarUnit, m.StellarProject)]  # Later the project of a returned star changes too.
        old, rest = self.rows(m.StellarUnit), self.rows(*others)
        self.migrate(command.upgrade, 'head')
        self.assert_shares(stored)
        new = self.rows(m.StellarUnit)
        self.migrate(command.downgrade, 'd08000000001')
        self.assertEqual(self.rows(m.StellarUnit), old)
        self.migrate(command.upgrade, 'head')
        self.assertEqual(self.rows(m.StellarUnit), new)
        self.assertEqual(self.rows(*others), rest)
        now[0] = journey['arrival_at']
        store.tick()
        with Session(self.db) as session:
            row = session.get(m.StellarUnit, UUID(unit))
            self.assertEqual((row.state, str(row.planet_id), row.payload['hp']), ('operational', home, 160_000))

    def test_a_running_rebuilding_ends_with_the_new_numbers(self):
        store, now, a, b, project, unit, home = self.wreck()
        now[0] = self.act(store, a, unit, 'claim')['complete_at']
        store.tick()
        store.run(a, lambda e: e.state.stocks.update(refined_alloy=1000000, components=1000000))
        modules = [store.transaction(a, lambda session, empire, e, kind=kind: stellar.manufacture(session, empire, e, kind, uuid4().hex)) for kind in KINDS]
        now[0] = max(module['complete_at'] for module in modules)
        store.tick()
        rebuilding = self.act(store, a, unit, 'rebuild', module_ids=[module['module_id'] for module in modules])
        self.migrate(command.downgrade, 'd08000000001')
        self.migrate(command.upgrade, 'head')
        now[0] = rebuilding['complete_at']
        store.tick()
        with Session(self.db) as session:
            row = session.get(m.StellarUnit, UUID(unit))
            self.assertEqual((row.state, row.payload['hp'], row.payload['shield'], row.payload['subsystems']),
                             ('operational', 160_000, 40_000, dict.fromkeys(KINDS, 12_000)))


if __name__ == '__main__':
    unittest.main()

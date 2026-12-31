"""An order between two planets of one player keeps the diary and the stocks of the empire, on PostgreSQL."""
import os
import unittest
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz.db import models as m
from starz.db.store import utc
from starz.persistent import stellar
import test_empire_lifecycle as lifecycle_fixtures
import test_stellar_custody as stellar_fixtures


class Universe(lifecycle_fixtures.Universe):
    def colony(self, empire):
        """A second planet in the home system. It makes nothing and has no row of stock."""
        with Session(self.db) as session, session.begin():
            home = session.get(m.Planet, session.get(m.Empire, empire).home_planet_id)
            planet = m.Planet(system_id=home.system_id, planet_index=1, empire_id=empire, population_total=0,
                              created_at=utc(self.now[0]), last_updated=utc(self.now[0]))
            session.add(planet)
            session.flush()
            return str(planet.id)

    def notices(self, empire):
        """The rows of the notices, the last one first."""
        with Session(self.db) as session:
            return list(session.scalars(select(m.Notice.message).where(m.Notice.empire_id == empire).order_by(m.Notice.sequence.desc())))

    def arrive(self, empire, fleet):
        """What the arrival adds to the reports and to the notices; the lines from before must stay as they are."""
        reports, notices = self.reports(empire), self.notices(empire)
        self.now[0] = fleet['arrival_at']
        self.store.tick()
        after = self.reports(empire), self.notices(empire)
        new = [lines[:len(lines) - len(old)] for lines, old in zip(after, (reports, notices))]
        self.assertEqual(after, (new[0] + reports, new[1] + notices))
        return new


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class OwnPlanets(Universe):
    def setUp(self):
        super().setUp()
        self.a = self.player('a', rich=True)
        self.planet = self.colony(self.a)
        for line in ('Primeira linha.', 'Segunda linha.'):
            self.store.transaction(self.a, lambda session, empire, e: self.store.report(e, line))

    def transport(self):
        ship = self.ships(self.a, 'wayfarer_hull')
        return self.arrive(self.a, self.send(self.a, 'TRANSPORT', self.planet, ship, {'components': 7, 'volatiles': 2.5}))

    def test_a_transport_repeats_no_older_line_in_the_notices(self):
        self.assertEqual(self.transport()[1], ['Carga recebida: Voláteis 2,5, Componentes 7.',
                                               'Frota de transporte (1 nave) chegou ao sistema de destino.'])

    def test_a_transport_is_reported_once_and_delivers_once(self):
        self.assertEqual(self.transport()[0], ['Carga recebida: Voláteis 2,5, Componentes 7.'])
        stocks = self.state(self.a)['stocks_by_planet'][self.planet]
        self.assertEqual((stocks['components'], stocks['volatiles']), (7, 2.5))
        back = self.one(m.UniverseOrder, m.UniverseOrder.empire_id == self.a, m.UniverseOrder.resolved == False)
        self.assertEqual((back.payload['mission'], back.payload['cargo']), ('RETURN', {}))

    def test_a_transport_from_the_colony_to_the_home_planet(self):
        ship = self.ships(self.a, 'wayfarer_hull')
        self.arrive(self.a, self.send(self.a, 'REINFORCE', self.planet, ship))
        self.store.run(self.a, lambda e: e.state.stocks.update(fusion_fuel=50, ion_fuel=1000), planet_id=self.planet)
        home = self.home(self.a)
        request = {'mission': 'TRANSPORT', 'ship_ids': ship, 'target_planet_id': home, 'cargo': {'fusion_fuel': 7}, 'x': 0, 'y': 0}
        move = self.store.transaction(self.a, lambda session, empire, e: self.store.dispatch(session, empire, e, request), self.planet)
        before = self.state(self.a)['stocks']['fusion_fuel']
        self.assertEqual(self.arrive(self.a, move)[0], ['Carga recebida: Combustível de fusão 7.'])
        stocks = self.state(self.a)['stocks_by_planet']
        self.assertAlmostEqual(stocks[home]['fusion_fuel'], before + 7, delta=.5)  # Made during the flight.
        self.assertEqual(stocks[self.planet]['fusion_fuel'], 43)

    def test_a_delivery_of_modules_is_reported_once(self):
        ships = self.ships(self.a, 'wayfarer_hull', 'wayfarer_hull')
        module = self.store.transaction(self.a, lambda session, empire, e: stellar.manufacture(session, empire, e, 'propulsion', uuid4().hex))
        self.now[0] = module['complete_at']
        self.store.tick()
        move = self.send(self.a, 'TRANSPORT', self.planet, ships, module_ids=[module['module_id']])
        self.assertEqual(self.arrive(self.a, move)[0], ['Carga recebida: módulos estelares.'])
        row = self.one(m.StellarModule, m.StellarModule.id == UUID(module['module_id']))
        self.assertEqual((row.status, str(row.current_planet_id)), ('ready', self.planet))

    def explorer(self):
        ship = self.store.run(self.a, lambda e: e.build_ship('odyssey_hull', 'nuclear_drive', 'fusion_fuel', now=e.state.last_updated))
        self.now[0] = ship['ready_at']
        self.store.tick()
        return [ship['id']]

    def test_an_expedition_to_the_home_planet_keeps_its_samples(self):
        """The planet of the player is where it goes to and where the samples are unloaded."""
        ship, home = self.explorer(), self.home(self.a)
        self.store.run(self.a, lambda e: e.state.districts.update(dict.fromkeys(e.state.districts, 0)))
        out = self.send(self.a, 'EXPEDITION', home, ship)
        self.arrive(self.a, out)
        back = self.one(m.UniverseOrder, m.UniverseOrder.empire_id == self.a, m.UniverseOrder.resolved == False)
        samples, before = back.payload['cargo'], self.state(self.a)['stocks']
        self.assertGreater(samples['raw_ore'], 0)
        self.arrive(self.a, {'arrival_at': back.due_at.timestamp()})
        after = self.state(self.a)['stocks']
        for resource, amount in samples.items():
            self.assertAlmostEqual(after[resource], before[resource] + amount, delta=.5, msg=resource)

    def test_an_expedition_to_a_colony_without_stock_does_not_stop_the_universe(self):
        out = self.send(self.a, 'EXPEDITION', self.planet, self.explorer())
        self.assertEqual(self.arrive(self.a, out)[0], ['Expedição coletou amostras; entrega no retorno.'])


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class OwnStargrave(Universe):
    prepare = stellar_fixtures.CustodyPersistence.prepare
    commission = stellar_fixtures.CustodyPersistence.commission
    adopt = lifecycle_fixtures.Stars.adopt
    order = lifecycle_fixtures.Stars.order

    def test_a_recon_of_a_stargrave_that_became_ones_own_meanwhile(self):
        store, now, a, b, _, unit = self.commission()
        self.adopt(store, now, a, b)
        self.store.run(a, self.enrich)
        self.store.run(b, self.enrich)
        planet = self.home(b)
        self.intent(a, b, 'war')
        now[0] = self.order(a, 'attack', unit, planet)['arrival_at']
        self.store.tick()
        recon = self.send(b, 'RECON', planet, self.ships(b, 'scout_hull'), target_stellar_id=unit)
        with Session(self.db) as session, session.begin():  # What a conquest and a rebuild leave.
            session.get(m.StellarUnit, UUID(unit)).empire_id = b
        reports, _ = self.arrive(b, recon)
        self.assertEqual(sum('Inteligência de' in line for line in reports), 1)
        self.assertEqual(sum('Reconhecimento de' in line for line in reports), 1)
        self.assertEqual(len(self.state(b)['universe']['intelligence']), 1)


if __name__ == '__main__':
    unittest.main()

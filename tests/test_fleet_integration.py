"""The ship catalog through the build and dispatch rules."""
import unittest
import json
from pathlib import Path
from starz.data import DataValidationError
from tests.universe_state import dispatch, new_engine, universe_catalog


class FleetIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()

    def engine(self):
        engine = new_engine(self.catalog, now=1000)
        engine.state.districts = {'orbital_shipyard': 1}
        done = ['orbital_engineering', 'nuclear_propulsion', *(t.id for t in self.catalog.items['technologies'].values() if t.advances_tier)]
        engine.state.research['completed'] = done
        engine.state.universe['levels'] = dict.fromkeys(done, 1)
        engine.state.population_total = 1000
        engine.state.stocks.update(refined_alloy=50000, components=50000, ion_fuel=10000, fusion_fuel=10000)
        return engine

    def test_all_ten_build_with_real_cost_duration_and_travel(self):
        self.assertEqual(len(self.catalog.items['ships']), 10)
        fixture = json.loads((Path(__file__).parent / 'fixtures/fleet-api-catalog.json').read_text())
        # The fixture belongs to the frontend tests too, and still has the cargo that the Wayfarer had before 31/12/2026.
        wayfarer = next(s for s in fixture['ships'] if s['id'] == 'wayfarer_hull')
        self.assertEqual(wayfarer['cargo_capacity'], 180)
        wayfarer['cargo_capacity'] = 6300
        self.assertEqual(fixture['ships'], [h.model_dump() for h in self.catalog.items['ships'].values()])
        self.assertNotIn('stargrave_hull', self.catalog.items['ships'])
        for hull in self.catalog.items['ships'].values():
            with self.subTest(hull=hull.id):
                e = self.engine()
                propulsion = hull.compatible_propulsion[0]
                fuel = self.catalog.get('propulsion', propulsion).compatible_fuels[0]
                before = dict(e.state.stocks)
                ship = e.build_ship(hull.id, propulsion, fuel, now=1000)
                self.assertEqual(ship['mass'], hull.mass)
                self.assertEqual(ship['crew'], hull.crew)
                # Orbital engineering level 1 assembles 5% faster.
                self.assertAlmostEqual(ship['ready_at'], 1000 + hull.duration / 1.05)
                for key, amount in hull.cost.items():
                    self.assertEqual(e.state.stocks[key], before[key] - amount)
                self.assertEqual(e.capacities()['shipyard_slots_available'], 0)
                e.advance(ship['ready_at'])
                fleet = dispatch(e, e.state.system_x + 1, e.state.system_y, [ship['id']])
                self.assertEqual(fleet['status'], 'TRANSIT')
                self.assertEqual(fleet['ship_ids'], [ship['id']])
                e.advance(fleet['arrival_at'])
                self.assertEqual(e.state.fleets[0]['status'], 'ARRIVED')

    def test_research_compatibility_resources_crew_and_slots_remain_authoritative(self):
        cases = [
            (lambda e: e.state.research.update(completed=[]), 'requer'),
            (lambda e: e.state.stocks.update(components=0), 'insuficiente'),
            (lambda e: setattr(e.state, 'population_total', 0), 'tripulação'),
            (lambda e: e.state.districts.update(orbital_shipyard=0), 'requer'),
        ]
        for alter, message in cases:
            with self.subTest(message=message):
                e = self.engine(); alter(e)
                with self.assertRaises(DataValidationError):
                    e.build_ship('dominion_hull', 'nuclear_drive', 'fusion_fuel', now=1000)
                self.assertFalse(e.state.ships)
        for propulsion, fuel in [('chemical_drive', 'ion_fuel'), ('nuclear_drive', 'ion_fuel')]:
            e = self.engine()
            with self.assertRaises(DataValidationError):
                e.build_ship('dominion_hull', propulsion, fuel, now=1000)
            self.assertFalse(e.state.ships)

        e = self.engine()
        e.build_ship('dominion_hull', 'nuclear_drive', 'fusion_fuel', now=1000)
        before = dict(e.state.stocks)
        with self.assertRaisesRegex(DataValidationError, 'slots'):
            e.build_ship('dominion_hull', 'nuclear_drive', 'fusion_fuel', now=1000)
        self.assertEqual(e.state.stocks, before)

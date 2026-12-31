import unittest

from starz.economy import produce
from starz.storage import BASE, GROWTH, storage_limits
from tests.universe_state import new_engine, universe_catalog


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()

    def test_groups_have_their_own_ceiling_and_the_depot_raises_all(self):
        base = storage_limits(self.catalog, {}, 0)
        self.assertEqual((base['raw_ore'], base['refined_alloy'], base['ion_fuel']), (BASE['raw'], BASE['processed'], BASE['fuel']))
        raised = storage_limits(self.catalog, {'storage_depot': 2}, 0)
        self.assertAlmostEqual(raised['volatiles'], BASE['raw'] * GROWTH ** 2)
        self.assertAlmostEqual(storage_limits(self.catalog, {}, .25)['components'], BASE['processed'] * 1.7)

    def test_production_stops_at_the_ceiling(self):
        stocks = {'raw_ore': 90.0}
        produce(self.catalog, stocks, {'ore_extractor': 1}, 3600, 1, {'raw_ore': 100.0})
        self.assertEqual(stocks['raw_ore'], 100.0)

    def test_surplus_from_deliveries_is_kept(self):
        stocks = {'raw_ore': 250.0}
        produce(self.catalog, stocks, {'ore_extractor': 1}, 3600, 1, {'raw_ore': 100.0})
        self.assertEqual(stocks['raw_ore'], 250.0)

    def test_full_processor_does_not_burn_inputs(self):
        stocks = {'raw_ore': 500.0, 'volatiles': 500.0, 'refined_alloy': 50.0, 'components': 50.0}
        produce(self.catalog, stocks, {'processor': 1}, 3600, 1, {'refined_alloy': 50.0, 'components': 50.0})
        self.assertEqual(stocks, {'raw_ore': 500.0, 'volatiles': 500.0, 'refined_alloy': 50.0, 'components': 50.0})

    def test_an_empire_does_not_produce_above_its_ceiling(self):
        engine = new_engine(self.catalog)
        engine.state.districts.update(ore_extractor=3, solar_field=20)
        ceiling = engine.storage_limits()['raw_ore']
        engine.state.stocks['raw_ore'] = ceiling - 1
        engine.advance(30 * 86400)
        self.assertEqual(engine.state.stocks['raw_ore'], ceiling)

    def test_resource_without_a_ceiling_keeps_growing(self):
        stocks = {'raw_ore': 0.0}
        produce(self.catalog, stocks, {'ore_extractor': 1}, 60, 1)
        self.assertGreater(stocks['raw_ore'], 0)


if __name__ == '__main__':
    unittest.main()

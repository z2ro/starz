import unittest

from starz.devtools import unlock
from starz.progression import research_quote
from tests.universe_state import new_engine, universe_catalog


class DevUnlockTests(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()
        self.e = new_engine(self.catalog)

    def test_everything_is_built_researched_and_powered(self):
        unlock(self.e)
        state = self.e.state
        self.assertTrue(all(state.districts[key] >= 1 for key in self.catalog.items['districts'] if key != 'orbital_battery'))
        self.assertTrue(all(state.universe['levels'][key] >= 1 for key in self.catalog.items['technologies']))
        self.assertEqual({unit['type'] for unit in state.defenses['units']}, {key for key, item in self.catalog.items['defenses'].items() if item.kind == 'structure'})
        capacities = self.e.capacities()
        self.assertEqual((capacities['energy_coverage'], capacities['workforce_coverage']), (1.0, 1.0))
        self.assertEqual(research_quote(self.catalog, state, 'weapons')['requirements'], [])

    def test_running_it_twice_changes_nothing(self):
        unlock(self.e)
        before = (dict(self.e.state.districts), len(self.e.state.defenses['units']), dict(self.e.state.universe['levels']))
        unlock(self.e)
        self.assertEqual(before, (dict(self.e.state.districts), len(self.e.state.defenses['units']), dict(self.e.state.universe['levels'])))


if __name__ == '__main__':
    unittest.main()

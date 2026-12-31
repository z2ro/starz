"""The parts of the playtest bot that decide its record: what it needs, what it waits for, what does not add up."""
import random
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'scripts/playtest'), str(ROOT / 'scripts/balance')]
from bot import Account, needed, slowest, unexplained  # noqa: E402
from simulate import STARGRAVE, needed_levels, new_engine  # noqa: E402
from starz.data import Catalog  # noqa: E402
from starz.progression import research_quote  # noqa: E402


class PlaytestTest(unittest.TestCase):
    def test_needs_the_same_science_as_the_simulator(self):
        catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')
        shown = {kind: [item.model_dump() for item in catalog.items[kind].values()] for kind in ('technologies', 'districts')}
        levels, infra, _ = needed(shown, [STARGRAVE])
        expected_levels, expected_infra, _ = needed_levels(catalog, STARGRAVE)
        self.assertEqual((levels, infra), (expected_levels, expected_infra))

    def test_rank_is_the_first_group_that_asks(self):
        catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')
        shown = {kind: [item.model_dump() for item in catalog.items[kind].values()] for kind in ('technologies', 'districts')}
        _, _, rank = needed(shown, [['civil_tier_2'], [('construction_engineering', 3), 'storage']])
        self.assertEqual((rank['construction_engineering'], rank['storage']), (0, 1))

    def test_prices_research_like_the_server(self):
        catalog, chance, open_ones = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data'), random.Random(1), 0
        for _ in range(30):
            engine = new_engine(catalog)
            engine.state.universe['levels'] = {k: chance.randint(1, 1 if t.kind == 'breakthrough' else 5)
                                               for k, t in catalog.items['technologies'].items() if chance.random() < .7}
            engine.state.districts = {k: chance.randint(0, 8) for k in catalog.items['districts']}
            shown = {'empire_levels': engine.state.universe['levels'], 'science': engine.science()}
            bot = SimpleNamespace(techs={k: t.model_dump() for k, t in catalog.items['technologies'].items()},
                                  level=lambda k: shown['empire_levels'].get(k, 0),
                                  home=SimpleNamespace(state=shown, levels=engine.state.districts))
            for key, tech in bot.techs.items():
                if tech['kind'] == 'breakthrough' and bot.level(key):
                    continue  # The bot never asks for a finished project.
                ours, theirs = Account.quote(bot, key), research_quote(catalog, engine.state, key)
                self.assertEqual(ours, {'cost': theirs['cost'], 'work': theirs['work'], 'open': not theirs['requirements']}, key)
                open_ones += ours['open']
        self.assertGreater(open_ones, 100)

    def test_waits_for_the_resource_that_takes_longest(self):
        stocks, rates = {'a': 5, 'b': 0}, {'a': 1, 'b': 10}
        self.assertIsNone(slowest({'a': 5}, stocks, rates))
        self.assertEqual(slowest({'a': 9, 'b': 20}, stocks, rates), 'a')
        self.assertEqual(slowest({'a': 99, 'c': 1}, stocks, rates), 'c')

    def test_finds_only_what_nothing_explains(self):
        reading = lambda at, ore: {'at': at, 'stocks': {'ore': ore}, 'made': {'ore': 2}, 'used': {'ore': 1}}
        # Production, a payment and a delivery that was announced.
        self.assertEqual(unexplained(reading(0, 100), reading(10, 120), {}, {})[0], {})
        self.assertEqual(unexplained(reading(0, 100), reading(10, 20), {'ore': 90}, {})[0], {})
        self.assertEqual(unexplained(reading(0, 100), reading(10, 170), {}, {'ore': 60}), ({}, {'ore': 10}))
        # Appears and vanishes.
        self.assertEqual(unexplained(reading(0, 100), reading(10, 170), {}, {})[0], {'ore': 50})
        self.assertEqual(unexplained(reading(0, 100), reading(10, 40), {}, {})[0], {'ore': -50})


if __name__ == '__main__':
    unittest.main()

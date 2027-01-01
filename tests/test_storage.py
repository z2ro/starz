import random
import unittest
from types import SimpleNamespace

from starz.economy import _paces, produce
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


class Recipes:
    """A catalogue of made-up installations: {name: (inputs, products)}, for one level and one minute."""
    def __init__(self, recipes):
        self.recipes = {key: SimpleNamespace(processing=inputs, production=products) for key, (inputs, products) in recipes.items()}

    def get(self, kind, key):
        return self.recipes[key]


class NothingForNothingTests(unittest.TestCase):
    """A processor whose products are all full makes only what the others use at that moment."""
    FULL = {'raw_ore': 1000.0, 'volatiles': 1000.0, 'refined_alloy': 50.0, 'components': 50.0}
    LIMITS = {'raw_ore': 10000.0, 'volatiles': 10000.0, 'refined_alloy': 50.0, 'components': 50.0}

    def after(self, recipes, stocks, levels=None, minutes=1, steps=1, limit=100.0):
        stocks = {**stocks}
        for _ in range(steps):
            produce(Recipes(recipes), stocks, levels or dict.fromkeys(recipes, 1), minutes * 60 / steps, 1, dict.fromkeys(stocks, limit))
        return stocks

    def same(self, first, second):
        for key in first:
            self.assertAlmostEqual(first[key], second[key], 6, key)

    def test_a_plant_that_stands_still_is_no_use_of_the_alloy(self):
        stocks = dict(self.FULL)
        produce(universe_catalog(), stocks, {'processor': 2, 'manufacturing': 2, 'ore_extractor': 1, 'volatile_well': 1}, 3600, 1, self.LIMITS)
        self.assertEqual(stocks, {**self.FULL, 'raw_ore': 1720.0, 'volatiles': 1600.0})

    def test_a_processor_with_room_for_one_product_runs_as_before(self):
        stocks = {**self.FULL, 'components': 0.0}
        produce(universe_catalog(), stocks, {'processor': 1, 'manufacturing': 1}, 300, 1, self.LIMITS)
        self.assertEqual(stocks, {'raw_ore': 970.0, 'volatiles': 990.0, 'refined_alloy': 50.0, 'components': 45.0})

    def test_it_makes_what_a_running_plant_uses_and_no_more(self):
        recipes = {'smelter': ({'ore': 10}, {'alloy': 10}), 'works': ({'alloy': 3}, {'parts': 1})}
        self.same(self.after(recipes, {'ore': 90, 'alloy': 100, 'parts': 0}, minutes=5), {'ore': 75, 'alloy': 100, 'parts': 5})
        # A use above what it can make empties the store.
        self.same(self.after(recipes, {'ore': 90, 'alloy': 100, 'parts': 0}, {'smelter': 1, 'works': 5}, minutes=5), {'ore': 40, 'alloy': 75, 'parts': 25})

    def test_a_chain_stands_still_from_its_end(self):
        recipes = {'a': ({'ore': 10}, {'alloy': 10}), 'b': ({'alloy': 5}, {'plates': 5}), 'c': ({'plates': 2}, {'hulls': 2})}
        self.same(self.after(recipes, {'ore': 90, 'alloy': 100, 'plates': 100, 'hulls': 100}), {'ore': 90, 'alloy': 100, 'plates': 100, 'hulls': 100})
        self.same(self.after(recipes, {'ore': 90, 'alloy': 100, 'plates': 100, 'hulls': 98}, minutes=9), {'ore': 88, 'alloy': 100, 'plates': 100, 'hulls': 100})

    def test_a_loop_that_nobody_uses_stands_still(self):
        recipes = {'turn': ({'x': 10, 'ore': 1}, {'y': 10}), 'back': ({'y': 10}, {'x': 10})}
        self.same(self.after(recipes, {'ore': 90, 'x': 100, 'y': 100}), {'ore': 90, 'x': 100, 'y': 100})
        # Nor does a loop start from nothing.
        self.same(self.after({'turn': ({'x': 10}, {'y': 20}), 'back': ({'y': 10}, {'x': 10})}, {'x': 0, 'y': 0}), {'x': 0, 'y': 0})

    def test_a_loop_makes_what_is_used_outside_of_it(self):
        # One batch of `turn` gives 10 of y, and the 5 of x that it took ask `back` for 2.5 of them: 6 leave, so 0.8 batches.
        recipes = {'turn': ({'x': 5, 'ore': 1}, {'y': 10}), 'back': ({'y': 5}, {'x': 10}), 'user': ({'y': 6}, {'z': 1})}
        self.same(self.after(recipes, {'ore': 90, 'x': 100, 'y': 100, 'z': 0}), {'ore': 89.2, 'x': 100, 'y': 100, 'z': 1})

    def test_plants_that_wait_for_each_other_agree(self):
        # `a` comes first for the ore, but makes only what `c` uses, and `c` needs as much from `b`: half of the ore for each.
        recipes = {'a': ({'ore': 1}, {'x': 1}), 'b': ({'ore': 1}, {'y': 1}), 'c': ({'x': 1, 'y': 1}, {'z': 1}), 'mine': ({}, {'ore': 1})}
        self.same(self.after(recipes, {'ore': 0, 'x': 100, 'y': 0, 'z': 0}, {'a': 9, 'b': 9, 'c': 9, 'mine': 4}), {'ore': 0, 'x': 100, 'y': 0, 'z': 2})

        # `q` takes the last `a` from the plant that makes the `b` it needs: the more it works, the less it can.
        recipes = {'p': ({'b': 1, 'a': 1}, {'x': 1}), 'q': ({'a': 10, 'b': 1}, {'y': 10}), 'r': ({'a': 2}, {'b': 5}), 'mine': ({}, {'a': 1})}
        ends = self.after(recipes, {'a': 0, 'b': 0, 'x': 0, 'y': 0}, {'p': 2.1, 'q': 1.4, 'r': .7, 'mine': 3.5})
        self.same(ends, {'a': 0, 'b': 0, 'x': 2.1, 'y': 7 / 13})

    def test_a_loop_that_gives_back_only_what_it_takes_works_at_its_most_for_a_small_use(self):
        recipes = {'turn': ({'x': 10, 'ore': 1}, {'y': 10}), 'back': ({'y': 10}, {'x': 10}), 'user': ({'y': .001}, {'z': 1})}
        self.same(self.after(recipes, {'ore': 90, 'x': 100, 'y': 100, 'z': 0}), {'ore': 89, 'x': 100, 'y': 99.999, 'z': 1})

    def test_plants_that_never_agree_make_nothing_from_nothing(self):
        plants = [('mine', 2, {}, {'d': 1}), ('p', 1, {'d': 10}, {'a': 3}), ('q', 4, {'a': 5, 'b': 2}, {'c': 2}), ('r', 4, {'d': 1, 'a': 1}, {'b': 10})]
        paces = _paces(plants, {'b', 'd'}, {'a'})
        for empty in 'bd':
            self.assertGreaterEqual(sum(paces[key] * (products.get(empty, 0) - inputs.get(empty, 0)) for key, _, inputs, products in plants), -1e-9)

    def test_a_store_stays_exactly_full_for_a_month(self):
        recipes = {'smelter': ({'ore': 2}, {'alloy': 6}), 'works': ({'alloy': 4}, {'parts': 1})}
        stocks = {'ore': 1e9, 'alloy': 100.0, 'parts': 0}
        produce(Recipes(recipes), stocks, {'smelter': 9, 'works': 1}, 30 * 86400, .9, {'alloy': 100.0})
        self.assertEqual(stocks['alloy'], 100.0)

    def test_of_two_makers_of_a_full_product_the_first_works_and_the_next_helps(self):
        recipes = {'a': ({'ore': 1}, {'x': 1}), 'b': ({'gas': 1}, {'x': 1}), 'user': ({'x': 1}, {'z': 1})}
        stocks = {'ore': 90, 'gas': 90, 'x': 100, 'z': 0}
        self.same(self.after(recipes, stocks, {'a': 5, 'b': 5, 'user': 3}), {'ore': 87, 'gas': 90, 'x': 100, 'z': 3})
        self.same(self.after(recipes, stocks, {'a': 5, 'b': 5, 'user': 7}), {'ore': 85, 'gas': 88, 'x': 100, 'z': 7})
        # The second one makes x anyway, beside the w that is used: the first one makes only the rest.
        recipes = {'a': ({'ore': 1}, {'x': 1}), 'b': ({'gas': 1}, {'x': 1, 'w': 1}), 'user': ({'x': 3, 'w': 1}, {'z': 1})}
        self.same(self.after(recipes, {**stocks, 'w': 100}, {'a': 5, 'b': 5, 'user': 1}), {'ore': 88, 'gas': 89, 'x': 100, 'w': 100, 'z': 1})

    def test_a_plant_works_on_an_empty_stock_whatever_the_names_and_the_steps(self):
        for first, second in (('a', 'b'), ('b', 'a')):
            recipes = {first: ({'ore': 10}, {'alloy': 10}), second: ({'alloy': 20}, {'parts': 20})}
            for steps in (1, 50):
                with self.subTest(first=first, steps=steps):
                    self.same(self.after(recipes, {'ore': 90, 'alloy': 0, 'parts': 0}, minutes=5, steps=steps), {'ore': 40, 'alloy': 0, 'parts': 50})

    def test_random_planets_end_the_same_in_one_step_and_in_many(self):
        catalog, dice = universe_catalog(), random.Random(38)
        for number in range(200):
            levels = {key: dice.randint(0, 5) for key in ('ore_extractor', 'volatile_well', 'processor', 'fuel_refinery', 'manufacturing')}
            start = {key: dice.choice((0.0, 5000.0, dice.uniform(0, 5000), 7000.0)) for key in (*self.LIMITS, 'ion_fuel', 'fusion_fuel')}
            one, many, limits = dict(start), dict(start), dict.fromkeys(start, 5000.0)
            produce(catalog, one, levels, 900, .7, limits)
            for _ in range(90):
                produce(catalog, many, levels, 10, .7, limits)
            with self.subTest(number=number, levels=levels, start=start):
                self.same(one, many)


if __name__ == '__main__':
    unittest.main()

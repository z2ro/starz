import random
import unittest
from graphlib import CycleError, TopologicalSorter
from itertools import product
from types import SimpleNamespace
from unittest.mock import patch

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


class CatalogueTests(unittest.TestCase):
    """The ground under `_paces`: it goes through the recipes in rounds, which is enough only while no plants wait for each other."""
    ADVICE = 'starz/economy.py `_paces`, and its copy `pacesOf` in frontend/src/views/serverRules.ts, work only for chains. Change the recipe, or write there what a loop does before you add it.'

    def setUp(self):
        self.districts = [(district.id, district.processing, district.production) for district in universe_catalog().items['districts'].values() if district.processing or district.production]

    def test_the_recipes_have_no_loop(self):
        comes_from = {}
        for _, inputs, products in self.districts:
            for resource in products:
                comes_from.setdefault(resource, set()).update(inputs)
        try:
            TopologicalSorter(comes_from).prepare()
        except CycleError as error:
            self.fail(f'The recipes of the catalogue have a loop: {" <- ".join(error.args[1])}. {self.ADVICE}')

    def test_the_plants_agree_whatever_is_empty_or_full(self):
        # Also without a loop two plants can wait for each other, when they want the same empty stock. Then all of them stand still.
        resources = sorted({resource for _, inputs, products in self.districts for resource in (*inputs, *products)})
        plants = sorted((key, 30 if inputs else 1, inputs, products) for key, inputs, products in self.districts)
        extracted = {resource for _, inputs, products in self.districts if not inputs for resource in products}
        for kinds in product(('empty', 'full', 'some'), repeat=len(resources)):
            empty, full = ({resource for resource, kind in zip(resources, kinds) if kind == wanted} for wanted in ('empty', 'full'))
            paces = _paces(plants, empty, full)
            # With room for a product, and each empty input out of the ground, somebody works.
            if any(inputs and not full.issuperset(products) and empty.intersection(inputs) <= extracted for _, _, inputs, products in plants):
                self.assertTrue(any(paces[key] > 0 for key, _, inputs, _ in plants if inputs), f'All stand still with {empty=} {full=}. {self.ADVICE}')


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

    def test_recipes_in_a_loop_neither_go_on_for_ever_nor_make_something_from_nothing(self):
        # `turn` and `back` ask each other for a bit more in every round: they do not agree, and only the mine works.
        recipes = {'turn': ({'x': 5}, {'y': 10}), 'back': ({'y': 5}, {'x': 10}), 'user': ({'y': 6}, {'z': 1}), 'mine': ({}, {'ore': 5})}
        self.assertEqual(_paces([(key, 9, *recipes[key]) for key in sorted(recipes)], set(), {'x', 'y'}), {'back': 0, 'mine': 9, 'turn': 0, 'user': 0})
        # Here each event comes sooner than the one before it: the call ends all the same.
        recipes = {'turn': ({'x': 1}, {'y': 1}), 'back': ({'ore': 5, 'y': 9}, {'x': 1}), 'mine': ({}, {'ore': 1}), 'well': ({}, {'y': 4})}
        with patch('starz.economy._paces', wraps=_paces) as events:
            ends = self.after(recipes, {'ore': 0, 'x': 100, 'y': 0}, {'turn': 7, 'back': 9, 'mine': 9, 'well': 1}, minutes=600)
        self.assertLessEqual(events.call_count, 1000)
        # At most what there was, and what the mine and the well make in this time.
        self.assertLessEqual(ends['x'] + ends['y'], 100 + 4 * 600)
        self.assertTrue(all(0 <= ends[key] <= 100 for key in ends))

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

    def test_a_maker_with_room_for_another_product_comes_before_the_first_by_name(self):
        # `z` runs for its `y` and makes all the `x` that is used on the way: nothing is left for `a`, which would burn ore for nothing.
        recipes = {'a': ({'ore': 1}, {'x': 1}), 'user': ({'x': 1}, {'w': 1}), 'z': ({'gas': 1}, {'x': 1, 'y': 1})}
        self.same(self.after(recipes, {'ore': 90, 'gas': 90, 'x': 100, 'y': 0, 'w': 0}, {'a': 5, 'user': 3, 'z': 3}), {'ore': 90, 'gas': 87, 'x': 100, 'y': 3, 'w': 3})

    def test_of_two_that_want_the_same_empty_stock_the_first_goes_first(self):
        recipes = {'a': ({'ore': 1}, {'x': 1}), 'b': ({'ore': 1}, {'y': 1}), 'mine': ({}, {'ore': 1})}
        self.same(self.after(recipes, {'ore': 0, 'x': 0, 'y': 0}, {'a': 3, 'b': 3, 'mine': 4}), {'ore': 0, 'x': 3, 'y': 1})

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

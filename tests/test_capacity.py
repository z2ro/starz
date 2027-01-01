import copy
import json
import unittest
import tempfile
import warnings
from pathlib import Path

from pydantic import ValidationError

from starz.data import DataValidationError, District
from starz.simulation import Engine
from tests.json_fixture import load_or_create, save
from tests.universe_state import new_engine, universe_catalog

# energy_engineering level 1: 2100 units of work. One general lab gives each domain a third of a unit per second.
WORK = 2100
RATE = 1 / 3


class CapacityTests(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()
        self.e = new_engine(self.catalog)

    def job(self, e):
        return e.state.universe['research_domains']['fundamental']

    def test_the_part_of_the_workers_that_a_research_saves_is_sent_without_a_warning(self):
        levels = {t.id: 1 for t in self.catalog.items['technologies'].values() if 'workforce' in t.effects}
        self.assertTrue(levels)
        self.e.state.universe['levels'] = levels
        districts = self.e.economic_catalog().items['districts'].values()
        self.assertTrue(any(district.workforce % 1 for district in districts))
        with warnings.catch_warnings():
            warnings.simplefilter('error')
            for district in districts:
                self.assertEqual(json.loads(district.model_dump_json())['workforce'], district.workforce)
        whole = next(district for district in self.catalog.items['districts'].values() if district.workforce)
        self.assertIsInstance(District(**whole.model_dump()).workforce, int)
        with self.assertRaises(ValidationError):
            District(**{**whole.model_dump(), 'workforce': -1})

    def test_industry_is_not_slots(self):
        self.assertEqual(self.e.capacities()['industrial_capacity'], 2)
        for key in ['solar_field', 'civil_district', 'research_lab', 'ore_extractor', 'orbital_shipyard']:
            with self.subTest(key=key):
                self.e.state.districts = {key: 2}
                self.assertEqual(self.e.capacities()['industrial_capacity'], 0)
        self.e.state.districts = {'processor': 3}
        self.assertEqual(self.e.capacities()['industrial_capacity'], 6)
        # No civil district: the people of the planet are still one team.
        self.assertEqual(self.e.capacities()['construction_slots'], 1)

    def test_each_level_of_a_generator_adds_fifteen_percent_to_all_of_them(self):
        one = self.catalog.get('districts', 'solar_field').energy_generation
        for level, factor in ((1, 1), (2, 1.15), (4, 1.15 ** 3)):
            with self.subTest(level=level):
                self.e.state.districts = {'solar_field': level}
                self.assertAlmostEqual(self.e.capacities()['energy_generation'], one * level * factor)

    def test_construction_slot_released_and_duration_fixed(self):
        e = self.e
        e.state.districts = {'civil_district': 1, 'solar_field': 1, 'processor': 2}
        job = e.build('solar_field', now=0)
        before = dict(e.state.stocks)
        with self.assertRaisesRegex(DataValidationError, 'slots de construção'):
            e.build('solar_field', now=0)
        self.assertEqual(e.state.stocks, before)
        e.state.population_total = 0
        e.advance(job['complete_at'])
        self.assertEqual(e.capacities()['construction_slots_available'], 1)
        e.state.population_total = 100
        e.build('solar_field', now=job['complete_at'])

    def test_power_shortage_does_not_block_building_a_generator(self):
        e = self.e
        e.state.districts.update(solar_field=1, research_lab=8)
        self.assertLess(e.capacities()['energy_generation'], e.capacities()['energy_consumption'])
        e.build('solar_field', now=0)
        self.assertEqual(e.state.construction[0]['id'], 'solar_field')

    def test_shipyard_slots_and_readiness(self):
        e = self.e
        self.assertEqual(e.state.districts['orbital_shipyard'], 1)
        ship = e.build_ship(now=0)
        before = dict(e.state.stocks)
        with self.assertRaisesRegex(DataValidationError, 'slots de estaleiro'):
            e.build_ship(now=0)
        self.assertEqual(e.state.stocks, before)
        e.advance(ship['ready_at'])
        self.assertEqual(e.capacities()['shipyard_slots_available'], 1)
        e.build_ship(now=ship['ready_at'])
        e.state.districts['orbital_shipyard'] = 2
        self.assertEqual(e.capacities()['shipyard_slots'], 2)
        e.build_ship(now=ship['ready_at'])
        self.assertEqual(e.capacities()['shipyard_slots_available'], 0)

    def test_capacity_validation(self):
        raw = self.catalog.get('districts', 'processor').model_dump()
        for field, value in [('industrial_capacity', -1), ('industrial_capacity', float('inf')), ('shipyard_slots', -1), ('construction_slots', 1.5), ('construction_slots', True), ('shipyard_slots', '1'), ('capacity', 1)]:
            with self.subTest(field=field, value=value), self.assertRaises(ValidationError):
                District.model_validate({**raw, field: value})

    def test_research_full_half_and_zero_coverage(self):
        for generation, coverage in [(3, 1), (1.5, .5)]:
            with self.subTest(generation=generation):
                e = new_engine(self.catalog)
                e.state.districts = {'solar_field': 1, 'research_lab': 1}
                self.catalog.get('districts', 'solar_field').energy_generation = generation
                e.research('energy_engineering', now=0)
                e.advance(10)
                self.assertAlmostEqual(self.job(e)['remaining_work'], WORK - 10 * RATE * coverage)
                self.assertAlmostEqual(self.job(e)['complete_at'], WORK / RATE / coverage)
        self.catalog.get('districts', 'solar_field').energy_generation = 0
        e = new_engine(self.catalog)
        e.state.districts = {'solar_field': 1, 'research_lab': 1}
        before = dict(e.state.stocks)
        with self.assertRaisesRegex(DataValidationError, 'nenhuma capacidade de pesquisa'):
            e.research('energy_engineering', now=0)
        self.assertEqual(e.state.stocks, before)

    def test_coverage_changes_at_construction_boundary_and_polling(self):
        e = self.e
        e.state.districts = {'solar_field': 1, 'research_lab': 1}
        self.catalog.get('districts', 'solar_field').energy_generation = 1.5
        e.state.construction = [{'id': 'solar_field', 'complete_at': 20}]
        e.research('energy_engineering', now=0)
        split = Engine(self.catalog, copy.deepcopy(e.state))
        # Half coverage for 20 s, then full coverage: the last second does a third of a unit.
        done = 20 + (WORK - 20 * RATE / 2) / RATE
        self.assertAlmostEqual(done, 6310)
        e.advance(6309)
        self.assertAlmostEqual(self.job(e)['remaining_work'], RATE)
        self.assertAlmostEqual(self.job(e)['complete_at'], done)
        e.advance(6400)
        for stamp in [10, 20, 30, 6309, 6310, 6400]:
            split.advance(stamp)
        self.assertAlmostEqual(e.state.research['completed_at'].pop('energy_engineering'), done)
        self.assertAlmostEqual(split.state.research['completed_at'].pop('energy_engineering'), done)
        self.assertEqual(e.state.research, split.state.research)
        self.assertEqual(e.state.notices, split.state.notices)
        for key in e.state.stocks:
            self.assertAlmostEqual(e.state.stocks[key], split.state.stocks[key])
        self.assertEqual(e.state.universe['levels']['energy_engineering'], 1)

    def test_workforce_change_pauses_and_resumes_research(self):
        e = self.e
        e.research('energy_engineering', now=0)
        e.advance(10)
        e.state.population_total = 0
        e.advance(30)
        self.assertAlmostEqual(self.job(e)['remaining_work'], WORK - 10 * RATE)
        self.assertIsNone(self.job(e)['complete_at'])
        e.state.population_total = int(e.capacities()['workforce_demand'] / 2)
        e.advance(40)
        self.assertAlmostEqual(self.job(e)['remaining_work'], WORK - 10 * RATE - 10 * RATE / 2)
        e.state.population_total = 100
        e.advance(40 + (WORK - 15 * RATE) / RATE + 1)
        self.assertIn('energy_engineering', e.state.research['completed'])

    def test_saved_research_remaining_work(self):
        e = self.e
        e.state.last_updated = 10
        self.job(e).update(active='energy_engineering', complete_at=115, remaining_work=35)
        e.advance(20)
        self.assertAlmostEqual(self.job(e)['remaining_work'], 35 - 10 * RATE)

    def test_paused_research_persists_and_resumes(self):
        e = self.e
        e.research('energy_engineering', now=0)
        e.advance(10)
        e.state.population_total = 0
        e.advance(20)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'state.json'
            save(e, path)
            restored = load_or_create(self.catalog, path)
            self.assertEqual(restored.state.to_dict(), e.state.to_dict())
            restored.advance(100)
            self.assertAlmostEqual(self.job(restored)['remaining_work'], WORK - 10 * RATE)
            restored.state.population_total = 100
            restored.advance(100 + (WORK - 10 * RATE) / RATE + 1)
            self.assertIn('energy_engineering', restored.state.research['completed'])

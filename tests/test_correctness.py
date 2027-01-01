import unittest
import copy
import tempfile
from pathlib import Path
from unittest.mock import patch

import yaml

from starz.data import Catalog, DataValidationError
from starz.simulation import Engine, GameState
from starz.travel import preview_travel
from tests.json_fixture import load_or_create, save
from tests.universe_state import dispatch, new_engine, settle, universe_catalog
from starz.effects import require_available, unlocked_content
from starz.universe import generate_system


class EconomyTests(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()
        self.engine = new_engine(self.catalog, now=1000)
        self.engine.state.districts = {'solar_field': 1, 'ore_extractor': 1}
        self.engine.state.stocks = dict.fromkeys(self.engine.state.stocks, 0.0)

    def test_energy_coverage(self):
        for generation, consumption, expected in [(8, 2, 12), (2, 2, 12), (1, 2, 6), (0, 0, 12)]:
            with self.subTest(generation=generation, consumption=consumption):
                self.catalog.get('districts', 'solar_field').energy_generation = generation
                self.catalog.get('districts', 'ore_extractor').energy_consumption = consumption
                self.engine.state.stocks['raw_ore'] = 0
                self.engine._produce(60)
                self.assertAlmostEqual(self.engine.state.stocks['raw_ore'], expected)

    def test_workforce_coverage(self):
        self.engine.state.districts = {'ore_extractor': 1}
        self.catalog.get('districts', 'ore_extractor').energy_consumption = 0
        for crew, demand, coverage, available in [(0, 80, 1, 20), (0, 120, 100/120, 0), (20, 80, 1, 0), (30, 90, 70/90, 0)]:
            with self.subTest(crew=crew, demand=demand):
                self.catalog.get('districts', 'ore_extractor').workforce = demand
                self.engine.state.ships = [{'crew': crew}]
                c = self.engine.capacities()
                self.assertAlmostEqual(c['workforce_coverage'], coverage)
                self.assertEqual(c['available_population'], available)
                self.engine.state.stocks['raw_ore'] = 0
                self.engine._produce(60)
                self.assertAlmostEqual(self.engine.state.stocks['raw_ore'], 12 * coverage)

    def test_processor_consumes_once_and_produces_all_outputs(self):
        self.engine.state.districts = {'processor': 2}
        self.catalog.get('districts', 'processor').energy_consumption = 0
        self.engine.state.stocks.update(raw_ore=20, volatiles=10)
        self.engine._produce(60)
        # Two levels run 2 batches, each 8% larger than at level 1: 6 ore + 2 volatiles -> 6 alloy + 3 components.
        batches = 2 * 1.08
        self.assertAlmostEqual(self.engine.state.stocks['raw_ore'], 20 - 6 * batches)
        self.assertAlmostEqual(self.engine.state.stocks['volatiles'], 10 - 2 * batches)
        self.assertAlmostEqual(self.engine.state.stocks['refined_alloy'], 6 * batches)
        self.assertAlmostEqual(self.engine.state.stocks['components'], 3 * batches)

    def test_factor_does_not_leak(self):
        self.engine.state.districts = {'processor': 1, 'ore_extractor': 1}
        for key in self.engine.state.districts:
            self.catalog.get('districts', key).energy_consumption = 0
        self.engine._produce(60)
        self.assertEqual(self.engine.state.stocks['raw_ore'], 12)
        self.assertEqual(self.engine.state.stocks['refined_alloy'], 0)

    def test_building_completes_mid_offline(self):
        self.engine.state.districts = {'solar_field': 1}
        self.engine.state.construction = [{'id': 'ore_extractor', 'complete_at': 1060}]
        self.engine.advance(1600)
        self.assertEqual(self.engine.state.stocks['raw_ore'], 108)

    def test_input_shortage_scales_entire_batch(self):
        self.engine.state.districts = {'processor': 3}
        self.catalog.get('districts', 'processor').energy_consumption = 0
        self.engine.state.stocks.update(raw_ore=6, volatiles=8)
        self.engine._produce(120)
        # The ore covers exactly one batch, whatever the level.
        self.assertEqual(self.engine.state.stocks['raw_ore'], 0)
        self.assertAlmostEqual(self.engine.state.stocks['volatiles'], 6)
        self.assertAlmostEqual(self.engine.state.stocks['refined_alloy'], 6)
        self.assertAlmostEqual(self.engine.state.stocks['components'], 3)

    def test_resource_depletion_does_not_depend_on_poll_frequency(self):
        e = self.engine
        e.state.districts = {'processor': 1, 'ore_extractor': 1}
        for key in e.state.districts:
            self.catalog.get('districts', key).energy_consumption = 0
        self.catalog.get('districts', 'ore_extractor').production = {'raw_ore': .5}
        e.state.stocks.update(raw_ore=1, volatiles=.75)
        split = Engine(self.catalog, copy.deepcopy(e.state))
        e.advance(1600)
        for now in range(1010, 1601, 10):
            split.advance(now)
        for resource, amount in e.state.stocks.items():
            self.assertAlmostEqual(amount, split.state.stocks[resource])


class OfflineAndFleetTests(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()
        self.engine = new_engine(self.catalog)

    def test_research_boundary_executes_unlocks(self):
        e = self.engine
        e.state.research['completed'] = []
        e.state.universe['levels'] = {}
        e.research('orbital_engineering', now=0)
        observations = []
        produce = e._produce
        def observe(seconds):
            observations.append((e.state.last_updated, seconds, unlocked_content(self.catalog, e.state.research['completed'])))
            produce(seconds)
        with patch.object(e, '_produce', side_effect=observe):
            e.advance(15000)
        # 4900 units of work at a third of a unit per second.
        self.assertEqual([item[2] for item in observations], [set(), {'orbital_shipyard', 'wayfarer_hull', 'vanguard_hull'}])
        for observed, expected in zip([value for item in observations for value in item[:2]], [0, 14700, 14700, 300]):
            self.assertAlmostEqual(observed, expected)
        require_available(self.catalog, e.state, self.catalog.get('districts', 'orbital_shipyard'))

    def test_simultaneous_boundaries_and_partition_are_deterministic(self):
        e = self.engine
        e.state.construction = [{'id': 'solar_field', 'complete_at': 60}, {'id': 'ore_extractor', 'complete_at': 60}]
        # 20 units at a third of a unit per second also end at 60.
        e.state.universe['research_domains']['fundamental'].update(active='energy_engineering', complete_at=60, remaining_work=20)
        e.state.fleets = [{'id': 'fleet', 'name': 'F', 'status': 'TRANSIT', 'arrival_at': 60, 'x': 0, 'y': 0, 'destination_x': 1, 'destination_y': 0, 'ship_ids': []}]
        split = Engine(self.catalog, copy.deepcopy(e.state))
        split.state.construction.reverse()
        e.advance(600)
        split.advance(60)
        self.assertEqual(split.state.fleets[0]['status'], 'ARRIVED')
        self.assertIn('energy_engineering', split.state.research['completed'])
        self.assertEqual((split.state.districts['solar_field'], split.state.districts['ore_extractor']), (6, 2))
        split.advance(600)
        self.assertEqual(e.state.to_dict(), split.state.to_dict())
        before = copy.deepcopy(e.state.to_dict())
        e.advance(600)
        self.assertEqual(e.state.to_dict(), before)
        with self.assertRaises(DataValidationError):
            e.advance(599)
        with self.assertRaises(DataValidationError):
            e.advance(float('nan'))
        self.assertEqual(e.state.to_dict(), before)

    def test_overdue_at_cursor_is_applied_once(self):
        e = self.engine
        e.state.construction = [{'id': 'ore_extractor', 'complete_at': 0}]
        e.advance(0)
        self.assertEqual(e.state.districts['ore_extractor'], 2)
        e.advance(0)
        self.assertEqual(e.state.districts['ore_extractor'], 2)

    def ready_ship(self):
        e = self.engine
        ship = e.build_ship(now=e.state.last_updated)
        e.advance(ship['ready_at'])
        return ship

    def test_home_is_surveyed_and_unknown_system_is_not_known(self):
        e = self.engine
        self.assertEqual(e.knowledge_level(e.state.system_x, e.state.system_y), 'SURVEYED')
        self.assertEqual(e.knowledge_level(e.state.system_x + 1, e.state.system_y), 'UNKNOWN')
        self.assertEqual(len(e.state.system_knowledge), 1)

    def test_survey_arrival_is_idempotent_and_move_does_not_discover(self):
        e = self.engine
        ships = [self.ready_ship() for _ in range(3)]
        x, y = e.state.system_x, e.state.system_y
        move = dispatch(e, x + 1, y, [ships[0]['id']])
        e.advance(move['arrival_at'])
        self.assertEqual(e.knowledge_level(x + 1, y), 'UNKNOWN')
        discovery = f'Sistema {x + 2}:{y} mapeado.'
        for ship in ships[1:]:
            survey = dispatch(e, x + 2, y, [ship['id']], 'SURVEY')
            e.advance(survey['arrival_at'])
            self.assertEqual(e.knowledge_level(x + 2, y), 'SURVEYED')
            self.assertEqual(e.state.notices.count(discovery), 1)
        self.assertEqual(len(e.state.system_knowledge), 2)

    def test_offline_survey_is_independent_of_polling(self):
        e = self.engine
        ship = self.ready_ship()
        e.state.districts = {}  # Stocks stand still, so the two partitions compare exactly.
        x, y = e.state.system_x, e.state.system_y
        mission = dispatch(e, x + 1, y, [ship['id']], 'SURVEY')
        split = Engine(self.catalog, copy.deepcopy(e.state))
        e.advance(mission['arrival_at'] + 300)
        split.advance(mission['arrival_at'] - 1)
        split.advance(mission['arrival_at'])
        split.advance(mission['arrival_at'] + 300)
        self.assertEqual(e.state.to_dict(), split.state.to_dict())
        self.assertEqual(e.knowledge_level(x + 1, y), 'SURVEYED')

    def test_fleet_can_receive_second_order_from_B_on_its_own_reserve(self):
        self.engine = e = new_engine(self.catalog, position=(0, 0))
        ship = self.ready_ship()
        e.state.districts = {}
        start, fuel_before = e.state.last_updated, e.state.stocks['ion_fuel']
        # Mass 10 over 3 systems: 30 fuel and 180 s per system. The launch also loads the way back.
        preview = dispatch(e, 3, 0, [ship['id']], preview=True)
        self.assertEqual((preview['fuel_cost'], preview['launch_fuel'], preview['eta_seconds']), (30, 60, 540))
        first = dispatch(e, 3, 0, [ship['id']])
        self.assertEqual((first['fuel_cost'], first['fuel_reserve'], first['arrival_at']), (30, 30, start + 540))
        self.assertEqual(e.state.stocks['ion_fuel'], fuel_before - 60)
        with self.assertRaisesRegex(DataValidationError, 'trânsito'):
            dispatch(e, 4, 0, [ship['id']])
        e.advance(first['arrival_at'])
        self.assertEqual((e.state.fleets[0]['x'], e.state.fleets[0]['y']), (3, 0))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'state.json'
            save(e, path)
            e = load_or_create(self.catalog, path)
        preview = dispatch(e, 4, 0, [ship['id']], preview=True)
        self.assertEqual((preview['origin'], preview['fuel_cost'], preview['launch_fuel'], preview['eta_seconds']), ([3, 0], 10, 10, 180))
        second = dispatch(e, 4, 0, [ship['id']])
        self.assertEqual(second['ship_ids'], first['ship_ids'])
        self.assertEqual(second['fuel_reserve'], 20)
        self.assertEqual(len(e.state.fleets), 1)
        e.advance(second['arrival_at'])
        self.assertEqual((e.state.fleets[0]['x'], e.state.fleets[0]['y']), (4, 0))
        self.assertEqual(e.state.fleets[0]['status'], 'ARRIVED')
        self.assertEqual(e.state.stocks['ion_fuel'], fuel_before - 60)

    def test_preview_and_dispatch_reject_invalid_orders_without_debit(self):
        e = self.engine
        ship = self.ready_ship()
        building = e.build_ship(now=e.state.last_updated)
        before = copy.deepcopy(e.state.to_dict())
        attempts = [
            dict(ship_ids=['missing']), dict(ship_ids=[]), dict(ship_ids=[ship['id'], ship['id']]),
            dict(ship_ids=[building['id']]), dict(ship_ids=[ship['id']], mission='SCAN'),
        ]
        for order in attempts:
            for preview in (True, False):
                with self.subTest(order=order, preview=preview):
                    with self.assertRaises(DataValidationError):
                        dispatch(e, 20, 0, **order, preview=preview)
                    self.assertEqual(e.state.to_dict(), before)
        origin = (e.state.system_x, e.state.system_y)
        for destination, propulsion, mode in [(origin, 'chemical_drive', 'NORMAL'), ((20, 0), 'nuclear_drive', 'NORMAL'), ((20, 0), 'chemical_drive', 'INVALID')]:
            with self.subTest(destination=destination, propulsion=propulsion, mode=mode), self.assertRaises(DataValidationError):
                preview_travel(self.catalog, origin, destination, ship, propulsion, mode)

    def test_legacy_state_loads_without_schema_reset(self):
        state = self.engine.state.to_dict()
        self.assertEqual(GameState.from_dict(state).to_dict(), state)


class DataDrivenTests(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()

    def load_modified(self, kind, item_id, changes):
        with tempfile.TemporaryDirectory() as directory:
            for group, items in self.catalog.items.items():
                path = Path(directory) / group / 'items.yaml'
                path.parent.mkdir()
                entries = [item.model_dump() for item in items.values()]
                for entry in entries:
                    if group == kind and entry['id'] == item_id:
                        entry.update(changes)
                path.write_text(yaml.safe_dump(entries))
            return Catalog.load(directory)

    def test_archetypes_and_modes_load_and_drive_generation(self):
        self.assertEqual(len(self.catalog.items['stars']), 4)
        self.assertEqual(len(self.catalog.items['planets']), 1)
        self.assertEqual(len(self.catalog.items['travel_modes']), 3)
        changed = self.load_modified('planets', 'rocky_world', {'water_range': [42, 42]})
        self.assertEqual(generate_system('seed', 0, 0, changed).planet.water, 42)

    def test_invalid_data_fails(self):
        cases = [
            ('stars', 'g_class', {'mass_range': [2, 1]}),
            ('stars', 'g_class', {'weight': 0}),
            ('stars', 'g_class', {'activity_range': [-1, 1]}),
            ('planets', 'rocky_world', {'water_range': [0, 101]}),
            ('planets', 'rocky_world', {'radius_range': [0, 1]}),
            ('planets', 'rocky_world', {'star_archetypes': ['unknown']}),
            ('planets', 'rocky_world', {'atmosphere_profiles': []}),
            ('planets', 'rocky_world', {'mineral_profile': {'raw_ore': [2, 1]}}),
            ('planets', 'rocky_world', {'mineral_profile': {'missing': [1, 2]}}),
            ('travel_modes', 'NORMAL', {'fuel_modifier': 0}),
            ('travel_modes', 'NORMAL', {'travel_time_modifier': float('nan')}),
            ('travel_modes', 'NORMAL', {'signature_modifier': -1}),
            ('propulsion', 'chemical_drive', {'compatible_fuels': ['missing']}),
            ('ships', 'scout_hull', {'compatible_propulsion': ['missing']}),
            ('ships', 'scout_hull', {'classification': 'Invalid value'}),
            ('ships', 'scout_hull', {'role': ''}),
            ('technologies', 'orbital_engineering', {'requires': ['nuclear_propulsion']}),
            ('technologies', 'orbital_engineering', {'unlocks': ['orbital_engineering']}),
            ('technologies', 'orbital_engineering', {'unlocks': ['missing']}),
            ('districts', 'processor', {'production': {'missing': 1}}),
            ('districts', 'processor', {'processing': {'raw_ore': -1}}),
            ('districts', 'processor', {'cost': {'raw_ore': -1}}),
            ('districts', 'processor', {'requires': ['raw_ore']}),
            ('technologies', 'orbital_engineering', {'effects': ['modify_production']}),
        ]
        for kind, item, changes in cases:
            with self.subTest(kind=kind, changes=changes):
                with self.assertRaises(DataValidationError):
                    self.load_modified(kind, item, changes)

    def test_determinism_is_independent_of_catalog_order(self):
        reversed_catalog = copy.deepcopy(self.catalog)
        for kind, items in reversed_catalog.items.items():
            reversed_catalog.items[kind] = dict(reversed(list(items.items())))
        for seed in ['seed', 'another']:
            for xy in [(0, 0), (4, -2)]:
                self.assertEqual(generate_system(seed, *xy, self.catalog), generate_system(seed, *xy, reversed_catalog))

    def test_new_mode_parameters_execute_without_engine_changes(self):
        changed = self.load_modified('travel_modes', 'NORMAL', {'id': 'CUSTOM', 'travel_time_modifier': 2, 'fuel_modifier': 3, 'thermal_modifier': 4, 'signature_modifier': 5})
        ship = new_engine(changed).build_ship(now=0)
        preview = preview_travel(changed, (0, 0), (1, 0), ship, 'chemical_drive', 'CUSTOM')
        self.assertEqual((preview['eta_seconds'], preview['fuel_cost'], preview['heat'], preview['signature']), (360, 30, 4, 5))

    def test_unlock_targets_without_handlers_are_rejected(self):
        with self.assertRaises(DataValidationError):
            self.load_modified('technologies', 'orbital_engineering', {'unlocks': ['raw_ore']})

    def test_new_yaml_content_executes_existing_unlock_and_production(self):
        # Rename common content in YAML: no engine branch or schema change.
        changed = self.load_modified('districts', 'volatile_well', {'id': 'new_well'})
        with tempfile.TemporaryDirectory() as directory:
            for kind, items in changed.items.items():
                path = Path(directory) / kind / 'items.yaml'
                path.parent.mkdir()
                entries = [item.model_dump() for item in items.values()]
                if kind == 'technologies':
                    next(t for t in entries if t['id'] == 'orbital_engineering')['unlocks'].append('new_well')
                path.write_text(yaml.safe_dump(entries))
            changed = Catalog.load(directory)
        e = settle(Engine.new(changed, 'STARZ-ALPHA', 0, 0, 0))
        e.state.districts = {'civil_district': 2, 'solar_field': 5, 'research_lab': 1}
        e.state.research['completed'] = []
        e.state.universe['levels'] = {}
        with self.assertRaisesRegex(DataValidationError, 'bloqueado por pesquisa'):
            e.build('new_well', now=0)
        e.research('orbital_engineering', now=0)
        e.advance(14701)
        job = e.build('new_well', now=14701)
        self.assertEqual(job['complete_at'], 14701 + 875)
        e.advance(job['complete_at'])
        before = e.state.stocks['volatiles']
        e.advance(job['complete_at'] + 60)
        self.assertAlmostEqual(e.state.stocks['volatiles'] - before, 10)

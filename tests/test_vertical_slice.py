import tempfile
import unittest
from pathlib import Path

import yaml

from starz.data import Catalog, DataValidationError
from tests.json_fixture import load_or_create, save
from starz.travel import preview_travel
from starz.universe import colonization_viability, generate_system
from tests.universe_state import dispatch, new_engine, universe_catalog


class CatalogContractTests(unittest.TestCase):
    def test_horizon_has_explicit_classification_and_role(self):
        hull = universe_catalog().get('ships', 'scout_hull')
        self.assertEqual((hull.name, hull.classification, hull.role), ('Horizon', 'corvette', 'exploration'))

    def write_catalog(self, files: dict[str, list[dict]]) -> Path:
        root = Path(tempfile.mkdtemp())
        for relative, entries in files.items():
            path = root / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(yaml.safe_dump(entries))
        return root

    def test_new_common_content_loads_without_engine_branch(self):
        root = self.write_catalog({
            "resources/base.yaml": [{"id": "ore", "name": "Ore", "description": "x", "category": "natural", "stock": True}],
            "districts/new.yaml": [{"id": "new_district", "name": "New", "description": "x", "category": "Mining", "cost": {"ore": 1}, "duration": 1, "workforce": 1, "production": {"ore": 1}}],
        })
        catalog = Catalog.load(root)
        self.assertIn("new_district", catalog.items["districts"])

    def test_duplicate_id_fails(self):
        root = self.write_catalog({
            "resources/a.yaml": [{"id": "same", "name": "A", "description": "x", "category": "natural", "stock": True}],
            "resources/b.yaml": [{"id": "same", "name": "B", "description": "x", "category": "natural", "stock": True}],
        })
        with self.assertRaises(DataValidationError):
            Catalog.load(root)

    def test_unknown_reference_fails(self):
        root = self.write_catalog({
            "resources/base.yaml": [{"id": "ore", "name": "Ore", "description": "x", "category": "natural", "stock": True}],
            "districts/bad.yaml": [{"id": "bad", "name": "Bad", "description": "x", "category": "Mining", "cost": {"missing": 1}, "duration": 1, "workforce": 1}],
        })
        with self.assertRaises(DataValidationError):
            Catalog.load(root)

    def test_unknown_effect_fails(self):
        root = self.write_catalog({
            "resources/base.yaml": [{"id": "ore", "name": "Ore", "description": "x", "category": "natural", "stock": True}],
            "districts/bad.yaml": [{"id": "bad", "name": "Bad", "description": "x", "category": "Mining", "duration": 1, "workforce": 1, "effects": ["teleport_everything"]}],
        })
        with self.assertRaises(DataValidationError):
            Catalog.load(root)

    def test_incompatible_fuel_fails_in_engine(self):
        catalog = universe_catalog()
        engine = new_engine(catalog, now=1000)
        with self.assertRaises(DataValidationError):
            engine.build_ship(fuel_id="fusion_fuel", now=1000)


class SimulationTests(unittest.TestCase):
    def test_universe_and_viability_are_deterministic(self):
        catalog = universe_catalog()
        self.assertEqual(generate_system("seed", 4, -2, catalog), generate_system("seed", 4, -2, catalog))
        self.assertNotEqual(generate_system("seed", 4, -2, catalog), generate_system("seed", 4, -1, catalog))
        rules = next(iter(catalog.items['colonization'].values()))
        self.assertEqual(*[[colonization_viability(planet, rules) for planet in generate_system("seed", 4, -2, catalog).planets] for _ in range(2)])

    def test_economy_construction_research_ship_and_travel(self):
        catalog = universe_catalog()
        engine = new_engine(catalog, now=1000)
        engine.state.districts.update(processor=0, orbital_shipyard=0)
        engine.state.research["completed"] = []
        engine.state.universe["levels"] = {}
        before = engine.state.stocks["raw_ore"]
        engine.advance(1600)
        # Level 1 extractor, 12 per minute, for ten minutes.
        self.assertAlmostEqual(engine.state.stocks["raw_ore"], before + 120)
        build = engine.build("processor", now=1600)
        # The first one on the home planet came with the ship: a twentieth of 980 seconds.
        self.assertEqual(build["complete_at"], 1600 + 49)
        engine.advance(build["complete_at"])
        self.assertEqual(engine.state.districts["processor"], 1)
        with self.assertRaises(DataValidationError):
            engine.build("orbital_shipyard", now=2580)
        research = engine.research("orbital_engineering", now=2580)
        # 4900 units of work; one general lab gives each domain a third of a unit per second.
        self.assertAlmostEqual(research["complete_at"], 2580 + 14700)
        engine.advance(17281)
        self.assertIn("orbital_engineering", engine.state.research["completed"])
        yard = engine.build("orbital_shipyard", now=17281)
        engine.advance(yard["complete_at"])
        ship = engine.build_ship(now=yard["complete_at"])
        x, y = engine.state.system_x, engine.state.system_y
        with self.assertRaisesRegex(DataValidationError, "montagem"):
            dispatch(engine, x + 1, y, [ship["id"]])
        engine.advance(ship["ready_at"])
        previews = [preview_travel(catalog, (x, y), (x + 1, y), ship, "chemical_drive", mode)["fuel_cost"] for mode in ("ECONOMY", "NORMAL", "FORCED")]
        self.assertLess(previews[0], previews[1])
        self.assertLess(previews[1], previews[2])
        fleet = dispatch(engine, x + 1, y, [ship["id"]])
        self.assertEqual(fleet["status"], "TRANSIT")
        self.assertEqual(fleet["fuel_cost"], previews[1])
        engine.advance(fleet["arrival_at"])
        self.assertEqual(engine.state.fleets[0]["status"], "ARRIVED")

    def test_state_round_trips_through_persistence(self):
        catalog = universe_catalog()
        engine = new_engine(catalog, now=1000)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "state.json"
            save(engine, path)
            restored = load_or_create(catalog, path)
            self.assertEqual(restored.state.to_dict(), engine.state.to_dict())


if __name__ == "__main__":
    unittest.main()

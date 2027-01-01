"""What a player reads is in Portuguese, with the names of the catalog and a decimal comma."""
import unittest
from unittest.mock import patch

from starz import api, wording
from starz.data import DataValidationError
from starz.defenses import defense_quote
from starz.effects import require_available
from starz.persistent.stellar import _science
from universe_state import new_engine, universe_catalog


class Wording(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()

    def test_amounts_have_a_decimal_comma_and_at_most_one_decimal(self):
        for value, text in ((20, '20'), (20.0, '20'), (16.2, '16,2'), (2.25, '2,3'), (1234567.89, '1.234.567,9'),
                            (1e8, '100.000.000'), (20 * .9 / .9, '20'), (0, '0'), (.04, 'menos de 0,1'), (.05, '0,1')):
            self.assertEqual(wording.amount(value), text)

    def test_a_cargo_has_the_names_of_the_catalog(self):
        self.assertEqual(wording.cargo(self.catalog, {'raw_ore': 20, 'ion_fuel': 4.5}), 'Ferrita bruta 20, Combustível iônico 4,5')

    def test_the_time_that_is_left(self):
        self.assertEqual([wording.duration(n) for n in (64800, 8999.2, 3601, 30)], ['18 h', '2 h 30 min', '1 h 1 s', '30 s'])

    def test_a_fleet_is_called_by_its_mission(self):
        self.assertEqual(wording.fleet('TRANSPORT · 1 naves'), 'Frota de transporte (1 nave)')
        self.assertEqual(wording.fleet('ATTACK · 12 naves'), 'Frota de ataque (12 naves)')
        self.assertEqual(wording.fleet('Alfa'), 'Alfa')

    def test_an_own_fleet_is_called_by_its_mission_and_the_ships_that_it_has_now(self):
        for name, ships, text in (('TRANSPORT · 1 naves', 1, 'Frota de transporte (1 nave)'), ('ATTACK · 12 naves', 9, 'Frota de ataque (9 naves)'),
                                  ('CORE_PICKUP · 2 naves', 1, 'Frota de transporte de núcleo (1 nave)'), ('Alfa', 3, 'Alfa')):
            with self.subTest(name):
                self.assertEqual(wording.own_fleet({'name': name, 'ship_ids': ['s'] * ships}), text)

    def test_the_state_sends_no_stored_name_of_a_fleet(self):
        e = new_engine(self.catalog)
        fleet = {'id': 'f', 'name': 'ATTACK · 3 naves', 'ship_ids': ['a', 'b'], 'status': 'TRANSIT', 'mission': 'MOVE', 'x': 0, 'y': 0,
                 'destination_x': 1, 'destination_y': 0, 'arrival_at': e.state.last_updated + 60}
        e.state.fleets = [fleet]
        self.assertEqual([f['name'] for f in api.state_snapshot(e)['fleets']], ['Frota de ataque (2 naves)'])
        self.assertEqual(fleet['name'], 'ATTACK · 3 naves')

    def test_a_refusal_names_what_is_missing(self):
        e = new_engine(self.catalog)
        e.state.stocks = {'components': 5}
        with self.assertRaises(DataValidationError) as refused:
            e._pay({'refined_alloy': 1500, 'components': 5.5})
        self.assertEqual(str(refused.exception), 'recursos locais insuficientes: Liga refinada (1.500), Componentes (5,5)')
        for needed, text in ((5.04, '5,1'), (5.0000001, '5,1'), (5.1, '5,1'), (6, '6'), (1234.56, '1.234,6')):
            with self.subTest(needed), self.assertRaises(DataValidationError) as refused:
                e._pay({'components': needed})
            self.assertEqual(str(refused.exception), f'recursos locais insuficientes: Componentes ({text})')
        e.state.stocks = {}
        with self.assertRaisesRegex(DataValidationError, r'Componentes \(0,1\)$'):
            e._pay({'components': .04})
        with self.assertRaisesRegex(DataValidationError, 'necessária: Extração Estelar, Materiais Extremos$'):
            _science(e, 'stellar_extraction', 'extreme_materials')

    def test_a_defense_that_needs_more_industry_never_shows_enough_of_it(self):
        e = new_engine(self.catalog)
        for industry, text in ((1.25, '1,2'), (2.98375, '2,9'), (2.9999999999, '2,9'), (2, '2'), (.07, 'menos de 0,1'), (0, '0')):
            with self.subTest(industry), patch.object(e, 'capacities', return_value={
                    **e.capacities(), 'industrial_capacity': industry, 'energy_coverage': 1, 'workforce_coverage': 1}):
                self.assertIn(f'Capacidade industrial efetiva: {text}/3.', defense_quote(e, 'missile_interceptor')['requirements'])

    def test_a_refusal_for_a_requirement_shows_no_id(self):
        e = new_engine(self.catalog)
        ids = {key for items in self.catalog.items.values() for key in items}
        refused = []
        for kind in ('districts', 'ships', 'propulsion', 'fuels', 'defenses', 'technologies'):
            for item in self.catalog.items[kind].values():
                try:
                    require_available(self.catalog, e.state, item)
                except DataValidationError as exc:
                    refused.append(str(exc))
        self.assertTrue(any('bloqueado por pesquisa' in text for text in refused) and any('requer' in text for text in refused))
        for text in refused:
            self.assertFalse(ids & set(text.replace(':', ' ').split()), text)


if __name__ == '__main__':
    unittest.main()

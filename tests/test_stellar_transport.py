"""Physical sealed-core transport: native quotes, real ORM rows, no database."""
import copy
import os
import re
import unittest
from uuid import UUID, uuid4
from unittest.mock import Mock

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz.data import Catalog, DataValidationError
from starz.db import models as m
from starz.db.store import utc, epoch
from starz.persistent import stellar_transport as transport
from starz.persistent.stellar import MODULE_CARGO
from test_combat3 import engine
from test_stargrave import MemorySession
import test_stellar_custody as custody_fixtures
from starz.persistent import stellar, stellar_custody as custody
from starz.persistent.service import PersistentStore


class StellarTransport(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load('game_data', 'persistent_data')

    def setUp(self):
        self.universe = UUID(int=1)
        self.actor = m.Empire(id=UUID(int=2), universe_id=self.universe, protection_ended_at=utc(1))
        self.sender = m.Empire(id=UUID(int=3), universe_id=self.universe, protection_ended_at=utc(1))
        self.origin_system = m.StarSystem(id=UUID(int=4), universe_id=self.universe, x=0, y=0)
        self.pickup_system = m.StarSystem(id=UUID(int=5), universe_id=self.universe, x=1, y=0)
        self.source_system = m.StarSystem(id=UUID(int=6), universe_id=self.universe, x=3, y=0)
        self.origin = m.Planet(id=UUID(int=7), system_id=self.origin_system.id, empire_id=self.actor.id, planet_index=0)
        self.pickup = m.Planet(id=UUID(int=8), system_id=self.pickup_system.id, empire_id=self.actor.id, planet_index=0)
        self.source = m.StellarSource(id=UUID(int=9), universe_id=self.universe,
            origin_system_id=self.source_system.id, removed_at=utc(900))
        self.core = m.StellarUnit(id=UUID(int=10), universe_id=self.universe, source_id=self.source.id,
            project_id=UUID(int=11), empire_id=self.sender.id, custodian_empire_id=self.actor.id,
            custody_version=1, state='sealed_wreck', system_id=self.pickup_system.id,
            planet_id=self.pickup.id, stocks={'fusion_fuel': 20},
            payload={'hp': 0, 'shield': 0, 'energy': 0, 'defeated_at': 800})
        self.tug = m.StellarModule(id=UUID(int=12), universe_id=self.universe, empire_id=self.actor.id,
            kind='propulsion', status='committed', current_planet_id=self.origin.id,
            origin_planet_id=self.origin.id, fleet_id=None, operation_id=UUID(int=13))
        self.op = m.StellarOperation(id=UUID(int=13), universe_id=self.universe, source_id=self.source.id,
            unit_id=self.core.id, actor_id=self.actor.id, kind='repatriate', status='pending',
            system_id=self.pickup_system.id, planet_id=self.pickup.id, custody_version=1,
            payload={'module_ids': [str(self.tug.id)]}, created_at=utc(1000))
        self.e = engine(self.catalog, str(self.origin.id), dict.fromkeys(
            ('mobile_stellar_confinement', 'gravitational_propulsion', 'stellar_logistics'), 1))
        self.e.state.system_x, self.e.state.system_y = 0, 0
        self.e.state.stocks['fusion_fuel'] = 100000
        hull = self.catalog.get('ships', 'wayfarer_hull')
        self.ship = {'id': str(UUID(int=14)), 'hull_id': hull.id, 'mass': hull.mass, 'crew': hull.crew,
            'propulsion_id': 'nuclear_drive', 'fuel_id': 'fusion_fuel', 'ready_at': 0,
            'system_x': 0, 'system_y': 0, 'origin_planet_id': str(self.origin.id)}
        self.e.state.ships = [self.ship]
        self.session = MemorySession(self.actor, self.sender, self.origin_system, self.pickup_system,
            self.source_system, self.origin, self.pickup, self.source, self.core, self.tug, self.op,
            m.StellarProject(id=self.core.project_id, status='commissioned'))
        self.store = Mock()
        self.store.relation.return_value = {'status': 'neutral'}

    def plan(self):
        return transport.prepare(self.session, self.actor, self.e, {
            'operation_id': str(self.op.id), 'ship_ids': [self.ship['id']]})

    def launch(self):
        plan = self.plan()
        self.e._pay({plan['fuel_id']: plan['total_fuel']})
        first = plan['leg1']; now = self.e.state.last_updated
        fleet = {'id': str(UUID(int=15)), 'name': 'CORE_PICKUP · 1 naves', 'ship_ids': [self.ship['id']], 'x': 0, 'y': 0,
            'destination_x': first['destination'][0], 'destination_y': first['destination'][1],
            'status': 'TRANSIT', 'mission': 'MOVE', 'fuel_reserve': plan['reserve'],
            'departure_at': now, 'arrival_at': now+first['duration'], 'fuel_cost': first['fuel']}
        self.e.state.fleets.append(fleet)
        order = m.UniverseOrder(id=UUID(int=16), universe_id=self.universe, empire_id=self.actor.id,
            kind='mission', due_at=utc(fleet['arrival_at']), resolved=False,
            payload={'mission': 'CORE_PICKUP', 'operation_id': str(self.op.id), 'fleet_id': fleet['id'],
                'origin_planet': str(self.origin.id), 'origin': [0,0], 'target': None, 'cargo': {},
                'duration': first['duration'], 'fuel': first['fuel']})
        self.session.add(order)
        transport.launch(self.session, self.actor, self.e, plan, fleet, order)
        return plan, fleet, order

    def arrive(self, fleet, order):
        self.e.state.last_updated = epoch(order.due_at)
        fleet.update(status='ARRIVED', x=fleet['destination_x'], y=fleet['destination_y'])
        transport.complete(self.store, self.session, order, {str(self.actor.id): self.e})

    def next_order(self, mission, stage=None):
        orders = [r for (kind, _), r in self.session.rows.items() if kind is m.UniverseOrder
                  and r.payload.get('mission') == mission and not r.payload.get('applied') and not r.resolved]
        if stage:
            orders = [o for o in orders if o.payload.get('return_stage') == stage]
        self.assertEqual(len(orders), 1)
        return orders[0]

    def withdrawal(self):
        self.op.kind = 'withdraw'
        self.op.payload['destination_planet_id'] = str(self.origin.id)
        self.pickup.empire_id = self.sender.id
        self.core.payload['withdrawal_grant'] = {'recipient_id': str(self.actor.id),
            'sender_id': str(self.sender.id), 'planet_id': str(self.pickup.id), 'custody_version': 1}

    def test_plan_is_read_only_prices_real_loaded_mass_and_recall_reserve(self):
        before = copy.deepcopy((self.e.state.to_dict(), self.op.payload, self.core.payload, self.core.stocks))
        plan = self.plan()
        self.assertEqual(plan['coords'], [1,0]); self.assertEqual(plan['destination'], [3,0])
        unloaded = transport._quote(self.e, [self.ship], [1,0], [3,0])
        self.assertGreater(plan['leg2']['fuel'], unloaded['fuel'])
        self.assertEqual(plan['total_fuel'], plan['leg1']['fuel']+plan['reserve'])
        self.assertGreaterEqual(plan['reserve'], 2*plan['leg2']['fuel']+plan['loaded_home']['fuel'])
        self.assertEqual(plan['capacity_cargo'], transport.CORE_CARGO+20)
        self.assertEqual(before, (self.e.state.to_dict(), self.op.payload, self.core.payload, self.core.stocks))

    def test_the_owner_reads_how_each_transport_ended_and_where_the_fleet_is(self):
        home, pickup = (stellar.planet_place(self.session, self.e.state.seed, self.catalog, planet.id) for planet in (self.origin, self.pickup))
        back = f'Frota de transporte de núcleo retornou a {home} com 1 nave.'
        def begin(withdraw=True):
            self.setUp()
            if withdraw: self.withdrawal()
            return self.launch()[1:]
        def told():
            lines = [call.args[1] for call in self.store.report.call_args_list]
            self.store.report.reset_mock()
            self.store.tell_each.assert_not_called()
            return lines
        def recall(mission):
            self.e.state.last_updated += 1
            transport.recall(self.store, self.session, self.actor, self.e, self.next_order(mission))
        # Delivered.
        fleet, order = begin(); self.arrive(fleet, order)
        self.assertEqual(told(), [])
        self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        self.assertEqual(told(), [f'{back} O núcleo está na órbita.', f'Retirada do núcleo em {pickup} concluída.'])
        # The star is back; the fleet comes home by an ordinary return.
        fleet, order = begin(False); self.arrive(fleet, order); self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        self.assertEqual(told(), [f'Repatriação do núcleo em {pickup} concluída: a estrela voltou ao sistema 3:0.'])
        # Called back before and after the core was taken.
        fleet, order = begin(); recall('CORE_PICKUP')
        self.assertEqual(told(), [f'Retirada do núcleo em {pickup} cancelada por você. A frota volta.'])
        self.arrive(fleet, self.next_order('CORE_RETURN'))
        self.assertEqual(told(), [f'{back} O núcleo não foi coletado.'])
        fleet, order = begin(); self.arrive(fleet, order); recall('CORE_TRANSPORT')
        self.assertEqual(told(), [f'Retirada do núcleo em {pickup} cancelada por você. A frota volta com o núcleo.'])
        self.arrive(fleet, self.next_order('CORE_RETURN', 'backtrack'))
        self.assertEqual(told(), [])
        self.arrive(fleet, self.next_order('CORE_RETURN', 'home'))
        self.assertEqual(told(), [f'{back} O núcleo está na órbita.'])
        # Not taken.
        fleet, order = begin(); self.core.custody_version += 1; self.arrive(fleet, order)
        self.assertEqual(told(), [f'Retirada do núcleo em {pickup} não realizada, porque a custódia, a autorização, a carga ou a frota mudou, '
                                  f'ou a órbita está em disputa. A frota segue para {home}.'])
        self.arrive(fleet, self.next_order('CORE_RETURN'))
        self.assertEqual(told(), [f'{back} O núcleo não foi coletado.'])
        # The destination is lost, and no other planet is there. Later the owner frees the fleet.
        fleet, order = begin(); self.arrive(fleet, order); self.origin.empire_id = self.sender.id
        self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        self.assertEqual(told(), [f'Retirada do núcleo em {pickup} não concluída, porque o planeta de destino não é mais seu. '
                                  'A frota ficou retida no sistema 0:0 com o núcleo: nenhum planeta seu está ao alcance.'])
        self.origin.empire_id = self.actor.id
        transport.resume_held(self.store, self.session, self.actor, self.e, self.op)
        self.assertEqual(told(), [])
        # The planet of the return is lost too, and the ships with it.
        self.origin.empire_id = self.sender.id; self.e.state.ships = []
        self.arrive(fleet, self.next_order('CORE_RETURN'))
        self.assertEqual(told(), [f'Retirada do núcleo em {pickup} sem chegada, porque o planeta de retorno não é mais seu. '
                                  'A frota ficou retida no sistema 0:0 com o núcleo: as naves não podem levar a carga.'])
        # Called back, and then held without the core.
        fleet, order = begin(); recall('CORE_PICKUP'); told(); self.origin.empire_id = self.sender.id
        self.arrive(fleet, self.next_order('CORE_RETURN'))
        self.assertEqual(told(), [f'Retirada do núcleo em {pickup} sem chegada, porque o planeta de retorno não é mais seu. '
                                  'A frota ficou retida no sistema 0:0: nenhum planeta seu está ao alcance.'])

    def test_a_fleet_with_a_core_says_how_many_of_its_ships_are_left(self):
        self.withdrawal()
        _, fleet, order = self.launch()
        order.payload = {**order.payload, 'ships': 3}
        self.arrive(fleet, order)
        self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        self.assertIn(' com 1 de 3 naves.', self.store.report.call_args_list[0].args[1])

    def test_pickup_consumes_real_tug_once_then_reinstalls_original_source_and_native_return(self):
        plan, fleet, first = self.launch()
        fuel_paid = self.e.state.stocks['fusion_fuel']
        self.assertEqual(self.tug.status, 'transit')
        self.assertEqual(self.core.planet_id, self.pickup.id)
        self.arrive(fleet, first)
        self.assertEqual(self.tug.status, 'consumed')
        self.assertEqual(self.core.state, 'core_transit'); self.assertIsNone(self.core.planet_id)
        self.assertIsNotNone(self.source.removed_at)
        second = self.next_order('CORE_TRANSPORT')
        before = copy.deepcopy((self.core.payload, fleet))
        transport.complete(self.store, self.session, first, {str(self.actor.id): self.e})
        self.assertEqual(before, (self.core.payload, fleet))
        self.arrive(fleet, second)
        self.assertEqual(self.core.state, 'reinstalled')
        self.assertEqual(self.core.system_id, self.source_system.id)
        self.assertIsNone(self.source.removed_at)
        self.assertEqual(self.op.status, 'completed')
        self.assertEqual(self.core.source_id, self.source.id)
        self.assertEqual(self.core.stocks, {'fusion_fuel': 20})
        self.assertEqual(self.core.custodian_empire_id, self.actor.id)
        self.assertEqual(self.core.payload['energy'], 0)
        native = self.next_order('RETURN')
        self.assertEqual(native.payload['origin_planet'], str(self.origin.id))
        self.assertEqual(native.payload['cargo'], {})
        self.assertEqual(self.e.state.stocks['fusion_fuel'], fuel_paid)
        self.assertGreaterEqual(fleet['fuel_reserve'], 0)
        ledgers = [r for (kind, _), r in self.session.rows.items() if kind is m.StellarLedger]
        self.assertEqual(sum(r.effect == 'consume_module' for r in ledgers), 1)

    def test_ceded_foreign_pickup_only_moves_core_to_recipient_owned_orbit(self):
        self.withdrawal()
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        second = self.next_order('CORE_TRANSPORT')
        self.assertIsNone(self.core.planet_id)
        self.arrive(fleet, second)
        self.assertEqual(self.core.state, 'sealed_wreck')
        self.assertEqual(self.core.planet_id, self.origin.id)
        self.assertEqual(self.core.custodian_empire_id, self.actor.id)
        self.assertEqual(self.pickup.empire_id, self.sender.id)
        self.assertNotIn('withdrawal_grant', self.core.payload)
        self.assertIsNotNone(self.source.removed_at)
        self.assertEqual(self.op.status, 'completed')
        self.assertEqual(fleet['status'], 'ARRIVED')

    def test_foreign_core_without_matching_cession_is_not_pickable(self):
        self.withdrawal()
        for key, wrong in (('recipient_id', str(self.sender.id)), ('planet_id', str(self.origin.id)),
                           ('custody_version', 0), ('sender_id', str(self.actor.id))):
            grant = copy.deepcopy(self.core.payload['withdrawal_grant'])
            self.core.payload['withdrawal_grant'][key] = wrong
            with self.assertRaises(DataValidationError): self.plan()
            self.core.payload['withdrawal_grant'] = grant

    def test_lost_custody_or_war_at_pickup_returns_tug_without_taking_core(self):
        for invalid in ('custody', 'war'):
            with self.subTest(invalid=invalid):
                self.setUp(); self.withdrawal()
                plan, fleet, first = self.launch()
                if invalid == 'custody': self.core.custody_version += 1
                else: self.store.relation.return_value = {'status': 'war'}
                self.arrive(fleet, first)
                self.assertEqual(self.core.planet_id, self.pickup.id)
                self.assertEqual(self.core.state, 'sealed_wreck')
                self.arrive(fleet, self.next_order('CORE_RETURN', 'home'))
                self.assertEqual(self.tug.status, 'ready')
                self.assertEqual(self.tug.current_planet_id, self.origin.id)
                self.assertEqual(self.op.status, 'failed')

    def test_recall_before_pickup_returns_same_unconsumed_tug_physically(self):
        plan, fleet, first = self.launch()
        self.e.state.last_updated += 1
        transport.recall(self.store, self.session, self.actor, self.e, first)
        self.assertTrue(first.resolved)
        self.assertEqual(self.core.planet_id, self.pickup.id)
        self.assertEqual(self.tug.status, 'transit')
        self.arrive(fleet, self.next_order('CORE_RETURN', 'home'))
        self.assertEqual(self.tug.status, 'ready')
        self.assertEqual(self.op.status, 'cancelled')
        self.assertEqual(self.core.planet_id, self.pickup.id)

    def test_recall_after_pickup_backtracks_then_tows_same_core_home_without_refund(self):
        plan, fleet, first = self.launch()
        fuel_paid = self.e.state.stocks['fusion_fuel']
        self.arrive(fleet, first)
        second = self.next_order('CORE_TRANSPORT')
        self.e.state.last_updated += 1
        transport.recall(self.store, self.session, self.actor, self.e, second)
        self.assertEqual(self.core.state, 'core_transit'); self.assertIsNone(self.core.planet_id)
        self.assertEqual(self.tug.status, 'consumed')
        self.arrive(fleet, self.next_order('CORE_RETURN', 'backtrack'))
        self.assertIsNone(self.core.planet_id)
        self.arrive(fleet, self.next_order('CORE_RETURN', 'home'))
        self.assertEqual(self.core.planet_id, self.origin.id)
        self.assertEqual(self.core.state, 'sealed_wreck')
        self.assertEqual(self.core.stocks, {'fusion_fuel': 20})
        self.assertIsNotNone(self.source.removed_at)
        self.assertEqual(self.op.status, 'cancelled')
        self.assertEqual(self.tug.status, 'consumed')
        self.assertEqual(fuel_paid, self.e.state.stocks['fusion_fuel'])
        self.assertGreaterEqual(fleet['fuel_reserve'], 0)

    def test_capacity_stocks_module_science_and_fuel_are_real_boundaries(self):
        for invalid in ('capacity', 'stocks', 'module', 'science', 'fuel', 'foreign_universe'):
            with self.subTest(invalid=invalid):
                self.setUp()
                if invalid == 'capacity': self.core.stocks['fusion_fuel'] = 10_000
                elif invalid == 'stocks': self.core.stocks['fusion_fuel'] = float('nan')
                elif invalid == 'module': self.tug.current_planet_id = self.pickup.id
                elif invalid == 'science': self.e.state.universe['levels'] = {}
                elif invalid == 'fuel': self.e.state.stocks['fusion_fuel'] = 0
                else: self.source.universe_id = UUID(int=99)
                before = self.e.state.stocks['fusion_fuel']
                with self.assertRaises(DataValidationError): self.plan()
                self.assertEqual(self.e.state.stocks['fusion_fuel'], before)
                self.assertEqual(self.tug.status, 'committed')

    def test_launch_detects_double_fuel_payment_and_requires_reserved_tug(self):
        plan = self.plan()
        fleet = {'id': str(UUID(int=15)), 'name': 'CORE_PICKUP · 1 naves', 'ship_ids': [self.ship['id']], 'status': 'TRANSIT',
                 'fuel_reserve': plan['reserve']}
        order = m.UniverseOrder(id=UUID(int=16), kind='mission', empire_id=self.actor.id,
            universe_id=self.universe, payload={'mission': 'CORE_PICKUP'})
        with self.assertRaises(DataValidationError):
            transport.launch(self.session, self.actor, self.e, plan, fleet, order)
        self.assertEqual(self.tug.status, 'committed')

    def test_early_or_unrelated_orders_do_not_apply_transport(self):
        plan, fleet, first = self.launch()
        with self.assertRaises(DataValidationError):
            transport.complete(self.store, self.session, first, {str(self.actor.id): self.e})
        ordinary = m.UniverseOrder(kind='mission', payload={'mission': 'RETURN'})
        self.assertFalse(transport.complete(self.store, self.session, ordinary, {}))

    def test_lost_delivery_destination_schedules_paid_loaded_return_to_recorded_origin(self):
        self.withdrawal()
        system = m.StarSystem(id=UUID(int=30), universe_id=self.universe, x=2, y=0)
        destination = m.Planet(id=UUID(int=31), system_id=system.id, empire_id=self.actor.id, planet_index=0)
        self.session.add(system); self.session.add(destination)
        self.op.payload['destination_planet_id'] = str(destination.id)
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        destination.empire_id = self.sender.id
        paid = self.e.state.stocks['fusion_fuel']
        delivery = self.next_order('CORE_TRANSPORT')
        reserve = fleet['fuel_reserve']
        self.arrive(fleet, delivery)
        returning = self.next_order('CORE_RETURN', 'home')
        quote = transport._quote(self.e, [self.ship], [2,0], [0,0], transport.CORE_MASS+20)
        self.assertEqual(returning.payload['fuel'], quote['fuel'])
        self.assertEqual(returning.payload['return_planet_id'], str(self.origin.id))
        self.assertEqual(fleet['fuel_reserve'], reserve-quote['fuel'])
        self.assertGreater(epoch(returning.due_at), self.e.state.last_updated)
        self.assertEqual(self.core.state, 'core_transit'); self.assertIsNone(self.core.planet_id)
        self.assertEqual(self.core.system_id, system.id)
        self.assertTrue(delivery.payload['applied'])
        self.arrive(fleet, returning)
        self.assertEqual(self.core.planet_id, self.origin.id)
        self.assertEqual(self.core.state, 'sealed_wreck')
        self.assertEqual(self.op.status, 'failed')
        self.assertEqual(self.tug.status, 'consumed')
        self.assertEqual(paid, self.e.state.stocks['fusion_fuel'])

    def test_lost_return_origin_chooses_reachable_owned_anchor_and_revalidates_arrival(self):
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        delivery = self.next_order('CORE_TRANSPORT')
        self.e.state.last_updated += 1
        transport.recall(self.store, self.session, self.actor, self.e, delivery)
        self.origin.empire_id = self.sender.id
        self.session.query_rows = [self.origin, self.pickup]
        self.arrive(fleet, self.next_order('CORE_RETURN', 'backtrack'))
        returning = self.next_order('CORE_RETURN', 'home')
        self.assertEqual(returning.payload['return_planet_id'], str(self.pickup.id))
        self.assertIsNone(self.core.planet_id)
        self.assertGreater(epoch(returning.due_at), self.e.state.last_updated)
        self.arrive(fleet, returning)
        self.assertEqual(self.core.planet_id, self.pickup.id)
        self.assertEqual(self.op.status, 'cancelled')

    def test_no_owned_destination_resolves_arrival_holds_actual_core_and_locks_only_held_fleet(self):
        self.withdrawal()
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        delivery = self.next_order('CORE_TRANSPORT')
        self.origin.empire_id = self.sender.id
        paid = self.e.state.stocks['fusion_fuel']
        self.arrive(fleet, delivery)
        self.assertTrue(delivery.payload['applied'])
        self.assertEqual(fleet['status'], 'ARRIVED')
        self.assertEqual([fleet['x'],fleet['y']], [0,0])
        self.assertEqual(self.core.state, 'core_transit'); self.assertIsNone(self.core.planet_id)
        self.assertEqual(self.core.system_id, self.origin_system.id)
        self.assertEqual(self.core.payload['core_fleet_id'], fleet['id'])
        self.assertEqual(self.core.payload['energy'], 0)
        self.assertEqual(self.op.status, 'returning'); self.assertIsNone(self.op.due_at)
        self.assertEqual(self.op.payload['held_reason'], 'no_reachable_owned_anchor')
        self.assertEqual(self.core.stocks, {'fusion_fuel': 20})
        self.assertEqual(self.tug.status, 'consumed')
        self.session.query_rows = [self.op]
        self.assertTrue(transport.fleet_locked(self.session, self.actor, fleet['id']))
        self.assertFalse(transport.fleet_locked(self.session, self.sender, fleet['id']))
        self.assertFalse(transport.fleet_locked(self.session, self.actor, str(UUID(int=99))))
        before = copy.deepcopy((self.op.payload, self.core.payload, fleet))
        transport.complete(self.store, self.session, delivery, {str(self.actor.id): self.e})
        self.assertEqual(before, (self.op.payload, self.core.payload, fleet))
        self.assertEqual(paid, self.e.state.stocks['fusion_fuel'])
        self.op.payload = {**self.op.payload, 'held_reason': None}
        self.assertFalse(transport.fleet_locked(self.session, self.actor, fleet['id']))

    def test_unaffordable_return_holds_core_without_spending_foreign_or_colony_stock(self):
        self.withdrawal()
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        self.origin.empire_id = self.sender.id
        self.session.query_rows = [self.pickup]
        self.pickup.empire_id = self.actor.id
        fleet['fuel_reserve'] = 0
        paid = self.e.state.stocks['fusion_fuel']
        self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        self.assertEqual(self.op.payload['held_reason'], 'no_reachable_owned_anchor')
        self.assertEqual(fleet['fuel_reserve'], 0)
        self.assertEqual(paid, self.e.state.stocks['fusion_fuel'])
        self.assertIsNone(self.core.planet_id)

    def test_failed_pickup_with_lost_origin_holds_unconsumed_tug_without_moving_core(self):
        self.withdrawal()
        plan, fleet, first = self.launch()
        self.core.custody_version += 1
        self.origin.empire_id = self.sender.id
        self.arrive(fleet, first)
        self.assertTrue(first.payload['applied'])
        self.assertEqual(self.core.planet_id, self.pickup.id)
        self.assertEqual(self.core.state, 'sealed_wreck')
        self.assertEqual(self.tug.status, 'transit')
        self.assertEqual(self.tug.fleet_id, UUID(fleet['id']))
        self.assertEqual(fleet['status'], 'ARRIVED')
        self.assertEqual(self.op.payload['held_reason'], 'no_reachable_owned_anchor')

    def test_held_carrier_is_blocked_by_real_dispatch_and_recall_without_leaking_foreign_holds(self):
        self.withdrawal()
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        self.origin.empire_id = self.sender.id
        self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        self.session.query_rows = [self.op]
        store = PersistentStore(None, self.catalog)
        before = copy.deepcopy((fleet, self.e.state.stocks, self.core.payload))
        with self.assertRaisesRegex(DataValidationError, 'retida'):
            store.dispatch(self.session, self.actor, self.e, {'mission': 'MOVE',
                'ship_ids': [self.ship['id']], 'x': 2, 'y': 0, 'cargo': {}})
        with self.assertRaisesRegex(DataValidationError, 'retida'):
            store.recall(self.session, self.actor, self.e, fleet['id'])
        self.assertEqual(before, (fleet, self.e.state.stocks, self.core.payload))
        self.assertFalse(transport.fleet_locked(self.session, self.sender, fleet['id']))
        other_universe = m.Empire(id=self.actor.id, universe_id=UUID(int=99))
        self.assertFalse(transport.fleet_locked(self.session, other_universe, fleet['id']))

    def test_resume_held_fails_without_route_then_queues_real_return_when_owned_anchor_recovers(self):
        self.withdrawal()
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        self.origin.empire_id = self.sender.id
        self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        before = copy.deepcopy((self.op.payload, self.core.payload, fleet, self.e.state.stocks))
        with self.assertRaisesRegex(DataValidationError, 'alcançável'):
            transport.resume_held(self.store, self.session, self.actor, self.e, self.op)
        self.assertEqual(before, (self.op.payload, self.core.payload, fleet, self.e.state.stocks))
        with self.assertRaises(DataValidationError):
            transport.resume_held(self.store, self.session, self.sender, self.e, self.op)
        self.origin.empire_id = self.actor.id
        fuel = fleet['fuel_reserve']
        result = transport.resume_held(self.store, self.session, self.actor, self.e, self.op)
        self.assertGreater(result['arrival_at'], self.e.state.last_updated)
        self.assertNotIn('held_reason', self.op.payload)
        self.assertEqual(fleet['status'], 'TRANSIT')
        self.assertLess(fleet['fuel_reserve'], fuel)
        self.assertIsNone(self.core.planet_id)
        returning = self.next_order('CORE_RETURN', 'home')
        self.arrive(fleet, returning)
        self.assertEqual(self.core.planet_id, self.origin.id)
        self.assertEqual(self.core.state, 'sealed_wreck')
        self.assertEqual(self.tug.status, 'consumed')

    def test_return_anchor_lost_during_return_is_rechecked_and_holds_without_poisoning_order(self):
        self.withdrawal()
        system = m.StarSystem(id=UUID(int=30), universe_id=self.universe, x=2, y=0)
        destination = m.Planet(id=UUID(int=31), system_id=system.id, empire_id=self.actor.id, planet_index=0)
        self.session.add(system); self.session.add(destination)
        self.op.payload['destination_planet_id'] = str(destination.id)
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        destination.empire_id = self.sender.id
        self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        returning = self.next_order('CORE_RETURN', 'home')
        self.origin.empire_id = self.sender.id
        self.arrive(fleet, returning)
        self.assertTrue(returning.payload['applied'])
        self.assertEqual(self.op.status, 'returning')
        self.assertEqual(self.op.payload['held_reason'], 'no_reachable_owned_anchor')
        self.assertEqual(fleet['status'], 'ARRIVED')
        self.assertEqual(self.core.system_id, self.origin_system.id)
        self.assertIsNone(self.core.planet_id)

    def test_custody_cancel_resumes_held_once_without_using_ordinary_recall(self):
        self.withdrawal()
        plan, fleet, first = self.launch()
        self.arrive(fleet, first)
        self.origin.empire_id = self.sender.id
        self.arrive(fleet, self.next_order('CORE_TRANSPORT'))
        self.origin.empire_id = self.actor.id
        data = {'action': 'cancel', 'unit_id': str(self.core.id), 'operation_id': str(self.op.id),
                'idempotency_key': 'resume-held-once'}
        result = custody.command(self.store, self.session, self.actor, self.e, data)
        reserved = fleet['fuel_reserve']
        self.assertEqual(result, custody.command(self.store, self.session, self.actor, self.e, data))
        self.assertEqual(fleet['fuel_reserve'], reserved)
        self.assertNotIn('held_reason', self.op.payload)
        self.store.recall.assert_not_called()
        self.assertEqual(len([r for (kind,_),r in self.session.rows.items()
            if kind is m.UniverseOrder and r.payload.get('mission') == 'CORE_RETURN']), 1)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated core transport PostgreSQL required')
class CoreTransportPersistence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pass

    @classmethod
    def tearDownClass(cls):
        pass

    def setUp(self):
        custody_fixtures.CustodyPersistence.setUp(self)

    def tearDown(self):
        custody_fixtures.CustodyPersistence.tearDown(self)

    prepare = custody_fixtures.CustodyPersistence.prepare
    commission = custody_fixtures.CustodyPersistence.commission
    wreck = custody_fixtures.CustodyPersistence.wreck
    act = custody_fixtures.CustodyPersistence.act

    def about_the_core(self, store, empire):
        """The newest first, without the names of the two places."""
        return [re.sub(r' (em|a) \S+ \d+ \(-?\d+:-?\d+\)', r' \1 …', r['message']) for r in
                store.run(empire, lambda e: e.state.universe['reports']) if 'núcleo' in r['message']]

    def claimed_core(self):
        store, now, actor, other, project, unit_id, home = self.wreck()
        claimed = self.act(store, actor, unit_id, 'claim')
        now[0] = claimed['complete_at']; store.tick(); store.tick()
        return store, now, actor, other, project, unit_id, home

    def tug_and_ships(self, store, now, actor):
        def prepare(e):
            e.state.population_total = 1000
            e.state.districts.update(orbital_shipyard=4, solar_field=100)
            e.state.stocks.update(refined_alloy=10000000, components=10000000, ion_fuel=100000)
            return [e.build_ship('wayfarer_hull', now=e.state.last_updated)['id'] for _ in range(2)]
        ships = store.run(actor, prepare)
        tug = store.transaction(actor, lambda session, empire, e:
            stellar.manufacture(session, empire, e, 'propulsion', uuid4().hex))
        now[0] = tug['complete_at']; store.tick()
        return ships, tug['module_id']

    def test_physical_repatriation_native_dispatch_offline_ticks_reinstalls_once_and_returns_fleet(self):
        store, now, actor, other, project, unit_id, home = self.claimed_core()
        ships, tug_id = self.tug_and_ships(store, now, actor)
        data = {'action': 'repatriate', 'unit_id': unit_id, 'ship_ids': ships,
                'module_ids': [tug_id], 'idempotency_key': uuid4().hex}
        before = store.run(actor, lambda e: e.state.stocks['ion_fuel'])
        result = store.transaction(actor, lambda session, empire, e: custody.command(store, session, empire, e, data))
        self.assertEqual(result, store.transaction(actor, lambda session, empire, e:
            custody.command(store, session, empire, e, data)))
        with Session(self.db) as session:
            op = session.get(m.StellarOperation, UUID(result['operation_id']))
            plan = copy.deepcopy(op.payload['transport'])
            initial = session.get(m.StellarUnit, UUID(unit_id))
            stocks = dict(initial.stocks)
            self.assertEqual(str(initial.planet_id), home)
            self.assertEqual(session.get(m.StellarModule, UUID(tug_id)).status, 'transit')
        self.assertEqual(before-store.run(actor, lambda e: e.state.stocks['ion_fuel']), plan['total_fuel'])
        now[0] = result['fleet']['arrival_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            loaded = session.get(m.StellarUnit, UUID(unit_id))
            self.assertEqual(loaded.state, 'core_transit'); self.assertIsNone(loaded.planet_id)
            self.assertEqual(session.get(m.StellarModule, UUID(tug_id)).status, 'consumed')
            self.assertIsNotNone(session.get(m.StellarSource, loaded.source_id).removed_at)
        now[0] += plan['leg2']['duration']+plan['leg3']['duration']+1
        store.tick(); store.tick()
        with Session(self.db) as session:
            final = session.get(m.StellarUnit, UUID(unit_id))
            source = session.get(m.StellarSource, final.source_id)
            self.assertEqual(final.state, 'reinstalled')
            self.assertEqual(final.system_id, source.origin_system_id)
            self.assertIsNone(final.planet_id); self.assertIsNone(source.removed_at)
            self.assertEqual(final.custodian_empire_id, actor)
            self.assertEqual(str(final.source_id), project['source_id'])
            self.assertEqual(str(final.project_id), project['project_id'])
            self.assertEqual(final.stocks, stocks)
            self.assertEqual(final.payload['energy'], 0)
            self.assertEqual(session.get(m.StellarOperation, UUID(result['operation_id'])).status, 'completed')
            ledger = list(session.scalars(select(m.StellarLedger).where(
                m.StellarLedger.operation_id == UUID(result['operation_id']))))
            self.assertEqual(sum(r.effect == 'consume_module' for r in ledger), 1)
            self.assertEqual(sum(r.effect == 'stellar_reinstalled' for r in ledger), 1)
            fleet = session.get(m.Fleet, UUID(result['fleet']['id']))
            self.assertEqual(fleet.status, 'ARRIVED'); self.assertGreaterEqual(fleet.fuel_reserve, 0)
            self.assertTrue(all(session.get(m.Ship, UUID(identity)) is not None for identity in ships))
        lines = self.about_the_core(store, actor)
        self.assertRegex(lines.pop(1), r'^Repatriação do núcleo em … concluída: a estrela voltou ao sistema -?\d+:-?\d+\.$')
        self.assertEqual(lines, ['Frota de transporte de núcleo retornou a … com 2 naves.', 'Reivindicação do núcleo em … concluída: a custódia é sua.'])
        self.assertEqual(self.about_the_core(store, other), [])

    def test_accepted_cession_withdrawal_picks_only_granted_core_and_reaches_recipient_planet(self):
        store, now, sender, recipient, project, unit_id, sender_home = self.claimed_core()
        offered = self.act(store, sender, unit_id, 'offer', recipient_id=str(recipient))
        self.act(store, recipient, unit_id, 'accept', operation_id=offered['operation_id'])
        recipient_home = store.run(recipient, lambda e: e.state.planet_id)
        ships, tug_id = self.tug_and_ships(store, now, recipient)
        before_sender = store.run(sender, lambda e: copy.deepcopy(e.state.stocks))
        with Session(self.db) as session:
            original = session.get(m.StellarUnit, UUID(unit_id))
            version, stocks = original.custody_version, dict(original.stocks)
            self.assertEqual(str(original.planet_id), sender_home)
        data = {'action': 'withdraw', 'unit_id': unit_id, 'ship_ids': ships,
                'module_ids': [tug_id], 'idempotency_key': uuid4().hex}
        result = store.transaction(recipient, lambda session, empire, e:
            custody.command(store, session, empire, e, data))
        self.assertEqual(result, store.transaction(recipient, lambda session, empire, e:
            custody.command(store, session, empire, e, data)))
        self.assertEqual(before_sender, store.run(sender, lambda e: e.state.stocks))
        now[0] = result['fleet']['arrival_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            loaded = session.get(m.StellarUnit, UUID(unit_id))
            self.assertEqual(loaded.state, 'core_transit'); self.assertIsNone(loaded.planet_id)
            op = session.get(m.StellarOperation, UUID(result['operation_id']))
            duration = op.payload['transport']['leg2']['duration']
        now[0] += duration+1; store.tick(); store.tick()
        with Session(self.db) as session:
            final = session.get(m.StellarUnit, UUID(unit_id))
            planet = session.get(m.Planet, UUID(recipient_home))
            self.assertEqual(final.state, 'sealed_wreck')
            self.assertEqual(final.planet_id, planet.id); self.assertEqual(final.system_id, planet.system_id)
            self.assertEqual(final.custodian_empire_id, recipient)
            self.assertEqual(final.empire_id, sender)
            self.assertEqual(final.custody_version, version)
            self.assertEqual(final.stocks, stocks)
            self.assertEqual(str(final.source_id), project['source_id'])
            self.assertIsNotNone(session.get(m.StellarSource, final.source_id).removed_at)
            self.assertEqual(session.get(m.Planet, UUID(sender_home)).empire_id, sender)
            self.assertEqual(session.get(m.StellarModule, UUID(tug_id)).status, 'consumed')
            self.assertEqual(session.get(m.StellarOperation, UUID(result['operation_id'])).status, 'completed')
            self.assertIsNone(final.payload.get('core_fleet_id'))
            self.assertEqual(session.get(m.Fleet, UUID(result['fleet']['id'])).status, 'ARRIVED')
            name = session.get(m.Empire, recipient).name
        self.assertEqual(self.about_the_core(store, recipient), [
            'Retirada do núcleo em … concluída.', 'Frota de transporte de núcleo retornou a … com 2 naves. O núcleo está na órbita.'])
        self.assertEqual(self.about_the_core(store, sender), [
            f'Transferência do núcleo em … concluída: {name} aceitou.', 'Reivindicação do núcleo em … concluída: a custódia é sua.'])

    def test_origin_loss_on_loaded_return_holds_carrier_and_does_not_stall_other_events(self):
        store, now, actor, other, project, unit_id, home = self.claimed_core()
        ships, tug_id = self.tug_and_ships(store, now, actor)
        state = store.run(actor, lambda e: e.state.to_dict())
        # Isolated ownership-loss precondition: a real additional planetary anchor.
        with Session(self.db) as session, session.begin():
            store.lock(session)
            occupied = {(s.x,s.y) for s in session.scalars(select(m.StarSystem))}
            x,y = next((state['system_x']+dx,state['system_y']+dy) for dx in range(5,10)
                       for dy in range(5,10) if (state['system_x']+dx,state['system_y']+dy) not in occupied)
            system = m.StarSystem(universe_id=session.get(m.Empire, actor).universe_id,
                                 x=x, y=y, created_at=utc(now[0]))
            session.add(system); session.flush()
            colony = m.Planet(system_id=system.id, planet_index=0, empire_id=actor, population_total=100,
                             created_at=utc(now[0]), last_updated=utc(now[0]))
            session.add(colony); session.flush()
            colony_id, colony_system = str(colony.id), system.id
            session.add(m.District(planet_id=colony.id, district_id='civil_district', level=2))
            session.add(m.District(planet_id=colony.id, district_id='solar_field', level=10))
            for resource in set(self.catalog.items['resources']) | set(self.catalog.items['fuels']):
                session.add(m.PlanetStock(planet_id=colony.id, resource_id=resource, amount=100000))
        # Factory origin stays home: the tug is actually shipped to the new origin.
        cargo = store.transaction(actor, lambda session, empire, e: store.dispatch(session, empire, e,
            {'mission': 'TRANSPORT', 'ship_ids': ships, 'module_ids': [tug_id], 'cargo': {},
             'target_planet_id': colony_id, 'x': x, 'y': y}))
        now[0] += 2*(cargo['arrival_at']-now[0])+1; store.tick()
        with Session(self.db) as session:
            self.assertIn('Carga recebida: módulos estelares.', list(session.scalars(select(m.Notice.message).where(m.Notice.empire_id == actor))))
        reinforcement = store.transaction(actor, lambda session, empire, e: store.dispatch(session, empire, e,
            {'mission': 'REINFORCE', 'ship_ids': ships, 'target_planet_id': colony_id, 'x': x, 'y': y, 'cargo': {}}))
        now[0] = reinforcement['arrival_at']; store.tick()
        result = self.act(store, actor, unit_id, 'repatriate', planet_id=colony_id,
                          ship_ids=ships, module_ids=[tug_id])
        now[0] = result['fleet']['arrival_at']; store.tick()
        now[0] += 1
        recalled = store.transaction(actor, lambda session, empire, e:
            store.recall(session, empire, e, result['fleet']['id']))
        now[0] = recalled['arrival_at']; store.tick()
        with Session(self.db) as session, session.begin():
            store.lock(session)
            returning = session.scalar(select(m.UniverseOrder).where(
                m.UniverseOrder.empire_id == actor, m.UniverseOrder.resolved == False,
                m.UniverseOrder.payload['operation_id'].astext == result['operation_id']))
            self.assertEqual(returning.payload['mission'], 'CORE_RETURN')
            return_id, return_at = returning.id, epoch(returning.due_at)
            # Losing a non-home origin must not invalidate the empire's home record.
            session.get(m.Planet, UUID(colony_id)).empire_id = other
        unrelated = store.transaction(actor, lambda session, empire, e:
            stellar.manufacture(session, empire, e, 'control', uuid4().hex))
        now[0] = max(return_at, unrelated['complete_at'])+1
        store.tick(); store.tick()
        store.run(other, lambda e: e.state.last_updated)
        with Session(self.db) as session:
            arrival = session.get(m.UniverseOrder, return_id)
            self.assertTrue(arrival.resolved); self.assertTrue(arrival.payload['applied'])
            op = session.get(m.StellarOperation, UUID(result['operation_id']))
            self.assertEqual(op.status, 'returning'); self.assertIsNone(op.due_at)
            self.assertEqual(op.payload['held_reason'], 'no_reachable_owned_anchor')
            core = session.get(m.StellarUnit, UUID(unit_id))
            self.assertEqual(core.state, 'core_transit'); self.assertIsNone(core.planet_id)
            self.assertEqual(core.system_id, colony_system)
            self.assertEqual(core.payload['core_fleet_id'], result['fleet']['id'])
            self.assertEqual(core.payload['energy'], 0)
            self.assertIsNotNone(session.get(m.StellarSource, core.source_id).removed_at)
            fleet = session.get(m.Fleet, UUID(result['fleet']['id']))
            self.assertEqual(fleet.status, 'ARRIVED'); self.assertEqual((fleet.x,fleet.y), (x,y))
            self.assertTrue(transport.fleet_locked(session, session.get(m.Empire, actor), str(fleet.id)))
            self.assertEqual(session.get(m.StellarModule, UUID(unrelated['module_id'])).status, 'ready')
            self.assertEqual(session.get(m.StellarModule, UUID(tug_id)).status, 'consumed')
            self.assertEqual(session.get(m.Planet, UUID(home)).empire_id, actor)

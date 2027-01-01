"""Custody authorization/replay/privacy and actual colony transport to reconstruction."""
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
import json
import os
import runpy
import unittest
from unittest.mock import MagicMock, patch
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from starz.data import Catalog, DataValidationError
from starz.db import models as m
from starz.db.store import utc
from starz.persistent import stellar, stellar_custody as custody
from starz.universe import generate_system, colonization_viability
import test_combat3 as combat_fixture
import test_stargrave_operations as construction


class CustodyRules(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load('game_data', 'persistent_data')

    def setUp(self):
        self.actor = m.Empire(id=uuid4(), universe_id=uuid4(), protection_ended_at=utc(1))
        self.other = m.Empire(id=uuid4(), universe_id=self.actor.universe_id, name='bia', protection_ended_at=utc(1))
        self.system = m.StarSystem(id=uuid4(), universe_id=self.actor.universe_id, x=0, y=0)
        self.planet = m.Planet(id=uuid4(), system_id=self.system.id, empire_id=self.actor.id, planet_index=0)
        self.source = m.StellarSource(id=uuid4(), universe_id=self.actor.universe_id,
                                     origin_system_id=self.system.id, removed_at=utc(1))
        self.row = m.StellarUnit(id=uuid4(), universe_id=self.actor.universe_id, source_id=self.source.id,
            project_id=uuid4(), empire_id=self.actor.id, custodian_empire_id=None, custody_version=0,
            system_id=self.system.id, planet_id=self.planet.id, state='sealed_wreck', stocks={},
            created_at=utc(1), payload={'hp': 0, 'shield': 0, 'energy': 0, 'defeated_at': -86400,
                'original_owner_id': str(self.actor.id), 'subsystems': dict.fromkeys(stellar.MODULE_KINDS, 0)})
        self.e = combat_fixture.engine(self.catalog, str(self.planet.id),
                                      {key: 1 for key in self.catalog.items['technologies']})
        combat_fixture.ship(self.e, 'vanguard_hull', str(uuid4()))
        self.rows = {(type(row), row.id): row for row in
                     (self.actor, self.other, self.system, self.planet, self.source, self.row)}
        self.session = MagicMock()
        self.session.get.side_effect = lambda model, identity: self.rows.get((model, identity))
        self.session.add.side_effect = lambda row: self.rows.__setitem__((type(row), row.id), row)
        def scalars(query):
            entity = query.column_descriptions[0]['entity']
            rows = [row for (model, _), row in self.rows.items() if model is entity]
            if entity is m.Ship:
                fleet_id = query.compile().params['fleet_id_1']
                members = {link.ship_id for (model, _), link in self.rows.items()
                           if model is m.FleetShip and link.fleet_id == fleet_id}
                rows = [row for row in rows if row.id in members]
            return rows
        self.session.scalars.side_effect = scalars
        def scalar(query):
            entity = query.column_descriptions[0]['entity']
            if entity is m.StellarOperation:
                return next((row.id for (model, _), row in self.rows.items()
                             if model is entity and row.status in custody.ACTIVE), None)
            if entity is m.StellarLedger:
                return next((row.id for (model, _), row in self.rows.items()
                             if model is entity and row.event_key == 'salvage'), None)
            return None
        self.session.scalar.side_effect = scalar
        self.store = MagicMock()
        self.store.relation.return_value = {'status': 'neutral'}

    def command(self, action, actor=None, engine=None, **extra):
        return custody.command(self.store, self.session, actor or self.actor, engine or self.e,
            {'action': action, 'unit_id': str(self.row.id), 'idempotency_key': extra.pop('key', uuid4().hex), **extra})

    def finish(self, result):
        op = self.rows[m.StellarOperation, UUID(result['operation_id'])]
        order = next(row for (model, _), row in self.rows.items()
                     if model is m.UniverseOrder and row.payload.get('operation_id') == str(op.id))
        self.e.state.last_updated = op.due_at.timestamp()
        custody.complete(self.store, self.session, order, {str(self.actor.id): self.e})
        custody.complete(self.store, self.session, order, {str(self.actor.id): self.e})
        return op

    def modules(self):
        ids = []
        for kind in stellar.MODULE_KINDS:
            row = m.StellarModule(id=uuid4(), universe_id=self.actor.universe_id,
                empire_id=self.actor.id, kind=kind, status='ready', origin_planet_id=self.planet.id,
                current_planet_id=self.planet.id, operation_id=None, project_id=None, fleet_id=None,
                manufacture_order_id=uuid4())
            self.rows[m.StellarModule, row.id] = row
            ids.append(str(row.id))
        return ids

    def told(self):
        """Each line that the code told since the last call, with the empire that reads it."""
        lines = [(self.actor.id, call.args[1]) for call in self.store.report.call_args_list]
        lines += [line for call in self.store.tell_each.call_args_list for line in call.args[3].items()]
        self.store.reset_mock()
        place = stellar.planet_place(self.session, self.e.state.seed, self.catalog, self.planet.id)
        self.assertTrue(all(f' do núcleo em {place} ' in text for _, text in lines))
        return [(reader, text.replace(f' do núcleo em {place}', '')) for reader, text in lines]

    def test_the_owner_of_an_order_reads_once_how_it_ended_and_nobody_else_does(self):
        def start(custodian=None):
            self.setUp()
            self.row.custodian_empire_id = custodian and getattr(self, custodian).id
        def end(result, line):
            self.assertEqual(self.told(), [])
            self.finish(result)
            self.assertEqual(self.told(), [(self.actor.id, line)])
        start(); end(self.command('claim'), 'Reivindicação concluída: a custódia é sua.')
        start('other'); self.store.relation.return_value = {'status': 'war'}
        end(self.command('conquer'), 'Conquista concluída: a custódia é sua.')
        start('actor'); end(self.command('rebuild', module_ids=self.modules()), 'Reconstrução concluída: a Stargrave é sua e está operacional.')
        start('actor'); relic = self.command('decommission')
        with patch('starz.persistent.stellar_custody.load', return_value=deepcopy(self.e.state)):
            end(relic, 'Selagem concluída: ele agora é uma relíquia.')
        start(); result = self.command('claim'); self.due_attack(result['complete_at'], uuid4())
        end(result, 'Reivindicação não concluída, porque a órbita está em disputa.')
        start(); result = self.command('claim'); self.e.state.ships.clear()
        end(result, 'Reivindicação não concluída, porque o planeta não é mais seu ou não tem naves militares suas em operação.')
        start('other'); self.store.relation.return_value = {'status': 'war'}; result = self.command('conquer')
        self.store.relation.return_value = {'status': 'neutral'}
        end(result, 'Conquista não concluída, porque a custódia, o local do núcleo ou a guerra mudou.')
        start('actor'); mine, theirs = self.actor.id, self.other.id
        result = self.command('offer', recipient_id=str(theirs))
        self.command('accept', actor=self.other, operation_id=result['operation_id'])
        self.assertEqual(self.told(), [(mine, 'Transferência concluída: bia aceitou.')])
        start('actor'); result = self.command('rebuild', module_ids=self.modules())
        for _ in range(2): self.command('cancel', operation_id=result['operation_id'], key='cancel')
        self.finish(result)
        self.assertEqual(self.told(), [(self.actor.id, 'Reconstrução cancelada por você.')])
        start('other'); third = m.Empire(id=uuid4(), universe_id=self.actor.universe_id, protection_ended_at=utc(1))
        self.rows[m.Empire, third.id] = third
        self.command('offer', actor=self.other, recipient_id=str(third.id))
        self.store.relation.return_value = {'status': 'war'}; self.command('conquer')
        self.assertEqual(self.told(), [(self.other.id, 'Transferência encerrada: ele não pode mais ser transferido.')])

    def test_claim_is_timed_replayed_once_and_conflicting_key_is_rejected(self):
        result = self.command('claim', key='claim')
        self.assertEqual(result, self.command('claim', key='claim'))
        self.assertIsNone(self.row.custodian_empire_id)
        self.assertGreater(result['complete_at'], self.e.state.last_updated)
        with self.assertRaisesRegex(DataValidationError, 'conflitante'):
            self.command('offer', key='claim', recipient_id=str(self.other.id))
        op = self.finish(result)
        self.assertEqual(op.status, 'completed')
        self.assertEqual(self.row.custodian_empire_id, self.actor.id)
        self.assertEqual(self.row.custody_version, 1)
        self.assertEqual(sum(model is m.StellarLedger for model, _ in self.rows), 2)

    def test_stabilization_presence_deep_space_and_existing_claims_are_enforced(self):
        self.row.payload = {**self.row.payload, 'defeated_at': 1000}
        with self.assertRaisesRegex(DataValidationError, 'estabilização'):
            self.command('claim')
        self.row.payload = {**self.row.payload, 'defeated_at': -86400}
        self.e.state.ships.clear()
        with self.assertRaisesRegex(DataValidationError, 'naves militares'):
            self.command('claim')
        self.row.planet_id = None
        with self.assertRaisesRegex(DataValidationError, 'espaço profundo'):
            self.command('claim')

    def test_hostile_real_stellar_contest_terminates_without_transfer_and_allows_manual_retry(self):
        result = self.command('claim')
        rival = m.StellarUnit(id=uuid4(), empire_id=self.other.id, universe_id=self.actor.universe_id,
            planet_id=self.planet.id, system_id=self.system.id, state='operational',
            payload={'hp': 100, 'subsystems': dict.fromkeys(stellar.MODULE_KINDS, 1)})
        self.rows[m.StellarUnit, rival.id] = rival
        self.store.relation.return_value = {'status': 'war'}
        self.assertEqual(self.finish(result).status, 'contested')
        self.assertIsNone(self.row.custodian_empire_id)
        self.rows.pop((m.StellarUnit, rival.id))
        retry = self.command('claim')
        self.assertNotEqual(result['operation_id'], retry['operation_id'])
        self.assertGreater(retry['complete_at'], self.e.state.last_updated)

    def test_loss_of_military_presence_does_not_leave_pending_claim(self):
        result = self.command('claim')
        self.e.state.ships.clear()
        self.assertEqual(self.finish(result).status, 'failed')
        self.assertIsNone(self.row.custodian_empire_id)

    def due_attack(self, due_at, order_id, stellar_unit=False):
        fleet = m.Fleet(id=uuid4(), empire_id=self.other.id, status='TRANSIT',
            x=9, y=9, destination_x=self.system.x, destination_y=self.system.y)
        self.rows[m.Fleet, fleet.id] = fleet
        order = m.UniverseOrder(id=order_id, universe_id=self.actor.universe_id,
            empire_id=self.other.id, kind='stargrave_travel' if stellar_unit else 'mission',
            due_at=utc(due_at), resolved=False, payload={
                'mission': 'attack' if stellar_unit else 'ATTACK',
                'target_planet_id' if stellar_unit else 'target': str(self.planet.id),
                'fleet_id': str(fleet.id)})
        if stellar_unit:
            rival = m.StellarUnit(id=uuid4(), universe_id=self.actor.universe_id, empire_id=self.other.id,
                state='transit', planet_id=None, system_id=uuid4(), payload={
                    'hp': 5000, 'active_order_id': str(order.id),
                    'subsystems': dict.fromkeys(stellar.MODULE_KINDS, 1000)})
            self.rows[m.StellarUnit, rival.id] = rival
            order.payload = {**order.payload, 'unit_id': str(rival.id)}
        else:
            ship = m.Ship(id=uuid4(), empire_id=self.other.id, hull_id='leviathan_hull', ready_at=utc(1))
            link = m.FleetShip(fleet_id=fleet.id, empire_id=self.other.id, ship_id=ship.id)
            self.rows[m.Ship, ship.id], self.rows[m.FleetShip, ship.id] = ship, link
        self.rows[m.UniverseOrder, order.id] = order
        self.store.relation.return_value = {'status': 'war'}
        return order

    def test_due_real_hostile_fleet_or_stellar_arrival_contests_for_both_uuid_orders(self):
        for stellar_unit in (False, True):
            for attack_first in (False, True):
                with self.subTest(stellar=stellar_unit, attack_first=attack_first):
                    self.setUp()
                    result = self.command('claim')
                    claim = next(row for (model, _), row in self.rows.items()
                                 if model is m.UniverseOrder and row.kind == 'stellar_custody')
                    attack_id = UUID(int=1 if attack_first else (1 << 128) - 1)
                    self.assertEqual(attack_id.int < claim.id.int, attack_first)
                    self.due_attack(result['complete_at'], attack_id, stellar_unit)
                    op = self.finish(result)
                    self.assertEqual(op.status, 'contested')
                    self.assertIsNone(self.row.custodian_empire_id)
                    self.assertEqual(self.row.state, 'sealed_wreck')
                    self.assertFalse(any(row.effect == 'custody' for (model, _), row in self.rows.items()
                                         if model is m.StellarLedger))

    def test_real_battle_before_or_after_claim_due_never_awards_custody_ahead_of_hostilities(self):
        from starz.persistent.combat import resolve_battle
        for attack_first in (False, True):
            with self.subTest(attack_first=attack_first):
                self.setUp()
                result = self.command('claim')
                attack = self.due_attack(result['complete_at'], UUID(int=1 if attack_first else (1 << 128) - 1))
                attacker = combat_fixture.engine(self.catalog, str(uuid4()))
                for index in range(48):
                    combat_fixture.ship(attacker, 'leviathan_hull', 'attacker-' + str(index))
                if attack_first:
                    resolve_battle(attacker, list(attacker.state.ships), self.e, str(self.planet.id))
                    attack.resolved = True
                op = self.finish(result)
                if not attack_first:
                    resolve_battle(attacker, list(attacker.state.ships), self.e, str(self.planet.id))
                    attack.resolved = True
                self.assertIn(op.status, ('contested', 'failed'))
                self.assertIsNone(self.row.custodian_empire_id)

    def test_arrival_needs_due_alive_real_actor_membership_destination_and_war(self):
        for invalid in ('future', 'dead', 'missing_fleet', 'empty_fleet', 'wrong_planet', 'peace', 'resolved'):
            with self.subTest(invalid=invalid):
                self.setUp()
                order = self.due_attack(self.e.state.last_updated, uuid4())
                if invalid == 'future':
                    order.due_at = utc(self.e.state.last_updated + 1)
                elif invalid == 'dead':
                    ids = [str(ship.id) for (model, _), ship in self.rows.items() if model is m.Ship]
                    self.rows[m.EmpireProgress, self.other.id] = m.EmpireProgress(
                        empire_id=self.other.id, payload={'ship_health': dict.fromkeys(ids, 0)})
                elif invalid == 'missing_fleet':
                    self.rows.pop((m.Fleet, UUID(order.payload['fleet_id'])))
                elif invalid == 'empty_fleet':
                    for key in [key for key in self.rows if key[0] is m.FleetShip]:
                        self.rows.pop(key)
                elif invalid == 'wrong_planet':
                    order.payload = {**order.payload, 'target': str(uuid4())}
                elif invalid == 'peace':
                    self.store.relation.return_value = {'status': 'neutral'}
                else:
                    order.resolved = True
                self.assertFalse(custody.contested(self.store, self.session, self.actor, self.e, self.row))

    def test_offer_cannot_immunize_core_from_authorized_conquest_in_either_order(self):
        for offer_first in (False, True):
            with self.subTest(offer_first=offer_first):
                self.setUp()
                recipient = m.Empire(id=uuid4(), universe_id=self.actor.universe_id, protection_ended_at=utc(1))
                self.rows[m.Empire, recipient.id] = recipient
                self.row.custodian_empire_id = self.other.id
                self.store.relation.side_effect = lambda session, a, b: {
                    'status': 'war' if {a, b} == {self.actor.id, self.other.id} else 'neutral'}
                offered = None
                if offer_first:
                    offered = self.command('offer', actor=self.other, recipient_id=str(recipient.id))
                conquered = self.command('conquer')
                if offered:
                    old = self.rows[m.StellarOperation, UUID(offered['operation_id'])]
                    self.assertEqual(old.status, 'cancelled')
                    with self.assertRaises(DataValidationError):
                        self.command('accept', actor=recipient, operation_id=offered['operation_id'])
                else:
                    with self.assertRaises(DataValidationError):
                        self.command('offer', actor=self.other, recipient_id=str(recipient.id))
                active = [op for (model, _), op in self.rows.items()
                          if model is m.StellarOperation and op.status in custody.ACTIVE]
                self.assertEqual([str(op.id) for op in active], [conquered['operation_id']])
                self.assertEqual(self.row.custodian_empire_id, self.other.id)
                self.finish(conquered)
                self.assertEqual(self.row.custodian_empire_id, self.actor.id)

    def test_only_authorized_conquest_can_supersede_unaccepted_offer(self):
        for invalid in ('peace', 'no_ships', 'unstable', 'wrong_owner', 'working_destination'):
            with self.subTest(invalid=invalid):
                self.setUp()
                recipient = m.Empire(id=uuid4(), universe_id=self.actor.universe_id, protection_ended_at=utc(1))
                self.rows[m.Empire, recipient.id] = recipient
                self.row.custodian_empire_id = self.other.id
                offer = self.command('offer', actor=self.other, recipient_id=str(recipient.id))
                old = self.rows[m.StellarOperation, UUID(offer['operation_id'])]
                self.store.relation.return_value = {'status': 'war'}
                if invalid == 'peace':
                    self.store.relation.return_value = {'status': 'neutral'}
                elif invalid == 'no_ships':
                    self.e.state.ships.clear()
                elif invalid == 'unstable':
                    self.row.payload = {**self.row.payload, 'defeated_at': self.e.state.last_updated}
                elif invalid == 'wrong_owner':
                    self.planet.empire_id = self.other.id
                else:
                    old.kind, old.status = 'decommission', 'working'
                with self.assertRaises(DataValidationError):
                    self.command('conquer')
                self.assertEqual(old.status, 'working' if invalid == 'working_destination' else 'offered')

    def test_conquest_needs_war_and_its_own_window(self):
        self.row.custodian_empire_id = self.other.id
        with self.assertRaisesRegex(DataValidationError, 'guerra'):
            self.command('conquer')
        self.store.relation.return_value = {'status': 'war'}
        result = self.command('conquer')
        self.assertEqual(self.row.custodian_empire_id, self.other.id)
        self.finish(result)
        self.assertEqual(self.row.custodian_empire_id, self.actor.id)

    def test_t39_third_empire_cannot_accept_cancel_or_claim_another_offer(self):
        third = m.Empire(id=uuid4(), universe_id=self.actor.universe_id, protection_ended_at=utc(1))
        self.rows[m.Empire, third.id] = third
        self.row.custodian_empire_id = self.actor.id
        key = uuid4().hex
        offered = self.command('offer', recipient_id=str(self.other.id), key=key)
        operation = self.rows[m.StellarOperation, UUID(offered['operation_id'])]
        before_ids = set(self.rows)
        before_payload = deepcopy(self.row.payload)
        before_stocks = deepcopy(self.e.state.stocks)
        before_core_stocks = deepcopy(self.row.stocks)
        before_version = self.row.custody_version
        for action in ('accept', 'cancel', 'claim', 'conquer', 'offer'):
            with self.subTest(action=action):
                with self.assertRaises(DataValidationError):
                    self.command(action, actor=third, operation_id=offered['operation_id'],
                                 recipient_id=str(self.other.id), key=key)
                self.assertEqual(self.row.custodian_empire_id, self.actor.id)
                self.assertEqual(self.row.custody_version, before_version)
                self.assertEqual(self.row.payload, before_payload)
                self.assertEqual(self.row.stocks, before_core_stocks)
                self.assertEqual(self.e.state.stocks, before_stocks)
                self.assertEqual(operation.status, 'offered')
                self.assertEqual(set(self.rows), before_ids)
                self.assertFalse(any(model is m.StellarLedger for model, _ in self.rows))

    def test_cession_requires_acceptance_peace_and_grants_only_core_pickup(self):
        self.row.custodian_empire_id = self.actor.id
        offered = self.command('offer', recipient_id=str(self.other.id))
        self.assertEqual(self.row.custodian_empire_id, self.actor.id)
        with self.assertRaises(DataValidationError):
            self.command('accept', operation_id=offered['operation_id'])
        self.store.relation.return_value = {'status': 'war'}
        with self.assertRaisesRegex(DataValidationError, 'fora de guerra'):
            self.command('accept', actor=self.other, operation_id=offered['operation_id'])
        self.store.relation.return_value = {'status': 'neutral'}
        before = self.row.planet_id, self.row.system_id, dict(self.row.stocks)
        result = self.command('accept', actor=self.other, operation_id=offered['operation_id'])
        self.assertEqual(result['status'], 'completed')
        self.assertEqual(self.row.custodian_empire_id, self.other.id)
        self.assertEqual(before, (self.row.planet_id, self.row.system_id, self.row.stocks))
        self.assertEqual(self.row.payload['withdrawal_grant'], {
            'recipient_id': str(self.other.id), 'sender_id': str(self.actor.id),
            'planet_id': str(self.planet.id), 'custody_version': 1})

    def test_rebuild_consumes_five_local_paid_modules_preserving_original_history_and_identity(self):
        self.row.custodian_empire_id = self.actor.id
        self.row.empire_id = self.other.id
        self.row.payload['original_owner_id'] = str(self.other.id)
        original = self.row.id, self.row.source_id, self.row.project_id
        modules = self.modules()
        result = self.command('rebuild', module_ids=modules)
        self.assertTrue(all(self.rows[m.StellarModule, UUID(key)].status == 'committed' for key in modules))
        self.assertEqual(self.row.state, 'rebuilding')
        self.finish(result)
        self.assertEqual((self.row.id, self.row.source_id, self.row.project_id), original)
        self.assertEqual(self.row.empire_id, self.actor.id)
        self.assertEqual(self.row.payload['original_owner_id'], str(self.other.id))
        self.assertEqual(self.row.state, 'operational')
        self.assertEqual(self.row.payload['energy'], 0)
        self.assertNotIn('defeated_at', self.row.payload)
        self.assertEqual((self.row.payload['hp'], self.row.payload['shield'], self.row.payload['subsystems']),
                         (160_000, 40_000, dict.fromkeys(stellar.MODULE_KINDS, 12_000)))
        self.assertTrue(all(self.rows[m.StellarModule, UUID(key)].status == 'consumed' for key in modules))

    def test_cancel_rebuild_releases_unconsumed_modules_without_refund(self):
        self.row.custodian_empire_id = self.actor.id
        modules = self.modules()
        result = self.command('rebuild', module_ids=modules)
        before = dict(self.e.state.stocks)
        cancelled = self.command('cancel', operation_id=result['operation_id'], key='cancel')
        self.assertEqual(cancelled, self.command('cancel', operation_id=result['operation_id'], key='cancel'))
        self.assertEqual(cancelled['status'], 'cancelled')
        self.assertEqual(self.row.state, 'sealed_wreck')
        self.assertEqual(self.e.state.stocks, before)
        self.assertTrue(all(self.rows[m.StellarModule, UUID(key)].status == 'ready' and
                            self.rows[m.StellarModule, UUID(key)].operation_id is None for key in modules))
        self.finish(result)
        self.assertEqual(self.row.state, 'sealed_wreck')

    def test_factory_origin_does_not_authorize_remote_module_consumption(self):
        self.row.custodian_empire_id = self.actor.id
        modules = self.modules()
        self.rows[m.StellarModule, UUID(modules[0])].current_planet_id = uuid4()
        with self.assertRaisesRegex(DataValidationError, 'planeta autorizado'):
            self.command('rebuild', module_ids=modules)

    def test_relic_recovery_uses_paid_original_modules_once_and_never_creates_fuel(self):
        self.row.custodian_empire_id = self.actor.id
        for identity in self.modules():
            module = self.rows[m.StellarModule, UUID(identity)]
            module.status, module.project_id = 'consumed', self.row.project_id
            self.rows[m.UniverseOrder, module.manufacture_order_id] = m.UniverseOrder(
                id=module.manufacture_order_id, kind='stellar_module', payload={'cost': dict(stellar.MODULE_COST)})
        before = dict(self.e.state.stocks)
        result = self.command('decommission')
        with patch('starz.persistent.stellar_custody.load', return_value=deepcopy(self.e.state)):
            self.finish(result)
        self.assertEqual(self.row.state, 'sealed_relic')
        self.assertEqual(self.row.payload['energy'], 0)
        self.assertEqual(self.e.state.stocks['refined_alloy'] - before['refined_alloy'], stellar.MODULE_COST['refined_alloy'] * 5 * .25)
        self.assertEqual(self.e.state.stocks['components'] - before['components'], stellar.MODULE_COST['components'] * 5 * .25)
        self.assertNotIn('fusion_fuel', self.e.state.stocks.keys() - before.keys())
        op = self.rows[m.StellarOperation, UUID(result['operation_id'])]
        after = dict(self.e.state.stocks)
        custody._salvage(self.session, op, self.row, self.e, self.e.state.last_updated)
        self.assertEqual(self.e.state.stocks, after)
        with self.assertRaisesRegex(DataValidationError, 'núcleo selado'):
            self.command('decommission')

    def test_historical_owner_view_has_roles_but_no_private_payload_stocks_or_offers(self):
        self.row.custodian_empire_id = self.other.id
        self.row.stocks = {'fusion_fuel': 13}
        self.row.payload['private_enemy_technology'] = 'must-not-leak'
        views = custody.unit_views(self.session, self.actor, self.e)
        view = next(item for item in views if item['id'] == str(self.row.id))
        self.assertNotIn('payload', view)
        self.assertNotIn('stocks', view)
        self.assertNotIn('must-not-leak', json.dumps(view))
        self.assertTrue(view['roles']['historical_owner'])
        self.assertFalse(view['roles']['custodian'])
        self.assertTrue(view['roles']['controller'])
        self.assertTrue(view['requires_server_validation'])

    def test_historical_non_custodian_cannot_track_unknown_recipient_orbit(self):
        self.row.custodian_empire_id = self.other.id
        self.planet.empire_id = self.other.id
        self.system.x, self.system.y = 91, 92
        self.e.state.system_knowledge.clear()
        view = custody.unit_views(self.session, self.actor, self.e)[0]
        self.assertEqual(view['location_status'], 'UNKNOWN')
        self.assertIsNone(view['system_id'])
        self.assertIsNone(view['planet_id'])
        self.assertEqual(view['id'], str(self.row.id))
        self.assertEqual(view['source_id'], str(self.source.id))
        self.assertTrue(view['roles']['historical_owner'])
        self.assertNotIn('stocks', view)
        self.e.state.system_knowledge['91:92'] = self.e.state.last_updated
        known = custody.unit_views(self.session, self.actor, self.e)[0]
        self.assertEqual(known['location_status'], 'KNOWN')
        self.assertEqual(known['system_id'], str(self.system.id))
        self.assertEqual(known['planet_id'], str(self.planet.id))
        recipient = combat_fixture.engine(self.catalog, str(self.planet.id))
        authorized = custody.unit_views(self.session, self.other, recipient)[0]
        self.assertEqual(authorized['location_status'], 'KNOWN')
        self.assertEqual(authorized['planet_id'], str(self.planet.id))
        self.assertTrue(authorized['roles']['custodian'])

    def test_received_unaccepted_offer_selects_core_without_private_data_or_unknown_location(self):
        self.row.custodian_empire_id = self.actor.id
        offered = self.command('offer', recipient_id=str(self.other.id))
        self.system.x, self.system.y = 91, 92
        self.row.stocks = {'fusion_fuel': 30}
        self.row.payload['private_technology'] = 'must-not-leak'
        recipient = combat_fixture.engine(self.catalog, str(uuid4()))
        recipient.state.system_knowledge.clear()
        view = custody.unit_views(self.session, self.other, recipient)[0]
        query = self.session.scalars.call_args.args[0]
        sql, params = str(query), query.compile().params.values()
        self.assertIn('stellar_unit.id IN (SELECT stellar_operation.unit_id', sql)
        self.assertIn('stellar_operation.universe_id', sql)
        self.assertIn('stellar_operation.recipient_id', sql)
        self.assertIn(self.other.id, params)
        self.assertIn('offer', params)
        self.assertIn('offered', params)
        self.assertEqual(view['id'], str(self.row.id))
        self.assertEqual(view['state'], 'sealed_wreck')
        self.assertEqual(view['location_status'], 'UNKNOWN')
        self.assertIsNone(view['system_id'])
        self.assertIsNone(view['planet_id'])
        self.assertFalse(any(view['roles'].values()))
        for key in ('hp', 'integrity', 'stocks', 'payload', 'technology'):
            self.assertNotIn(key, view)
        self.assertNotIn('must-not-leak', json.dumps(view))
        self.assertEqual(self.row.custodian_empire_id, self.actor.id)
        self.assertEqual(self.rows[m.StellarOperation, UUID(offered['operation_id'])].status, 'offered')

    def test_ledger_provenance_is_once_and_rejects_conflicting_reuse(self):
        result = self.command('claim')
        op = self.rows[m.StellarOperation, UUID(result['operation_id'])]
        self.assertTrue(custody.record_effect(self.session, op, 'event', 'debit', {'components': 2}, 1000))
        self.assertFalse(custody.record_effect(self.session, op, 'event', 'debit', {'components': 2}, 1000))
        with self.assertRaisesRegex(DataValidationError, 'conflitante'):
            custody.record_effect(self.session, op, 'event', 'debit', {'components': 3}, 1000)

    def test_held_operation_view_exposes_safe_reason_and_only_actor_fleet(self):
        result = self.command('claim')
        op = self.rows[m.StellarOperation, UUID(result['operation_id'])]
        op.kind, op.status = 'withdraw', 'returning'
        op.payload = {**op.payload, 'held_reason': 'no_safe_owned_anchor', 'fleet_id': str(uuid4()),
                      'private_transport_manifest': {'technology': 'must-not-leak'}}
        owner_view = custody._view(op, self.actor.id)
        recipient_view = custody._view(op, self.other.id)
        self.assertEqual(owner_view['held_reason'], 'no_safe_owned_anchor')
        self.assertEqual(owner_view['fleet_id'], op.payload['fleet_id'])
        self.assertNotIn('fleet_id', recipient_view)
        self.assertNotIn('must-not-leak', json.dumps(owner_view))

    def test_t48_downgrade_guard_and_empty_schema(self):
        migration = runpy.run_path('migrations/versions/d06f00000001_stellar_custody.py')
        operations = MagicMock()
        migration['downgrade'].__globals__['op'] = operations
        operations.get_bind.return_value.scalar.return_value = True
        with self.assertRaisesRegex(RuntimeError, 'preserve operations'):
            migration['downgrade']()
        operations.drop_table.assert_not_called()
        sql = str(operations.get_bind.return_value.scalar.call_args.args[0])
        for table in ('stellar_source', 'stellar_project', 'stellar_module', 'stellar_unit', 'stellar_operation', 'stellar_ledger'):
            self.assertIn('FROM ' + table, sql)
        self.assertIn('CORE_PICKUP', sql)
        operations.get_bind.return_value.scalar.return_value = False
        migration['downgrade']()
        self.assertEqual([call.args[0] for call in operations.drop_table.call_args_list],
                         ['stellar_ledger', 'stellar_operation'])


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated custody PostgreSQL required')
class CustodyPersistence(unittest.TestCase):
    # Own-planet eligibility cannot make two foreign empires eligible at once (full T33 is not covered).
    @classmethod
    def setUpClass(cls):
        pass

    @classmethod
    def tearDownClass(cls):
        pass

    def setUp(self):
        construction.StargraveOperations.setUpClass.__func__(type(self))

    def tearDown(self):
        construction.StargraveOperations.tearDownClass.__func__(type(self))

    prepare = construction.StargraveOperations.prepare
    commission = construction.StargraveOperations.commission

    def act(self, store, actor, unit_id, action, planet_id=None, **extra):
        data = {'unit_id': unit_id, 'action': action, 'idempotency_key': uuid4().hex, **extra}
        return store.transaction(actor, lambda session, empire, e: custody.command(store, session, empire, e, data),
                                 planet_id=planet_id)

    def wreck(self):
        """Synthetic wreck after paid construction, for isolated custody/transport rules only."""
        store, now, a, b, project, unit = self.commission()
        home = store.run(a, lambda e: e.state.planet_id)
        ship = store.run(a, lambda e: e.build_ship('vanguard_hull', now=e.state.last_updated))
        now[0] = ship['ready_at']; store.tick()
        with Session(self.db) as session, session.begin():
            store.lock(session)
            row = session.get(m.StellarUnit, UUID(unit))
            planet = session.get(m.Planet, UUID(home))
            row.planet_id, row.system_id, row.state = planet.id, planet.system_id, 'sealed_wreck'
            row.payload = {**row.payload, 'hp': 0, 'shield': 0, 'energy': 0,
                           'defeated_at': now[0] - custody.STABILIZATION_SECONDS}
        return store, now, a, b, project, unit, home

    def test_paid_construction_real_move_conventional_defeat_claim_and_relic(self):
        from starz.persistent.stargrave import command as military_command
        store, now, a, b, project, unit_id = self.commission()
        home = store.run(a, lambda e: e.state.planet_id)
        move = store.transaction(a, lambda session, actor, e: military_command(store, session, actor, e,
            {'action': 'move', 'unit_id': unit_id, 'target_planet_id': home, 'idempotency_key': uuid4().hex}))
        now[0] = move['arrival_at']; store.tick()
        with Session(self.db) as session, session.begin():
            row = session.get(m.StellarUnit, UUID(unit_id))
            row.payload = {**row.payload, 'hp': 5000, 'shield': 2000}  # What earlier battles left.
        def conventional_fleet(e):
            e.state.population_total = 5000
            e.state.districts.update(civil_district=50, solar_field=100, orbital_shipyard=48)
            e.state.stocks.update(refined_alloy=10000000, components=10000000, fusion_fuel=100000)
            e.state.universe['levels']['containment_warfare'] = 0
            return [e.build_ship('leviathan_hull', 'nuclear_drive', 'fusion_fuel',
                                 now=e.state.last_updated)['id'] for _ in range(48)]
        ships = store.run(b, conventional_fleet)
        now[0]+=350000; store.tick()
        store.transaction(b, lambda session, actor, e: store.diplomacy(session, actor, e, str(a), 'war'))
        attack = store.transaction(b, lambda session, actor, e: store.dispatch(session, actor, e,
            {'mission': 'ATTACK', 'ship_ids': ships, 'target_planet_id': home, 'cargo': {}, 'x': 0, 'y': 0}))
        now[0] = attack['arrival_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            wreck = session.get(m.StellarUnit, UUID(unit_id))
            self.assertEqual(wreck.state, 'sealed_wreck')
            self.assertEqual(wreck.payload['hp'], 0)
            defeated_at = wreck.payload['defeated_at']
            self.assertIsNone(wreck.custodian_empire_id)
        battles = store.run(b, lambda e: e.state.universe['battles'])
        self.assertEqual(len(battles), 1)
        self.assertLessEqual(len(battles[0]['rounds']), 6)
        # Rebuild an actual local military ship after losses; no fixture grants custody.
        guard = store.run(a, lambda e: e.build_ship('vanguard_hull', now=e.state.last_updated))
        now[0] = max(guard['ready_at'], defeated_at + custody.STABILIZATION_SECONDS)
        store.tick()
        claim = self.act(store, a, unit_id, 'claim')
        now[0] = claim['complete_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            self.assertEqual(session.get(m.StellarUnit, UUID(unit_id)).custodian_empire_id, a)
        relic = self.act(store, a, unit_id, 'decommission')
        now[0] = relic['complete_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            final = session.get(m.StellarUnit, UUID(unit_id))
            self.assertEqual(final.state, 'sealed_relic')
            self.assertEqual(final.payload['energy'], 0)
            self.assertEqual(str(final.source_id), project['source_id'])
            self.assertEqual(str(final.project_id), project['project_id'])
            self.assertIsNotNone(session.get(m.StellarSource, final.source_id).removed_at)
            recovery = list(session.scalars(select(m.StellarLedger).where(
                m.StellarLedger.unit_id == final.id, m.StellarLedger.event_key == 'salvage')))
            self.assertEqual(len(recovery), 1)
            self.assertEqual(recovery[0].payload['resources'], {key: value * 5 * .25 for key, value in stellar.MODULE_COST.items()})
        # The line of the relic does not take back what was recovered.
        read = lambda empire: store.run(empire, lambda e: ([r['message'] for r in e.state.universe['reports'] if 'do núcleo em' in r['message']], e.state.stocks['components']))
        place = store.run(a, lambda e: f'{e.system().planet.name} ({e.state.system_x}:{e.state.system_y})')
        lines, components = read(a)
        self.assertEqual(lines, [f'Selagem do núcleo em {place} concluída: ele agora é uma relíquia.', f'Reivindicação do núcleo em {place} concluída: a custódia é sua.'])
        self.assertGreaterEqual(components, stellar.MODULE_COST['components'] * 5 * .25)
        self.assertEqual(read(b)[0], [])
        with self.assertRaises(DataValidationError):
            self.act(store, a, unit_id, 'decommission')

    def test_actual_tick_claim_cession_private_views_and_cancel_replay(self):
        store, now, a, b, project, unit, home = self.wreck()
        key = uuid4().hex
        request = {'action': 'claim', 'unit_id': unit, 'idempotency_key': key}
        result = store.transaction(a, lambda s, actor, e: custody.command(store, s, actor, e, request))
        self.assertEqual(result, store.transaction(a, lambda s, actor, e: custody.command(store, s, actor, e, request)))
        now[0] = result['complete_at']; store.tick(); store.tick()
        offered = self.act(store, a, unit, 'offer', recipient_id=str(b))
        received = store.transaction(b, lambda s, actor, e: custody.snapshot(s, actor, e))
        descriptor = next(row for row in received['units'] if row['id'] == unit)
        self.assertEqual(descriptor['state'], 'sealed_wreck')
        self.assertFalse(descriptor['roles']['custodian'])
        self.assertTrue(any(op['operation_id'] == offered['operation_id'] and op['status'] == 'offered'
                            for op in received['operations']))
        for key in ('hp', 'integrity', 'stocks', 'payload', 'technology'):
            self.assertNotIn(key, descriptor)
        self.act(store, b, unit, 'accept', operation_id=offered['operation_id'])
        old_view = store.transaction(a, lambda s, actor, e: custody.snapshot(s, actor, e))
        new_view = store.transaction(b, lambda s, actor, e: custody.snapshot(s, actor, e))
        old_unit = next(row for row in old_view['units'] if row['id'] == unit)
        new_unit = next(row for row in new_view['units'] if row['id'] == unit)
        self.assertNotIn('payload', old_unit)
        self.assertNotIn('stocks', old_unit)
        self.assertTrue(new_unit['roles']['custodian'])
        self.assertFalse(old_unit['roles']['custodian'])
        self.assertIn('stocks', new_unit)
        with Session(self.db) as session:
            row = session.get(m.StellarUnit, UUID(unit))
            self.assertEqual(row.empire_id, a)
            self.assertEqual(row.custodian_empire_id, b)
            self.assertEqual(str(row.planet_id), home)
            self.assertEqual(str(row.project_id), project['project_id'])
            self.assertEqual(row.payload['withdrawal_grant']['recipient_id'], str(b))

    def test_t39_postgres_third_party_cannot_change_custody(self):
        store, now, a, b, project, unit, home = self.wreck()
        with Session(self.db) as session, session.begin():
            store.lock(session)
            c = store.create_player(session, 'custody-third-' + uuid4().hex[:12]).id
            self.assertEqual(session.get(m.Empire, c).universe_id, session.get(m.Empire, a).universe_id)
            self.assertEqual(session.get(m.Empire, b).universe_id, session.get(m.Empire, a).universe_id)
        claim = self.act(store, a, unit, 'claim')
        now[0] = claim['complete_at']; store.tick()
        offer = self.act(store, a, unit, 'offer', recipient_id=str(b))

        def snapshot():
            with Session(self.db) as session:
                row = session.get(m.StellarUnit, UUID(unit))
                return (row.custodian_empire_id, row.custody_version, deepcopy(row.stocks),
                        deepcopy(row.payload),
                        *[sorted((tuple(r) for r in session.execute(select(model.__table__))), key=repr)
                          for model in (m.StellarOperation, m.StellarLedger, m.PlanetStock, m.UniverseOrder)])

        before = snapshot()
        self.assertEqual(before[0], a)
        for action in ('accept', 'cancel', 'claim', 'offer'):
            with self.subTest(action=action):
                with self.assertRaises(DataValidationError):
                    self.act(store, c, unit, action, operation_id=offer['operation_id'], recipient_id=str(b))
                self.assertEqual(snapshot(), before)
        result = self.act(store, b, unit, 'accept', operation_id=offer['operation_id'])
        self.assertEqual(result['status'], 'completed')
        with Session(self.db) as session:
            self.assertEqual(session.get(m.StellarUnit, UUID(unit)).custodian_empire_id, b)
            self.assertEqual(session.get(m.StellarOperation, UUID(offer['operation_id'])).status, 'completed')

    def test_t47_authenticated_http_custody_privacy(self):
        import asyncio
        from time import time
        import httpx
        from starz import api
        from starz.persistent.security import password_hash

        store, now, a, b, project, unit, home = self.wreck()
        with Session(self.db) as session, session.begin():
            store.lock(session)
            c = store.create_player(session, 'third_' + uuid4().hex[:12]).id
            names = ['t47' + uuid4().hex[:12] for _ in range(3)]
            encoded = password_hash('synthetic-test-password')
            for actor, name in zip((a, b, c), names):
                session.add(m.PlayerAccount(username=name, password_hash=encoded,
                                            empire_id=actor, created_at=utc(time())))
        claim = self.act(store, a, unit, 'claim')
        now[0] = claim['complete_at']; store.tick()
        offer = self.act(store, a, unit, 'offer', recipient_id=str(b))

        def persistent_state():
            with Session(self.db) as session:
                row = session.get(m.StellarUnit, UUID(unit))
                return (row.custodian_empire_id, row.custody_version, deepcopy(row.payload), deepcopy(row.stocks),
                        *[sorted((tuple(r) for r in session.execute(select(model.__table__))), key=repr)
                          for model in (m.StellarOperation, m.StellarLedger, m.PlanetStock, m.UniverseOrder)])

        async def exercise():
            transport = httpx.ASGITransport(app=api.app)
            clients = [httpx.AsyncClient(transport=transport, base_url='http://test',
                       headers={'x-starz-request': '1'}) for _ in range(3)]
            try:
                for client, name, actor in zip(clients, names, (a, b, c)):
                    response = await client.post('/api/auth/login', json={'username': name, 'password': 'synthetic-test-password'})
                    self.assertEqual(response.status_code, 200, response.text)
                    self.assertEqual(response.json()['empire_id'], str(actor))
                self.assertEqual(len({client.cookies.get('starz_universe_session') for client in clients}), 3)
                views = []
                for client in clients:
                    response = await client.get('/api/universe/stellar/custody')
                    self.assertEqual(response.status_code, 200, response.text)
                    views.append(response.json())
                owner = next(item for item in views[0]['units'] if item['id'] == unit)
                recipient = next(item for item in views[1]['units'] if item['id'] == unit)
                self.assertTrue(owner['roles']['custodian'])
                self.assertIn('stocks', owner)
                self.assertFalse(recipient['roles']['custodian'])
                for field in ('stocks', 'integrity', 'payload', 'technology', 'hp', 'subsystems'):
                    self.assertNotIn(field, recipient)
                self.assertEqual(recipient['location_status'], 'UNKNOWN')
                self.assertIsNone(recipient['system_id'])
                self.assertIsNone(recipient['planet_id'])
                for view in views[:2]:
                    op = next(item for item in view['operations'] if item['operation_id'] == offer['operation_id'])
                    for field in ('payload', 'stocks', 'integrity', 'technology'):
                        self.assertNotIn(field, op)
                self.assertNotIn(unit, json.dumps(views[2]))
                self.assertNotIn(offer['operation_id'], json.dumps(views[2]))
                other = await clients[2].get('/api/universe/stellar')
                self.assertEqual(other.status_code, 200, other.text)
                self.assertNotIn(unit, json.dumps(other.json()))
                before = persistent_state()
                for client in (clients[1], clients[2]):
                    response = await client.get('/api/universe/stellar/custody', params={'planet_id': home})
                    self.assertEqual(response.status_code, 400)
                    self.assertNotIn(unit, response.text)
                for action in ('accept', 'cancel'):
                    response = await clients[2].post('/api/universe/stellar/custody', json={
                        'action': action, 'unit_id': unit, 'operation_id': offer['operation_id'],
                        'idempotency_key': str(uuid4())})
                    self.assertEqual(response.status_code, 400, response.text)
                    self.assertNotIn(offer['operation_id'], response.text)
                self.assertEqual(persistent_state(), before)
            finally:
                for client in clients:
                    await client.aclose()

        with patch.object(api.app.state, 'store', store, create=True):
            asyncio.run(exercise())

    def test_t64_browser_cession_privacy(self):
        import socket
        import subprocess
        import tempfile
        import time
        import urllib.request
        from pathlib import Path
        from starz.persistent.security import password_hash

        store, now, a, b, project, unit, home = self.wreck()
        names = ['t64' + uuid4().hex[:12] for _ in range(3)]
        with Session(self.db) as session, session.begin():
            store.lock(session)
            c = store.create_player(session, names[2]).id
            encoded = password_hash('synthetic-test-password')
            for actor, name in zip((a, b, c), names):
                session.add(m.PlayerAccount(username=name, password_hash=encoded,
                                            empire_id=actor, created_at=utc(time.time())))
        claim = self.act(store, a, unit, 'claim')
        now[0] = claim['complete_at']; store.tick()
        offer = self.act(store, a, unit, 'offer', recipient_id=str(b))

        def custody_state():
            with Session(self.db) as session:
                row = session.get(m.StellarUnit, UUID(unit))
                return (row.custodian_empire_id, row.custody_version, deepcopy(row.payload), deepcopy(row.stocks),
                        *[sorted((tuple(r) for r in session.execute(select(model.__table__))), key=repr)
                          for model in (m.StellarOperation, m.StellarLedger)])

        before = custody_state()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        env = {**os.environ, 'DATABASE_URL': os.environ['PERSISTENT_TEST_DATABASE_URL'],
               'PGOPTIONS': '-csearch_path=' + self.schema,
               'T64_URL': f'http://127.0.0.1:{port}', 'T64_NAMES': json.dumps(names),
               'T64_UNIT': unit, 'T64_OPERATION': offer['operation_id'], 'T64_HOME': home}
        server = subprocess.Popen(['.venv/bin/python', '-m', 'uvicorn', 'starz.api:app',
                                   '--host', '127.0.0.1', '--port', str(port)],
                                  env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(100):
                if server.poll() is not None:
                    self.fail('Servidor isolado encerrou antes de ficar pronto.')
                try:
                    with urllib.request.urlopen(env['T64_URL'] + '/health', timeout=1):
                        break
                except OSError:
                    time.sleep(.1)
            else:
                self.fail('Servidor isolado não ficou pronto.')
            with tempfile.TemporaryDirectory(prefix='starz-t64-') as directory:
                sync = Path(directory)
                env['T64_SYNC'] = directory
                with subprocess.Popen(['node', 'tests/visual-qa/t64-custody.cjs'], env=env,
                                      stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as browser:
                    def wait_for(name):
                        for _ in range(6000):
                            if (sync / name).exists():
                                return
                            if browser.poll() is not None:
                                stdout, stderr = browser.communicate()
                                self.fail(stdout + stderr)
                            time.sleep(.01)
                        browser.kill()
                        self.fail('Tempo esgotado na sincronização do navegador.')
                    try:
                        wait_for('ready')
                        def affected_state():
                            with Session(self.db) as session:
                                return [sorted((tuple(r) for r in session.execute(select(model.__table__))), key=repr)
                                        for model in (m.StellarOperation, m.StellarLedger, m.PlanetStock, m.UniverseOrder)]
                        prior = affected_state()
                        (sync / 'proceed').touch()
                        wait_for('done')
                        self.assertEqual(affected_state(), prior)
                        (sync / 'checked').touch()
                        stdout, stderr = browser.communicate(timeout=30)
                        self.assertEqual(browser.returncode, 0, stdout + stderr)
                    finally:
                        if browser.poll() is None:
                            browser.kill(); browser.wait()
            self.assertEqual(custody_state(), before)
        finally:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill(); server.wait()

    def test_t63_postgres_cross_universe_custody_isolation(self):
        from sqlalchemy import update
        from sqlalchemy.exc import IntegrityError
        from starz.persistent.service import PersistentStore

        store, now, a, b, project, unit, home = self.wreck()
        foreign_id = uuid4()
        other = PersistentStore(self.db, self.catalog, clock=lambda: now[0])
        with Session(self.db) as session, session.begin():
            session.add(m.Universe(id=foreign_id, name='t63-' + uuid4().hex, seed='T63', created_at=utc(now[0])))
        with patch.object(other, 'universe', side_effect=lambda session: session.get(m.Universe, foreign_id)):
            with Session(self.db) as session, session.begin():
                foreign = other.create_player(session, 'foreign_' + uuid4().hex[:12]).id
                self.assertEqual(session.get(m.Empire, foreign).universe_id, foreign_id)
                self.assertNotEqual(session.get(m.Empire, a).universe_id, foreign_id)
            claim = self.act(store, a, unit, 'claim')
            now[0] = claim['complete_at']; store.tick()

            def snapshot():
                with Session(self.db) as session:
                    return [sorted((tuple(r) for r in session.execute(select(model.__table__))), key=repr)
                            for model in (m.StellarSource, m.StellarUnit, m.StellarOperation,
                                          m.StellarLedger, m.UniverseOrder, m.PlanetStock)]

            before = snapshot()
            with self.assertRaises(DataValidationError):
                self.act(store, a, unit, 'offer', recipient_id=str(foreign))
            with self.assertRaises(DataValidationError):
                self.act(store, foreign, unit, 'claim')
            for action in ('claim', 'conquer', 'offer'):
                with self.subTest(action=action), self.assertRaises(DataValidationError):
                    self.act(other, foreign, unit, action, recipient_id=str(b))
            self.assertEqual(snapshot(), before)
            offered = self.act(store, a, unit, 'offer', recipient_id=str(b))
            before = snapshot()
            for action in ('accept', 'cancel'):
                with self.subTest(action=action), self.assertRaises(DataValidationError):
                    self.act(other, foreign, unit, action, operation_id=offered['operation_id'])
            self.assertEqual(snapshot(), before)
            result = self.act(store, b, unit, 'accept', operation_id=offered['operation_id'])
            self.assertEqual(result['status'], 'completed')
            with Session(self.db) as session:
                self.assertEqual(session.get(m.StellarUnit, UUID(unit)).custodian_empire_id, b)
            before = snapshot()

            with Session(self.db) as session:
                core = session.get(m.StellarUnit, UUID(unit))
                operation = session.get(m.StellarOperation, UUID(offered['operation_id']))
                ledger = session.scalar(select(m.StellarLedger).where(m.StellarLedger.unit_id == core.id))
                order = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.empire_id == a,
                                       m.UniverseOrder.kind == 'stellar_custody'))
                core_id, op_id, ledger_id, order_id = core.id, operation.id, ledger.id, order.id
            invalid_updates = (
                (m.StellarUnit, core_id, {'custodian_empire_id': foreign}),
                (m.StellarUnit, core_id, {'universe_id': foreign_id}),
                (m.StellarOperation, op_id, {'recipient_id': foreign}),
                (m.StellarOperation, op_id, {'actor_id': foreign}),
                (m.StellarOperation, op_id, {'universe_id': foreign_id}),
                (m.StellarLedger, ledger_id, {'actor_id': foreign}),
                (m.StellarLedger, ledger_id, {'universe_id': foreign_id}),
                (m.UniverseOrder, order_id, {'universe_id': foreign_id}),
            )
            for model, identity, values in invalid_updates:
                with self.subTest(table=model.__tablename__, values=values), self.assertRaises(IntegrityError):
                    with Session(self.db) as session, session.begin():
                        session.execute(update(model).where(model.id == identity).values(**values))
                        session.rollback()
            self.assertEqual(snapshot(), before)

    def test_t63_order_fk_migration_preserves_valid_orders_and_downgrade(self):
        from alembic import command
        from alembic.config import Config
        from sqlalchemy import inspect, text
        from starz.persistent.service import PersistentStore

        store = PersistentStore(self.db, self.catalog, clock=lambda: 1000)
        with Session(self.db) as session, session.begin():
            empire = store.create_player(session, 'migration_' + uuid4().hex[:12])
            order = m.UniverseOrder(id=uuid4(), universe_id=empire.universe_id, empire_id=empire.id,
                                    kind='migration_test', payload={'preserve': 42}, resolved=True)
            session.add(order); order_id = order.id

        def constraints(connection):
            return {item['name'] for item in inspect(connection).get_foreign_keys('universe_order')}

        def migrate(revision, upgrade):
            config = Config('alembic.ini')
            with self.db.begin() as connection:
                config.attributes['connection'] = connection
                (command.upgrade if upgrade else command.downgrade)(config, revision)

        with self.db.connect() as connection:
            initial = constraints(connection)
            original = tuple(connection.execute(select(m.UniverseOrder.__table__).where(m.UniverseOrder.id == order_id)).one())
            self.assertIn('fk_universe_order_empire_universe', initial)
            self.assertTrue(connection.scalar(text("SELECT convalidated FROM pg_constraint WHERE conname = 'fk_universe_order_empire_universe' AND conrelid = 'universe_order'::regclass")))
        migrate('d06f00000001', False)
        with self.db.connect() as connection:
            self.assertEqual(constraints(connection), initial - {'fk_universe_order_empire_universe'})
        migrate('head', True)
        with self.db.connect() as connection:
            self.assertEqual(constraints(connection), initial)
            self.assertEqual(tuple(connection.execute(select(m.UniverseOrder.__table__).where(m.UniverseOrder.id == order_id)).one()), original)

    def test_t63_order_fk_migration_rejects_inconsistent_existing_order(self):
        from alembic import command
        from alembic.config import Config
        from sqlalchemy import inspect
        from starz.persistent.service import PersistentStore

        config = Config('alembic.ini')
        store = PersistentStore(self.db, self.catalog, clock=lambda: 1000)
        with Session(self.db) as session, session.begin():
            empire = store.create_player(session, 'migration_' + uuid4().hex[:12])
            foreign = m.Universe(id=uuid4(), name='migration_' + uuid4().hex, seed='T63', created_at=utc(1000))
            session.add(foreign); session.flush()
            order = m.UniverseOrder(id=uuid4(), universe_id=empire.universe_id, empire_id=empire.id,
                                    kind='migration_test', payload={'preserve': 42}, resolved=True)
            session.add(order); order_id, foreign_id, empire_id = order.id, foreign.id, empire.id
        with self.db.begin() as connection:
            config.attributes['connection'] = connection
            command.downgrade(config, 'd06f00000001')
        with Session(self.db) as session, session.begin():
            session.get(m.UniverseOrder, order_id).universe_id = foreign_id
        with self.assertRaisesRegex(RuntimeError, 'Inconsistent universe_order empire/universe'):
            with self.db.begin() as connection:
                config.attributes['connection'] = connection
                command.upgrade(config, 'head')
        with Session(self.db) as session:
            order = session.get(m.UniverseOrder, order_id)
            self.assertEqual((order.universe_id, order.empire_id, order.payload),
                             (foreign_id, empire_id, {'preserve': 42}))
            self.assertNotIn('fk_universe_order_empire_universe',
                             {item['name'] for item in inspect(session.connection()).get_foreign_keys('universe_order')})

    def test_same_actor_concurrent_claims_and_destinations_have_one_effect(self):
        store, now, a, b, project, unit, home = self.wreck()
        def claim(_):
            try:
                return self.act(store, a, unit, 'claim')
            except DataValidationError:
                return None
        with ThreadPoolExecutor(2) as pool:
            claims = list(pool.map(claim, range(2)))
        winners = [result for result in claims if result is not None]
        self.assertEqual(len(winners), 1)
        with Session(self.db) as session:
            active = list(session.scalars(select(m.StellarOperation).where(
                m.StellarOperation.unit_id == UUID(unit), m.StellarOperation.status.in_(custody.ACTIVE))))
            self.assertEqual(len(active), 1)
            self.assertIsNone(session.get(m.StellarUnit, UUID(unit)).custodian_empire_id)
        now[0] = winners[0]['complete_at']; store.tick(); store.tick()
        modules = [store.transaction(a, lambda session, actor, e, kind=kind:
            stellar.manufacture(session, actor, e, kind, uuid4().hex)) for kind in stellar.MODULE_KINDS]
        now[0] = max(module['complete_at'] for module in modules); store.tick()
        ids = [module['module_id'] for module in modules]
        def destination(action):
            try:
                return self.act(store, a, unit, action, module_ids=ids if action == 'rebuild' else [])
            except DataValidationError:
                return None
        with ThreadPoolExecutor(2) as pool:
            attempts = list(pool.map(destination, ('rebuild', 'decommission')))
        successful = [result for result in attempts if result is not None]
        self.assertEqual(len(successful), 1)
        winner = successful[0]
        with Session(self.db) as session:
            active = list(session.scalars(select(m.StellarOperation).where(
                m.StellarOperation.unit_id == UUID(unit), m.StellarOperation.status.in_(custody.ACTIVE))))
            self.assertEqual([str(op.id) for op in active], [winner['operation_id']])
        now[0] = winner['complete_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            row = session.get(m.StellarUnit, UUID(unit))
            self.assertEqual(row.state, 'operational' if winner['kind'] == 'rebuild' else 'sealed_relic')
            self.assertEqual(row.custody_version, 2 if winner['kind'] == 'rebuild' else 1)
            ledger = list(session.scalars(select(m.StellarLedger).where(m.StellarLedger.unit_id == row.id)))
            self.assertEqual(sum(entry.effect == 'custody' for entry in ledger), 1)
            self.assertEqual(sum(entry.effect == 'completed' for entry in ledger), 2)
            self.assertEqual(sum(entry.effect == 'consume_module' for entry in ledger),
                             5 if winner['kind'] == 'rebuild' else 0)
            self.assertLessEqual(sum(entry.effect == 'material_recovery' for entry in ledger), 1)
            self.assertEqual(len({entry.event_key for entry in ledger}), len(ledger))

    def test_offer_and_conquest_after_cession_cannot_overwrite_each_other(self):
        store, now, a, b, project, unit, home = self.wreck()
        claim = self.act(store, a, unit, 'claim')
        now[0] = claim['complete_at']; store.tick()
        offered = self.act(store, a, unit, 'offer', recipient_id=str(b))
        self.act(store, b, unit, 'accept', operation_id=offered['operation_id'])
        with Session(self.db) as session, session.begin():
            store.lock(session)
            recipient = store.create_player(session, 'custody_' + uuid4().hex[:12]).id
        store.transaction(a, lambda session, actor, e: store.diplomacy(session, actor, e, str(b), 'war'))
        def compete(action):
            try:
                if action == 'offer':
                    return self.act(store, b, unit, 'offer', recipient_id=str(recipient))
                return self.act(store, a, unit, 'conquer')
            except DataValidationError:
                return None
        with ThreadPoolExecutor(2) as pool:
            attempts = list(pool.map(compete, ('offer', 'conquer')))
        conquests = [result for result in attempts if result is not None and result['kind'] == 'conquer']
        self.assertEqual(len(conquests), 1)
        conquest = conquests[0]
        with Session(self.db) as session:
            row = session.get(m.StellarUnit, UUID(unit))
            self.assertEqual(row.custodian_empire_id, b)
            active = list(session.scalars(select(m.StellarOperation).where(
                m.StellarOperation.unit_id == row.id, m.StellarOperation.status.in_(custody.ACTIVE))))
            self.assertEqual([str(op.id) for op in active], [conquest['operation_id']])
            for result in attempts:
                if result is not None and result['kind'] == 'offer':
                    self.assertEqual(session.get(m.StellarOperation, UUID(result['operation_id'])).status, 'cancelled')
        now[0] = conquest['complete_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            self.assertEqual(session.get(m.StellarUnit, UUID(unit)).custodian_empire_id, a)

    def test_same_tick_real_hostile_attack_cannot_lose_contestation_to_claim_uuid(self):
        for attack_first in (False, True):
            with self.subTest(attack_first=attack_first):
                store, now, a, b, project, unit, home = self.wreck()
                def fleet(e):
                    e.state.population_total = 5000
                    e.state.districts.update(civil_district=50, solar_field=100, orbital_shipyard=48)
                    e.state.stocks.update(refined_alloy=10000000, components=10000000, fusion_fuel=100000)
                    return [e.build_ship('leviathan_hull', 'nuclear_drive', 'fusion_fuel',
                                         now=e.state.last_updated)['id'] for _ in range(48)]
                ships = store.run(b, fleet)
                now[0]+=350000; store.tick()
                store.transaction(b, lambda session, actor, e: store.diplomacy(session, actor, e, str(a), 'war'))
                claim = self.act(store, a, unit, 'claim')
                request = {'mission': 'ATTACK', 'ship_ids': ships, 'target_planet_id': home,
                           'cargo': {}, 'x': 0, 'y': 0}
                preview = store.transaction(b, lambda session, actor, e: store.dispatch(
                    session, actor, e, {**request, 'preview': True}))
                now[0] = claim['complete_at'] - preview['eta_seconds']
                store.tick()
                attack_id = UUID(int=1 if attack_first else (1 << 128) - 1)
                def launch(session, actor, e):
                    # Control only UUID tie ordering; dispatch still prices/pays/schedules the actual mission.
                    with patch('starz.persistent.service.uuid4', side_effect=[uuid4(), attack_id]):
                        return store.dispatch(session, actor, e, request)
                arrival = store.transaction(b, launch)
                self.assertEqual(arrival['arrival_at'], claim['complete_at'])
                with Session(self.db) as session:
                    claim_order = session.scalar(select(m.UniverseOrder).where(
                        m.UniverseOrder.kind == 'stellar_custody', m.UniverseOrder.empire_id == a,
                        m.UniverseOrder.resolved == False))
                    self.assertEqual(attack_id.int < claim_order.id.int, attack_first)
                now[0] = claim['complete_at']; store.tick(); store.tick()
                with Session(self.db) as session:
                    row = session.get(m.StellarUnit, UUID(unit))
                    op = session.get(m.StellarOperation, UUID(claim['operation_id']))
                    self.assertIsNone(row.custodian_empire_id)
                    self.assertIn(op.status, ('contested', 'failed'))
                    self.assertEqual(row.state, 'sealed_wreck')
                    effects = list(session.scalars(select(m.StellarLedger).where(
                        m.StellarLedger.unit_id == row.id, m.StellarLedger.effect == 'custody')))
                    self.assertEqual(effects, [])

    def test_real_colony_transport_then_rebuild_uses_same_core_and_immutable_factory_origin(self):
        store, now, a, b, project, unit_id, home = self.wreck()
        state = store.run(a, lambda e: e.state.to_dict())
        with Session(self.db) as session:
            occupied = {(system.x, system.y) for system in session.scalars(select(m.StarSystem))}
        rules = next(iter(self.catalog.items['colonization'].values()))
        x, y = next((state['system_x'] + dx, state['system_y'] + dy)
                    for dx in range(-4, 5) for dy in range(-4, 5)
                    if (state['system_x'] + dx, state['system_y'] + dy) not in occupied and
                    colonization_viability(generate_system(state['seed'], state['system_x'] + dx,
                                           state['system_y'] + dy, self.catalog).planets[0], rules) == 'VIABLE')
        store.run(a, lambda e: e.state.system_knowledge.update({f'{x}:{y}': now[0]}))
        ways = [ship['id'] for ship in state['ships'] if ship['hull_id'] == 'wayfarer_hull']
        colony_fleet = store.transaction(a, lambda s, actor, e: store.dispatch(s, actor, e,
            {'mission': 'COLONIZE', 'ship_ids': [ways[0]], 'x': x, 'y': y, 'planet_index': 0, 'cargo': {}}))
        now[0] = colony_fleet['arrival_at']; store.tick()
        colony = store.run(a, lambda e: next(planet['id'] for planet in e.state.planets if (planet['x'], planet['y']) == (x, y)))
        # Isolated industrial/defense preconditions; travel, manufacture and reconstruction remain real actions.
        def infrastructure(e):
            e.state.districts.update(solar_field=100, processor=3, orbital_shipyard=2)
            e.state.population_total = 500
            e.state.stocks.update(refined_alloy=1000000, components=1000000, ion_fuel=10000)
        store.run(a, infrastructure, planet_id=colony)
        guard = store.run(a, lambda e: e.build_ship('vanguard_hull', now=e.state.last_updated), planet_id=colony)
        now[0] = guard['ready_at']; store.tick()
        # Place the synthetic defeated fixture at the actual colony; no transport/production result is mocked.
        with Session(self.db) as session, session.begin():
            store.lock(session)
            unit = session.get(m.StellarUnit, UUID(unit_id))
            planet = session.get(m.Planet, UUID(colony))
            unit.system_id, unit.planet_id = planet.system_id, planet.id
            history = deepcopy(session.get(m.StellarProject, unit.project_id).phase_records)
        claim = self.act(store, a, unit_id, 'claim', planet_id=colony)
        now[0] = claim['complete_at']; store.tick()
        modules = [store.transaction(a, lambda s, actor, e, kind=kind: stellar.manufacture(s, actor, e, kind, uuid4().hex))
                   for kind in stellar.MODULE_KINDS]
        now[0] = max(module['complete_at'] for module in modules); store.tick()
        ids = [module['module_id'] for module in modules]
        moved = store.transaction(a, lambda s, actor, e: store.dispatch(s, actor, e, {
            'mission': 'TRANSPORT', 'ship_ids': [ways[1]], 'target_planet_id': colony,
            'module_ids': ids, 'cargo': {}, 'x': x, 'y': y}))
        now[0] = moved['arrival_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            for identity in ids:
                module = session.get(m.StellarModule, UUID(identity))
                self.assertEqual(str(module.origin_planet_id), home)
                self.assertEqual(str(module.current_planet_id), colony)
                self.assertEqual(module.status, 'ready')
        rebuilt = self.act(store, a, unit_id, 'rebuild', planet_id=colony, module_ids=ids)
        now[0] = rebuilt['complete_at']; store.tick(); store.tick()
        with Session(self.db) as session:
            unit = session.get(m.StellarUnit, UUID(unit_id))
            self.assertEqual(unit.state, 'operational')
            self.assertEqual(str(unit.source_id), project['source_id'])
            self.assertEqual(str(unit.project_id), project['project_id'])
            self.assertEqual(session.get(m.StellarProject, unit.project_id).phase_records, history)
            self.assertEqual(unit.payload['energy'], 0)
            for identity in ids:
                module = session.get(m.StellarModule, UUID(identity))
                self.assertEqual(module.status, 'consumed')
                self.assertEqual(str(module.operation_id), rebuilt['operation_id'])
                self.assertIsNone(module.project_id)
                self.assertEqual(str(module.origin_planet_id), home)

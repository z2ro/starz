"""An account starts with nothing built and can always build its base."""
import json
import os
import unittest
from math import ceil
from pathlib import Path

from sqlalchemy.orm import Session

from starz import api
from starz.data import DataValidationError
from starz.db import models as m
from starz.persistent.service import PersistentStore
from starz.progression import LANDED, LANDED_TIME, building_quote, research_quote
from starz.simulation import FIRST_BUILDINGS, Engine
from tests.universe_state import BASE, new_engine, universe_catalog
import guide_probe
import test_empire_lifecycle as sql_fixtures

ADVICE = Path(__file__).parent / 'fixtures' / 'guide-advice.json'
FREE = {'civil_district', 'solar_field', 'ore_extractor', 'processor', 'volatile_well', 'fuel_refinery', 'research_lab', 'orbital_shipyard'}


class Start(unittest.TestCase):
    def setUp(self):
        self.catalog = universe_catalog()
        self.e = new_engine(self.catalog, bare=True)
        self.state = self.e.state

    def build(self, *keys):
        for key in keys:
            self.e.advance(self.e.build(key, self.state.last_updated)['complete_at'])

    def test_nothing_is_built_and_the_people_stocks_and_technology_are_there(self):
        self.assertEqual((self.state.districts, self.state.ships, self.state.fleets, self.state.construction, self.state.defenses['units']), ({}, [], [], [], []))
        self.assertEqual(self.state.stocks, {'raw_ore': 5000, 'volatiles': 3000, 'refined_alloy': 13000, 'components': 3600, 'ion_fuel': 400, 'fusion_fuel': 100})
        self.assertEqual((self.state.population_total, self.state.universe['levels']), (100, {'orbital_engineering': 1}))
        self.assertEqual(self.e.first_session(), [])

    def test_time_gives_and_takes_nothing_from_an_empty_planet(self):
        before = dict(self.state.stocks)
        self.e.advance(30 * 86400)
        self.assertEqual((self.state.stocks, self.state.population_total), (before, 100))

    def test_a_planet_always_has_a_team(self):
        teams = lambda: self.e.capacities()['construction_slots']
        self.assertEqual(teams(), 1)
        for level, expected in ((1, 1), (2, 2), (3, 3)):
            self.state.districts = {'civil_district': level}
            self.assertEqual(teams(), expected)

    def test_the_first_level_of_the_eight_is_free_and_quick_at_home_only(self):
        self.assertEqual(LANDED, FREE)
        colony = new_engine(self.catalog, bare=True)
        colony.state.planet_id = 'colony'
        for key, district in self.catalog.items['districts'].items():
            with self.subTest(key):
                home, away = building_quote(self.catalog, self.state, key), building_quote(self.catalog, colony.state, key)
                price = {r: n for r, n in district.cost.items()}
                self.assertEqual((away['cost'], away['duration'], 'asks_free_capacity' in away), (price, district.duration, False))
                self.assertEqual((home['cost'], home['duration']), ({}, ceil(district.duration * LANDED_TIME)) if key in FREE else (price, district.duration))

    def test_the_second_level_costs_what_it_did_also_while_the_first_is_being_built(self):
        self.state.districts = {'civil_district': 3}
        self.e.build('solar_field', 0)
        quote, field = building_quote(self.catalog, self.state, 'solar_field'), self.catalog.get('districts', 'solar_field')
        self.assertEqual((quote['cost']['refined_alloy'], quote['duration']), (round(field.cost['refined_alloy'] * 1.6), field.duration * 1.4))

    def test_the_price_of_the_screen_is_the_price_of_the_order(self):
        for key in ('solar_field', 'solar_field', 'ore_extractor', 'civil_district'):
            quote, before = api.state_snapshot(self.e)['building_quotes'][key], dict(self.state.stocks)
            self.assertEqual(self.e.build(key, self.state.last_updated)['complete_at'], self.state.last_updated + quote['duration'])
            self.assertEqual({r: before[r] - n for r, n in self.state.stocks.items() if n != before[r]}, quote['cost'])
            self.e.advance(self.state.construction[0]['complete_at'])

    def test_a_demolished_first_level_is_free_again_and_gives_nothing(self):
        self.build('solar_field')
        before = dict(self.state.stocks)
        self.e.demolish('solar_field', self.state.last_updated)
        self.assertEqual((self.state.stocks, building_quote(self.catalog, self.state, 'solar_field')['cost']), (before, {}))

    def test_what_makes_alloy_waits_for_no_energy_and_no_worker_at_its_first_level(self):
        # Without this, one field, a full second district and 752 of alloy were an end: the next field costs 840 and a processor asks for 4 of energy.
        self.state.districts = {'solar_field': 1, 'civil_district': 2, 'ore_extractor': 1}
        self.state.stocks.update(refined_alloy=752)
        self.state.population_total = 1
        self.e.build('processor', 0)
        self.e.advance(self.state.construction[0]['complete_at'])
        with self.assertRaises(DataValidationError):
            self.e.build('processor', self.state.last_updated)
        for key in ('research_lab', 'orbital_shipyard'):
            with self.subTest(key), self.assertRaises(DataValidationError):
                self.e.build(key, self.state.last_updated)

    def test_the_record_has_each_installation_from_its_order(self):
        self.e.build('ore_extractor', 0)
        self.assertEqual(self.e.first_session(), ['ore_extractor'])
        self.state.districts = dict(BASE)
        self.assertEqual(self.e.first_session(), ['ore_extractor'])

    def test_an_installation_outside_the_base_of_the_guide_is_not_written(self):
        self.build('solar_field', 'volatile_well')
        self.assertEqual(set(self.state.universe['first_session']), {'landed', 'solar_field'})

    def test_an_older_record_has_the_base_and_keeps_its_steps(self):
        for record, steps in (({}, []), ({'ship': 1, 'processor': 2, 'research': 3}, ['ship', 'research']), ({'ship': 1, 'processor': 2, 'research': 3, 'mission': 4, 'return': 5}, ['ship', 'research', 'mission', 'return'])):
            self.state.universe['first_session'] = record
            self.assertEqual(self.e.first_session(), [*FIRST_BUILDINGS, *steps])

    def test_a_first_research_says_that_the_laboratory_is_missing(self):
        self.assertEqual(research_quote(self.catalog, self.state, 'energy_engineering')['requirements'], ['Construa o Centro de Pesquisa Planetário, em Instalações.'])
        bare = universe_catalog()
        del bare.items['districts']['research_lab']
        self.assertEqual(research_quote(bare, self.state, 'energy_engineering')['requirements'], ['Capacidade científica Fundamental: 0/1 (cada nível do Instituto de Ciência Fundamental soma 1)'])
        # A later tier asks for more than one laboratory: it still says how much is missing.
        self.assertIn('Capacidade científica Civil: 0/3 ', ' '.join(research_quote(self.catalog, self.state, 'civil_tier_2')['requirements']))
        self.build('solar_field', 'research_lab')
        self.assertEqual(research_quote(self.catalog, self.state, 'energy_engineering')['requirements'], [])


# Moments of players of tests/guide_probe.py, as (player, stop). In each, the guide or Visão geral says something that it says in none of the others.
MOMENTS = (
    (1, 0), (3, 0), (5, 4), (6, 1), (8, 1), (8, 4), (9, 1), (9, 6), (11, 3), (13, 4), (17, 1), (23, 2), (24, 6), (25, 3), (27, 3), (28, 5), (35, 2),
    (35, 3), (36, 0), (36, 4), (37, 5), (38, 3), (43, 2), (49, 3), (49, 4), (50, 1), (52, 4), (54, 4), (54, 6), (61, 5), (70, 4), (70, 6), (79, 1),
    (83, 4), (84, 2), (93, 1), (94, 0), (101, 2), (101, 3), (103, 1), (103, 6), (119, 0), (120, 4), (120, 6), (126, 6), (128, 3), (139, 4), (139, 6),
    (142, 6), (146, 2), (146, 3), (149, 2), (149, 3), (152, 5), (156, 4), (159, 1), (160, 7), (161, 5), (168, 5), (169, 2), (173, 0), (186, 4), (186,
    5), (197, 4), (198, 3), (203, 6), (213, 0), (238, 5), (244, 6), (256, 4), (267, 1), (267, 5), (271, 3), (274, 3), (285, 2), (287, 5), (291, 4),
    (312, 6), (340, 3), (357, 1), (360, 3), (362, 1), (365, 5), (375, 5), (406, 2), (418, 6), (424, 2), (426, 4), (428, 4), (477, 2), (482, 6), (487,
    4), (491, 4), (494, 2), (508, 2), (510, 4), (511, 6), (513, 0), (526, 0), (526, 3), (554, 6), (555, 6), (578, 1), (587, 1), (593, 5), (601, 3),
    (602, 0), (605, 4), (609, 1), (614, 3), (614, 4), (617, 5), (625, 4), (650, 6), (652, 6), (666, 3), (666, 6), (680, 6), (1271, 6))


def advice_case(engine):
    """What the screens read, and the orders that the server takes then."""
    state, now = json.loads(json.dumps(api.state_snapshot(engine))), engine.state.last_updated
    accepted = lambda kind, key=None: guide_probe.place(engine, kind, key) is None
    fields = ('observed_at', 'stocks', 'districts', 'population', 'empire_levels', 'first_session', 'speed')
    # The engine numbers ships and fleets at random.
    names = {item['id']: f'{kind}-{i}' for kind in ('ship', 'fleet') for i, item in enumerate(state[f'{kind}s'])}
    short = lambda item, keys: {key: item[key] for key in keys if key in item}
    return {'state': {key: state[key] for key in fields} | {
        'capacities': short(state['capacities'], ('energy_generation', 'energy_consumption', 'energy_coverage', 'workforce_coverage', 'construction_slots_available', 'shipyard_slots_available')),
        'system': short(state['system'], ('x', 'y')), 'active_planet': state['active_planet'], 'research': short(state['research'], ('active', 'completed')),
        'construction': [short(job, ('id', 'complete_at')) for job in state['construction']],
        'defenses': {'units': [], 'ammunition': {}, 'queue': [short(job, ('type', 'complete_at')) for job in state['defenses']['queue']]},
        'research_domains': {key: {'active': job['active']} for key, job in state['research_domains'].items()},
        'ships': [short(ship, ('hull_id', 'propulsion_id', 'fuel_id', 'mass', 'ready_at', 'system_x', 'system_y', 'planet_id')) | {'id': names[ship['id']]} for ship in state['ships']],
        'fleets': [short(fleet, ('x', 'y', 'destination_x', 'destination_y', 'status', 'operation', 'departure_at', 'arrival_at', 'fuel_reserve')) | {'id': names[fleet['id']], 'ship_ids': [names[ship] for ship in fleet['ship_ids']]} for fleet in state['fleets']],
        'building_quotes': {key: short(quote, ('cost', 'asks_free_capacity')) for key, quote in state['building_quotes'].items() if key in FREE}},
        'takes': {'build': [key for key in state['building_quotes'] if accepted('build', key)], 'demolish': [key for key, level in state['districts'].items() if level and accepted('demolish', key)],
                  'research': [tech.id for tech in engine.catalog.items['technologies'].values() if tech.tier == 1 and accepted('research', tech.id)],
                  'recruit': accepted('recruit', 10), 'ship': accepted('ship'), 'explore': accepted('explore')}}


def advice_file():
    catalog = universe_catalog()
    stops = {seed: {stop for player, stop in MOMENTS if player == seed} for seed, _ in MOMENTS}
    pick = lambda group, chosen, names: [{name: value for name, value in item.model_dump(mode='json').items() if name in names} for item in catalog.items[group].values() if chosen(item)]
    return {'catalog': {
        'districts': pick('districts', lambda d: d.id != 'orbital_battery', ('id', 'name', 'cost', 'workforce', 'energy_consumption', 'processing', 'builds_without_free_workers', 'last_level_stays')),
        'technologies': pick('technologies', lambda t: t.tier == 1, ('id', 'name', 'cost', 'tier', 'kind', 'domain', 'requires', 'level_requires', 'infrastructure', 'level_cost_growth', 'effects', 'milestones')),
        'ships': pick('ships', lambda s: 'chemical_drive' in s.compatible_propulsion, ('id', 'name', 'cost', 'crew', 'role')), 'resources': pick('resources', bool, ('id', 'name')), 'defenses': pick('defenses', lambda d: d.id == 'point_defense', ('id', 'name')),
        'fuels': pick('fuels', bool, ('id', 'name', 'energy_density')), 'propulsion': pick('propulsion', lambda p: p.id == 'chemical_drive', ('id', 'name', 'fuel_efficiency')), 'travel_modes': pick('travel_modes', lambda t: t.id == 'NORMAL', ('id', 'name', 'fuel_modifier'))},
        'cases': [advice_case(engine) for seed, wanted in stops.items() for stop, engine in enumerate(guide_probe.life(catalog, seed)) if stop in wanted]}


class Advice(unittest.TestCase):
    """tests/guide_advice.test.tsx asks the guide for its advice in the same states: it must be an order that is taken here."""
    def test_the_states_and_the_orders_are_those_of_the_server(self):
        self.maxDiff = 2000
        self.assertEqual(json.loads(ADVICE.read_text()), json.loads(json.dumps(advice_file())))


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated persistent DB required')
class StartInTheUniverse(sql_fixtures.Universe):
    def setUp(self):
        super().setUp()
        self.store = PersistentStore(self.db, self.catalog, clock=lambda: self.now[0])

    def test_a_new_account_is_empty_and_an_older_one_keeps_what_it_has(self):
        new = self.player('new')
        with Session(self.db) as session, session.begin():
            old = sql_fixtures.SettledStore(self.db, self.catalog, clock=lambda: self.now[0]).create_player(session, 'old').id
        read = lambda empire: self.store.run(empire, api.state_snapshot)
        self.assertEqual((read(new)['districts'], read(new)['ships'], read(new)['first_session'], read(new)['capacities']['construction_slots']), ({}, [], [], 1))
        self.assertEqual((read(old)['districts'], read(old)['first_session']), (BASE, list(FIRST_BUILDINGS)))

    def test_the_order_of_the_server_is_free_and_written(self):
        empire = self.player('builder')
        before = self.store.run(empire, api.state_snapshot)
        work = self.store.run(empire, lambda e: e.build('solar_field', now=self.now[0]))
        self.assertEqual(work['complete_at'] - self.now[0], ceil(self.catalog.get('districts', 'solar_field').duration * LANDED_TIME))
        self.now[0] = work['complete_at']
        self.store.tick()
        state = self.store.run(empire, api.state_snapshot)
        self.assertEqual((state['districts'], state['stocks'], state['first_session']), ({'solar_field': 1}, before['stocks'], ['solar_field']))
        with Session(self.db) as session:
            self.assertEqual(session.query(m.District).filter_by(level=1).count(), 1)

    def test_an_empty_planet_is_spied_attacked_looted_and_hit_by_missiles(self):
        attacker, target = self.player('attacker', rich=True), self.player('target')
        planet = self.home(target)
        self.store.run(attacker, lambda e: e.state.districts.update(civil_district=2))
        self.arm(attacker)
        spy, freighter = self.ships(attacker, 'scout_hull', 'wayfarer_hull')
        fighters = self.ships(attacker, 'vanguard_hull', 'vanguard_hull')
        with self.assertRaisesRegex(DataValidationError, 'proteção'):
            self.intent(attacker, target, 'war')
        self.now[0] += 8 * 86400
        self.store.tick()
        self.intent(attacker, target, 'war')
        sent = self.send(attacker, 'ESPIONAGE', planet, [spy])
        self.now[0] = sent['arrival_at']
        self.store.tick()
        self.assertEqual(sum('Inteligência de' in text for text in self.reports(attacker)), 1)
        stocks = self.state(target)['stocks']
        sent = self.send(attacker, 'ATTACK', planet, [*fighters, freighter])
        self.now[0] = sent['arrival_at']
        self.store.tick()
        battle = self.state(attacker)['universe']['battles'][0]
        self.assertEqual((battle['outcome'], battle['kind']), ('attacker', 'fleet'))
        self.assertGreater(sum(battle['loot'].values()), 0)
        self.assertLess(sum(self.state(target)['stocks'].values()), sum(stocks.values()))
        strike = self.missiles(attacker, planet)
        self.now[0] = strike['arrival_at']
        self.store.tick()
        battle = self.state(target)['universe']['battles'][0]
        self.assertEqual((battle['kind'], battle['infrastructure_losses'], self.state(target)['districts']), ('missile', {}, {}))
        # It can still build its base.
        self.assertEqual(self.store.run(target, lambda e: e.build('solar_field', now=self.now[0]))['id'], 'solar_field')


if __name__ == '__main__':
    import sys
    if sys.argv[1:] == ['write']:
        ADVICE.write_text(json.dumps(advice_file(), ensure_ascii=False, separators=(',', ':')) + '\n')
    else:
        unittest.main()

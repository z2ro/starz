"""An account starts with nothing built and can always build its base."""
import json
import os
import random
import unittest
from copy import deepcopy
from math import ceil
from pathlib import Path

from sqlalchemy.orm import Session

from starz import api
from starz.data import Catalog, DataValidationError
from starz.db import models as m
from starz.defenses import build_defense
from starz.economy import recruit_cost
from starz.persistent.service import PersistentStore
from starz.progression import LANDED, LANDED_TIME, building_quote, research_quote
from starz.simulation import FIRST_BUILDINGS, Engine
from tests.universe_state import BASE, new_engine, universe_catalog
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


def accepts(order):
    """True when the server takes the order. Nothing of it stays."""
    try:
        order()
        return True
    except DataValidationError:
        return False


def newcomer(catalog, seed):
    """A new empire after some orders and waits at random."""
    chance, e = random.Random(seed), new_engine(catalog, bare=True)
    now = 0
    if seed % 2:  # Half of them follow the guide for a while, so that its later steps come up too.
        for key in ('solar_field', 'orbital_shipyard', 'civil_district', 'solar_field', 'ore_extractor', 'research_lab', 'processor')[:chance.randint(2, 7)]:
            now = e.build(key, now)['complete_at']
            e.advance(now)
    habits = chance.choice((('build',), ('build', 'build', 'demolish'), ('build', 'build', 'ship', 'recruit', 'research'), ('build', 'demolish', 'ship', 'recruit', 'defense')))
    for _ in range(chance.choice((0, 3, 8, 20, 45))):
        act, key = chance.choice(habits), chance.choice((*sorted(FREE), 'solar_field', 'civil_district', 'storage_depot'))
        accepts({'build': lambda: e.build(key, now), 'demolish': lambda: e.demolish(key, now), 'ship': lambda: e.build_ship(now=now), 'research': lambda: e.research('energy_engineering', now),
                 'defense': lambda: build_defense(e, 'point_defense', 5), 'recruit': lambda: welcome(e, 10)}[act])
        now += chance.choice((0, 30, 300, 3600))
        e.advance(now)
    if chance.random() < .3:
        e.state.stocks.update({r: n * chance.choice((0, .1, 1)) for r, n in e.state.stocks.items()})
    return e


def welcome(e, people):
    """``POST /api/universe/recruit``."""
    if e.state.population_total + people > api.state_snapshot(e)['population']['capacity']:
        raise DataValidationError('Capacidade habitacional insuficiente.')
    e._pay(recruit_cost(people, 0))
    e.state.population_total += people


def advice_case(catalog, seed):
    """What the guide reads, and the orders that the server takes then."""
    e = newcomer(catalog, seed)
    state, now = json.loads(json.dumps(api.state_snapshot(e))), e.state.last_updated
    takes = lambda order: accepts(lambda: order(deepcopy(e)))
    fields = ('observed_at', 'stocks', 'districts', 'capacities', 'population', 'empire_levels', 'first_session', 'speed')
    return {'state': {key: state[key] for key in fields} | {
        'construction': [{key: job[key] for key in ('id', 'complete_at')} for job in state['construction']],
        'defenses': {'units': [], 'ammunition': {}, 'queue': [{key: job[key] for key in ('type', 'complete_at')} for job in state['defenses']['queue']]},
        'research': {'completed': state['research']['completed']}, 'research_domains': {key: {'active': job['active']} for key, job in state['research_domains'].items()},
        'ships': [{'id': f'ship-{i}', 'hull_id': ship['hull_id'], 'ready_at': ship['ready_at']} for i, ship in enumerate(state['ships'])], 'fleets': [],
        'building_quotes': {key: {name: quote[name] for name in ('cost', 'asks_free_capacity') if name in quote} for key, quote in state['building_quotes'].items() if key in FREE}},
        'takes': {'build': [key for key in sorted(FREE) if takes(lambda e: e.build(key, now))],
                  'research': [tech.id for tech in catalog.items['technologies'].values() if tech.tier == 1 and takes(lambda e: e.research(tech.id, now))],
                  'recruit': takes(lambda e: welcome(e, 10)), 'ship': takes(lambda e: e.build_ship(now=now))}}


def advice_file():
    catalog = Catalog.load('game_data', 'persistent_data')
    pick = lambda group, chosen, names: [{name: value for name, value in item.model_dump(mode='json').items() if name in names} for item in catalog.items[group].values() if chosen(item)]
    return {'catalog': {
        'districts': pick('districts', lambda d: d.id in FREE, ('id', 'name', 'cost', 'workforce', 'energy_consumption', 'builds_without_free_workers')),
        'technologies': pick('technologies', lambda t: t.tier == 1, ('id', 'name', 'cost', 'tier', 'kind', 'domain', 'requires', 'level_requires', 'infrastructure', 'level_cost_growth')),
        'ships': pick('ships', lambda s: s.id == 'scout_hull', ('id', 'name', 'cost', 'crew')), 'resources': [], 'fuels': [], 'propulsion': [], 'travel_modes': []},
        'cases': [advice_case(catalog, seed) for seed in range(60)]}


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

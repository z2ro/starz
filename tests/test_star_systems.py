"""Systems with several stars: generator, planets, capture (T28), knowledge and projects of an older universe.

``PYTHONPATH=tests python -m tests.test_star_systems`` prints how the several stars change the planets and the home systems.
"""
import asyncio
from dataclasses import asdict, replace
import hashlib
import json
from math import hypot
import os
import unittest
from unittest.mock import patch
from uuid import UUID, uuid4

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from starz import api
from starz.data import DataValidationError, StarMultiplicity
from starz.db import models as m
from starz.persistent import routes, stellar
from starz.persistent.service import PersistentStore
from starz.universe import colonization_viability, generate_system, star_count
import test_stellar_delivery as delivery_fixtures
from tests import test_api, test_persistent_universe as sql_fixtures
from tests.universe_state import SettledStore, new_engine, universe_catalog

SEEDS = ('STARZ-PERSISTENT', 'STARZ-SAMPLE-2')
# generate_system of a1a8aff, before the companions, for SEEDS[0] and x, y from -20 to 20.
ONE_STAR_DIGEST = 'aee5ad050f1c4ad041605389ac33f241171dcf86fa0986836bc4ef122163368a'


def catalog_with(shares):
    catalog = universe_catalog()
    catalog.items['star_systems'] = {key: item.model_copy(update={'shares': shares})
                                     for key, item in catalog.items['star_systems'].items()}
    return catalog


def region(catalog, seed, radius):
    return {(x, y): generate_system(seed, x, y, catalog)
            for x in range(-radius, radius + 1) for y in range(-radius, radius + 1)}


def viability(catalog, systems):
    rules = next(iter(catalog.items['colonization'].values()))
    return {place: [colonization_viability(planet, rules) for planet in system.planets] for place, system in systems.items()}


def viable_share(levels):
    planets = [level for system in levels.values() for level in system]
    return planets.count('VIABLE') / len(planets)


class StarGenerator(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog, cls.single = universe_catalog(), catalog_with({})
        cls.systems = region(cls.catalog, SEEDS[0], 20)
        cls.before = region(cls.single, SEEDS[0], 20)

    def test_a_system_with_one_star_is_the_one_generated_before_the_companions(self):
        digest = hashlib.sha256()
        for system in self.before.values():
            value = asdict(system)
            self.assertEqual(value.pop('companions'), ())
            digest.update(json.dumps(value, sort_keys=True).encode())
        self.assertEqual(digest.hexdigest(), ONE_STAR_DIGEST)
        alone = [place for place, system in self.systems.items() if not system.companions]
        self.assertGreater(len(alone), 1000)
        for place in alone:
            self.assertEqual(self.systems[place], self.before[place])

    def test_the_same_seed_gives_the_same_stars(self):
        self.assertEqual(self.systems, region(universe_catalog(), SEEDS[0], 20))
        self.assertNotEqual([len(system.companions) for system in self.systems.values()],
                            [len(system.companions) for system in region(self.catalog, SEEDS[1], 20).values()])

    def test_the_present_star_stays_the_main_and_most_luminous_one(self):
        self.assertEqual({len(system.companions) for system in self.systems.values()}, {0, 1, 2})
        for place, system in self.systems.items():
            self.assertEqual(system.star, self.before[place].star)
            self.assertEqual(1 + len(system.companions), star_count(SEEDS[0], *place, self.catalog))
            light = [star.luminosity for star in (system.star, *system.companions)]
            self.assertEqual(light, sorted(light, reverse=True))
        self.assertEqual({star.stellar_class for system in self.systems.values() for star in system.companions}, set('FGKM'))

    def test_the_shares_come_from_the_data(self):
        for shares in (next(iter(self.catalog.items['star_systems'].values())).shares, {2: .5, 3: .3}, {}):
            catalog = catalog_with(shares)
            counts = [star_count(SEEDS[0], x, y, catalog) for x in range(-50, 51) for y in range(-50, 51)]
            for stars in (2, 3):
                self.assertAlmostEqual(counts.count(stars) / len(counts), shares.get(stars, 0), delta=.015)

    def test_the_data_refuses_impossible_shares(self):
        text = {'id': 'x', 'name': 'x', 'description': 'x', 'category': 'x'}
        for shares in ({2: .8, 3: .3}, {4: .1}, {2: -.1}):
            with self.assertRaises(ValidationError):
                StarMultiplicity(**text, shares=shares)

    def test_planets_circle_all_the_stars_together(self):
        world = next(iter(self.catalog.items['planets'].values()))
        for place, system in self.systems.items():
            stars = (system.star, *system.companions)
            light, activity = sum(star.luminosity for star in stars), max(star.activity for star in stars)
            for planet, alone in zip(system.planets, self.before[place].planets, strict=True):
                self.assertAlmostEqual(planet.temperature, world.temperature_base + world.temperature_scale * light / planet.orbital_distance)
                self.assertAlmostEqual(planet.radiation, alone.radiation * activity / system.star.activity)
                self.assertAlmostEqual(planet.orbital_distance, alone.orbital_distance * light / system.star.luminosity)
                self.assertEqual(replace(planet, temperature=0, radiation=0, orbital_distance=0),
                                 replace(alone, temperature=0, radiation=0, orbital_distance=0))

    def test_viable_planets_do_not_fall_by_a_tenth(self):
        self.assertGreater(viable_share(viability(self.catalog, self.systems)),
                           .9 * viable_share(viability(self.single, self.before)))

    def test_a_colony_ship_of_an_older_universe_does_not_stop_the_tick(self):
        engine = new_engine(self.catalog)
        rules = engine.colonization_rules
        x, y, index = next((x, y, i) for x in range(5) for y in range(5)
                           for i, planet in enumerate(generate_system(engine.state.seed, x, y, self.catalog).planets)
                           if colonization_viability(planet, rules) != 'VIABLE')
        engine.state.fleets.append({'id': 'f', 'name': 'F', 'ship_ids': [], 'x': 0, 'y': 0, 'destination_x': x, 'destination_y': y,
                                    'status': 'TRANSIT', 'mission': 'COLONIZE', 'target_planet_index': index,
                                    'colonization_population': 20, 'arrival_at': 10})
        engine.advance(20)
        self.assertIn(engine.planet_key(x, y, index), engine.state.occupied_planets)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class SeveralStars(unittest.TestCase):
    """The fixtures open the universe with one star in each system, as it was; the tests then change the catalog."""
    @classmethod
    def setUpClass(cls):
        sql_fixtures.SharedUniverse.setUpClass.__func__(cls)
        cls.catalog = catalog_with({})

    tearDownClass = classmethod(sql_fixtures.SharedUniverse.tearDownClass.__func__)
    prepare = delivery_fixtures.StellarDelivery.prepare

    def tables(self):
        with Session(self.db) as session:
            return {table.name: sorted(map(repr, session.execute(select(table)))) for table in m.Base.metadata.sorted_tables}

    def test_T28_the_capture_of_a_system_with_several_stars_changes_no_table(self):
        store, now, a, b, project, request = self.prepare()
        x, y = next((x, y) for x in range(20, 30) for y in range(20, 30))
        store.run(a, lambda e: e.state.system_knowledge.update({f'{x}:{y}': now[0]}))
        reserve = lambda: store.transaction(a, lambda session, empire, e: stellar.reserve(session, empire, e, x, y, 'capture'))
        before = self.tables()
        self.assertTrue(before['stellar_project'] and before['star_system'] and before['universe_order'])
        for shares in ({2: 1}, {3: 1}):
            store.catalog = catalog_with(shares)
            with self.assertRaisesRegex(DataValidationError, 'várias estrelas não pode ser capturado'):
                reserve()
            self.assertEqual(self.tables(), before)
        # The same order for a system with one star is accepted, so only the number of stars refused it.
        store.catalog = self.catalog
        self.assertEqual(reserve()['status'], 'reserved')

    def test_a_project_in_a_system_that_now_has_two_stars_goes_on(self):
        store, now, a, b, project, request = self.prepare()
        store.catalog = catalog_with({2: 1})
        now[0] = store.transaction(a, lambda session, empire, e: store.dispatch(session, empire, e, request))['arrival_at']
        store.tick()
        place = request['x'], request['y']
        for phase in range(1, 6):
            job = store.transaction(a, lambda session, empire, e: stellar.start_phase(session, empire, e, project['project_id'], uuid4().hex))
            now[0] = job['complete_at']
            store.tick()
            sky = store.run(a, lambda e: api.galaxy_snapshot(e, (e.state.system_x, e.state.system_y), 3))
            system = next(item for item in sky['systems'] if (item['x'], item['y']) == place)
            self.assertEqual((system['star']['present'], len(system['companions'])), (phase < 2, 1))
        view = store.transaction(a, stellar.snapshot)
        self.assertEqual(view['projects'][0]['status'], 'commissioned')
        self.assertIn({'x': place[0], 'y': place[1], 'stars': 2}, view['multiple_star_systems'])
        with Session(self.db) as session:
            unit = session.scalar(select(m.StellarUnit).where(m.StellarUnit.source_id == UUID(project['source_id'])))
            self.assertEqual(unit.state, 'operational')

    def test_no_route_tells_how_many_stars_an_unsurveyed_system_has(self):
        store = SettledStore(self.db, self.catalog, 'STARZ-ALPHA', clock=lambda: 1000)
        routes.attempts.clear()

        async def answers():
            async with test_api.client(headers={'X-Starz-Request': '1'}) as player:
                await player.post('/api/auth/register', json={'username': 'observer_' + uuid4().hex[:8], 'password': 'observer-password'})
                home = (await player.get('/api/state')).json()
                x, y, planet = home['system']['x'], home['system']['y'], home['active_planet']['id']

                def enrich(engine):
                    engine.state.universe['levels'].update(stellar_extraction=1, megastructure_engineering=1, astrophysics=3)
                with Session(self.db) as session:
                    empire = session.scalar(select(m.Planet.empire_id).where(m.Planet.id == UUID(planet)))
                store.run(empire, enrich)
                paths = [path.replace('{planet_id}', planet) for path, methods in test_api.api_routes()
                         if path.startswith('/api/') and 'GET' in methods]
                self.assertTrue({'/api/galaxy', '/api/state', '/api/universe', '/api/universe/stellar'} <= set(paths))
                order = {'ship_ids': [str(uuid4())], 'x': x + 1, 'y': y, 'planet_index': 0, 'preview': True}

                async def ask(stars):
                    def count(seed, sx, sy, catalog):
                        return 1 if (sx, sy) == (x, y) else stars
                    with patch('starz.universe.star_count', count), patch('starz.persistent.stellar.star_count', count):
                        replies = [await player.get(path) for path in paths]
                        replies += [await player.post('/api/universe/stellar/reserve', json={'x': x + 1, 'y': y, 'idempotency_key': str(uuid4())})]
                        replies += [await player.post('/api/universe/mission', json={**order, 'mission': mission}) for mission in ('SURVEY', 'COLONIZE')]
                        return [(reply.status_code, reply.text) for reply in replies]
                return paths, await ask(1), await ask(3)
        with patch.object(api.app.state, 'store', store, create=True):
            paths, one, three = asyncio.run(answers())
        self.assertEqual([status for status, _ in one[:len(paths)]], [200] * len(paths))
        self.assertIn('Requer levantamento', one[len(paths)][1])
        for path, first, second in zip([*paths, 'reserve', 'SURVEY', 'COLONIZE'], one, three, strict=True):
            self.assertEqual(first, second, path)


def measure(radius=50, accounts=200):
    """Two seeds, before (one star in each system) and after, over (2 * radius + 1)² systems."""
    print('| Seed | Stars | Systems | Planets | VIABLE | HOSTILE | UNINHABITABLE | Systems searched for '
          f'{accounts} homes | Nearest free VIABLE planet: mean / max |\n|---|---|---|---|---|---|---|---|---|')
    for seed in SEEDS:
        for name, catalog in (('one (before)', catalog_with({})), ('1 to 3 (after)', universe_catalog())):
            systems = region(catalog, seed, radius)
            levels = viability(catalog, systems)
            # The order of PersistentStore.create_player.
            search = sorted(systems, key=lambda place: (max(map(abs, place)), place))
            homes = [place for place in search if levels[place][0] == 'VIABLE'][:accounts]
            free = [place for place in systems if 'VIABLE' in levels[place][place in homes:]]
            nearest = [min(hypot(x - hx, y - hy) for x, y in free) for hx, hy in homes]
            groups = {name: levels}
            for stars in {1 + len(system.companions) for system in systems.values()} - ({1} if name.startswith('one') else set()):
                groups[f'— only {stars}'] = {place: levels[place] for place in systems if 1 + len(systems[place].companions) == stars}
            for label, group in groups.items():
                planets = [level for system in group.values() for level in system]
                shares = ' | '.join(f'{100 * planets.count(level) / len(planets):.1f}%' for level in ('VIABLE', 'HOSTILE', 'UNINHABITABLE'))
                home = f'{search.index(homes[-1]) + 1} | {sum(nearest) / accounts:.2f} / {max(nearest):.2f}' if label == name else ' | '
                print(f'| {seed} | {label} | {len(group)} | {len(planets)} | {shares} | {home} |')


if __name__ == '__main__':
    measure()

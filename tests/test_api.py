"""HTTP contract of the game: session, CSRF header and one full progression through the public routes."""
import asyncio
import os
import re
import unittest
from unittest.mock import patch

import httpx
from fastapi.routing import iter_route_contexts
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from starz import api
from starz.db import models as m
from starz.persistent import routes
from starz.persistent.service import PersistentStore
from tests import test_persistent_universe as sql_fixtures

PUBLIC = {'/api/catalog', '/api/auth/login', '/api/auth/register', '/api/auth/recover'}
# The page, its assets, the health check and FastAPI's own documentation. None of them reads an empire.
OUTSIDE_API = {'/', '/static', '/health', '/docs', '/docs/oauth2-redirect', '/redoc', '/openapi.json'}


def api_routes():
    """Path and methods of every route of the application, including the ones of included routers and any added later."""
    return [(route.path, sorted((route.methods or {'GET'}) - {'HEAD'})) for route in iter_route_contexts(api.app.routes)]


def client(**options):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=api.app), base_url='http://test', **options)


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated persistent DB required')
class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        sql_fixtures.SharedUniverse.setUpClass.__func__(cls)

    @classmethod
    def tearDownClass(cls):
        sql_fixtures.SharedUniverse.tearDownClass.__func__(cls)

    def setUp(self):
        self.now = 1000
        store = PersistentStore(self.db, api.catalog, 'STARZ-ALPHA', clock=lambda: self.now)
        override = patch.object(api.app.state, 'store', store, create=True)
        override.start()
        self.addCleanup(override.stop)
        routes.attempts.clear()

    def rows(self):
        with Session(self.db) as session:
            return [session.scalar(select(func.count()).select_from(model)) for model in (m.PlayerAccount, m.PlayerSession, m.Empire, m.UniverseOrder)]

    def test_only_the_known_pages_live_outside_the_api_prefix(self):
        self.assertEqual({path for path, _ in api_routes() if not path.startswith('/api/')}, OUTSIDE_API)

    def test_every_api_route_but_the_public_ones_needs_a_session(self):
        private = [(path, methods) for path, methods in api_routes() if path.startswith('/api/') and path not in PUBLIC]
        self.assertGreater(len(private), 15)
        self.assertLessEqual(PUBLIC, {path for path, _ in api_routes()})
        before = self.rows()

        async def visit():
            for cookies in ({}, {routes.COOKIE: 'not-a-session'}):
                async with client(headers={'x-starz-request': '1'}, cookies=cookies) as visitor:
                    for path, methods in private:
                        url = re.sub(r'\{[^}]*\}', '00000000-0000-4000-8000-000000000000', path)
                        for method in methods:
                            with self.subTest(path=path, method=method, cookie=bool(cookies)):
                                response = await visitor.request(method, url, json=None if method == 'GET' else {})
                                self.assertEqual(response.status_code, 401, response.text)
                                self.assertEqual(response.json(), {'detail': 'Entre na sua conta para acessar o império.'})
        asyncio.run(visit())
        self.assertEqual(self.rows(), before)

    def test_every_write_needs_the_csrf_header_from_the_same_origin(self):
        writes = [(path, method) for path, methods in api_routes() if path.startswith('/api/') for method in methods if method != 'GET']
        self.assertGreater(len(writes), 10)
        before = self.rows()

        async def visit():
            async with client() as visitor:
                for path, method in writes:
                    for headers in ({}, {'x-starz-request': '1', 'origin': 'http://elsewhere.test'}):
                        with self.subTest(path=path, method=method, headers=headers):
                            response = await visitor.request(method, path, json={}, headers=headers)
                            self.assertEqual(response.status_code, 403, response.text)
        asyncio.run(visit())
        self.assertEqual(self.rows(), before)

    def test_there_is_no_mode_to_ask_for_and_no_second_way_to_send_a_fleet(self):
        async def visit():
            async with client(headers={'x-starz-request': '1'}) as visitor:
                await visitor.post('/api/auth/register', json={'username': 'modeless', 'password': 'synthetic-test-password'})
                self.assertEqual((await visitor.get('/api/config')).status_code, 404)
                for path in ('/api/travel', '/api/travel-preview'):
                    self.assertEqual((await visitor.post(path, json={})).status_code, 404)
                self.assertNotIn('persistent', (await visitor.get('/api/state')).json())
        asyncio.run(visit())

    def test_http_action_contract(self):
        async def play():
            async with client(headers={'x-starz-request': '1'}) as player:
                async def post(endpoint, payload=None):
                    response = await player.post(endpoint, json=payload or {})
                    self.assertEqual(response.status_code, 200, response.text)
                    return response.json()

                async def state():
                    response = await player.get('/api/state')
                    self.assertEqual(response.status_code, 200, response.text)
                    return response.json()

                account = await post('/api/auth/register', {'username': 'contract', 'password': 'synthetic-test-password'})
                self.assertTrue(account.pop('recovery_code'))
                self.assertEqual((await player.get('/api/auth/me')).json(), account)
                opening = await state()
                self.assertEqual(len(opening['travel_modes']), 3)
                # One processor (2 units) and two civil districts (1 crew each).
                self.assertEqual(opening['capacities']['industrial_capacity'], 2)
                self.assertEqual(opening['capacities']['construction_slots'], 2)
                self.assertIn('orbital_shipyard', opening['unlocked_content'])
                home_id = opening['active_planet']['id']
                self.assertEqual([planet['id'] for planet in (await player.get('/api/planets')).json()], [home_id])
                self.assertEqual((await player.get(f'/api/planets/{home_id}')).json()['active_planet']['id'], home_id)
                content = await player.get('/api/catalog')
                self.assertEqual(content.status_code, 200)
                self.assertTrue(any(item['id'] == 'processor' for item in content.json()['districts']))

                galaxy = await player.get('/api/galaxy?radius=1')
                self.assertEqual(galaxy.status_code, 200)
                systems = galaxy.json()['systems']
                self.assertEqual(len(systems), 9)
                self.assertEqual(sum(item['home'] for item in systems), 1)
                home = next(item for item in systems if item['home'])
                unknown = next(item for item in systems if item['knowledge_level'] == 'UNKNOWN')
                self.assertEqual(home['knowledge_level'], 'SURVEYED')
                self.assertIn('planet', home)
                self.assertGreaterEqual(len(home['planets']), 2)
                self.assertNotIn('planet', unknown)
                self.assertNotIn('star', unknown)
                x, y = opening['system']['x'], opening['system']['y']
                self.assertEqual((await player.get(f'/api/galaxy?center_x={x + 1}&center_y={y}')).status_code, 400)
                self.assertEqual((await player.get('/api/galaxy?center_x=1')).status_code, 422)
                self.assertEqual((await player.get('/api/galaxy?radius=4')).status_code, 422)

                order = {'x': x + 2, 'y': y, 'mission': 'MOVE'}
                self.assertEqual((await player.post('/api/universe/mission', json={**order, 'ship_ids': ['missing']})).status_code, 400)
                for item in ('processor', 'solar_field'):
                    if item == 'solar_field':
                        # The sixth level costs 525 alloy x 1.6^5, more than the opening stock.
                        self.assertEqual((await player.post('/api/build', json={'id': item})).status_code, 400)
                    else:
                        await post('/api/build', {'id': item})
                await post('/api/build', {'id': 'ore_extractor'})
                blocked = await player.post('/api/build', json={'id': 'volatile_well'})
                self.assertEqual((blocked.status_code, blocked.json()['detail']), (400, 'slots de construção ocupados ou indisponíveis'))
                job = await post('/api/research', {'id': 'energy_engineering'})
                self.assertEqual((await player.post('/api/research', json={'id': 'computing'})).status_code, 400)
                self.now = job['complete_at'] + 1
                self.assertIn('energy_engineering', (await state())['research']['completed'])

                ship = await post('/api/build-ship')
                self.assertEqual((await player.post('/api/build-ship', json={})).status_code, 400)
                self.now = ship['ready_at']
                order['ship_ids'] = [ship['id']]
                fuel = (await state())['stocks']['ion_fuel']
                preview = await post('/api/universe/mission-preview', order)
                # Mass 10 over two systems, 180 s each; the launch also loads the way back.
                self.assertEqual((preview['fuel_cost'], preview['launch_fuel'], preview['eta_seconds']), (20, 40, 360))
                self.assertEqual((await state())['stocks']['ion_fuel'], fuel)
                first = await post('/api/universe/mission', order)
                self.assertAlmostEqual((await state())['stocks']['ion_fuel'], fuel - 40, places=1)
                self.now = first['arrival_at']
                fleet = (await state())['fleets'][0]
                self.assertEqual((fleet['x'], fleet['status'], fleet['mission']), (x + 2, 'ARRIVED', 'MOVE'))
                centered = await player.get(f'/api/galaxy?center_x={x + 2}&center_y={y}&radius=1')
                destination = next(item for item in centered.json()['systems'] if (item['x'], item['y']) == (x + 2, y))
                self.assertEqual(destination['knowledge_level'], 'UNKNOWN')
                self.assertNotIn('planet', destination)

                back = await post('/api/universe/recall', {'fleet_id': first['id']})
                self.now = back['arrival_at']
                order = {**order, 'x': x + 1, 'mission': 'SURVEY'}
                second = await post('/api/universe/mission', order)
                self.now = second['arrival_at']
                fleet = (await state())['fleets'][0]
                self.assertEqual((fleet['x'], fleet['destination_x'], fleet['status'], fleet['operation']), (x + 1, x, 'TRANSIT', 'RETURN'))
                surveyed = await player.get('/api/galaxy?radius=1')
                destination = next(item for item in surveyed.json()['systems'] if (item['x'], item['y']) == (x + 1, y))
                self.assertEqual(destination['knowledge_level'], 'SURVEYED')
                self.assertIn('planet', destination)
                self.assertTrue(all(value >= 0 for value in (await state())['stocks'].values()))
                self.assertEqual((await player.post('/api/universe/mission', json={**order, 'x': 200})).status_code, 422)
                self.assertEqual((await player.post('/api/universe/mission', json={**order, 'mission': 'SCAN'})).status_code, 422)

                before = await state()
                self.assertEqual(await post('/api/universe/recruit', {'amount': 10}), {'population': before['population']['total'] + 10})
                after = (await state())['stocks']
                self.assertEqual([round(before['stocks'][r] - after[r], 6) for r in ('volatiles', 'components')], [400, 40])
        asyncio.run(play())


if __name__ == '__main__':
    unittest.main()

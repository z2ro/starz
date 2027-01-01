"""Where the state says that each ship stands, and that no other player reads it, on PostgreSQL."""
import json
import os
import unittest

from fastapi.testclient import TestClient

from starz import api
from starz.data import DataValidationError
import test_own_planets as sql_fixtures
from test_empire_lifecycle import PASSWORD


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class ShipPlaces(sql_fixtures.Universe):
    def setUp(self):
        super().setUp()
        self.a = self.player('a', rich=True)
        self.planet, self.base = self.colony(self.a), self.home(self.a)

    def places(self, planet=None):
        return {ship['id']: ship['planet_id'] for ship in self.store.run(self.a, api.state_snapshot, planet_id=planet)['ships']}

    def leaves(self, ships, planet):
        """Does an order from this planet take these ships?"""
        request = {'mission': 'MOVE', 'ship_ids': ships, 'x': 3, 'y': 3, 'preview': True}
        try:
            self.store.transaction(self.a, lambda session, empire, e: self.store.dispatch(session, empire, e, request), planet)
        except DataValidationError:
            return False
        return True

    def test_a_ship_stands_on_the_planet_whose_orders_take_it(self):
        docked, sent, away = [[id] for id in self.ships(self.a, *['scout_hull'] * 3)]
        system = self.store.run(self.a, api.state_snapshot)['system']
        fleet = self.send(self.a, 'REINFORCE', self.planet, sent)
        self.assertIsNone(self.places()[sent[0]])  # On its way.
        self.now[0] = fleet['arrival_at']
        self.store.tick()
        fleet = self.send(self.a, 'MOVE', ships=away, x=system['x'], y=system['y'])  # In the home system, on no planet.
        self.now[0] = fleet['arrival_at']
        self.store.tick()
        built = self.store.run(self.a, lambda e: e.build_ship('scout_hull', now=e.state.last_updated))['id']
        expected = {docked[0]: self.base, sent[0]: self.planet, away[0]: None, built: self.base}
        for selected in (self.base, self.planet):  # Whatever planet is selected.
            self.assertEqual(self.places(selected), expected)
            for ships in (docked, sent, away):
                self.assertEqual(self.leaves(ships, selected), expected[ships[0]] == selected)
        self.assertFalse(self.leaves([built], self.base))  # Not ready yet.

    def test_another_player_does_not_read_it(self):
        mine = self.ships(self.a, 'scout_hull')
        b = self.player('beta', rich=True)
        theirs = self.ships(b, 'scout_hull')
        previous = getattr(api.app.state, 'store', None)
        self.addCleanup(setattr, api.app.state, 'store', previous)
        api.app.state.store = self.store
        client = TestClient(api.app, headers={'x-starz-request': '1'}, base_url='https://testserver')
        self.assertEqual(client.post('/api/auth/login', json={'username': 'beta', 'password': PASSWORD}).status_code, 200)
        state = client.get('/api/state').json()
        self.assertEqual([(ship['id'], ship['planet_id']) for ship in state['ships']], [(theirs[0], self.home(b))])
        for path in ('/api/state', '/api/universe', '/api/galaxy', f'/api/planets/{self.home(b)}', f'/api/state?planet_id={self.base}', f'/api/planets/{self.base}'):
            self.assertNotIn(mine[0], json.dumps(client.get(path).json()), path)


if __name__ == '__main__':
    unittest.main()

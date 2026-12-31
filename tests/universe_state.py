"""In-memory empires for domain tests, opened the way ``PersistentStore.create_player`` opens them."""
from copy import deepcopy
from functools import cache
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from starz.data import Catalog
from starz.persistent.service import PersistentStore
from starz.progression import migrate_research
from starz.simulation import Engine

ROOT = Path(__file__).parents[1]
# A viable homeworld of the STARZ-ALPHA seed; test_postgres checks that sign-up picks the same one.
HOME = (-1, -1)


@cache
def _loaded():
    return Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')


def universe_catalog():
    """A fresh copy, because some tests change the balance numbers."""
    return deepcopy(_loaded())


def new_engine(catalog, now=0, position=HOME):
    x, y = position
    engine = Engine.new(catalog, 'STARZ-ALPHA', x, y, now)
    state = engine.state
    state.planet_id = state.home_planet_id = 'home'
    state.planets = [{'id': 'home', 'x': x, 'y': y, 'planet_index': 0, 'population_total': state.population_total, 'created_at': now, 'last_updated': now, 'home': True}]
    state.stocks_by_planet = {'home': state.stocks}
    state.occupied_planets = [engine.planet_key(x, y, 0)]
    state.planet_last_updated = now
    migrate_research(catalog, state)
    return engine


def dispatch(engine, x, y, ship_ids, mission='MOVE', **data):
    """The real fleet order; only the SQL session is a stand-in, so the queued order row is dropped."""
    session = SimpleNamespace(add=lambda row: None, scalars=lambda query: [])
    empire = SimpleNamespace(id=uuid4(), universe_id=uuid4())
    return PersistentStore(None, engine.catalog).dispatch(session, empire, engine, {'x': x, 'y': y, 'ship_ids': ship_ids, 'mission': mission, **data})

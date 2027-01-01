"""Empires for the tests, opened the way ``PersistentStore.create_player`` opens them.

A new empire has nothing built. Most tests are about what comes later, so they begin with a base: the one that every empire was given
at its start before it had to build everything. ``bare=True`` and ``PersistentStore`` itself give the real start.
"""
from copy import deepcopy
from functools import cache
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

from starz.data import Catalog
from starz.db import models as m
from starz.persistent.service import PersistentStore
from starz.progression import migrate_research
from starz.simulation import Engine

ROOT = Path(__file__).parents[1]
# A viable homeworld of the STARZ-ALPHA seed; test_postgres checks that sign-up picks the same one.
HOME = (-1, -1)


BASE = {'civil_district': 2, 'solar_field': 5, 'ore_extractor': 1, 'research_lab': 1, 'processor': 1, 'volatile_well': 1, 'fuel_refinery': 1, 'orbital_shipyard': 1}
# What came with that base.
FORMER_STOCKS = {'refined_alloy': 4000, 'components': 1800}


def settle(engine):
    """Makes of a new empire in memory one that was given the base: its first stocks were smaller, and its record of the first session asks for nothing."""
    engine.state.districts.update(BASE)
    engine.state.stocks.update(FORMER_STOCKS)
    engine.state.universe['first_session'] = {}
    return engine


class SettledStore(PersistentStore):
    """A store whose new players begin with the base and the stocks that came with it."""
    def create_player(self, session, username):
        empire = super().create_player(session, username)
        session.add_all(m.District(planet_id=empire.home_planet_id, district_id=key, level=level) for key, level in BASE.items())
        for key, amount in FORMER_STOCKS.items():
            session.get(m.PlanetStock, (empire.home_planet_id, key)).amount = amount
        progress = session.get(m.EmpireProgress, empire.id)
        progress.payload = {**progress.payload, 'first_session': {}}
        session.flush()
        return empire


@cache
def _loaded():
    return Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')


def universe_catalog():
    """A fresh copy, because some tests change the balance numbers."""
    return deepcopy(_loaded())


def new_engine(catalog, now=0, position=HOME, bare=False):
    x, y = position
    engine = Engine.new(catalog, 'STARZ-ALPHA', x, y, now)
    if not bare:
        settle(engine)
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

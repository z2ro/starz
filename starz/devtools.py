"""Local development shortcut, enabled only by STARZ_DEV_UNLOCK=1. Never part of the game rules."""
from uuid import uuid4

from .progression import effect

# Levels that keep energy, housing, science capacity and storage ahead of everything else at level 3.
MINIMUM = {'solar_field': 14, 'civil_district': 8, 'research_lab': 8, 'civil_lab': 7, 'military_lab': 7, 'fundamental_lab': 7, 'storage_depot': 6}


def unlock(engine) -> dict:
    """Give the active planet every installation and defence, the empire every technology, and stock to build with."""
    state, catalog = engine.state, engine.catalog
    for key in catalog.items['districts']:
        if key != 'orbital_battery':  # Superseded by planetary defences in the persistent universe.
            state.districts[key] = max(state.districts.get(key, 0), MINIMUM.get(key, 3))
    levels = state.universe.setdefault('levels', {})
    stamps = state.research.setdefault('completed_at', {})
    for key, tech in catalog.items['technologies'].items():
        levels[key] = max(levels.get(key, 0), 1 if tech.kind == 'breakthrough' else 5)
        if key not in state.research['completed']:
            state.research['completed'].append(key)
            stamps[key] = state.last_updated
    for kind in ('resources', 'fuels'):
        for key in catalog.items[kind]:
            state.stocks[key] = max(state.stocks.get(key, 0), 10_000_000)
    housing = (100 + sum(catalog.get('districts', key).population_capacity * level for key, level in state.districts.items())) * (1 + effect(catalog, state, 'population'))
    state.population_total = max(state.population_total, int(housing))
    units = state.defenses.setdefault('units', [])
    ammunition = state.defenses.setdefault('ammunition', {})
    for key, item in catalog.items['defenses'].items():
        if item.kind == 'ammunition':
            ammunition[key] = max(ammunition.get(key, 0), 20)
        elif not any(unit['type'] == key for unit in units):
            units.append({'id': str(uuid4()), 'type': key, 'hp': item.hull_points, 'charge': 0})
    return {'unlocked': True}

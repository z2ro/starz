"""Per-planet storage ceilings.

Local production stops at the ceiling. Deliveries, loot and trade may leave a
stock above it; that surplus is kept and simply blocks production until spent.
These numbers are the balancing knobs.
"""
from .data import Catalog

DEPOT = 'storage_depot'
# Ceiling of each resource group on a planet with no depot.
BASE = {'raw': 140000.0, 'processed': 87500.0, 'fuel': 70000.0}
# Each depot level multiplies every ceiling by this factor.
GROWTH = 1.6
# The storage technology keeps its former multiplier per unit of bonus.
TECH_GROWTH = 1.7 ** 4


def storage_group(catalog: Catalog, resource: str) -> str:
    if resource in catalog.items['fuels']:
        return 'fuel'
    return 'raw' if catalog.get('resources', resource).category == 'natural' else 'processed'


def storage_limits(catalog: Catalog, districts: dict[str, int], technology_bonus: float) -> dict[str, float]:
    scale = GROWTH ** districts.get(DEPOT, 0) * TECH_GROWTH ** technology_bonus
    return {key: BASE[storage_group(catalog, key)] * scale for kind in ('resources', 'fuels') for key in catalog.items[kind]}

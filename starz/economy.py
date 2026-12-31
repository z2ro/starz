"""Piecewise constant production; resource exhaustion is an event, not a tick."""
from .data import Catalog

# Price of welcoming one inhabitant.
RECRUIT_COST = {'volatiles': 40, 'components': 4}


def recruit_cost(people: int, bonus: float) -> dict[str, float]:
    """``bonus`` is the ``recruitment`` technology effect; it only cheapens the volatiles."""
    return {'volatiles': people * RECRUIT_COST['volatiles'] / (1 + bonus), 'components': people * RECRUIT_COST['components']}


def produce(catalog: Catalog, stocks: dict[str, float], districts: dict[str, int], elapsed: float, coverage: float, limits: dict[str, float] | None = None) -> None:
    """``limits`` are storage ceilings: production never lifts a stock above its ceiling, a stock already above it is kept."""
    limits = limits or {}
    remaining = elapsed / 60
    full = lambda resource: resource in limits and stocks.get(resource, 0) >= limits[resource]
    consumed = {resource for key in districts if districts[key] > 0 for resource in catalog.get('districts', key).processing}
    ordered = sorted(districts, key=lambda key: (bool(catalog.get('districts', key).processing), key))
    # ponytail: stable ID priority for competing processes; explicit priorities if the economy grows.
    while remaining > 0:
        rates: dict[str, float] = {}
        for key in ordered:
            district = catalog.get('districts', key)
            batches_per_minute = districts[key] * coverage
            # A processor whose outputs are all full stops instead of burning inputs for nothing.
            # ponytail: it keeps running while another line consumes an output; throttle to demand if that waste matters.
            if district.processing and all(full(resource) and resource not in consumed for resource in district.production):
                batches_per_minute = 0
            for resource, amount in district.processing.items():
                if stocks.get(resource, 0) <= 0:
                    batches_per_minute = min(batches_per_minute, max(0, rates.get(resource, 0)) / amount)
            for resource, amount in district.processing.items():
                rates[resource] = rates.get(resource, 0) - amount * batches_per_minute
            for resource, amount in district.production.items():
                rates[resource] = rates.get(resource, 0) + amount * batches_per_minute
        depletion = {resource: stocks.get(resource, 0) / -rate for resource, rate in rates.items() if rate < 0 and stocks.get(resource, 0) > 0}
        filling = {resource: (limits[resource] - stocks.get(resource, 0)) / rate for resource, rate in rates.items() if rate > 0 and resource in limits and stocks.get(resource, 0) < limits[resource]}
        interval = min([remaining, *depletion.values(), *filling.values()])
        for resource, rate in rates.items():
            current = stocks.get(resource, 0)
            value = max(0, current + rate * interval)
            if rate > 0 and resource in limits:
                value = max(current, min(limits[resource], value))
            stocks[resource] = value
        # Set filled stocks exactly to the ceiling for the same floating-point reason as exhausted inputs.
        for resource, duration in filling.items():
            if duration <= interval:
                stocks[resource] = limits[resource]
        # Set exhausted inputs exactly to zero to prevent floating-point zero-length loops.
        for resource, duration in depletion.items():
            if duration <= interval:
                stocks[resource] = 0
        remaining -= interval

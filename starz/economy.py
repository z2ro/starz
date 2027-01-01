"""Piecewise constant production; resource exhaustion is an event, not a tick."""
from .data import Catalog

# Price of welcoming one inhabitant.
RECRUIT_COST = {'volatiles': 40, 'components': 4}


def recruit_cost(people: int, bonus: float) -> dict[str, float]:
    """``bonus`` is the ``recruitment`` technology effect; it only cheapens the volatiles."""
    return {'volatiles': people * RECRUIT_COST['volatiles'] / (1 + bonus), 'components': people * RECRUIT_COST['components']}


def _paces(plants: list[tuple], empty: set[str], full: set[str]) -> dict[str, float]:
    """Batches a minute of each installation at this moment. ``plants``: (key, most batches, inputs, products), in the order of the IDs.

    A processor whose products are all full makes only what the others use now, and one without an input in stock works on what
    the planet makes of it now. Each pace asks for the others, so they start from nothing and rise until they agree: a loop of
    recipes that nobody uses, or that has nothing to start from, stands still.
    """
    paces = {key: 0.0 if inputs else most for key, most, inputs, _ in plants}
    makers, users = {}, {}
    for key, _, inputs, products in plants:
        for resource, amount in products.items(): makers.setdefault(resource, []).append((key, amount))
        for resource, amount in inputs.items(): users.setdefault(resource, []).append((key, amount))

    def total(parts, resource, until=None):
        amount = 0.0
        for key, each in parts.get(resource, ()):
            if key == until: break
            amount += paces[key] * each
        return amount

    def asked(resource, maker):
        """What the others use of a full product and nobody else makes: of several makers, the first ID makes it, and the next ones what it cannot."""
        amount, later = total(users, resource), False
        for key, each in makers[resource]:
            if key == maker: later = True
            # A later one counts for what it makes anyway: it works for a product with room, or for the use of another one.
            else: amount -= each * (min(paces[key], max((pace for r, pace in needs[key].items() if r != resource), default=0.0)) if later and key in needs else paces[key])
        return max(0.0, amount)

    processors, last = [plant for plant in plants if plant[2]], {}
    needs = {key: dict.fromkeys(products, 0.0) for key, _, _, products in processors if full.issuperset(products)}
    # A chain agrees in about as many rounds as it has plants. Only loops, and plants that wait for each other, need the other steps below.
    for turn in range(400):
        # Plants that go back and forth around the point where they agree: shorter steps, and shorter again. Whole ones between them, for those that agree already.
        part = 1 if turn < 80 or turn % 20 == 0 else 4 if turn < 160 else 16 if turn < 260 else 64
        before, asking = dict(paces), {key: dict(need) for key, need in needs.items()}
        for key, most, inputs, products in processors:
            pace = most
            if key in needs:
                needs[key] = {resource: asked(resource, key) / amount for resource, amount in products.items()}
                pace = min(pace, max(needs[key].values(), default=0.0))
            for resource, amount in inputs.items():
                # ponytail: stable ID priority for competing processes; explicit priorities if the economy grows.
                if resource in empty: pace = min(pace, max(0.0, total(makers, resource) - total(users, resource, until=key)) / amount)
            paces[key] = pace
        change = {key: paces[key] - before[key] for key, *_ in processors}
        if all(abs(change[key]) <= 1e-12 * most for key, most, *_ in processors): return paces
        if part > 1:
            for key in change: paces[key] = before[key] + change[key] / part
            for key in needs: needs[key] = {r: old + (needs[key][r] - old) / part for r, old in asking[key].items()}
        elif len(processors) < turn < 80 and last:
            # The same change again and again, each time `ratio` as large: go at once to where it ends.
            size = sum(value * value for value in last.values())
            ratio = sum(change[key] * last[key] for key in change) / size if size else 0.0
            for key, most, *_ in processors:
                end = before[key] + change[key] / (1 - ratio) if ratio < 1 - 1e-9 else most if change[key] > 0 else 0.0 if change[key] < 0 else paces[key]
                paces[key] = min(most, max(0.0, end))
            last = {}
        else:
            last = change
    # No agreement: each one leaves an empty stock what those before it need, and nothing comes from nothing.
    left = {}
    for key, _, inputs, products in sorted(plants, key=lambda plant: bool(plant[2])):
        paces[key] = min([paces[key], *(max(0.0, left.get(resource, 0.0)) / amount for resource, amount in inputs.items() if resource in empty)])
        for resource, amount in inputs.items(): left[resource] = left.get(resource, 0.0) - amount * paces[key]
        for resource, amount in products.items(): left[resource] = left.get(resource, 0.0) + amount * paces[key]
    return paces


def produce(catalog: Catalog, stocks: dict[str, float], districts: dict[str, int], elapsed: float, coverage: float, limits: dict[str, float] | None = None) -> None:
    """``limits`` are storage ceilings: production never lifts a stock above its ceiling, a stock already above it is kept."""
    limits = limits or {}
    remaining = elapsed / 60
    plants = [(key, districts[key] * coverage, district.processing, district.production)
              for key in sorted(districts) if districts[key] > 0 for district in [catalog.get('districts', key)]]
    while remaining > 0:
        empty = {resource for _, _, inputs, _ in plants for resource in inputs if stocks.get(resource, 0) <= 0}
        full = {resource for resource, limit in limits.items() if stocks.get(resource, 0) >= limit}
        paces, made, used = _paces(plants, empty, full), {}, {}
        for key, _, inputs, products in plants:
            for resource, amount in products.items(): made[resource] = made.get(resource, 0) + amount * paces[key]
            for resource, amount in inputs.items(): used[resource] = used.get(resource, 0) + amount * paces[key]
        rates = {resource: made.get(resource, 0) - used.get(resource, 0) for resource in {**made, **used}}
        for resource in rates:
            # What is made to match the use matches it: a rounding of the computer neither opens a full store nor fills an empty one.
            if (resource in empty or resource in full) and abs(rates[resource]) <= 1e-9 * used.get(resource, 0): rates[resource] = 0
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

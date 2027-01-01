"""Pacing probe: plays one always-online planet with the real engine rules and prints when each milestone lands.

It is a measuring stick for balancing, not a strategy guide: one planet, no fleets, no combat, greedy choices.
Usage: python scripts/balance/simulate.py [days] [hours between visits]
With the second number the player stays for the first 3 hours and then only comes back after that many hours.
``run(scale=..., tiers=..., start=...)`` tries other numbers without touching the catalogue.
"""
import sys
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from starz import defenses, progression, simulation  # noqa: E402
from starz.data import Catalog, DataValidationError  # noqa: E402
from starz.economy import recruit_cost  # noqa: E402
from starz.progression import TIER_CAPACITY, building_quote, level, research_quote  # noqa: E402
from starz.simulation import Engine  # noqa: E402


@contextmanager
def remembered_effects():
    """The sums over all technologies take most of a run and change only when a level does. For one catalogue at a time."""
    known, plain = {}, progression.effect
    def effect(catalog, state, key):
        at = (key, *state.universe.get('levels', {}).items())
        if at not in known: known[at] = plain(catalog, state, key)
        return known[at]
    with patch.object(progression, 'effect', effect), patch.object(simulation, 'effect', effect), patch.object(defenses, 'effect', effect):
        yield


STARGRAVE = ('stellar_extraction', 'megastructure_engineering', 'stellar_containment', 'extreme_materials',
             'mobile_stellar_confinement', 'gravitational_propulsion', 'stellar_armaments', 'precision_manufacturing')
DOMAINS = ('civil', 'military', 'fundamental')
# The quickest order to grow from nothing that was found. The shipyard and the refinery come when the plan asks for them.
BASE = ('solar_field', 'processor', 'ore_extractor', 'civil_district', 'research_lab', 'volatile_well')


def new_engine(catalog):
    """Same opening state as a new empire (Engine.new)."""
    return Engine.new(catalog, 'STARZ-ALPHA', 0, 1, 0)


def needed_levels(catalog, goals):
    """Every technology level, lab capacity and installation level the goals depend on."""
    techs, infra, capacity = {}, {}, {d: 0 for d in DOMAINS}
    def want(key, lvl):
        if techs.get(key, 0) >= lvl: return
        techs[key] = lvl
        tech = catalog.get('technologies', key)
        capacity[tech.domain] = max(capacity[tech.domain], TIER_CAPACITY[tech.tier - 1])
        for ref in tech.requires:
            if ref in catalog.items['technologies']: want(ref, 1)
            elif ref in catalog.items['districts']: infra[ref] = max(infra.get(ref, 0), 1)
        for ref, n in tech.level_requires.items(): want(ref, n)
        for ref, n in tech.infrastructure.items(): infra[ref] = max(infra.get(ref, 0), n)
        if tech.tier > 1 and not tech.advances_tier: want(f'{tech.domain}_tier_{tech.tier}', 1)
        if tech.advances_tier and tech.tier > 2: want(f'{tech.domain}_tier_{tech.tier - 1}', 1)
    for key in goals: want(key, 1)
    return techs, infra, capacity


class Player:
    def __init__(self, engine, goals):
        self.e, self.c, self.s = engine, engine.catalog, engine.state
        self.techs, self.infra, self.capacity = needed_levels(self.c, goals)
        self.spent = {}
        self.recruited, self.recruit_spent = 0, {}

    def pending(self, key):
        return self.s.districts.get(key, 0) + sum(j['id'] == key for j in self.s.construction)

    def afford(self, cost):
        return all(self.s.stocks.get(r, 0) >= n for r, n in cost.items())

    def build(self, key, now, depth=0):
        """Builds ``key`` or whatever is blocking it. Returns True when an order was placed."""
        if depth > 3 or self.e.capacities()['construction_slots_available'] < 1: return False
        district, quote, caps = self.c.get('districts', key), building_quote(self.c, self.s, key), self.e.capacities()
        limits = self.e.storage_limits()
        if any(n > limits[r] for r, n in quote['cost'].items()) and key != 'storage_depot':
            return self.build('storage_depot', now, depth + 1)
        if quote.get('asks_free_capacity', True) and caps['available_population'] < district.workforce and not district.builds_without_free_workers:
            housing = (100 + sum(self.c.get('districts', k).population_capacity * n for k, n in self.s.districts.items()))
            room = housing - self.s.population_total
            amount = min(room, max(20, district.workforce))
            price = recruit_cost(int(amount), progression.effect(self.c, self.s, 'recruitment'))
            if amount >= district.workforce - caps['available_population'] and self.afford(price):
                self.e._pay(price); self.s.population_total += int(amount)
                self.recruited += int(amount)
                for r, n in price.items(): self.recruit_spent[r] = self.recruit_spent.get(r, 0) + n
            elif room < district.workforce and key != 'civil_district':
                return self.build('civil_district', now, depth + 1)
            else:
                return False
        if quote.get('asks_free_capacity', True) and district.energy_consumption > 0 and caps['energy_generation'] - caps['energy_consumption'] < district.energy_consumption:
            return self.build('solar_field', now, depth + 1)
        if not self.afford(quote['cost']): return False
        try:
            self.e.build(key, now)
        except DataValidationError:
            return False
        for r, n in quote['cost'].items(): self.spent[r] = self.spent.get(r, 0) + n
        return True

    def research(self, now):
        jobs = self.s.universe.get('research_domains', {})
        for domain in DOMAINS:
            if jobs.get(domain, {}).get('active'): continue
            options = []
            for key, lvl in self.techs.items():
                if self.c.get('technologies', key).domain != domain or level(self.s, key) >= lvl: continue
                quote = research_quote(self.c, self.s, key)
                if not quote['requirements']: options.append((quote['work'], key, quote))
            for _, key, quote in sorted(options):
                if self.afford(quote['cost']):
                    try:
                        self.e.research(key, now)
                    except DataValidationError:
                        continue
                    for r, n in quote['cost'].items(): self.spent[r] = self.spent.get(r, 0) + n
                break  # Save for the cheapest open step instead of skipping ahead.

    def wanted_building(self):
        """Cheapest installation that unblocks research: required infrastructure, a missing specialised lab, or capacity."""
        options = [key for key, lvl in self.infra.items() if self.pending(key) < lvl]
        general = self.pending('research_lab')
        for domain in DOMAINS:
            special = self.pending(f'{domain}_lab')
            open_tier = max((self.c.get('technologies', k).tier for k, n in self.techs.items()
                             if self.c.get('technologies', k).domain == domain and level(self.s, k) < n
                             and all(level(self.s, r) >= m for r, m in self.c.get('technologies', k).level_requires.items())), default=1)
            if open_tier > 1 and special < 1: options.append(f'{domain}_lab')
            elif general + special < TIER_CAPACITY[min(open_tier, 5) - 1]: options += ['research_lab', f'{domain}_lab']
        cost = lambda key: building_quote(self.c, self.s, key)['cost'].get('refined_alloy', 0)
        return min(options, key=cost) if options else None

    def economy_building(self):
        d = self.s.districts
        scale = lambda n: n * 1.08 ** max(0, n - 1)
        ore_need = scale(d.get('processor', 0)) * 6
        vol_need = scale(d.get('processor', 0)) * 2 + scale(d.get('fuel_refinery', 0)) * 3
        if scale(d.get('ore_extractor', 0)) * 12 < ore_need * 1.1 and self.s.stocks['raw_ore'] < 2000: return 'ore_extractor'
        if scale(d.get('volatile_well', 0)) * 10 < vol_need * 1.3 and self.s.stocks['volatiles'] < 2000: return 'volatile_well'
        if level(self.s, 'industrial_automation') >= 1 and d.get('manufacturing', 0) < d.get('processor', 0) // 2: return 'manufacturing'
        return 'processor'

    def step(self, now, dt):
        self.e.advance(now)
        # Half of the alloy income is earmarked for growing the economy; research and labs may use everything.
        self.budget = getattr(self, 'budget', 0) + .5 * dt / 60 * self.s.districts.get('processor', 0) * 1.08 ** max(0, self.s.districts.get('processor', 0) - 1) * 6
        self.research(now)
        # A new empire has nothing: first the base, and then what needs more energy.
        base = next((key for key in BASE if self.pending(key) < 1), None)
        if base:
            self.build(base, now)
            return
        caps = self.e.capacities()
        housing = 100 + sum(self.c.get('districts', k).population_capacity * n for k, n in self.s.districts.items())
        # Housing first: a civil district itself needs free workers, so running out of both is a dead end.
        target = 'civil_district' if housing - caps['workforce_demand'] < 25 and not any(j['id'] == 'civil_district' for j in self.s.construction) else self.wanted_building()
        if target: self.build(target, now)
        for _ in range(3):
            key = self.economy_building()
            cost = building_quote(self.c, self.s, key)['cost'].get('refined_alloy', 0)
            if cost > self.budget or not self.build(key, now): break
            self.budget -= cost


def scaled(catalog, scale=1.0, tiers=None, start=1.0):
    """What-if copy of the catalogue: costs, durations and research work times ``scale``; one-off projects of a tier times ``tiers[tier]`` on top."""
    from starz import storage
    tiers = tiers or {}
    items = dict(catalog.items)
    mul = lambda values, k: {r: v * k for r, v in values.items()}
    items['districts'] = {key: d.model_copy(update={'cost': mul(d.cost, scale), 'duration': d.duration * scale}) for key, d in catalog.items['districts'].items()}
    items['technologies'] = {}
    for key, t in catalog.items['technologies'].items():
        k = scale * (tiers.get(t.tier, 1) if t.kind == 'breakthrough' else 1)
        items['technologies'][key] = t.model_copy(update={'cost': mul(t.cost, k), 'duration': t.duration * k})
    storage.BASE.update({group: value * scale for group, value in WHAT_IF_BASE.items()})
    return Catalog(items, catalog.sources), start


WHAT_IF_BASE = {'raw': 140000.0, 'processed': 87500.0, 'fuel': 70000.0}


@remembered_effects()
def run(days=90.0, step=300, verbose=True, scale=1.0, tiers=None, start=1.0, visits=None):
    catalog, start = scaled(Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data'), scale, tiers, start)
    goals = [f'{d}_tier_{t}' for t in range(2, 6) for d in DOMAINS] + list(STARGRAVE)
    player = Player(new_engine(catalog), goals)
    player.s.stocks = {r: v * start for r, v in player.s.stocks.items()}
    marks, now, end = {}, 0, days * 86400
    watch = {f'Tier {t} nos três domínios': [f'{d}_tier_{t}' for d in DOMAINS] for t in range(2, 6)}
    watch['Ciência da Stargrave completa'] = list(STARGRAVE)
    while now < end and len(marks) < len(watch):
        passed = visits * 3600 if visits and now >= 3 * 3600 else step
        now += passed
        player.step(now, passed)
        for name, keys in watch.items():
            if name not in marks and all(level(player.s, k) >= 1 for k in keys):
                marks[name] = now
                if verbose:
                    d = player.s.districts
                    print(f'{name}: {now / 3600:7.2f} h ({now / 86400:5.2f} d) | processador {d.get("processor", 0)}, extrator {d.get("ore_extractor", 0)}, centro {d.get("research_lab", 0)}, armazém {d.get("storage_depot", 0)} | gasto liga {player.spent.get("refined_alloy", 0):,.0f}')
    if verbose:
        for name in watch:
            if name not in marks: print(f'{name}: não alcançado em {days:g} dias')
        missing = {k: n for k, n in player.techs.items() if level(player.s, k) < n}
        if missing: print('faltando:', dict(sorted(missing.items())[:12]))
    return marks, player


if __name__ == '__main__':
    run(float(sys.argv[1]) if len(sys.argv) > 1 else 90.0, visits=float(sys.argv[2]) if len(sys.argv) > 2 else None)

"""One account of the public API: the client, what it writes down, and the economy of one planet.

The economy is the greedy player of scripts/balance/simulate.py, so the times can be compared, but every number comes
from the answers of the server. What the API does not show is a constant here, with a comment.
"""
import http.client
import json
import math
import time

DAY = 86400
DOMAINS = ('civil', 'military', 'fundamental')
# Shown only inside the text of a research requirement ("Capacidade científica Civil: 1/3").
TIER_CAPACITY = (1, 3, 6, 10, 15)
# Shown nowhere in the API; documented in docs/persistent-universe.md.
RECRUIT = {'volatiles': 40, 'components': 4}
# A new account has nothing. What grows fastest comes first (scripts/balance/simulate.py), then the ships and their fuel.
BASE = ('solar_field', 'processor', 'ore_extractor', 'civil_district', 'research_lab', 'volatile_well', 'orbital_shipyard', 'fuel_refinery')
MAIN_FUEL = {'chemical_drive': 'ion_fuel', 'nuclear_drive': 'fusion_fuel'}


class Api:
    """Session of one account. Keeps every request: time, answer and whether the refusal was expected."""

    def __init__(self, host, name, log):
        self.host, self.name, self.log, self.cookie = host, name, log, None
        self.calls = []

    def call(self, method, path, body=None, probe=None):
        headers = {'X-Starz-Request': '1', 'Content-Type': 'application/json'}
        if self.cookie:
            headers['Cookie'] = self.cookie
        began = time.time()
        connection = http.client.HTTPConnection(self.host, 8000, timeout=120)
        try:
            connection.request(method, path, None if body is None else json.dumps(body), headers)
            answer = connection.getresponse()
            raw, status, cookie = answer.read(), answer.status, answer.getheader('set-cookie')
        except OSError as exc:
            raw, status, cookie = json.dumps({'detail': repr(exc)}).encode(), 0, None
        finally:
            connection.close()
        if cookie:
            self.cookie = cookie.split(';')[0]
        try:
            data = json.loads(raw)
        except ValueError:
            data = {'detail': raw[:300].decode(errors='replace')}
        entry = {'account': self.name, 'at': began, 'ms': round((time.time() - began) * 1000), 'method': method,
                 'path': path, 'status': status}
        if status != 200:
            entry.update(body=body, detail=data.get('detail'), probe=probe)
        elif method == 'POST' and 'auth' not in path:
            entry.update(body=body, probe=probe)
        self.calls.append(entry)
        self.log.write(json.dumps(entry, ensure_ascii=False) + '\n')
        return status == 200, data

    def get(self, path):
        for _ in range(5):
            ok, data = self.call('GET', path)
            if ok:
                return data
            time.sleep(.5)
        raise RuntimeError(f'{self.name}: {path}: {data}')


def needed(catalog, groups):
    """Technology levels, installations and lab capacity that the goals depend on; ``rank`` is the first group that asks."""
    techs = {t['id']: t for t in catalog['technologies']}
    districts = {d['id'] for d in catalog['districts']}
    levels, infra, rank = {}, {}, {}

    def want(key, level, group):
        rank.setdefault(key, group)
        if levels.get(key, 0) >= level:
            return
        levels[key] = level
        tech = techs[key]
        for ref in tech['requires']:
            if ref in techs:
                want(ref, 1, group)
            elif ref in districts:
                infra[ref] = max(infra.get(ref, 0), 1)
        for ref, n in tech['level_requires'].items():
            want(ref, n, group)
        for ref, n in tech['infrastructure'].items():
            infra[ref] = max(infra.get(ref, 0), n)
        if tech['tier'] > 1 and not tech['advances_tier']:
            want(f"{tech['domain']}_tier_{tech['tier']}", 1, group)
        if tech['advances_tier'] and tech['tier'] > 2:
            want(f"{tech['domain']}_tier_{tech['tier'] - 1}", 1, group)

    for group, goals in enumerate(groups):
        for goal in goals:
            key, level = goal if isinstance(goal, tuple) else (goal, 1)
            want(key, level, group)
    return levels, infra, rank


def slowest(cost, stocks, rates):
    """Of the resources that are short, the one that takes longest to arrive; None when the cost is covered."""
    short = {r: n - stocks.get(r, 0) for r, n in cost.items() if stocks.get(r, 0) < n}
    return max(short, key=lambda r: short[r] / rates[r] if rates.get(r, 0) > 0 else math.inf) if short else None


def unexplained(before, after, paid, credit):
    """Stock changes between two readings of a planet that production, use, payments and deliveries do not cover.

    ``before``/``after``: {'at', 'stocks', 'made', 'used'} with rates per real second. Returns ({resource: amount}, credit left).
    """
    found, left, seconds = {}, dict(credit), after['at'] - before['at']
    for r in after['stocks']:
        change = after['stocks'][r] - before['stocks'].get(r, 0) + paid.get(r, 0)
        most = max(before['made'].get(r, 0), after['made'].get(r, 0)) * seconds
        least = -max(before['used'].get(r, 0), after['used'].get(r, 0)) * seconds
        slack = 1 + .002 * (abs(most) + abs(least) + paid.get(r, 0))
        if change > most + slack:
            extra = change - most
            covered = min(extra, left.get(r, 0))
            left[r] = left.get(r, 0) - covered
            if extra - covered > slack:
                found[r] = extra - covered
        elif change < least - slack:
            found[r] = change - least
    return found, left


class World:
    """One planet: its last state and the orders that keep its economy growing."""

    def __init__(self, account, planet_id=None):
        self.account, self.api, self.planet_id = account, account.api, planet_id
        self.state, self.reading = None, None
        self.paid, self.credit, self.budget = {}, {}, 0
        self.spent = 0  # alloy and components, since the start
        self.share = .5  # of the alloy income, for the economy; research and labs may use everything (simulate.py)

    # What the state says -----------------------------------------------------------------------------------------
    def refresh(self):
        s = self.api.get('/api/state' + (f'?planet_id={self.planet_id}' if self.planet_id else ''))
        self.state, self.stocks, self.levels = s, s['stocks'], dict(s['districts'])
        self.now, self.speed = s['observed_at'], s['speed']
        self.free, self.slots = s['capacities']['available_population'], s['capacities']['construction_slots_available']
        self.energy = s['capacities']['energy_generation'] - s['capacities']['energy_consumption']
        self.queue = [j['id'] for j in s['construction']]
        self.economic = {d['id']: d for d in s['economic_districts']}
        # The server does not reserve workers and energy for work in progress; they are taken when it ends.
        self.free -= sum(self.economic[k]['workforce'] for k in self.queue)
        self.energy -= sum(self.economic[k]['energy_consumption'] for k in self.queue)
        made, used = {}, {}
        for key, n in self.levels.items():
            for r, v in self.economic[key]['production'].items():
                made[r] = made.get(r, 0) + v * n * self.speed / 60
            for r, v in self.economic[key]['processing'].items():
                used[r] = used.get(r, 0) + v * n * self.speed / 60
        reading = {'at': self.now, 'stocks': dict(self.stocks), 'made': made, 'used': used}
        self.elapsed = 0
        if self.reading:
            self.elapsed = self.now - self.reading['at']
            odd, credit = unexplained(self.reading, reading, self.paid, self.credit)
            if odd:  # A battle that was not read yet may tell: loot that came home, or loot that others took.
                taken = self.account.looted(s['active_planet']['id'], self.reading['at'], self.now)
                paid = {r: self.paid.get(r, 0) + taken.get(r, 0) for r in {*self.paid, *taken}}
                odd, credit = unexplained(self.reading, reading, paid, self.credit)
            self.credit = credit
            for r, n in odd.items():
                self.account.odd(f'{r}: {n:+.1f} sem explicação no planeta {s["active_planet"]["id"][:8]}')
            self.budget += self.share * made.get('refined_alloy', 0) * self.elapsed
        self.reading, self.paid, self.made = reading, {}, made
        self.account.read(self)
        for job in s['construction'] + s['defenses']['queue']:
            if job['complete_at'] < self.now - 1:
                self.account.odd(f'ordem vencida que não terminou: {job}')
        return s

    def pay(self, cost):
        for r, n in cost.items():
            self.stocks[r] = self.stocks.get(r, 0) - n
            self.paid[r] = self.paid.get(r, 0) + n
            self.spent += n if r in ('refined_alloy', 'components') else 0

    def affords(self, cost):
        """True when the stock covers it; else remembers what is missing, for the account of the waiting time."""
        r = slowest(cost, self.stocks, self.made)
        if r:
            self.account.lacks.append(r)
            if self.made.get(r):
                self.account.wake((cost[r] - self.stocks.get(r, 0)) / self.made[r])
        return r is None

    def count(self, key):
        return self.levels.get(key, 0) + self.queue.count(key)

    def price(self, key):
        quote = self.state['building_quotes'].get(key)
        district = self.account.districts[key]
        if quote is None:
            return {r: math.inf for r in district['cost']}
        if self.count(key) == quote['level']:
            return dict(quote['cost'])  # Some first levels on the home planet cost nothing.
        return {r: math.ceil(v * quote['cost_growth'] ** self.count(key)) for r, v in district['cost'].items()}

    # Orders ------------------------------------------------------------------------------------------------------
    def order(self, path, body, cost=None, probe=None):
        if self.planet_id:
            body = {**body, 'planet_id': self.planet_id}
        ok, data = self.api.call('POST', path, body, probe)
        if ok:
            self.account.orders += 1
            self.pay(cost or {})
        return data if ok else None

    def recruit(self, people):
        room = int(self.state['population']['capacity'] - self.state['population']['total'])
        people = min(room, math.ceil(people), 100)
        bonus = self.account.effect('recruitment')
        price = {'volatiles': people * RECRUIT['volatiles'] / (1 + bonus), 'components': people * RECRUIT['components']}
        if people < 1 or not self.affords(price):
            return False
        if self.order('/api/universe/recruit', {'amount': people}, price) is None:
            return False
        self.free += people
        self.state['population']['total'] += people
        return True

    def build(self, key, depth=0):
        """Builds ``key`` or whatever is blocking it. True when an order was placed."""
        if depth > 3 or self.slots < 1:
            return False
        district, cost = self.economic[key], self.price(key)
        if any(n > self.state['storage'][r] for r, n in cost.items()) and key != 'storage_depot':
            return self.build('storage_depot', depth + 1)
        quote = self.state['building_quotes'].get(key, {})
        asks = quote.get('asks_free_capacity', True) or self.count(key) != quote['level']
        workers = self.account.districts[key]['workforce']
        if asks and self.free < workers and not self.account.districts[key]['builds_without_free_workers']:
            room = self.state['population']['capacity'] - self.state['population']['total']
            if room >= workers - self.free:
                if not self.recruit(max(20, workers)):
                    return False
            elif key != 'civil_district':
                return self.build('civil_district', depth + 1)
            else:
                return False
        power = self.account.districts[key]['energy_consumption']
        if asks and power > 0 and self.energy < power:
            return self.build('solar_field', depth + 1) if 'solar_field' not in self.queue else False
        if not self.affords(cost):
            return False
        if self.order('/api/build', {'id': key}, cost) is None:
            return False
        self.queue.append(key)
        self.slots -= 1
        self.free -= district['workforce']
        self.energy -= district['energy_consumption']
        return True

    def ship(self, hull, drive='chemical_drive'):
        item = self.account.hulls[hull]
        if self.state['capacities']['shipyard_slots_available'] < 1:
            return False
        if self.free < item['crew'] and not self.recruit(max(20, item['crew'])):
            return False
        if not self.affords(item['cost']):
            return False
        ok = self.order('/api/build-ship', {'hull_id': hull, 'propulsion_id': drive, 'fuel_id': MAIN_FUEL[drive]}, item['cost'])
        if ok:
            self.state['capacities']['shipyard_slots_available'] -= 1
            self.free -= item['crew']
        return bool(ok)

    def rate(self, key, resource, side='production'):
        return self.economic[key][side].get(resource, 0) * self.levels.get(key, 0)

    def next_economy(self):
        ore = self.rate('processor', 'raw_ore', 'processing')
        volatiles = self.rate('processor', 'volatiles', 'processing') + self.rate('fuel_refinery', 'volatiles', 'processing')
        # Unlike simulate.py, volatiles come first: without them nobody is welcomed and every other order stops.
        if self.rate('volatile_well', 'volatiles') < volatiles * 1.3 and self.stocks['volatiles'] < 4000 and 'volatile_well' not in self.queue:
            return 'volatile_well'
        if self.rate('ore_extractor', 'raw_ore') < ore * 1.1 and self.stocks['raw_ore'] < 2000 and 'ore_extractor' not in self.queue:
            return 'ore_extractor'
        if self.account.level('industrial_automation') and self.count('manufacturing') < self.count('processor') // 2:
            return 'manufacturing'
        return 'processor'

    def unlock(self):
        """No volatiles and no free workers: nobody can be welcomed. A well asks for no free workers, but it does ask
        for free energy, and a solar field asks for workers: without both, demolishing is the way out."""
        well = self.account.districts['volatile_well']
        if (self.stocks['volatiles'] >= 40 * well['workforce'] or self.free >= well['workforce']
                or {'volatile_well', 'processor'} & {*self.queue} or self.slots < 1):
            return
        if self.energy >= well['energy_consumption']:
            if self.build('volatile_well'):
                self.account.note('sem voláteis e sem trabalhadores livres: abriu um poço')
            return
        if self.levels.get('processor', 0) < 2:
            return
        if self.order('/api/demolish', {'id': 'processor'}):
            self.account.note('travada sem voláteis, sem trabalhadores livres e sem energia: demoliu um processador para abrir um poço')
            self.levels['processor'] -= 1
            self.free += self.economic['processor']['workforce']
            self.energy += self.economic['processor']['energy_consumption']
            self.build('volatile_well')

    def base(self):
        """Builds the first level of each installation of the base. True while one is missing."""
        missing = next((key for key in BASE if self.count(key) < 1), None)
        if missing:
            self.build(missing)
        return missing is not None

    def grow(self):
        for _ in range(3):
            key = self.next_economy()
            cost = self.price(key).get('refined_alloy', 0)
            if cost > self.budget:
                income = self.share * self.made.get('refined_alloy', 0)
                return self.account.wake((cost - self.budget) / income) if income else None
            if not self.build(key):
                return
            self.budget -= cost


class Account:
    """A player: the home planet, the research and the record of what happened. Subclasses give the plan in ``play``."""
    goals = ()
    pause = 0  # designed seconds between visits; 0 is always there

    def __init__(self, host, name, log):
        self.api = Api(host, name, log)
        self.name = name
        ok, data = self.api.call('POST', '/api/auth/register', {'username': name, 'password': 'playtest-' + name + '-0001'})
        if not ok:
            raise RuntimeError(f'{name}: {data}')
        self.empire = data['empire_id']
        catalog = self.api.get('/api/catalog')
        self.catalog = catalog
        self.techs = {t['id']: t for t in catalog['technologies']}
        self.districts = {d['id']: d for d in catalog['districts']}
        self.hulls = {h['id']: h for h in catalog['ships']}
        self.wanted, self.infra, self.rank = needed(catalog, self.goals)
        self.marks, self.waits, self.oddities, self.notes = {}, {}, {}, []
        self.orders, self.lacks, self.lags, self.done, self.next, self.stopped = 0, [], [], False, 0, None
        self.universe, self.watch = None, {}
        self.home = World(self)
        state = self.home.refresh()
        self.start = next(p['created_at'] for p in state['planets'] if p['home'])

    # Record ------------------------------------------------------------------------------------------------------
    def day(self, at=None):
        return ((time.time() if at is None else at) - self.start) * self.home.speed / DAY

    def mark(self, name, at=None):
        if name not in self.marks:
            self.marks[name] = self.day(at)
            print(f'{self.name:10} dia {self.marks[name]:6.2f}  {name}', flush=True)

    def note(self, text):
        self.notes.append((self.day(), text))
        print(f'{self.name:10} dia {self.day():6.2f}  · {text}', flush=True)

    def odd(self, text):
        self.oddities.setdefault(text.split(':')[0], []).append((self.day(), text))

    # Knowledge ---------------------------------------------------------------------------------------------------
    def level(self, key):
        return self.home.state['empire_levels'].get(key, 0)

    def effect(self, name):
        total = 0
        for key, n in self.home.state['empire_levels'].items():
            tech = self.techs[key]
            total += tech['effects'].get(name, 0) * n
            total += sum(e.get(name, 0) for at, e in tech.get('milestones', {}).items() if n >= int(at))
        return total

    def look(self):
        self.universe = self.api.get('/api/universe')
        return self.universe

    def quote(self, key):
        """Price, work and whether it can start: the rules of the quotes in /api/universe, from the catalogue and the state.

        That answer has every research, takes the lock of the universe and would be half of the requests.
        """
        tech, now, science = self.techs[key], self.level(key), self.home.state['science'][self.techs[key]['domain']]
        opens = (all(self.level(r) or self.home.levels.get(r) for r in tech['requires'])
                 and all(self.level(r) >= n for r, n in tech['level_requires'].items())
                 and all(self.home.levels.get(r, 0) >= n for r, n in tech['infrastructure'].items())
                 and science['capacity'] >= TIER_CAPACITY[tech['tier'] - 1]
                 and (tech['tier'] == 1 or science['specialized'] >= 1 and (tech['advances_tier'] or self.level(f'{tech["domain"]}_tier_{tech["tier"]}'))))
        return {'cost': {r: math.ceil(n * tech['level_cost_growth'] ** now) for r, n in tech['cost'].items()},
                'work': math.ceil(tech['duration'] * tech['level_work_growth'] ** now), 'open': bool(opens)}

    def measure_lag(self):
        """How long after its end the bot sees that an order ended, in designed minutes."""
        s = self.home.state
        running = {j['job_id']: j['complete_at'] for j in s['construction']}
        running.update({f'{d}:{j["active"]}': j['complete_at'] for d, j in s['research_domains'].items() if j['active'] and j['complete_at']})
        for key, due in self.watch.items():
            if key not in running and due <= self.home.now:
                self.lags.append((self.home.now - due) * self.home.speed / 60)
        self.watch = running

    def wake(self, seconds):
        """The next moment worth a look, in real seconds from the last reading."""
        self.next = min(self.next, time.time() + max(0, seconds))

    def read(self, world):
        s = world.state
        ends = [j['complete_at'] for j in s['construction'] + s['defenses']['queue']]
        ends += [j['complete_at'] for j in s['research_domains'].values() if j['active'] and j['complete_at']]
        ends += [f['arrival_at'] for f in s['fleets'] if f['status'] == 'TRANSIT'] + [x['ready_at'] for x in s['ships']]
        for end in ends:
            if end > world.now:
                self.wake(end - world.now + .02)

    # Plan --------------------------------------------------------------------------------------------------------
    def research(self, extra=()):
        """Buys by urgency, one research per idle domain. ``extra``: (rank, weight, name, cost, order) that compete with it."""
        jobs = self.home.state['research_domains']
        idle = [d for d in DOMAINS if not jobs[d]['active']]
        picks = list(extra)
        for domain in idle:
            quotes = {k: self.quote(k) for k, n in self.wanted.items() if self.techs[k]['domain'] == domain and self.level(k) < n}
            options = [(self.rank[k], q['work'], k) for k, q in quotes.items() if q['open']]
            if options:
                rank, work, key = min(options)
                picks.append((rank, work, key, quotes[key]['cost'], lambda key=key, cost=quotes[key]['cost']:
                              self.home.order('/api/research', {'id': key}, cost)))
        kept = {}  # What a more urgent order is saving for.
        for _, _, _, cost, order in sorted(picks, key=lambda p: p[:3]):
            if any(n > self.home.state['storage'][r] for r, n in cost.items()):
                self.home.build('storage_depot')
            elif all(self.home.stocks.get(r, 0) - kept.get(r, 0) >= n for r, n in cost.items()):
                order()
                continue
            kept = {r: kept.get(r, 0) + cost.get(r, 0) for r in {*kept, *cost}}
            self.home.affords(kept)

    def next_installation(self):
        """Cheapest installation that opens research: a required level, a missing special lab, or capacity."""
        home, options = self.home, []
        options += [k for k, n in self.infra.items() if home.count(k) < n and self.available(k)]
        science = home.state['science']
        for domain in DOMAINS:
            pending = home.queue.count('research_lab') + home.queue.count(f'{domain}_lab')
            tiers = [self.techs[k]['tier'] for k, n in self.wanted.items() if self.techs[k]['domain'] == domain and self.level(k) < n
                     and all(self.level(r) >= m for r, m in self.techs[k]['level_requires'].items())]
            tier = max(tiers, default=1)
            if tier > 1 and home.count(f'{domain}_lab') < 1:
                options.append(f'{domain}_lab')
            elif science[domain]['capacity'] + pending < TIER_CAPACITY[min(tier, 5) - 1]:
                options += ['research_lab', f'{domain}_lab']
        return min(options, key=lambda k: home.price(k).get('refined_alloy', 0)) if options else None

    def available(self, key):
        return all(self.level(r) or self.home.levels.get(r) for r in self.districts[key]['requires'])

    def economy(self):
        home = self.home
        if home.base():
            return
        self.mark('Base construída')
        home.unlock()
        capacity, population = home.state['population'], home.state['capacities']
        if capacity['capacity'] - population['workforce_demand'] - population['crew_committed'] < 25 and 'civil_district' not in home.queue:
            home.build('civil_district')
        else:
            target = self.next_installation()
            if target:
                home.build(target)
        home.grow()

    def play(self):
        self.research()
        self.economy()

    def step(self):
        self.next = time.time() + 5
        self.home.refresh()
        if self.stopped:  # From the last order until now there was nothing it could order.
            reason, since = self.stopped
            self.waits[reason] = self.waits.get(reason, 0) + max(0, time.time() - since) * self.home.speed / 3600
        began = time.time()
        self.measure_lag()
        self.orders, self.lacks = 0, []
        for tier in range(2, 6):
            for domain in DOMAINS:
                key = f'{domain}_tier_{tier}'
                if self.level(key):
                    self.mark(key, self.home.now)
            if all(self.level(f'{d}_tier_{tier}') for d in DOMAINS):
                self.mark(f'Tier {tier}')
        self.play()
        self.waits['dando ordens'] = self.waits.get('dando ordens', 0) + (time.time() - began) * self.home.speed / 3600
        if self.orders:
            self.wake(0)  # The ends of what it just ordered are in the next reading.
        self.stopped = (self.lacks[0] if self.lacks else 'ordens em curso', time.time())

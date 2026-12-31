"""What the accounts share about war: defences, raids, reports of battles, and the hunt for a Stargrave."""
import math
import time
from collections import Counter

CREWED = 100  # Ships that one mission may carry.


def value(goods):
    """Alloy, components and volatiles: the unit of every loss in the record."""
    return sum(goods.get(r, 0) for r in ('refined_alloy', 'components', 'volatiles'))


def forces(units):
    return dict(Counter(u['type'] for u in units))


def star(units):
    """Id, hull and shield of the Stargrave in one side of a battle report, or None."""
    return next(({k: u[k] for k in ('id', 'hp', 'shield')} for u in units or ()), None)


def summary(battle):
    """One battle report as the record keeps it."""
    short = {k: battle.get(k) for k in ('at', 'kind', 'planet_id', 'planet_name', 'attacker', 'defender', 'outcome', 'loot', 'incoming', 'intercepted',
                                        'shield_absorbed', 'hull_damage', 'infrastructure_losses', 'technology', 'combat_config') if battle.get(k) is not None}
    for side, fleet in (('attacker', 'attacking'), ('defender', 'defending')):
        short[side + '_ships'] = forces(battle.get(f'{fleet}_fleet_before', ()))
        short[side + '_left'] = forces(battle.get(f'{fleet}_fleet_after', ()))
        short[side + '_star'] = [star(battle.get(f'{side}_stellar_{when}')) for when in ('before', 'after')]
        short[side + '_lost'] = dict(battle.get('economic_losses', {}).get(side, {}))
    short['defenses'], short['defenses_left'] = forces(battle.get('defenses_before', ())), forces(battle.get('defenses_after', ()))
    short['rounds'] = len(battle.get('rounds', ()))
    short['subsystem_damage'] = sum(r['defender'].get('subsystem_damage', 0) for r in battle.get('rounds', ()))
    return short


def star_side(battle):
    """The side of a Stargrave that fought in this battle, or None. A bombardment and a report without rounds are no fight."""
    if battle['kind'] == 'fleet' and battle['rounds']:
        return next((side for side in ('attacker', 'defender') if battle[side + '_star'][0]), None)


def fought(accounts):
    """The reports that the accounts read have a battle with a Stargrave as attacker and one with it as defender."""
    return {'attacker', 'defender'} <= {star_side(b) for a in accounts for b in a.battles.values()}


def unfought(account):
    """The accepted attacks of this account without a battle in its reports, up to its next attack on the same planet."""
    attacks = [o for o in account.war if 'attack' in o]
    for i, order in enumerate(attacks):
        planet, side, since = order['attack']
        until = next((o['attack'][2] for o in attacks[i + 1:] if o['attack'][0] == planet), math.inf)
        if not any(b['kind'] == 'fleet' and b['attacker'] == account.empire and b['planet_id'] == planet and since <= b['at'] < until
                   and (not side or star_side(b) == side) for b in account.battles.values()):
            yield order


class War:
    """Mixin of an account. ``war`` keeps each order of the war with its answer, ``battles`` each report that it received."""

    def __init__(self, *args):
        self.battles, self.war, self.raids = {}, [], []
        super().__init__(*args)
        self.guns = {d['id']: d for d in self.catalog['defenses']}

    # Record ------------------------------------------------------------------------------------------------------
    def tell(self, what, answer, calls):
        """Writes the last order in the record of the war; ``calls`` is how many requests there were before it."""
        if len(self.api.calls) == calls:
            return
        call = self.api.calls[-1]
        if call['status'] != 200:
            answer = str(call['detail'])
        body = {k: f'{len(v)} naves' if k == 'ship_ids' else v for k, v in (call.get('body') or {}).items() if k != 'idempotency_key'}
        self.war.append({'at': call['at'], 'day': self.day(call['at']), 'what': what, 'path': call['path'], 'body': body, 'status': call['status'], 'answer': answer})
        print(f'{self.name:10} dia {self.day(call["at"]):6.2f}  ! {what}: {call["status"]} {answer}', flush=True)

    def command(self, what, path, body, cost=None, answer=lambda data: 'aceita'):
        calls = len(self.api.calls)
        data = self.home.order(path, body, cost)
        self.tell(what, data is not None and answer(data), calls)
        return data

    def news(self):
        """Reads the battles; the loot that comes home is credit, what others took explains the stocks that shrank."""
        universe = self.look()
        for text, count in Counter((r['at'], r['message']) for r in universe['reports']).items():
            if count > 1:
                self.odd(f'aviso repetido: {count} × {text[1]}')
        keys = Counter()
        for battle in reversed(universe['battles']):
            key = f'{battle["at"]:.3f} {battle["planet_id"]} {battle["kind"]}'
            keys[key] += 1
            if keys[key] > 1:
                self.odd(f'relatório repetido: {key}')
            if key in self.battles:
                continue
            self.battles[key] = short = summary(battle)
            if battle['kind'] == 'missile':  # Its report has no losses: the missiles, and the structures that are gone.
                gone = Counter(short['defenses']) - Counter(short['defenses_left'])
                for side, lost in (('attacker', {'strategic_missile': battle['incoming']}), ('defender', gone)):
                    for kind, n in lost.items():
                        for r, amount in self.guns[kind]['cost'].items():
                            short[side + '_lost'][r] = short[side + '_lost'].get(r, 0) + n * amount
            if battle['attacker'] == self.empire:
                if star_side(short):
                    self.mark({'attacker': 'Stargrave ataca', 'defender': 'Stargrave é atacada'}[star_side(short)], battle['at'])
                for r, n in battle['loot'].items():
                    self.home.credit[r] = self.home.credit.get(r, 0) + n
            else:
                self.raids.append((battle['at'], battle['planet_id'], battle['loot']))
            lost = [value(short[side + '_lost']) for side in ('attacker', 'defender')]
            print(f'{self.name:10} dia {self.day(battle["at"]):6.2f}  × {battle["kind"]} em {battle.get("planet_name")}: {battle["outcome"]}; '
                  f'perdas {lost[0]:.0f} / {lost[1]:.0f}; saque {sum(battle["loot"].values()):.0f}', flush=True)
        return universe

    def looted(self, planet, since, until):
        """What others took from this planet between two readings."""
        self.news()
        taken = Counter()
        for at, where, loot in self.raids:
            if where == planet and since < at <= until:
                taken.update(loot)
        return taken

    # Others ------------------------------------------------------------------------------------------------------
    def player(self, name):
        return next(p for p in self.universe['players'] if p['name'] == name)

    def capital(self, name):
        return next(p for p in self.player(name)['planets'] if p['home'])

    def at_war(self, name):
        return self.player(name)['relation']['status'] == 'war'

    def diplomacy(self, name, intent, what):
        answer = self.command(what, '/api/universe/diplomacy', {'target': self.player(name)['id'], 'intent': intent}, answer=lambda d: f'estado: {d["status"]}')
        self.look()
        return answer

    def observe(self, name, mission, what, ships, **more):
        """Reconnaissance or espionage of the home planet of ``name``. Returns the fleet."""
        planet, calls = self.capital(name), len(self.api.calls)
        fleet = self.send(mission, ships, (planet['x'], planet['y']), target_planet_id=planet['id'], **more) if ships else None
        self.tell(what, 'aceita', calls)
        return fleet

    def intelligence(self, planet_id, since=0):
        return next((r for r in self.universe['intelligence'] if r['planet_id'] == planet_id and r['at'] >= since), None)

    def strike(self, what, ships, planet, **aim):
        """A fleet attacks and comes back. Returns the fleet, with the moment when it is home again."""
        calls = len(self.api.calls)
        fleet = self.send('ATTACK', ships[:CREWED], (planet['x'], planet['y']), target_planet_id=planet['id'], **aim) if ships else None
        self.tell(what, f'{len(ships[:CREWED])} naves, chegam em {fleet["arrival_at"] - fleet["departure_at"]:.0f} s reais' if fleet else '', calls)
        if fleet:
            self.war[-1]['attack'] = (planet['id'], 'defender' if 'target_stellar_id' in aim else None, fleet['departure_at'])
            fleet['home_at'] = 2 * fleet['arrival_at'] - fleet['departure_at']
            self.wake(fleet['home_at'] - time.time() + .1)
        return fleet

    def launch(self, what, name, count):
        def arrives(data):
            self.home.state['defenses']['ammunition']['strategic_missile'] -= count
            return f'{count} mísseis, chegam em {data["arrival_at"] - time.time():.0f} s reais'
        return self.command(what, '/api/universe/missiles', {'target': self.capital(name)['id'], 'count': count}, answer=arrives)

    # Defences ----------------------------------------------------------------------------------------------------
    def stock(self, kind):
        """Structures or ammunition of this kind that are ready at the home planet."""
        defenses = self.home.state['defenses']
        return defenses['ammunition'].get(kind, 0) if self.guns[kind]['kind'] == 'ammunition' else sum(u['type'] == kind for u in defenses['units'])

    def arm(self, kind, count):
        """Orders what is missing of this kind, or the energy and the people that it needs. True when it ordered."""
        item, home = self.guns[kind], self.home
        missing = count - self.stock(kind) - sum(j['count'] for j in home.state['defenses']['queue'] if j['type'] == kind and not j.get('repair'))
        if (missing < 1 or home.slots < 1 or not all(self.level(r) or home.levels.get(r) for r in item['requires'])
                or any(self.level(r) < n for r, n in item['level_requires'].items())
                or home.state['capacities']['industrial_capacity'] < item['industrial_requirement']):
            return False
        batch, energy, free = min(missing, 50), home.energy, home.free
        if item['kind'] == 'structure':
            for job in home.state['defenses']['queue']:  # The server reserves what the structures in the queue will use.
                pending = self.guns[job['type']]
                if pending['kind'] == 'structure' and not job.get('repair'):
                    energy, free = energy - job['count'] * pending['energy_consumption'], free - job['count'] * pending['workforce']
            if energy < item['energy_consumption']:
                return home.build('solar_field') if 'solar_field' not in home.queue else False
            if free < item['workforce']:
                return home.recruit(20)
            batch = int(min(batch, energy // item['energy_consumption'], free // item['workforce']))
        batch = max(1, min([batch, *(int(home.stocks.get(r, 0) // n) for r, n in item['cost'].items())]))
        cost = {r: n * batch for r, n in item['cost'].items()}
        if not home.affords(cost) or not home.order('/api/universe/defense', {'id': kind, 'count': batch}, cost):
            return False
        home.slots -= 1
        if item['kind'] == 'structure':
            home.energy -= batch * item['energy_consumption']
            home.free -= batch * item['workforce']
            self.mark('Primeira defesa')
        return True

    def repair(self):
        """Repairs what a battle damaged, the most damaged first."""
        defenses = self.home.state['defenses']
        busy = {j.get('repair') for j in defenses['queue']}
        share = lambda u: u['hp'] / self.guns[u['type']]['hull_points']
        for unit in sorted((u for u in defenses['units'] if share(u) < 1 and u['id'] not in busy), key=share):
            if self.home.slots < 1:
                return
            cost = {r: math.ceil(n * .5 * (1 - share(unit))) for r, n in self.guns[unit['type']]['cost'].items()}
            if self.home.affords(cost) and self.command(f'reparo de {unit["type"]} com {share(unit):.0%} do casco', '/api/universe/defense',
                                                        {'id': unit['type'], 'repair': unit['id']}, cost,
                                                        lambda job: f'pronto em {(job["complete_at"] - job["started_at"]) * self.home.speed / 60:.0f} min do ritmo'):
                self.home.slots -= 1

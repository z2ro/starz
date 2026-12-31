"""The three players: straight to the Stargrave, fleets and colonies, and a few orders every six hours."""
import math
import time
from uuid import uuid4

from bot import DOMAINS, Account, World, needed

# The status counts only fleets that already flew; the mission accepts ships that are docked.
NO_FLEET = 'Nenhuma frota disponível.'
TIERS = [[f'{d}_tier_{t}' for d in DOMAINS] for t in range(2, 6)]
# Beyond the phases of /api/universe/stellar: gates that only a refusal or the documents tell.
MODULE_GATES = ('precision_manufacturing', 'extreme_materials')
DELIVERY_GATE = 'stellar_logistics'
FIRST_INSTALLATIONS = ('ore_extractor', 'volatile_well', 'solar_field', 'processor')


class Commander(Account):
    """What the plans share about ships, maps and the other players."""

    def __init__(self, *args):
        self.map, self.surveys, self.colonists, self.looked, self.trades, self.fuel_idle, self.dry, self.stranded = None, {}, set(), 0, 0, {}, {}, set()
        super().__init__(*args)
        system = self.home.state['system']
        self.at = (system['x'], system['y'])

    def docked(self, hull, drive=None):
        """Ships of a class, with this drive if one is given, ready at the home planet."""
        out = set()
        for fleet in self.home.state['fleets']:
            if fleet['status'] == 'TRANSIT' or fleet['id'] in self.colonists or (fleet['x'], fleet['y']) != self.at:
                out.update(fleet['ship_ids'])
        out |= self.stranded
        return [s for s in self.home.state['ships'] if s['hull_id'] == hull and drive in (None, s['propulsion_id'])
                and s['ready_at'] <= self.home.now and s['id'] not in out]

    def owned(self, hull):
        return sum(s['hull_id'] == hull for s in self.home.state['ships'])

    def free_slot(self):
        return sum(f['status'] == 'TRANSIT' for f in self.home.state['fleets']) < 2 + int(self.effect('fleet_slots'))

    def fuel(self, ships, target, transport=False):
        """Fuel to leave with: there and back."""
        distance = math.dist(self.at, target) or .25
        drives = {p['id']: p for p in self.catalog['propulsion']}
        fuels = {f['id']: f for f in self.catalog['fuels']}
        one_way = sum(math.ceil(s['mass'] * distance / drives[s['propulsion_id']]['fuel_efficiency'] / fuels[s['fuel_id']]['energy_density']) for s in ships)
        return 2 * math.ceil(one_way / (1 + self.effect('fuel') + (self.effect('transport') if transport else 0)))

    def send(self, mission, ships, target, probe=None, cost=None, **more):
        """A mission from home. Nothing is sent without the fuel that the server will ask for."""
        kind, amount = ships[0]['fuel_id'], self.fuel(ships, target, mission == 'TRANSPORT')
        if not probe and not self.free_slot():
            return None
        if self.home.stocks.get(kind, 0) < amount:
            if self.dry.get(kind) != self.home.now:  # Once per visit, however many ships wait.
                self.fuel_idle[kind] = self.fuel_idle.get(kind, 0) + self.home.elapsed * self.home.speed / 3600
                self.dry[kind] = self.home.now
            self.home.affords({kind: amount})
            return None
        body = {'mission': mission, 'ship_ids': [s['id'] for s in ships], **more}
        if 'target_planet_id' not in more and 'stellar_project_id' not in more:
            body.update(x=target[0], y=target[1])
        fleet = self.home.order('/api/universe/mission', body, {**(cost or {}), kind: amount}, probe)
        if fleet:
            if 2 * fleet['fuel_cost'] > amount:
                self.odd(f'combustível: calculado {amount}, cobrado {2 * fleet["fuel_cost"]}')
            # A fuel technology that ended since the last reading makes it cheaper.
            self.home.pay({kind: 2 * fleet['fuel_cost'] - amount})
            self.home.state['fleets'].append(fleet)
        return fleet

    def galaxy(self):
        """The map around home, read again only when a survey has arrived since."""
        landed = [xy for xy, at in self.surveys.items() if at and at < self.home.now]
        if self.map is None or landed:
            self.map = self.api.get('/api/galaxy?radius=3')
            self.surveys.update(dict.fromkeys(landed))
        return sorted(self.map['systems'], key=lambda s: (s['distance'], s['x'], s['y']))

    def explore(self, enough=None):
        """Sends each docked Horizon to the nearest system that nobody was sent to yet."""
        scouts = self.docked('scout_hull')
        if not scouts:
            return
        if any(at and at < self.home.now for at in self.surveys.values()):
            self.mark('Primeiro levantamento', min(at for at in self.surveys.values() if at))
        if enough and enough([s for s in self.galaxy() if s['knowledge_level'] == 'SURVEYED']):
            return
        systems = sorted((self.map or {'systems': self.galaxy()})['systems'], key=lambda s: (s['distance'], s['x'], s['y']))
        unknown = [s for s in systems if s['knowledge_level'] != 'SURVEYED' and (s['x'], s['y']) not in self.surveys]
        if not unknown:
            self.mark('Mapa de raio 3 completo')
        for ship, system in zip(scouts, unknown):
            fleet = self.send('SURVEY', [ship], (system['x'], system['y']))
            if fleet:
                self.surveys[system['x'], system['y']] = fleet['arrival_at']

    def others(self):
        return [p for p in self.universe['players'] if not p['self']]

    def neighbourhood(self, every=30):
        """Offers and proposals of the others, read now and then."""
        if time.time() - self.looked < every:
            return
        self.looked = time.time()
        universe = self.look()
        for player in self.others():
            if player['relation']['proposal'] == player['id'] and player['relation']['status'] != 'allied':
                if self.home.order('/api/universe/diplomacy', {'target': player['id'], 'intent': 'accept'}):
                    self.mark('Aliança aceita')
        for offer in universe['market']:
            if offer['owner'] == self.empire or not self.level('logistics') or self.trades >= 3:
                continue
            if self.home.stocks.get(offer['want'], 0) > 1.5 * offer['want_amount']:
                if self.home.order('/api/universe/market', {'action': 'accept', 'order_id': offer['id']}, {offer['want']: offer['want_amount']}):
                    self.trades += 1
                    self.home.credit[offer['give']] = self.home.credit.get(offer['give'], 0) + offer['give_amount'] * .9
                    self.mark('Primeiro comércio')

    def defend(self, count=2):
        have = len(self.home.state['defenses']['units']) + sum(j['count'] for j in self.home.state['defenses']['queue'])
        gun = next(d for d in self.catalog['defenses'] if d['id'] == 'point_defense')
        cost = gun['cost']
        if have < count and self.home.slots > 0 and min(self.home.free, self.home.energy) >= 1 and self.home.affords(cost):
            if self.home.order('/api/universe/defense', {'id': 'point_defense', 'count': 1}, cost):
                self.home.slots -= 1
                self.mark('Primeira defesa')

    def first_ship(self, hull, drive='chemical_drive'):
        if self.home.ship(hull, drive):
            self.mark('Primeira nave')


class Straight(Commander):
    """As straight as it can to the Stargrave: what the next phase needs comes first."""

    def __init__(self, *args):
        self.snapshot, self.read_at, self.landing, self.asked, self.energy_wait, self.moving = None, 0, 0, None, None, None
        super().__init__(*args)
        self.snapshot = self.api.get('/api/universe/stellar')
        # The first refusals tell what the state does not show.
        self.stellar('module', kind='containment', probe='o que a fabricação exige')
        self.stellar('reserve', x=self.at[0], y=self.at[1], probe='o que a reserva exige')
        phases = [p['research'] for p in self.snapshot['phases']]
        groups = [[f'{d}_tier_2' for d in DOMAINS], [f'{d}_tier_3' for d in DOMAINS], [*phases[0], *MODULE_GATES, DELIVERY_GATE], *phases[1:]]
        self.wanted, self.infra, self.rank = needed(self.catalog, groups)
        self.first_rank = 2

    def stellar(self, action, cost=None, probe=None, **body):
        self.read_at = 0
        return self.home.order(f'/api/universe/stellar/{action}', {**body, 'idempotency_key': str(uuid4())}, cost, probe)

    def known(self, *keys):
        return all(self.level(k) for k in keys)

    def single_stars(self, systems):
        """Systems that a Stargrave may be taken from: surveyed, one star, nobody there."""
        return [s for s in systems if s['knowledge_level'] == 'SURVEYED' and not s['home'] and not s['companions']
                and all(p['ownership'] == 'UNCLAIMED' for p in s['planets'])]

    def modules_to_buy(self):
        if not self.known(*MODULE_GATES):
            return []
        have = {m['kind'] for m in self.snapshot['modules']}
        return [(self.first_rank + i, math.inf, p['module_kind'], self.snapshot['module_cost'],
                 lambda kind=p['module_kind']: self.stellar('module', self.snapshot['module_cost'], kind=kind))
                for i, p in enumerate(self.snapshot['phases']) if p['module_kind'] not in have]

    def project(self):
        """Reserve, deliver and start the phases, from the last snapshot."""
        snapshot = self.snapshot
        for module in snapshot['modules']:
            if module['status'] != 'manufacturing':
                self.mark(f'Módulo {module["kind"]} pronto')
        project = next((p for p in snapshot['projects'] if p['status'] != 'cancelled'), None)
        if project is None:
            if self.known(*snapshot['phases'][0]['research']):
                stars = self.single_stars(self.galaxy())
                if stars and self.stellar('reserve', x=stars[0]['x'], y=stars[0]['y']):
                    self.mark('Estrela reservada')
            return
        for record in project['phase_records']:
            self.mark(f'Fase {record["phase"]} iniciada', record['started_at'])
            if record['completed']:
                self.mark(f'Fase {record["phase"]} concluída', record['completed_at'])
        ready = [m['id'] for m in snapshot['modules'] if m['status'] == 'ready']
        carriers = self.docked('wayfarer_hull')
        if ready and carriers and self.known(DELIVERY_GATE):
            room = self.hulls['wayfarer_hull']['cargo_capacity'] * (1 + self.effect('cargo')) // snapshot['module_cargo']
            fleet = self.send('STELLAR_DELIVERY', carriers[:1], (project['x'], project['y']), stellar_project_id=project['id'], module_ids=ready[:int(room)])
            if fleet:
                self.mark('Primeira entrega de módulo')
                self.read_at, self.landing = 0, fleet['arrival_at']
        done = project['completed_phases']
        if done < 5 and not project['active_phase']:
            phase = snapshot['phases'][done]
            delivered = any(m['kind'] == phase['module_kind'] and m['status'] == 'delivered' for m in snapshot['modules'])
            if delivered and self.known(*phase['research']):
                self.stellar('phase', project_id=project['id'])

    def endgame(self, unit):
        """The Stargrave exists: move it home, then look for a fight."""
        if unit['planet_id'] is None and self.moving is None:
            energy = unit['payload'].get('energy', 0)
            # The answer says only that it is not enough, so it asks again at each 100 more.
            if self.asked is not None and energy < self.asked + 100:
                return
            self.asked = energy
            home = self.home.state['active_planet']['id']
            began = self.energy_wait = self.energy_wait or time.time()
            self.moving = self.stellar_command(unit, 'move', home, probe=f'mover com {energy // 100 * 100:.0f} de energia')
            if self.moving:
                self.mark('Stargrave parte')
                self.note(f'energia: {time.time() - began:.0f} s reais até a primeira partida, com {energy:.0f} de energia; custo {self.moving["energy_cost"]}')
        elif unit['planet_id'] and unit['state'] in ('operational', 'damaged'):
            self.mark('Stargrave chega')
            self.fight(unit)
            self.done = True

    def stellar_command(self, unit, action, planet, probe=None):
        return self.home.order('/api/universe/stargrave', {'unit_id': unit['id'], 'action': action, 'target_planet_id': planet,
                                                           'idempotency_key': str(uuid4())}, probe=probe)

    def fight(self, unit):
        self.look()
        for player in self.others():
            if player['protected_until']:
                self.note(f'{player["name"]} está sob proteção por mais {(player["protected_until"] - self.home.now) / 86400:.2f} dias reais')
            target = next(p['id'] for p in player['planets'] if p['home'])
            if self.home.order('/api/universe/diplomacy', {'target': player['id'], 'intent': 'war'}, probe='guerra'):
                self.mark('Guerra declarada')
            if self.stellar_command(unit, 'attack', target, probe='ataque da Stargrave'):
                self.mark('Stargrave ataca')

    def ends(self):
        """When something of the project ends: a module, a phase or a delivery."""
        ends = [m['complete_at'] for m in self.snapshot['modules'] if m['complete_at']]
        ends += [p['active_phase']['complete_at'] for p in self.snapshot['projects'] if p['active_phase']]
        return [*ends, self.landing]

    def outdated(self):
        if not self.level('stellar_extraction') and not self.level('precision_manufacturing'):
            return False
        return not self.read_at or bool(self.snapshot['units']) or any(self.read_at < end <= self.home.now for end in self.ends())

    def play(self):
        level = self.level
        if self.outdated():
            self.snapshot, self.read_at = self.api.get('/api/universe/stellar'), self.home.now
        for end in self.ends():
            if end > self.home.now:
                self.wake(end - self.home.now + .02)
        if self.snapshot['units']:
            unit = self.snapshot['units'][0]
            self.mark('Stargrave existe')
            self.endgame(unit)
        if all(level(k) for k in (*self.wanted,)):
            self.mark('Ciência da Stargrave')
        self.project()
        self.research(self.modules_to_buy())
        if level('civil_tier_3'):
            if self.owned('scout_hull') < 1:
                self.first_ship('scout_hull')
            if not self.snapshot['projects']:
                self.explore(lambda known: bool(self.single_stars(known)))
        if level('megastructure_engineering') and self.owned('wayfarer_hull') < 1:
            self.first_ship('wayfarer_hull')
        self.economy()
        self.neighbourhood()


class Colony(World):
    """A second planet, from the 24 alloy it starts with to an economy of its own."""

    def __init__(self, account, planet):
        super().__init__(account, planet['id'])
        self.at, self.founded, self.delivered, self.trips, self.fuel = (planet['x'], planet['y']), planet['created_at'], 0, 0, 0
        self.number = len(account.colonies) + 1
        self.share, self.running, self.requested = 1, False, []

    def mark(self, what):
        self.account.mark(f'Colônia {self.number}: {what}', self.now)

    def step(self):
        self.refresh()
        if self.levels.get('ore_extractor'):
            self.mark('mina')
        if self.levels.get('processor'):
            self.mark('processador')
            self.running = True
            own = self.spent + self.stocks['refined_alloy'] + self.stocks['components'] - self.delivered
            if own >= self.delivered:
                self.mark('produziu o que recebeu')
        missing = [k for k in FIRST_INSTALLATIONS if self.count(k) < (2 if k == 'solar_field' else 1)]
        if missing and self.build(missing[0]):
            missing.pop(0)
        # What the freighters should bring, in the order of the installations.
        have = {r: self.stocks.get(r, 0) + self.credit.get(r, 0) for r in self.stocks}
        self.requested = []
        for key in missing:
            for r, n in self.price(key).items():
                if have[r] < n:
                    self.requested.append([r, math.ceil(n - have[r])])
                have[r] = max(0, have[r] - n)
        if self.running and not missing:
            self.unlock()
            self.grow()


class Fleets(Commander):
    """Lives from fleets and colonies: maps, colonies fed by freighters, trade, diplomacy, defences, expeditions."""
    goals = (['civil_tier_2', 'fundamental_tier_2', 'naval_doctrine', 'logistics'], ['astrophysics', 'military_tier_2'],
             [*TIERS[1], 'nuclear_propulsion', 'survey_network', 'intelligence', ('astrophysics', 2), ('logistics', 3)],
             ['fundamental_tier_4', 'expedition_science', 'fuel_efficiency'], ['civil_tier_4', 'military_tier_4', ('astrophysics', 3)], TIERS[3])

    def __init__(self, *args):
        self.colonies, self.turn, self.observed, self.expeditions, self.offers = [], 0, set(), [], 0
        super().__init__(*args)
        self.look()
        for player in self.others():
            self.home.order('/api/universe/diplomacy', {'target': player['id'], 'intent': 'propose'})

    def bring_back(self, fleet):
        """The ship that founded a colony: from the colony, by recall, or by an order from home."""
        colony = next(p['id'] for p in self.home.state['planets'] if (p['x'], p['y']) == (fleet['x'], fleet['y']) and not p['home'])
        body = {'mission': 'REINFORCE', 'ship_ids': fleet['ship_ids'], 'target_planet_id': self.home.state['active_planet']['id']}
        self.api.call('POST', '/api/universe/mission-preview', {**body, 'planet_id': colony}, probe='usar da colônia a nave que a fundou')
        if self.home.order('/api/universe/recall', {'fleet_id': fleet['id']}, probe='chamar de volta a nave que fundou a colônia'):
            self.note('a nave que fundou a colônia voltou pelo recall')
        elif self.home.order('/api/universe/mission', body, probe='trazer por ordem do planeta natal a nave que fundou a colônia'):
            self.note('a nave que fundou a colônia voltou por ordem do planeta natal')
        else:
            self.stranded.update(fleet['ship_ids'])
            self.note(f'a nave que fundou a colônia em {fleet["x"]}:{fleet["y"]} ficou presa')

    def settle(self):
        """A colony when Astrophysics allows one more."""
        for fleet in self.home.state['fleets']:
            if fleet['id'] in self.colonists and fleet['status'] == 'ARRIVED':
                self.colonists.discard(fleet['id'])
                self.bring_back(fleet)
        known = {c.planet_id for c in self.colonies}
        for planet in self.home.state['planets']:
            if not planet['home'] and planet['id'] not in known:
                self.colonies.append(Colony(self, planet))
                self.mark(f'Colônia {len(self.colonies)} fundada', planet['created_at'])
                self.map = None
        flying = len(self.colonists)
        # One at a time: the next colony waits until the last one runs.
        if len(self.colonies) + flying >= int(self.effect('colonies')) or any(not c.running for c in self.colonies):
            return
        scouts, people = self.docked('scout_hull'), 20
        if not scouts:
            return
        if self.home.free < people and not self.home.recruit(people - self.home.free):
            self.home.build('civil_district')
            return
        for system in self.galaxy():
            for planet in system.get('planets', ()):
                status = planet['colonization']
                if planet['ownership'] == 'UNCLAIMED' and (status['eligible'] or status['reason'] == NO_FLEET):
                    fleet = self.send('COLONIZE', scouts[:1], (system['x'], system['y']), cost=status['cost'], planet_index=planet['planet_index'])
                    if fleet:
                        self.colonists.add(fleet['id'])
                        self.home.free -= people
                    if fleet or self.api.calls[-1]['status'] != 200:
                        self.map = None  # Someone may be there since the map was read.
                    return

    def supply(self):
        """Freighters carry what the next installation of a colony costs."""
        for colony in self.colonies:
            ships, cargo = self.docked('wayfarer_hull', 'chemical_drive'), {}
            if not colony.requested or not ships:
                continue
            each = self.hulls['wayfarer_hull']['cargo_capacity'] * (1 + self.effect('cargo'))
            room = each * len(ships)
            for r, n in colony.requested:
                load = math.floor(min(n, room, max(0, self.home.stocks.get(r, 0) - cargo.get(r, 0))))
                cargo[r] = cargo.get(r, 0) + load
                room -= load
            cargo = {r: n for r, n in cargo.items() if n > 0}
            if not cargo:
                self.home.affords(dict(colony.requested[:1]))
                continue
            ships = ships[:math.ceil(sum(cargo.values()) / each)]
            if self.send('TRANSPORT', ships, colony.at, cost=cargo, target_planet_id=colony.planet_id, cargo=cargo):
                colony.trips += len(ships)
                colony.fuel += self.fuel(ships, colony.at, True)
                colony.delivered += sum(cargo.values())
                for r, n in cargo.items():
                    colony.credit[r] = colony.credit.get(r, 0) + n
                colony.requested = []  # Counted again when the colony is read.

    def watch_others(self):
        """One reconnaissance of each neighbour, one espionage, and what an attack answers."""
        ships = self.docked('scout_hull')
        for player in self.others():
            home = next(p for p in player['planets'] if p['home'])
            for mission in ('RECON', 'ESPIONAGE'):
                if ships and (mission, player['id']) not in self.observed and (mission == 'RECON' or self.level('intelligence')):
                    if self.send(mission, ships[:1], (home['x'], home['y']), target_planet_id=home['id']):
                        self.observed.add((mission, player['id']))
                        self.mark({'RECON': 'Primeiro reconhecimento', 'ESPIONAGE': 'Primeira espionagem'}[mission])
                        ships = ships[1:]
            if ships and ('ATTACK', player['id']) not in self.observed and not player['protected_until']:
                self.observed.add(('ATTACK', player['id']))
                self.home.order('/api/universe/diplomacy', {'target': player['id'], 'intent': 'war'}, probe='guerra')
                self.send('ATTACK', ships[:1], (home['x'], home['y']), probe='ataque de frota', target_planet_id=home['id'])

    def expedition(self):
        """Up to three expeditions, each with a Wayfarer: the hold of an Odyssey is too small for what it finds.
        What one brings is shown only while it returns, in the missions of the console."""
        if not self.level('expedition_science') or len(self.expeditions) >= 3:
            return
        if self.owned('odyssey_hull') < 1:
            self.home.ship('odyssey_hull', 'nuclear_drive')
        # Ships of one fleet need the same drive, and the freighters of the colonies have the chemical one.
        elif not any(s['hull_id'] == 'wayfarer_hull' and s['propulsion_id'] == 'nuclear_drive' for s in self.home.state['ships']):
            self.home.ship('wayfarer_hull', 'nuclear_drive')
        ships = [*self.docked('odyssey_hull')[:1], *self.docked('wayfarer_hull', 'nuclear_drive')[:1]]
        # The cargo is the same at any distance; from 30 systems away it is seen on the way back.
        if any(self.expeditions):
            return
        target = (self.at[0] + (30 if self.expeditions else 1), self.at[1])
        fleet = self.send('EXPEDITION', ships, target) if len(ships) == 2 else None
        if fleet:
            self.mark('Primeira expedição')
            time.sleep(max(0, fleet['arrival_at'] - time.time()) + .1)
            back = next((m for m in self.look()['missions'] if m['fleet_id'] == fleet['id'] and m['mission'] == 'RETURN'), None)
            cargo = back['cargo'] if back else {}
            for r, n in cargo.items():
                self.home.credit[r] = self.home.credit.get(r, 0) + n
            self.expeditions.append(cargo)
            self.note(f'expedição a {target[0] - self.at[0]} sistema(s): {2 * fleet["fuel_cost"]:g} de fusão por {cargo or "carga não vista"}')

    def trade(self):
        """Buys ion fuel with alloy as soon as the explorers wait for it, and once more later."""
        waited = self.fuel_idle.get('ion_fuel', 0) > 1
        if self.offers < (1 if waited else 0) + (self.day() > 4) and self.home.stocks['refined_alloy'] > 1000:
            offer = {'action': 'offer', 'give': 'refined_alloy', 'give_amount': 300, 'want': 'ion_fuel', 'want_amount': 200}
            if self.home.order('/api/universe/market', offer, {'refined_alloy': 300}):
                self.offers += 1
                self.home.credit['ion_fuel'] = self.home.credit.get('ion_fuel', 0) + 180
                self.mark('Primeira oferta')

    def play(self):
        self.research()
        if self.owned('scout_hull') < 2 + len(self.stranded):
            self.first_ship('scout_hull')
        self.settle()
        if self.colonies:
            self.turn += 1
            self.colonies[self.turn % len(self.colonies)].step()
        if self.owned('wayfarer_hull') < (5 if self.colonies or self.colonists else 0):
            self.first_ship('wayfarer_hull')
        self.supply()
        if self.level('naval_doctrine'):
            self.defend()
        self.expedition()
        if self.day() > 1.5:
            self.watch_others()
        self.explore()
        self.trade()
        self.economy()
        self.neighbourhood()


class Casual(Commander):
    """Comes back every six hours of the designed pace and gives the orders that are possible then."""
    goals = TIERS
    pause = 6 * 3600

    def __init__(self, *args):
        super().__init__(*args)
        self.look()

    def play(self):
        self.research()
        if self.level('naval_doctrine'):
            self.defend(1)
        if self.owned('scout_hull') < 1 and self.day() > 1:
            self.first_ship('scout_hull')
        self.explore()
        self.economy()
        self.neighbourhood()

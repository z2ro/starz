"""The four players: straight to the Stargrave, fleets and colonies, a few orders every six hours, and a guard against the Stargrave."""
import math
import time
from uuid import uuid4

from bot import DOMAINS, Account, World, needed
from war import War

# The status counts only fleets that already flew; the mission accepts ships that are docked.
NO_FLEET = 'Nenhuma frota disponível.'
TIERS = [[f'{d}_tier_{t}' for d in DOMAINS] for t in range(2, 6)]
# Beyond the phases of /api/universe/stellar: gates that only a refusal or the documents tell.
MODULE_GATES = ('precision_manufacturing', 'extreme_materials')
DELIVERY_GATE = 'stellar_logistics'
FIRST_INSTALLATIONS = ('ore_extractor', 'volatile_well', 'solar_field', 'processor')
RAIDER, PREY, GUARD, STAR = 'frotas', 'casual', 'guarda', 'direta'
FULL_ENERGY = 9000  # Of 10.000: a battle, a journey and a bombardment above the floor of the containment.
SPYINGS = 6  # Espionages of the Stargrave in one hunt; a spy sees nothing while the unit is on a journey.


class Commander(War, Account):
    """What the plans share about ships, maps and the other players."""

    def __init__(self, *args):
        self.map, self.surveys, self.colonists, self.looked, self.trades, self.fuel_idle, self.dry, self.stranded = None, {}, set(), 0, 0, {}, {}, set()
        super().__init__(*args)
        system = self.home.state['system']
        self.at = (system['x'], system['y'])
        self.arsenal, self.story = [], self.campaign()

    def peace(self, *names):
        """Proposes peace and waits for the answers."""
        names = [name for name in names if self.look() and self.at_war(name)]
        for name in names:
            self.diplomacy(name, 'neutral', f'propõe paz a {name}')
        if (yield from self.wait(lambda: self.look() and not any(self.at_war(name) for name in names), 90)) and names:
            self.mark('Paz')

    def campaign(self):
        """The war of this account, as a generator: each ``yield`` waits for the next visit."""
        yield from ()

    def wait(self, ready, seconds=math.inf):
        """Waits in the story until ``ready``; False when the real seconds ran out."""
        end = time.time() + seconds
        while not ready():
            if time.time() > end:
                return False
            self.wake(1)
            yield
        return True

    def fight(self):
        """One visit to the war: the next step of the story, the damaged defences and what the arsenal lacks."""
        next(self.story, None)
        self.repair()
        for kind, count in self.arsenal:
            self.arm(kind, count)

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

    def willing(self, player):
        return True

    def neighbourhood(self, every=30):
        """Offers and proposals of the others, read now and then."""
        if time.time() - self.looked < every:
            return
        self.looked = time.time()
        universe = self.look()
        for player in self.others():
            if player['relation']['proposal'] == player['id'] and player['relation']['status'] != 'allied' and self.willing(player):
                if player['relation']['status'] == 'war':
                    self.diplomacy(player['name'], 'accept', f'aceita a paz de {player["name"]}')
                elif self.home.order('/api/universe/diplomacy', {'target': player['id'], 'intent': 'accept'}):
                    self.mark('Aliança aceita')
        for offer in universe['market']:
            if offer['owner'] == self.empire or not self.level('logistics') or self.trades >= 3:
                continue
            if self.home.stocks.get(offer['want'], 0) > 1.5 * offer['want_amount']:
                if self.home.order('/api/universe/market', {'action': 'accept', 'order_id': offer['id']}, {offer['want']: offer['want_amount']}):
                    self.trades += 1
                    self.home.credit[offer['give']] = self.home.credit.get(offer['give'], 0) + offer['give_amount'] * .9
                    self.mark('Primeiro comércio')

    def first_ship(self, hull, drive='chemical_drive'):
        if self.home.ship(hull, drive):
            self.mark('Primeira nave')


def seen(report):
    """What an observation told, in one line."""
    if report is None:
        return 'nada'
    shown = {k: report[k]['value'] for k in ('ships', 'defenses', 'stocks', 'technology') if report[k]['value'] is not None}
    return f'qualidade {report["quality"]}/3, {"detectado" if report["detected"] else "não detectado"}, {shown}'


class Straight(Commander):
    """As straight as it can to the Stargrave: what the next phase needs comes first."""

    def __init__(self, *args):
        self.snapshot, self.read_at, self.landing, self.unit = None, 0, 0, None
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

    def stellar_command(self, what, action, planet):
        calls = len(self.api.calls)
        self.read_at = 0
        order = self.home.order('/api/universe/stargrave', {'unit_id': self.unit['id'], 'action': action, 'target_planet_id': planet['id'],
                                                           'idempotency_key': str(uuid4())})
        self.tell(what, order and f'custa {order["energy_cost"]} de energia, conclui em {order["arrival_at"] - order["departure_at"]:.0f} s reais', calls)
        if order and action == 'attack':
            self.war[-1]['attack'] = (planet['id'], 'attacker', order['departure_at'])
        if order:  # Until the next reading, which has what the order did.
            self.unit['payload']['active_order_id'] = order['order_id']
        return order

    def able(self, energy=0):
        """The Stargrave takes an order and has this energy."""
        return self.unit['state'] in ('operational', 'damaged') and not self.unit['payload'].get('active_order_id') and self.unit['payload'].get('energy', 0) >= energy

    def bombard(self, name):
        """A bombardment to its end. Any ship or armed defence that is ready there refuses it: then one more assault, twice at most."""
        for _ in range(3):
            # Right after the victory, before ``name`` has anything ready again.
            if not (yield from self.assault(name, 6)) or not (yield from self.wait(self.able, 30)):
                return
            began = time.time()
            order = self.stellar_command(f'bombardeio de {name}', 'bombard', self.capital(name))
            if order:
                self.mark('Bombardeio em preparação')
                self.stellar_command('mover durante a preparação do bombardeio', 'move', self.home.state['active_planet'])
                hit = lambda: any(b['kind'] == 'stellar_bombardment' and b['at'] >= began for b in self.battles.values())
                yield from self.wait(lambda: self.news() and (hit() or time.time() > order['arrival_at'] + 10), order['arrival_at'] - time.time() + 30)
                self.condition('no fim do bombardeio')
                if hit():
                    self.mark('Bombardeio concluído')
                    return
                self.note(f'o bombardeio não aconteceu: {[r["message"] for r in self.universe["reports"] if "bombardeio" in r["message"]][:1]}')

    def condition(self, when):
        payload = self.unit.get('payload')
        self.note(f'Stargrave {when}: {self.unit["state"]}' + (f', casco {payload["hp"]:.0f}, escudo {payload["shield"]:.0f}, energia {payload.get("energy", 0):.0f}, '
                  + ', '.join(f'{k} {v:.0f}' for k, v in payload['subsystems'].items()) if payload else ''))

    def assault(self, name, battles):
        """The Stargrave attacks the home planet of ``name`` until nothing is left there. True when it won."""
        planet = self.capital(name)
        for n in range(1, battles + 1):
            if not (yield from self.wait(lambda: self.able(FULL_ENERGY), 90)):
                return False
            if not self.stellar_command(f'Stargrave ataca {name} ({n}ª batalha)', 'attack', planet):
                return False
            yield from self.wait(lambda: not self.unit.get('payload', {}).get('active_order_id'), 60)
            self.news()
            self.condition(f'depois de atacar {name}')
            if [b['outcome'] for b in self.battles.values() if b['planet_id'] == planet['id'] and b['attacker'] == self.empire][-1:] == ['attacker']:
                return True
        return False

    def campaign(self):
        yield from self.wait(lambda: self.unit)
        distance = math.dist(self.at, next((p['x'], p['y']) for p in self.snapshot['projects'] if p['status'] != 'cancelled'))
        yield from self.wait(lambda: self.able(1000 + math.ceil(100 * distance)))
        self.stellar_command('Stargrave parte para o planeta natal', 'move', self.home.state['active_planet'])
        self.mark('Stargrave parte')
        yield from self.wait(lambda: self.unit['planet_id'])
        self.mark('Stargrave chega')
        self.news()
        for name in (GUARD, PREY):
            self.diplomacy(name, 'war', f'declara guerra a {name}')
        self.observe(GUARD, 'RECON', f'reconhecimento de {GUARD}', self.docked('scout_hull')[:1])
        yield from self.wait(lambda: self.news() and self.intelligence(self.capital(GUARD)['id']), 20)
        self.note(f'o que o reconhecimento viu: {seen(self.intelligence(self.capital(GUARD)["id"]))}')
        # The guard hunts the Stargrave after its first battle there, so the bombardment comes before.
        yield from self.bombard(PREY)
        yield from self.assault(GUARD, 1)
        for state in ('incapacitated', 'sealed_wreck'):
            while self.unit['state'] != state and self.unit['state'] != 'sealed_wreck':
                known = len(self.battles)
                if not (yield from self.wait(lambda: self.news() and len(self.battles) > known or self.unit['state'] == state, 120)):
                    break
            else:
                self.mark({'incapacitated': 'Stargrave incapacitada', 'sealed_wreck': 'Stargrave destruída'}[self.unit['state']])
            self.condition('no fim da espera')
        yield from self.peace(GUARD, PREY)
        self.done = True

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
        self.unit = next(iter(self.snapshot['units']), None)
        if self.unit:
            self.mark('Stargrave existe')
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
        self.fight()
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
    goals = (['civil_tier_2', 'fundamental_tier_2', 'naval_doctrine', 'logistics'], ['astrophysics', 'military_tier_2', ('weapons', 2), 'sensor_array'],
             [*TIERS[1], 'nuclear_propulsion', 'survey_network', 'intelligence', ('astrophysics', 2), ('logistics', 3)],
             ['fundamental_tier_4', 'expedition_science', 'fuel_efficiency'], ['civil_tier_4', 'military_tier_4', ('astrophysics', 3)], TIERS[3])

    def __init__(self, *args):
        self.colonies, self.turn, self.observed, self.expeditions, self.offers, self.escort, self.freight = [], 0, set(), [], 0, 0, 0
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

    def raid(self, what, name, guns, freighters=5):
        """Vanguards and the freighters that are free attack the home planet of ``name``. Waits until the fleet is home."""
        fleet = None
        def leaves():
            nonlocal fleet
            escort = self.docked('vanguard_hull', 'chemical_drive')
            holds = self.docked('wayfarer_hull', 'chemical_drive')[:freighters]
            if len(escort) >= guns and (holds or not freighters):
                fleet = self.strike(what, [*escort[:guns], *holds], self.capital(name))
            return fleet
        if (yield from self.wait(leaves, 600)):
            yield from self.wait(lambda: time.time() > fleet['home_at'] + .5)
            self.news()

    def campaign(self):
        """Raids on a planet without a guard, on the guard and on a planet that armed itself; then missiles, then peace."""
        yield from self.wait(lambda: self.level('military_tier_2'))
        self.escort, self.freight = 2, 2
        yield from self.wait(lambda: self.docked('vanguard_hull'))
        self.diplomacy(PREY, 'war', f'declara guerra a {PREY}')
        yield from self.wait(lambda: not any(p['protected_until'] for p in self.others()))
        for name in (PREY, GUARD):
            if not self.at_war(name):
                self.diplomacy(name, 'war', f'declara guerra a {name}')
        yield from self.scout(PREY)
        yield from self.raid(f'saque de {PREY}, sem guarda', PREY, 2)
        yield from self.scout(GUARD)
        yield from self.raid(f'ataque fraco a {GUARD}', GUARD, 2, 0)
        yield from self.scout(PREY, armed=True)
        yield from self.raid(f'ataque fraco a {PREY}, já com guarda', PREY, 2, 0)
        self.escort = 8
        self.arsenal = [('orbital_missile_battery', 1), ('strategic_missile', 20)]
        yield from self.wait(lambda: len(self.docked('vanguard_hull')) >= 8, 900)
        yield from self.scout(PREY, armed=True)
        yield from self.raid(f'saque de {PREY}, com guarda', PREY, 8)
        if (yield from self.wait(lambda: self.stock('strategic_missile') >= 20, 900)):
            self.arsenal = []
            yield from self.scout(PREY, armed=True)
            for name in (PREY, GUARD):
                self.launch(f'salva contra {name}', name, 10)
            known = len(self.battles)
            yield from self.wait(lambda: self.news() and len(self.battles) >= known + 2, 60)
        yield from self.wait(lambda: any(b['attacker'] == self.player(GUARD)['id'] for b in self.news() and self.battles.values()), 300)
        yield from self.peace(PREY, GUARD)

    def scout(self, name, armed=False):
        """A reconnaissance right before the attack, read when it arrives; ``armed``: again until it sees defences, up to two real minutes."""
        end, planet, report = time.time() + 120, self.capital(name)['id'], None
        while report is None or armed and not report['defenses']['value'] and time.time() < end:
            began = time.time()
            if not (yield from self.wait(lambda: self.observe(name, 'RECON', f'reconhecimento de {name}', self.docked('scout_hull')[:1]), 120)):
                return
            if (yield from self.wait(lambda: self.news() and self.intelligence(planet, began), 30)):
                report = self.intelligence(planet)
                self.note(f'o que o reconhecimento de {name} viu: {seen(report)}')
            if armed and not (report and report['defenses']['value']):
                yield from self.wait(lambda: time.time() > began + 15)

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
        if self.owned('wayfarer_hull') < max(self.freight, 5 if self.colonies or self.colonists else 0):
            self.first_ship('wayfarer_hull')
        if self.owned('vanguard_hull') < self.escort:
            self.home.ship('vanguard_hull')
        self.fight()
        self.supply()
        self.arm('point_defense', 2)
        self.expedition()
        if self.day() > 1.5:
            self.watch_others()
        self.explore()
        self.trade()
        self.economy()
        self.neighbourhood()


class Casual(Commander):
    """Comes back every six hours of the designed pace and gives the orders that are possible then. Builds defences only after an attack,
    and no more after one of a Stargrave."""
    goals = TIERS
    pause = 6 * 3600

    def __init__(self, *args):
        super().__init__(*args)
        self.look()

    def campaign(self):
        while True:
            self.news()
            yield

    def play(self):
        self.research()
        raids = [b for b in self.battles.values() if b['defender'] == self.empire]
        if any(b['attacker_star'][0] for b in raids):  # Under a Stargrave it gives up: no defence, repair or ship any more.
            next(self.story, None)
        else:
            if raids:
                self.arsenal = [('point_defense', 6)]
            self.fight()
            if self.owned('scout_hull') < 1 and self.day() > 1:
                self.first_ship('scout_hull')
            self.explore()
        self.economy()
        self.neighbourhood()


class Guard(Commander):
    """Arms itself: defences of each kind, one raid of its own, and a fleet with the countermeasures against a Stargrave."""
    goals = (['civil_tier_2', 'fundamental_tier_2', 'naval_doctrine'], [*TIERS[1], ('weapons', 2), 'armor', 'shields', ('computing', 2)],
             [('weapons', 3), ('armor', 3), ('shields', 3), 'fleet_coordination', 'intelligence', ('sensor_array', 3), ('nuclear_propulsion', 2), ('habitation', 3)],
             ['military_tier_4', 'fundamental_tier_4'], ['containment_warfare', ('habitation', 6)],
             [('weapons', 5), ('armor', 5), ('shields', 5), ('habitation', 8), ('orbital_engineering', 5), ('capital_architecture', 2)])
    # Shares of the value of the fleet. No Dominion: Military V costs as much as 22 of them.
    FLEET = {'leviathan_hull': .5, 'aegis_hull': .25, 'vanguard_hull': .25}
    LIMIT = 15 * 35700  # Alloy and components in the fleet; a quarter of it before Military IV, so that the ships fit in one mission.

    def __init__(self, *args):
        self.purse, self.avenged, self.looked_at = 0, False, 0
        super().__init__(*args)
        self.look()
        self.infra['orbital_shipyard'] = 5
        self.infra['fuel_refinery'] = 7
        self.worth = {k: h['cost']['refined_alloy'] + h['cost']['components'] for k, h in self.hulls.items()}

    def willing(self, player):
        return self.avenged or player['name'] != RAIDER

    def warships(self):
        return [s for hull in self.FLEET for s in self.docked(hull, 'nuclear_drive')]

    def muster(self):
        """Builds the ship that the fleet lacks most, from a share of the income."""
        home = self.home
        if not self.level('nuclear_propulsion'):
            return
        self.purse += (.7 if self.level('containment_warfare') else .2) * home.made.get('refined_alloy', 0) * home.elapsed
        open_hulls = [k for k in self.FLEET if all(self.level(r) or home.levels.get(r) for r in self.hulls[k]['requires'])]
        worth, limit = {k: self.owned(k) * self.worth[k] for k in self.FLEET}, self.LIMIT / (1 if self.level('military_tier_4') else 4)
        while open_hulls and sum(worth.values()) < limit and home.state['capacities']['shipyard_slots_available'] > 0:
            hull = max(open_hulls, key=lambda k: self.FLEET[k] * (sum(worth.values()) + 1) - worth[k])
            cost = self.hulls[hull]['cost']['refined_alloy']
            if self.purse < cost:
                return
            people = home.state['population']
            if home.free < self.hulls[hull]['crew'] and people['capacity'] - people['total'] < self.hulls[hull]['crew']:
                if 'civil_district' not in home.queue:
                    home.build('civil_district')
                return
            if not home.ship(hull, 'nuclear_drive'):
                return
            home.state['ships'].append({'id': None, 'hull_id': hull, 'propulsion_id': 'nuclear_drive', 'ready_at': math.inf})
            self.purse -= cost
            worth[hull] += self.worth[hull]

    def star_battle(self):
        """The last battle with a Stargrave against this account."""
        return next((b for b in reversed(self.battles.values()) if b['attacker_star'][0] and b['defender'] == self.empire), None)

    def campaign(self):
        raider = self.player(RAIDER)['id']
        raided = lambda: any(b['attacker'] == raider for b in self.battles.values())
        yield from self.wait(lambda: self.reading() and (self.star_battle() or raided() and self.at_war(RAIDER) and len(self.docked('vanguard_hull', 'nuclear_drive')) >= 6))
        if not self.star_battle():
            planet = self.capital(RAIDER)
            fleet = None
            def leaves():
                nonlocal fleet
                holds = self.docked('wayfarer_hull', 'nuclear_drive')
                fleet = self.strike(f'resposta a {RAIDER}', [*self.docked('vanguard_hull', 'nuclear_drive'), *holds], planet) if holds else None
                return fleet
            if (yield from self.wait(leaves, 300)):
                yield from self.wait(lambda: time.time() > fleet['home_at'] + .5)
                self.news()
                self.note(f'a frota voltou: {len(self.docked("vanguard_hull", "nuclear_drive"))} Vanguard no planeta natal')
            self.avenged = True
        yield from self.wait(lambda: self.reading() and self.star_battle())
        yield from self.hunt()

    def reading(self):
        """Reads the battles every five seconds, from the end of the protection on."""
        if self.day() > 7 and time.time() - self.looked_at > 5:
            self.looked_at = time.time()
            self.news()
        return True

    def locate(self, unit):
        """The planet that the Stargrave orbits: the own one shows it; the orbits of others only answer whether it is there."""
        contacts = self.api.get('/api/universe/stellar')['contacts']
        near = next((c['planet_id'] for c in contacts if c['id'] == unit), None)
        if near:
            return next(p for p in self.home.state['planets'] if p['id'] == near)
        ships = self.docked('odyssey_hull')[:1]
        for name in (PREY, STAR):
            if ships and self.observe(name, 'ESPIONAGE', f'procura a Stargrave na órbita de {name}', ships, target_stellar_id=unit):
                return self.capital(name)

    def shown(self, unit):
        """A current report shows this Stargrave: only then the server accepts an aim at one of its parts."""
        return any(unit in (r['stellar_units']['value'] or {}) for r in self.look()['intelligence'] if r['status'] == 'CURRENT')

    def spy(self, unit, orbit):
        """One espionage of the Stargrave, when the Odyssey is home. False when the server says that the unit is not in this orbit."""
        yield from self.wait(lambda: self.shown(unit) or self.docked('odyssey_hull'), 30)
        ship = self.docked('odyssey_hull')[:1]
        if self.shown(unit) or not ship:
            return True
        calls = len(self.api.calls)
        fleet = self.send('ESPIONAGE', ship, (orbit['x'], orbit['y']), target_planet_id=orbit['id'], target_stellar_id=unit)
        self.tell('espionagem da Stargrave', 'aceita', calls)
        if fleet:
            home = 2 * fleet['arrival_at'] - fleet['departure_at'] + .5
            yield from self.wait(lambda: self.shown(unit) or time.time() > home)
            self.note(f'a espionagem {"mostra" if self.shown(unit) else "não mostra"} a Stargrave')
            return True
        return 'indisponível nesta órbita' not in str(self.api.calls[-1].get('detail'))

    def hunt(self):
        """Attacks the Stargrave wherever it is: armament, then containment, then hull, while there is a fleet."""
        unit = self.star_battle()['attacker_star'][0]['id']
        hurt, orbit, spied = {'weapons': 0, 'containment': 0}, None, 0
        full = 12000
        while self.owned('leviathan_hull') + self.owned('aegis_hull') + self.owned('vanguard_hull'):
            ships = self.warships()
            if orbit is None or not ships:
                orbit = self.locate(unit)
                self.wake(1)
                yield
                continue
            part = next((k for k, n in hurt.items() if n < full - 1), None)
            able = part and self.level('containment_warfare')
            if able and spied < SPYINGS and self.owned('odyssey_hull') and not self.shown(unit):
                spied += 1
                if not (yield from self.spy(unit, orbit)):
                    orbit = None
                yield
                continue
            aim = {'target_subsystem': part} if able and self.shown(unit) else {}
            fleet = self.strike(f'ataque à Stargrave ({"mira: " + part if aim else "sem mira"})', ships, orbit, target_stellar_id=unit, **aim)
            if not fleet:
                detail = str(self.api.calls[-1].get('detail'))
                if 'Contenção ainda protegida' in detail:
                    fleet = self.strike('ataque à Stargrave (sem mira, contra o escudo)', ships, orbit, target_stellar_id=unit)
                elif 'indisponível nesta órbita' in detail:
                    orbit = None
            if fleet:
                known = len(self.battles)
                yield from self.wait(lambda: time.time() > fleet['home_at'] + .3)
                self.news()
                for battle in list(self.battles.values())[known:]:
                    if battle['defender_star'][0] and battle['combat_config'].get('target_subsystem'):
                        hurt[battle['combat_config']['target_subsystem']] += battle['subsystem_damage']
                    if battle['defender_star'][1] and battle['defender_star'][1]['hp'] <= 0:
                        return
            yield

    def play(self):
        self.research()
        if self.level('naval_doctrine'):
            self.arsenal = [('point_defense', 4), ('heavy_em_cannon', 3), ('missile_interceptor', 2), ('interceptor_missile', 24), ('planetary_shield', 3)]
        self.fight()
        if self.level('nuclear_propulsion') and self.owned('wayfarer_hull') < 1:
            self.home.ship('wayfarer_hull', 'nuclear_drive')
        if self.level('fundamental_tier_3') and self.owned('odyssey_hull') < 1:
            self.home.ship('odyssey_hull', 'nuclear_drive')
        self.muster()
        self.economy()
        self.neighbourhood()

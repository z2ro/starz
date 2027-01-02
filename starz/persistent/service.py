"""Authoritative shared transactions. One universe lock orders cross-empire effects.

shortcut: coarse universe serialization suits a local experiment; shard by ordered
empire/planet locks before scaling to a public population.
"""
from copy import deepcopy
from itertools import takewhile
from math import ceil
from time import time
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL

from sqlalchemy import and_, func, or_, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..data import DataValidationError
from ..db import models as m
from ..db.store import load, persist, utc, epoch, _planet_summary, validate_state
from ..simulation import Engine
from ..universe import generate_system, colonization_viability
from ..progression import effect, level, research_quote, building_quote
from .. import pace, wording
from ..defenses import defense_quote
from .combat import resolve_battle, resolve_missiles, local_defenders, berth
from .intelligence import gather_intelligence, intel_view, known_threat
from .combat_rules import interdiction_delay
from . import lifecycle, set_aside, stellar_delivery
from ..travel import preview_travel

# What the courier of a contract hands over; the rest is its fee.
COURIER_SHARE = .9
# Roles of the hulls that may found a colony.
COLONIZERS = {'exploration', 'logistics'}


def require(condition, message):
    if not condition:
        raise DataValidationError(message)


def locate(engine, ship):
    fleet = next((f for f in engine.state.fleets if ship['id'] in f['ship_ids']), None)
    return (fleet['x'], fleet['y']) if fleet else (ship['system_x'], ship['system_y'])


def departure_planet(engine, ship, fleets):
    """The planet that a fleet leaves and returns to, whatever planet is selected.

    From open space it is the planet where the ships were built, if that is in the same system, else None.
    """
    s, here = engine.state, locate(engine, ship)
    local = [p['id'] for p in s.planets if (p['x'], p['y']) == here]
    standing = next((id for id in local if ship in local_defenders(engine, id)), None)
    return standing or next((f['origin_planet_id'] for f in fleets if f.get('origin_planet_id') in local), None)


def busy(engine, ship):
    return ship['ready_at'] > engine.state.last_updated or any(ship['id'] in f['ship_ids'] and f['status'] == 'TRANSIT' for f in engine.state.fleets)


def power(engine, ships, defensive=False):
    c, s = engine.catalog, engine.state
    modifier = 1 + effect(c, s, 'weapons') + effect(c, s, 'armor') * .5 + effect(c, s, 'shields') * .5
    result = sum((c.get('ships', x['hull_id']).combat_power + c.get('ships', x['hull_id']).carrier_capacity * 5 * (1 + effect(c, s, 'carrier'))) * modifier for x in ships)
    if defensive:
        result += s.districts.get('orbital_battery', 0) * 12 * (1 + effect(c, s, 'defense') + effect(c, s, 'shields'))
    return result


def can_colonize(engine):
    """Does a ship that may found a colony stand ready on some planet of the player?"""
    return any(engine.catalog.get('ships', ship['hull_id']).role in COLONIZERS
               for planet in engine.state.planets for ship in local_defenders(engine, planet['id'])
               if locate(engine, ship) == (planet['x'], planet['y']))


def colonization_status(engine, x, y, planet_index, ready):
    """The answer of the engine, with ready ships in place of the arrived fleet that it asks for."""
    fleets = engine.state.fleets
    engine.state.fleets = [*fleets, {'status': 'ARRIVED'}]
    try:
        status = engine.colonization_status(x, y, planet_index)
    finally:
        engine.state.fleets = fleets
    if status['eligible'] and not ready:
        return {**status, 'eligible': False, 'reason': 'Nenhuma nave de exploração ou logística pronta em um planeta seu.'}
    return status


def way_home(engine, fleet):
    """Planet of origin, seconds and fuel of the return of an arrived fleet."""
    s, c = engine.state, engine.catalog
    destination = next((p for p in s.planets if p['id'] == fleet.get('origin_planet_id')), None)
    require(destination is not None, 'Origem não disponível para retorno.')
    ships = [ship for ship in s.ships if ship['id'] in fleet['ship_ids']]
    quotes = [preview_travel(c, (fleet['x'], fleet['y']), (destination['x'], destination['y']), ship, ship['propulsion_id'], 'NORMAL', intra_system=True) for ship in ships]
    require(bool(quotes), 'Frota sem naves operacionais.')
    return (destination, max(1, ceil(max(q['eta_seconds'] for q in quotes) / (1 + effect(c, s, 'speed')))),
            ceil(sum(q['fuel_cost'] for q in quotes) / (1 + effect(c, s, 'fuel'))))


def elsewhere(engine, ships):
    """Why these ships take no order from the selected planet of the same system, and what to do."""
    s, ids = engine.state, {ship['id'] for ship in ships}
    hosts = [(planet, ids & {ship['id'] for ship in local_defenders(engine, planet['id'])}) for planet in s.planets
             if (planet['x'], planet['y']) == (s.system_x, s.system_y)]
    outside = ids - {id for _, here in hosts for id in here}
    if outside:
        if any(fleet.get('fuel_reserve', 0) < way_home(engine, fleet)[2] for fleet in s.fleets if outside & set(fleet['ship_ids'])):
            # With a planet of another system selected, dispatch adds up the reserves of the fleets that leave together.
            return ('Há naves neste sistema fora dos seus planetas e sem reserva para retornar à origem. '
                    'Traga de um planeta seu em outro sistema uma frota com o mesmo motor e combustível e com reserva para todas as naves. '
                    'Depois, com aquele planeta selecionado, mande todas juntas reforçar um planeta seu deste sistema.')
        return 'Há naves neste sistema fora dos seus planetas. Mande a frota delas retornar à origem.'
    names = [generate_system(s.seed, p['x'], p['y'], engine.catalog).planets[p['planet_index']].name for p, here in hosts if here]
    if len(names) == 1:
        return f'Estas naves estão em {names[0]}. Selecione esse planeta para dar a ordem.'
    return f'Estas naves estão em planetas diferentes: {", ".join(names)}. Dê uma ordem em cada planeta.'


class PersistentStore:
    def __init__(self, database, catalog, seed='STARZ-PERSISTENT', clock=time):
        self.database, self.catalog, self.seed, self.clock = database, catalog, seed, clock
        self.halted = set()  # Empires that the heartbeat could not bring forward since the start.
        self.unfinished = set()  # Account and last access of each extinction that failed since the start.

    def lock(self, session):
        session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended('starz-persistent-universe', 0))"))

    def universe(self, session):
        session.execute(insert(m.Universe).values(id=uuid4(), name='Persistent Universe', seed=self.seed, created_at=utc(self.clock())).on_conflict_do_nothing(index_elements=['name']))
        return session.scalar(select(m.Universe).where(m.Universe.name == 'Persistent Universe'))

    def create_player(self, session, username):
        self.lock(session)
        universe = self.universe(session)
        count = session.query(m.Empire).filter_by(universe_id=universe.id, extinct_at=None).count()
        occupied = {(s.x, s.y) for s in session.scalars(select(m.StarSystem).where(m.StarSystem.universe_id == universe.id))}
        chosen = None
        # Deterministic spiral allocation, real physically viable worlds only.
        for radius in range(0, 40):
            for x in range(-radius, radius + 1):
                for y in range(-radius, radius + 1):
                    if max(abs(x), abs(y)) != radius or (x, y) in occupied:
                        continue
                    system = generate_system(universe.seed, x, y, self.catalog)
                    if colonization_viability(system.planets[0], next(iter(self.catalog.items['colonization'].values()))) == 'VIABLE':
                        chosen = (x, y)
                        break
                if chosen: break
            if chosen: break
        require(chosen is not None and count < 1000, 'Universo local sem posições iniciais disponíveis.')
        now = self.clock()
        star = m.StarSystem(universe_id=universe.id, x=chosen[0], y=chosen[1], created_at=utc(now))
        session.add(star); session.flush()
        empire = m.Empire(universe_id=universe.id, home_system_id=star.id, name=username, created_at=utc(now), last_updated=utc(now))
        session.add(empire); session.flush()
        planet = m.Planet(system_id=star.id, planet_index=0, empire_id=empire.id, population_total=100, created_at=utc(now), last_updated=utc(now))
        session.add(planet); session.flush()
        empire.home_planet_id = planet.id
        s = Engine.new(self.catalog, universe.seed, *chosen, now).state
        s.planet_id = s.home_planet_id = str(planet.id)
        s.planets = [_planet_summary(planet, star, True)]
        persist(session, empire, planet, s)
        return empire

    def engines(self, session, universe_id, stamp, only=None):
        result = {}
        query = select(m.Empire).join(m.EmpireProgress).where(m.Empire.universe_id == universe_id).order_by(m.Empire.id)
        for empire in session.scalars(query if only is None else query.where(m.Empire.id.in_(only))):
            while True:
                e = Engine(self.catalog, load(session, empire, catalog=self.catalog))
                # A finished laboratory changes the end of the research that was saved before it.
                e._research_eta()
                cursor = e.state.last_updated
                defense_payloads=session.scalars(select(m.PlanetDefenseState.payload).join(m.Planet).where(m.Planet.empire_id==empire.id)).all()
                boundaries = [j['complete_at'] for payload in defense_payloads for j in payload.get('queue',[])]
                boundaries += [epoch(t) for t in session.scalars(select(m.Construction.complete_at).join(m.Planet).where(m.Planet.empire_id == empire.id))]
                if e.state.research['complete_at'] is not None: boundaries.append(e.state.research['complete_at'])
                boundaries.extend(f['arrival_at'] for f in e.state.fleets if f['status'] == 'TRANSIT')
                boundary = min([max(stamp, cursor), *(t for t in boundaries if cursor < t <= stamp)])
                previous_levels = deepcopy(e.state.universe.get('levels', {}))
                e.advance(boundary)
                persist(session, empire, session.get(m.Planet, empire.home_planet_id), e.state)
                session.flush()
                for planet in list(e.state.planets):
                    if planet['id'] == str(empire.home_planet_id): continue
                    local = Engine(self.catalog, load(session, empire, planet_id=planet['id'], catalog=self.catalog))
                    current_levels = local.state.universe['levels']
                    # Research finishing at the boundary must not improve past colony production.
                    local.state.universe['levels'] = previous_levels
                    local.advance_planet(boundary)
                    local.state.universe['levels'] = current_levels
                    persist(session, empire, session.get(m.Planet, UUID(planet['id'])), local.state)
                    session.flush()
                if boundary >= stamp: break
            result[str(empire.id)] = Engine(self.catalog, load(session, empire, catalog=self.catalog))
        return result

    def parties(self, session, order):
        """Empires whose state the resolution of this order reads or writes."""
        p = order.payload
        if p.get(lifecycle.EXTINCT): return {order.empire_id}
        planets = [UUID(id) for id in (p.get('target'), p.get('target_planet_id'), *(d[0] for d in p.get('deliveries', []))) if id]
        unit = p.get('combat', {}).get('target_stellar_id')
        owners = set(session.scalars(select(m.Planet.empire_id).where(m.Planet.id.in_(planets)))) if planets else set()
        if unit:
            owners |= set(session.scalars(select(m.StellarUnit.empire_id).where(m.StellarUnit.id == UUID(unit))))
        return (owners | {order.empire_id}) - {None}

    def settle(self, session, universe, stamp):
        """Resolve what is due in the whole universe. An empire that no order touches stays at its last update."""
        # Resolve in timestamp order, so offline raids cannot steal future production.
        while True:
            order = session.scalar(select(m.UniverseOrder).where(m.UniverseOrder.universe_id == universe.id, m.UniverseOrder.resolved == False, m.UniverseOrder.due_at <= utc(stamp), set_aside.waiting()).order_by(m.UniverseOrder.due_at, m.UniverseOrder.id).limit(1))
            expired = lifecycle.next_extinction(self, session, universe, stamp)
            if expired:
                at = epoch(expired.last_access_at + lifecycle.inactivity(self.catalog))
                # An order due at the same instant still counts.
                if order is None or at < epoch(order.due_at):
                    unfinished = expired.id, expired.last_access_at
                    try:
                        with session.begin_nested():
                            lifecycle.extinguish(self, session, expired, at)
                    except Exception as error:
                        if set_aside.database_failed(error): raise
                        session.expire_all()
                        # Kept and logged at once: also a request that is refused later must not try it again.
                        self.unfinished.add(unfinished)
                        set_aside.logger.error(f'Empire {expired.empire_id} cannot become extinct. It goes on until the next start.', exc_info=error)
                    continue
            if order is None: break
            try:
                with session.begin_nested():
                    engines = self.engines(session, universe.id, epoch(order.due_at), only=self.parties(session, order))
                    self.resolve(session, order, engines)
                    order.resolved = True
            except Exception as error:
                if set_aside.database_failed(error): raise
                # The rollback leaves rows that were read again after their change, and the traceback holds them.
                session.expire_all()
                set_aside.set_aside(session, order, error, stamp)

    def tick(self):
        failure = None
        with Session(self.database) as session, session.begin():
            self.lock(session)
            universe, now = self.universe(session), self.clock()
            self.settle(session, universe, now)
            # One empire each time, the one that waits longest: the cost does not grow, and with N empires one waits about
            # N heartbeats at most.
            oldest = session.scalar(select(m.Empire.id).join(m.EmpireProgress).where(m.Empire.universe_id == universe.id, m.Empire.id.not_in(self.halted)).order_by(m.Empire.last_updated, m.Empire.id).limit(1))
            if oldest:
                try:
                    with session.begin_nested():
                        self.engines(session, universe.id, now, only={oldest})
                except Exception as error:
                    if set_aside.database_failed(error): raise
                    failure = error
        if failure:
            # What was settled is saved. Without this mark the same empire would be the oldest at each heartbeat.
            self.halted.add(oldest)
            failure.add_note(f'Empire {oldest} cannot be brought forward. The heartbeat leaves it until the next start.')
            raise failure

    def living(self, session, universe, empire_id):
        empire = session.get(m.Empire, empire_id)
        require(empire is not None and empire.universe_id == universe.id and empire.extinct_at is None, 'Império não autorizado.')
        return empire

    def current(self, session, empire_id, planet_id, now=None):
        """Lock the universe, resolve what is due and bring this empire, and no other, up to now."""
        self.lock(session)
        universe, now = self.universe(session), self.clock() if now is None else now
        self.settle(session, universe, now)
        empire = self.living(session, universe, empire_id)
        e = self.engines(session, universe.id, now, only={empire.id})[str(empire.id)]
        if planet_id is None or str(planet_id) == e.state.planet_id:
            return empire, e
        return empire, Engine(self.catalog, load(session, empire, planet_id=planet_id, catalog=self.catalog))

    def run(self, empire_id, call, now=None, *, planet_id=None):
        with Session(self.database) as session, session.begin():
            empire, e = self.current(session, empire_id, planet_id, now)
            result = call(e)
            validate_state(self.catalog, e.state)
            persist(session, empire, session.get(m.Planet, UUID(e.state.planet_id)), e.state)
            return result

    def transaction(self, empire_id, operation, planet_id=None):
        with Session(self.database) as session, session.begin():
            empire, e = self.current(session, empire_id, planet_id)
            result = operation(session, empire, e)
            validate_state(self.catalog, e.state)
            persist(session, empire, session.get(m.Planet, UUID(e.state.planet_id)), e.state)
            return result

    def save(self, session, empire_id, engine):
        persist(session, session.get(m.Empire, UUID(str(empire_id))), session.get(m.Planet, UUID(engine.state.planet_id)), engine.state)

    def report(self, e, message):
        reports = e.state.universe.setdefault('reports', [])
        reports.insert(0, {'at': e.state.last_updated, 'message': message})
        del reports[50:]
        e.state.notices.insert(0, message)

    def tell(self, session, other, sender, now, message):
        """Write an act of the sender in the diary of the other empire, which is brought up to now and saved.

        A line that the other has not answered moves to the top when it comes again. So one empire cannot fill the
        diary of another by changing its proposal again and again.
        """
        e = self.engines(session, other.universe_id, now, only={other.id})[str(other.id)]
        reports = e.state.universe.setdefault('reports', [])
        unanswered = takewhile(lambda r: not r['message'].startswith(f'Diplomacia com {sender.name}:'), reports)
        again = next((r for r in unanswered if r['message'] == message), None)
        if again:
            reports.remove(again)
            reports.insert(0, {'at': e.state.last_updated, 'message': message})
        else:
            self.report(e, message)
        self.save(session, other.id, e)
        session.flush()
        if again:
            lines = select(m.Notice).where(m.Notice.empire_id == other.id)
            notice = session.scalar(lines.where(m.Notice.message == message).order_by(m.Notice.sequence.desc()).limit(1))
            if notice:
                notice.sequence = session.scalar(select(func.max(m.Notice.sequence)).where(m.Notice.empire_id == other.id)) + 1
                notice.created_at = utc(e.state.last_updated)
                session.flush()

    def related(self, session, empire, status):
        """The empires that have this relation with this one at this moment."""
        rows = session.scalars(select(m.UniverseOrder.payload).where(
            m.UniverseOrder.universe_id == empire.universe_id, m.UniverseOrder.kind == 'diplomacy',
            m.UniverseOrder.payload['parties'].contains([str(empire.id)]), m.UniverseOrder.payload['status'].astext == status))
        return {UUID(party) for row in rows for party in row['parties']} - {empire.id}

    def tell_each(self, session, universe_id, now, lines):
        """Write a line in the diary of each of these empires. One that cannot be written stops nothing else."""
        for id, message in sorted(lines.items()):
            try:
                with session.begin_nested():
                    e = self.engines(session, universe_id, now, only={id})[str(id)]
                    self.report(e, message)
                    self.save(session, id, e)
                    session.flush()
            except Exception as error:
                if set_aside.database_failed(error): raise
                session.expire_all()
                set_aside.logger.error(f'Empire {id} cannot read a line of its diary: {message}', exc_info=error)

    def diplomacy(self, session, empire, e, target, intent):
        other = session.get(m.Empire, UUID(target))
        require(other and other.universe_id == empire.universe_id and other.id != empire.id and other.extinct_at is None, 'Alvo diplomático inválido.')
        key = sorted([str(empire.id),target])
        rows = session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.universe_id == empire.universe_id, m.UniverseOrder.kind == 'diplomacy', m.UniverseOrder.payload['parties'].contains(key))).all()
        relation = next((r for r in rows if r.payload['parties'] == key), None)
        payload = deepcopy(relation.payload) if relation else {'parties':key, 'status':'neutral','proposal':None}
        before = deepcopy(payload)
        if intent == 'war':
            require(not lifecycle.protected(self.catalog, other, e.state.last_updated), f'{other.name} está sob proteção de iniciante e não pode receber declaração de guerra.')
            if lifecycle.protected(self.catalog, empire, e.state.last_updated):
                self.report(e, 'Sua proteção de iniciante terminou: você declarou guerra.')
            # Written for both sides: a slower universe must not give the protection back in the middle of a war.
            for side in (empire, other):
                side.protection_ended_at = side.protection_ended_at or utc(e.state.last_updated)
            payload.update(status='war', proposal=None)
        elif intent == 'propose': payload.update(proposal=str(empire.id),proposal_status='allied')
        elif intent == 'accept':
            require(payload['proposal'] == target, 'Não há proposta da outra parte.')
            payload.update(status=payload.get('proposal_status','allied'),proposal=None)
        elif intent == 'neutral': payload.update(proposal=str(empire.id),proposal_status='neutral')
        else: raise DataValidationError('Ação diplomática desconhecida.')
        if relation: relation.payload = payload
        else: session.add(m.UniverseOrder(universe_id=empire.universe_id, empire_id=empire.id,kind='diplomacy',payload=payload,resolved=True))
        if payload != before:
            own = before['proposal'] == str(empire.id)
            # "tell" finds the answer of an empire by the first words of this line.
            self.report(e, f'Diplomacia com {other.name}: {wording.diplomatic_act(None, intent, before, own)}')
            self.tell(session, other, empire, e.state.last_updated,
                      wording.diplomatic_act(empire.name, intent, before, own))
        if before['status'] == 'war' and payload['status'] != 'war':
            from .stargrave import end_war
            end_war(self, session, empire, e, other)
        if (before['status'] == 'war') != (payload['status'] == 'war'):
            act, sides = 'war' if payload['status'] == 'war' else 'peace', ((empire, other), (other, empire))
            friends = {side.id: self.related(session, side, 'allied') - {enemy.id} for side, enemy in sides}
            self.tell_each(session, empire.universe_id, e.state.last_updated, {
                ally: wording.allied_act(act, [side.name for side, _ in sides if ally in friends[side.id]],
                                         next(enemy.name for side, enemy in sides if ally in friends[side.id]))
                for ally in friends[empire.id] | friends[other.id]})
        return payload

    def relation(self, session, a, b):
        key=sorted([str(a),str(b)])
        for r in session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.kind=='diplomacy',m.UniverseOrder.payload['parties'].contains(key))):
            if r.payload['parties']==key: return r.payload
        return {'status':'neutral','proposal':None}

    def dispatch(self, session, empire, e, data):
        s=e.state; ids=data['ship_ids']; mission=data['mission']
        doctrine=data.get('doctrine','balanced');profile=data.get('weapon_profile','standard')
        require(doctrine in {'balanced','interception','rupture'},'Doutrina desconhecida.')
        require(profile in {'standard','anti_shield'},'Perfil de armamento desconhecido.')
        require(mission=='ATTACK' or (doctrine=='balanced' and profile=='standard'),'Configuração militar exige missão de ataque.')
        require(doctrine=='balanced' or level(s,'fire_control_doctrine')>=1,'Requer Doutrina de Controle de Tiro.')
        require(profile=='standard' or level(s,'shield_disruption')>=1,'Requer Ruptura de Escudos.')
        combat={'version':1,'doctrine':doctrine,'weapon_profile':profile,'experiment':'intermediate'}
        require(mission in {'MOVE','REINFORCE','SURVEY','COLONIZE','TRANSPORT','ATTACK','ESPIONAGE','RECON','EXPEDITION','STELLAR_DELIVERY','CORE_PICKUP'},'Missão desconhecida.')
        require(0 < len(ids) <= 100 and len(ids)==len(set(ids)), 'Selecione de 1 a 100 naves únicas.')
        ships=[next((x for x in s.ships if x['id']==id),None) for id in ids]
        require(all(ships), 'Nave não pertence ao jogador.')
        require(all(not busy(e,x) for x in ships),'Nave em montagem ou trânsito.')
        origin=locate(e,ships[0]); require(all(locate(e,x)==origin for x in ships),'Naves precisam estar no mesmo sistema.')
        require(len({(x['propulsion_id'],x['fuel_id']) for x in ships})==1,'Agrupe naves com a mesma propulsão e combustível.')
        require(sum(f['status']=='TRANSIT' for f in s.fleets)<2+int(effect(e.catalog,s,'fleet_slots')),'Limite de frotas operacionais: pesquise Computação.')
        target = session.get(m.Planet, UUID(data['target_planet_id'])) if data.get('target_planet_id') else None
        tx,ty=data['x'],data['y']
        if target:
            star=session.get(m.StarSystem,target.system_id)
            require(star.universe_id==empire.universe_id,'Destino fora do universo.')
            tx,ty=star.x,star.y
        colony_modules=[]
        if data.get('module_ids') and mission=='TRANSPORT':
            colony_modules=stellar_delivery.colony_manifest(session,empire,e,target,data['module_ids'])
        elif data.get('module_ids'):
            require(mission=='STELLAR_DELIVERY','Manifesto de módulos exige transporte autorizado.')
        core_plan=None
        if mission=='CORE_PICKUP':
            from .stellar_transport import prepare
            require(target is None,'Coleta usa âncora do núcleo, não destino arbitrário.')
            core_plan=prepare(session,empire,e,data)
            tx,ty=core_plan['coords']
        stellar_shipment=None
        if mission=='STELLAR_DELIVERY':
            require(target is None,'Remessa estelar usa projeto, não planeta fictício.')
            stellar_shipment=stellar_delivery.shipment(session,empire,e,data)
            tx,ty=stellar_shipment[1].x,stellar_shipment[1].y
        orbital_observation=None
        if data.get('target_stellar_id') and mission in {'RECON','ESPIONAGE'}:
            from .stargrave import orbital_target
            require(target is not None,'Informe a órbita real da unidade.')
            orbital_observation=orbital_target(self,session,empire,e,str(target.id),data['target_stellar_id'])
            combat['target_stellar_id']=str(orbital_observation.id)
        roles=[e.catalog.get('ships',x['hull_id']).role for x in ships]
        if mission in {'SURVEY','EXPEDITION','ESPIONAGE','RECON'}: require(any(r in {'exploration','science'} for r in roles),'Missão exige exploradora ou nave científica.')
        if mission=='RECON': require(orbital_observation is not None or target and target.empire_id and target.empire_id!=empire.id,'Reconhecimento exige planeta de outro jogador.')
        if mission=='REINFORCE': require(target and target.empire_id==empire.id,'Reforço exige um planeta do próprio império.')
        if mission=='ESPIONAGE': require(level(s,'intelligence')>=1 and (orbital_observation is not None or target and target.empire_id and target.empire_id!=empire.id),'Espionagem exige Inteligência 1 e planeta de outro jogador.')
        if data.get('target_stellar_id') and mission not in {'RECON','ESPIONAGE'}:
            from .stargrave import orbital_target
            require(mission=='ATTACK' and target is not None,'Alvo estelar exige ataque orbital autorizado.')
            orbital_target(self,session,empire,e,str(target.id),data['target_stellar_id'])
            combat['target_stellar_id']=data['target_stellar_id']
        elif mission=='ATTACK':require(target and target.empire_id and target.empire_id!=empire.id and lifecycle.may_harm(self,session,empire.id,target.empire_id,s.last_updated),'Ataque exige guerra declarada contra o proprietário.')
        if data.get('target_subsystem'):
            from .stargrave import authorize_aim
            require(mission=='ATTACK' and target is not None,'Tiro dirigido exige ataque orbital autorizado.')
            authorize_aim(self,session,empire,e,str(target.id),data.get('target_stellar_id'),data['target_subsystem'])
            combat['target_subsystem']=data['target_subsystem']
        if mission=='TRANSPORT': require(target and target.empire_id is not None,'Transporte exige destino colonizado.')
        if mission=='EXPEDITION': require(level(s,'expedition_science')>=1,'Requer Ciência de expedições 1.')
        source=next((p for p in s.planets if (p['x'],p['y'])==origin and p['id']==s.planet_id),None)
        if source:
            local={ship['id'] for ship in local_defenders(e,source['id'])}
            if not local.issuperset(ids):raise DataValidationError(elsewhere(e,ships))
        if core_plan:require(source is not None,'Rebocador deve partir da colônia própria selecionada.')
        if mission=='STELLAR_DELIVERY':require(source is not None,'Carregue módulos em colônia própria selecionada.')
        if mission=='COLONIZE':
            require(source is not None,'Colonização deve partir do mundo próprio selecionado.')
            require(any(r in COLONIZERS for r in roles),'Colonização exige exploração ou logística.')
            require(data.get('planet_index') is not None,'Informe o índice planetário.')
            require(not target,'Colonização usa coordenadas e índice de planeta livre.')
            status=colonization_status(e,tx,ty,data['planet_index'],ready=True)
            require(status['eligible'],status['reason'])
        quotes=[preview_travel(e.catalog,origin,(tx,ty),x,x['propulsion_id'],'NORMAL',intra_system=True) for x in ships]
        speed=1+effect(e.catalog,s,'speed')
        duration=max(1,ceil(max(q['eta_seconds'] for q in quotes)/speed)) + (pace.seconds(120) if mission=='EXPEDITION' else 0)
        fuel=ceil(sum(q['fuel_cost'] for q in quotes)/(1+effect(e.catalog,s,'fuel')+(effect(e.catalog,s,'transport') if mission=='TRANSPORT' else 0)))
        if core_plan:
            duration,fuel=core_plan['leg1']['duration'],core_plan['leg1']['fuel']
        source=next((p for p in s.planets if (p['x'],p['y'])==origin and p['id']==s.planet_id),None)
        old=[f for f in s.fleets if set(ids)&set(f['ship_ids'])]
        if old:
            from .stellar_transport import fleet_locked
            require(not any(fleet_locked(session,empire,f['id']) for f in old),'Frota retida com núcleo selado; âncora e recuperação precisam ser regularizadas.')
            require(not set_aside.holds(session,empire,{f['id'] for f in old}),'Frota retida: a última ordem dela não pôde ser concluída. Tente chamar a frota de volta; se for recusado, avise o administrador.')
        capacity=sum(e.catalog.get('ships',x['hull_id']).cargo_capacity for x in ships)*(1+effect(e.catalog,s,'cargo'))
        if colony_modules:
            from .stellar import MODULE_CARGO
            require(len(colony_modules)*MODULE_CARGO+sum((data.get('cargo') or {}).values())<=capacity,'Módulos e carga excedem a capacidade real da frota.')
        if stellar_shipment:
            require(stellar_shipment[4]<=capacity,'Módulos e suprimentos excedem a capacidade real da frota.')
            require(all(s.stocks.get(r,0)>=n for r,n in stellar_shipment[3].items()),'Estoque insuficiente para a remessa estelar.')
        if mission=='EXPEDITION': require(capacity>0, 'Expedição exige capacidade de carga: leve uma Wayfarer na frota.')
        if data.get('preview'):
            return {'eta_seconds':duration,'fuel_id':ships[0]['fuel_id'],'fuel_cost':fuel,'launch_fuel':2*fuel if source or mission not in {'MOVE','REINFORCE','COLONIZE'} else fuel,'cargo_capacity':capacity,'ship_count':len(ships),'origin':list(origin),'destination':[tx,ty],'departure_at':s.last_updated,'arrival_at':s.last_updated+duration,'return_at':None if mission in {'MOVE','REINFORCE','COLONIZE'} else s.last_updated+2*duration,'combat':combat,'escort_enabled':level(s,'fleet_coordination')>=1,'threat':known_threat(s,str(target.id),s.last_updated) if target else {'status':'UNKNOWN','message':'Sem alvo planetário.'}}
        if mission=='COLONIZE':
            e._pay(e.colonization_rules.cost);s.population_total-=e.colonization_rules.population
        if source: e._pay({ships[0]['fuel_id']:core_plan['total_fuel'] if core_plan else 2*fuel})
        else:
            require(all(set(f['ship_ids'])<=set(ids) for f in old),'Não divida frota remota sem abastecimento.')
            require(sum(f.get('fuel_reserve',0) for f in old)>=(fuel if mission in {'MOVE','REINFORCE','COLONIZE'} else 2*fuel),'Reserva insuficiente; reabasteça em mundo próprio.')
        cargo={}
        if mission=='TRANSPORT':
            require(source is not None,'Carregue em planeta próprio selecionado.')
            cargo=data.get('cargo') or {}; require(bool(cargo or colony_modules),'Carga vazia.')
            require(all(r in e.catalog.items['resources'] or r in e.catalog.items['fuels'] for r in cargo),'Recurso desconhecido.')
            capacity=sum(e.catalog.get('ships',x['hull_id']).cargo_capacity for x in ships)*(1+effect(e.catalog,s,'cargo'))
            require(sum(cargo.values())<=capacity,'Capacidade de carga insuficiente.')
            e._pay(cargo)
        if stellar_shipment:
            cargo=stellar_shipment[3];e._pay(cargo)
        leaves=source['id'] if source else departure_planet(e,ships[0],old)
        reserve= core_plan['reserve'] if core_plan else fuel if source else sum(f.get('fuel_reserve',0) for f in old)-fuel
        for f in old: f['ship_ids']=[id for id in f['ship_ids'] if id not in ids]
        s.fleets=[f for f in s.fleets if f['ship_ids']]
        fid=str(uuid4());now=s.last_updated
        f={'id':fid,'name':f'{mission} · {len(ids)} naves','ship_ids':ids,'x':origin[0],'y':origin[1],'destination_x':tx,'destination_y':ty,'status':'TRANSIT','mission':'SURVEY' if mission=='SURVEY' else 'COLONIZE' if mission=='COLONIZE' else 'MOVE','target_planet_index':data.get('planet_index') if mission=='COLONIZE' else None,'colonization_population':e.colonization_rules.population if mission=='COLONIZE' else None,'colonization_origin_planet_id':s.planet_id if mission=='COLONIZE' else None,'origin_planet_id':source['id'] if source else next((f.get('origin_planet_id') for f in old if f.get('origin_planet_id')),None),'fuel_reserve':reserve,'departure_at':now,'arrival_at':now+duration,'propulsion':ships[0]['propulsion_id'],'mode':'NORMAL','fuel_cost':fuel}
        s.fleets.append(f)
        s.universe.setdefault('fleet_planets',{})[fid]=None
        order=m.UniverseOrder(id=uuid4(),universe_id=empire.universe_id,empire_id=empire.id,kind='mission',payload={'fleet_id':fid,'ships':len(ids),'mission':mission,'target':str(target.id) if target else None,'cargo':cargo,'origin':list(origin),'origin_planet':f['origin_planet_id'],'departure_planet':leaves,'duration':duration,'fuel':fuel,'combat':combat,'chain_id':fid,'interdiction_applied':False,**({'project_id':str(stellar_shipment[0].id),'module_ids':[str(u.id) for u in stellar_shipment[2]]} if stellar_shipment else {})},due_at=utc(now+duration),resolved=False)
        if core_plan:order.payload={**order.payload,'operation_id':core_plan['operation_id']}
        if colony_modules:order.payload={**order.payload,'module_ids':[str(module.id) for module in colony_modules]}
        session.add(order)
        if core_plan:
            from .stellar_transport import launch
            self.save(session,empire.id,e);session.flush()
            launch(session,empire,e,core_plan,f,order)
        if colony_modules:
            self.save(session,empire.id,e);session.flush()
            stellar_delivery.launch_colony(session,empire,colony_modules,fid,order.id)
        if stellar_shipment:
            self.save(session,empire.id,e);session.flush()
            stellar_delivery.launch(session,stellar_shipment[0],stellar_shipment[2],fid,order.id)
        return f

    def resolve(self, session, order, engines):
        if getattr(order,'resolved',False):return
        e=engines.get(str(order.empire_id));p=order.payload
        if e is None:return
        if p.get(lifecycle.EXTINCT):
            lifecycle.turn_back(self,session,order,e,p[lifecycle.EXTINCT])
            self.save(session,order.empire_id,e);session.flush()
            if order.resolved:return
        if order.kind.startswith('stargrave_'):
            from .stargrave import complete
            complete(self,session,order,engines)
            return
        if order.kind=='stellar_custody':
            from .stellar_custody import complete
            complete(self,session,order,engines)
            return
        if order.kind in {'stellar_module','stellar_phase'}:
            from .stellar import complete
            complete(self,session,order,engines)
            return
        if order.kind=='trade_delivery':
            for destination,cargo in p['deliveries']:
                planet=session.get(m.Planet,UUID(destination))
                local=Engine(self.catalog,load(session,session.get(m.Empire,planet.empire_id),planet_id=planet.id,catalog=self.catalog))
                for resource,amount in cargo.items():local.state.stocks[resource]=local.state.stocks.get(resource,0)+amount
                goods=wording.cargo(self.catalog,cargo)
                self.report(local, f'Contrato desfeito: o outro império foi extinto. Devolvido: {goods}.' if p.get('returned') else f'Contrato comercial entregue: {goods}. Taxa logística já descontada.')
                self.save(session,planet.empire_id,local);session.flush()
                engines[str(planet.empire_id)]=Engine(self.catalog,load(session,session.get(m.Empire,planet.empire_id),catalog=self.catalog))
            return
        if order.kind=='strategic_missile':
            target=session.get(m.Planet,UUID(p['target']))
            if target and target.empire_id and lifecycle.may_harm(self,session,order.empire_id,target.empire_id,e.state.last_updated):
                local=Engine(self.catalog,load(session,session.get(m.Empire,target.empire_id),planet_id=target.id,catalog=self.catalog))
                battle=resolve_missiles(e,local,p['count'],p.get('target_type'))
                battle.update(attacker_name=session.get(m.Empire,order.empire_id).name,defender_name=session.get(m.Empire,target.empire_id).name,attacker=str(order.empire_id),defender=str(target.empire_id),planet_name=local.system().planet.name,coordinates=[local.state.system_x,local.state.system_y,local.state.planet_index])
                self.battle_report(e,battle,str(order.empire_id));self.battle_report(local,battle,str(target.empire_id))
                self.save(session,target.empire_id,local);session.flush()
                engines[str(target.empire_id)]=Engine(self.catalog,load(session,session.get(m.Empire,target.empire_id),catalog=self.catalog))
            else:self.report(e,'Mísseis autodestruídos: destino sem guerra ativa. Munição lançada não é devolvida.')
            self.save(session,order.empire_id,e);return
        if order.kind!='mission':return
        if p.get('mission') in {'CORE_PICKUP','CORE_TRANSPORT','CORE_RETURN'}:
            from .stellar_transport import complete
            complete(self,session,order,engines)
            return
        fleet=next((f for f in e.state.fleets if f['id']==p['fleet_id']),None)
        if not fleet:return
        mission=p['mission'];ships=[s for s in e.state.ships if s['id'] in fleet['ship_ids']]
        if mission=='COLONIZE' and [fleet['x'],fleet['y'],fleet['target_planet_index']] not in [[w['x'],w['y'],w['planet_index']] for w in e.state.planets]:e._found_colony(fleet)
        target=session.get(m.Planet,UUID(p['target'])) if p.get('target') else None
        target_engine=None;opponent_id=target.empire_id if target else None;stellar_target=None
        if mission=='TRANSPORT' and p.get('module_ids') and (target is None or target.empire_id!=order.empire_id):
            mission='MODULE_RETURN';opponent_id=None
            self.report(e,'Destino dos módulos deixou de ser próprio; manifesto retorna fisicamente à origem.')
        unit_id=p.get('combat',{}).get('target_stellar_id') if mission in {'ATTACK','RECON','ESPIONAGE'} else None
        if unit_id:
            candidate=session.get(m.StellarUnit,UUID(unit_id))
            if candidate and candidate.universe_id==order.universe_id and target and candidate.planet_id==target.id and candidate.system_id==target.system_id and candidate.state in {'operational','damaged','incapacitated'}:
                stellar_target=candidate;opponent_id=candidate.empire_id
            else:opponent_id=None
        if target and opponent_id:
            opponent=session.get(m.Empire,opponent_id)
            # A second copy of the same empire would be lost when this one is saved after it.
            target_engine=e if opponent_id==order.empire_id else Engine(self.catalog,load(session,opponent,planet_id=target.id if opponent_id==target.empire_id else None,catalog=self.catalog))
        if mission in {'MOVE','REINFORCE'}:e.state.universe.setdefault('fleet_planets',{})[fleet['id']]=str(target.id) if target and target.empire_id==order.empire_id else None
        if mission=='RETURN':
            # An order from before this rule has only origin_planet, which may be in another system.
            home=berth(e.state,p.get('departure_planet',p.get('origin_planet')),*p['origin'])
            e.state.universe.setdefault('fleet_planets',{})[fleet['id']]=home
        if mission=='TRANSPORT' and target:
            if p.get('module_ids'):
                stellar_delivery.deliver_colony(session,order,e,target)
                p={**deepcopy(p),'module_ids':[]}
            stocks=target_engine.state.stocks_by_planet[str(target.id)]
            for r,n in p['cargo'].items():stocks[r]=stocks.get(r,0)+n
            self.report(target_engine, f'Carga recebida: {wording.cargo(self.catalog,p["cargo"]) or "módulos estelares"}.')
        elif mission in {'ESPIONAGE','RECON'} and target and target_engine:
            observed=session.scalars(select(m.StellarUnit).where(m.StellarUnit.universe_id==order.universe_id,m.StellarUnit.empire_id==target.empire_id,m.StellarUnit.planet_id==target.id,m.StellarUnit.state.in_(['operational','damaged']))).all()
            observation=None
            if stellar_target:
                star=session.get(m.StarSystem,target.system_id)
                physical=generate_system(e.state.seed,star.x,star.y,self.catalog).planets[target.planet_index]
                observed=[stellar_target]
                observation={'planet_id':str(target.id),'planet_name':physical.name,'coordinates':[star.x,star.y,target.planet_index]}
            intelligence=gather_intelligence(e,target_engine,ships,mission,stellar_units=observed,observation=observation)
            self.report(e,f"Inteligência de {wording.place(intelligence['planet_name'],intelligence['coordinates'])}: qualidade {intelligence['quality']}/3. Consulte Registros.")
            if intelligence['detected']:
                what,seen=('Espionagem','detectada') if mission=='ESPIONAGE' else ('Reconhecimento','detectado')
                self.report(target_engine,f"{what} de {session.get(m.Empire,order.empire_id).name} {seen} em {wording.place(intelligence['planet_name'],intelligence['coordinates'])}. Reveja suas defesas.")
        elif mission=='ATTACK' and target:
            # War follows the actual orbital opponent, never an unrelated planet owner.
            if target_engine and lifecycle.may_harm(self,session,order.empire_id,opponent_id,e.state.last_updated):
                system=session.get(m.StarSystem,target.system_id)
                if self.interdict(session,order,e,target_engine,fleet,region=(system.x,system.y)):
                    self.save(session,order.empire_id,e)
                    return
                if stellar_target:
                    from .stargrave import combat_units,apply_result,end_repairs
                    end_repairs(self,session,[stellar_target],target_engine)
                    units=combat_units([stellar_target],target_engine,e.state.last_updated)
                    battle=resolve_battle(e,ships,target_engine,str(target.id),config=p.get('combat'),stellar_defenders=units,planet_defenses=opponent_id==target.empire_id,allow_loot=opponent_id==target.empire_id)
                    apply_result([stellar_target],units,e.state.last_updated)
                else:
                    from .stargrave import resolve_planet_battle
                    battle=resolve_planet_battle(self,session,order,e,ships,target_engine,target)
                physical=generate_system(e.state.seed,system.x,system.y,self.catalog).planets[target.planet_index]
                battle.update(attacker_name=session.get(m.Empire,order.empire_id).name,defender_name=session.get(m.Empire,opponent_id).name,attacker=str(order.empire_id),defender=str(opponent_id),planet_name=physical.name,coordinates=[system.x,system.y,target.planet_index])
                self.battle_report(e,battle,str(order.empire_id));self.battle_report(target_engine,battle,str(opponent_id))
                p=deepcopy(p);p['cargo']=battle['loot']
        elif mission=='STELLAR_DELIVERY':
            stellar_delivery.deliver(session,order,e)
            p={**deepcopy(p),'cargo':{},'module_ids':[]}
        elif mission=='EXPEDITION':
            reward=ceil(700*(1+effect(self.catalog,e.state,'expedition'))*(1+sum(self.catalog.get('ships',s['hull_id']).science_bonus for s in ships)))
            capacity=sum(self.catalog.get('ships',s['hull_id']).cargo_capacity for s in ships)*(1+effect(self.catalog,e.state,'cargo'))
            reward=min(reward,capacity/1.5)
            p=deepcopy(p);p['cargo']={'raw_ore':reward,'volatiles':reward/2}
            self.report(e,'Expedição coletou amostras; entrega no retorno.')
        elif mission=='RETURN':
            if p.get('module_ids'):stellar_delivery.return_modules(session,order,p.get('origin_planet'))
            worlds=e.state.planets
            destination=next((world for world in worlds if world['id']==home),None) or next((world for world in worlds if [world['x'],world['y']]==p['origin']),None)
            # Without a planet where the fleet comes back, its cargo goes to its planet of origin.
            destination=destination or next((world for world in worlds if world['id']==p.get('origin_planet')),None)
            if destination:
                stocks=e.state.stocks_by_planet[destination['id']]
                for r,n in p.get('cargo',{}).items():stocks[r]=stocks.get(r,0)+n
                if destination['id']==e.state.planet_id:e.state.stocks=stocks
            here=next((world for world in worlds if world['id']==home),None)
            where='a '+wording.place(generate_system(e.state.seed,here['x'],here['y'],self.catalog).planets[here['planet_index']].name,(here['x'],here['y'])) if here else f"ao sistema {fleet['x']}:{fleet['y']}"
            count=len(fleet['ship_ids'])
            self.report(e,wording.fleet_home(fleet['name'],where,count,p.get('ships',count)))
            if p.get('explored'):e.first('return')
        if target_engine and target_engine is not e:
            self.save(session,opponent_id,target_engine);session.flush()
        if mission not in {'MOVE','REINFORCE','COLONIZE','RETURN'} and fleet in e.state.fleets:
            fleet.update(status='TRANSIT',mission='MOVE',destination_x=p['origin'][0],destination_y=p['origin'][1],departure_at=e.state.last_updated,arrival_at=e.state.last_updated+p['duration'],fuel_reserve=max(0,fleet.get('fuel_reserve',0)-p['fuel']))
            session.add(m.UniverseOrder(universe_id=order.universe_id,empire_id=order.empire_id,kind='mission',payload={**p,'mission':'RETURN',**({'explored':True} if mission=='SURVEY' else {}),'cargo':p.get('cargo',{}) if mission in {'ATTACK','EXPEDITION','MODULE_RETURN'} else {}},due_at=utc(fleet['arrival_at']),resolved=False))
        self.save(session,order.empire_id,e)

    def interdict(self,session,order,attacker,defender,fleet,region=None):
        p=order.payload
        if p.get('interdiction_applied') or level(defender.state,'spatial_interdiction')<1:return False
        region=region or (defender.state.system_x,defender.state.system_y)
        providers=[defender] if (defender.state.system_x,defender.state.system_y)==region else []
        for world in defender.state.planets:
            if world['id']!=defender.state.planet_id and (world['x'],world['y'])==region:
                owner=session.get(m.Empire,session.get(m.Planet,UUID(defender.state.planet_id)).empire_id)
                providers.append(Engine(self.catalog,load(session,owner,planet_id=world['id'],catalog=self.catalog)))
        def active(local):
            cap=local.capacities()
            return min(cap['energy_coverage'],cap['workforce_coverage'])>=1 and any(u['type']=='orbital_platform' and u.get('mode')=='interdiction' and u['hp']>0 for u in local.state.defenses['units'])
        if not any(active(local) for local in providers):return False
        delay=interdiction_delay(p['duration'],p.get('combat',{}).get('experiment','intermediate'))
        if delay<=0:return False
        successor=uuid5(NAMESPACE_URL,f'starz-interdiction:{order.id}')
        due=epoch(order.due_at)+delay
        payload={**deepcopy(p),'interdiction_applied':True,'predecessor_id':str(order.id),'interdiction_delay':delay}
        if session.get(m.UniverseOrder,successor) is None:
            session.add(m.UniverseOrder(id=successor,universe_id=order.universe_id,empire_id=order.empire_id,kind='mission',payload=payload,due_at=utc(due),resolved=False))
        fleet.update(status='TRANSIT',arrival_at=due)
        order.resolved=True
        self.report(attacker,f'Interdição na chegada: atraso único de {wording.duration(delay)}. Reserva de retorno preservada.')
        return True

    def recall(self,session,empire,e,fleet_id):
        fleet=next((f for f in e.state.fleets if f['id']==fleet_id),None)
        require(fleet is not None,'Frota não pertence ao jogador.')
        from .stellar_transport import fleet_locked
        require(not fleet_locked(session,empire,fleet_id),'Frota retida com núcleo selado; retorno seguro indisponível.')
        order=next((o for o in session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.empire_id==empire.id,m.UniverseOrder.kind=='mission',m.UniverseOrder.resolved==False)) if o.payload['fleet_id']==fleet_id),None)
        if order:
            if order.payload['mission'] in {'CORE_PICKUP','CORE_TRANSPORT','CORE_RETURN'}:
                from .stellar_transport import recall
                return recall(self,session,empire,e,order)
            require(order.payload['mission'] not in {'RETURN','COLONIZE'},'Retorno ou colonização já comprometidos; a frota não pode ser chamada de volta.')
            p=deepcopy(order.payload);duration=None
            require(fleet.get('fuel_reserve',0)>=p['fuel'],'Sem reserva de retorno.')
            order.resolved=True
        else:
            require(fleet['status']=='ARRIVED','Frota sem ordem retornável.')
            destination,duration,fuel=way_home(e,fleet)
            p={'fleet_id':fleet_id,'origin':[destination['x'],destination['y']],'origin_planet':destination['id'],'cargo':{},'target':None,'fuel':fuel}
            require(fleet.get('fuel_reserve',0)>=p['fuel'],'Sem reserva de retorno.')
        self.send_home(session,empire.universe_id,empire.id,e,fleet,p,duration)
        self.report(e,'Retorno ordenado; carga não entregue volta à origem. Combate de destino cancelado.')
        return {'arrival_at':fleet['arrival_at']}

    def send_home(self,session,universe_id,empire_id,e,fleet,p,duration=None):
        # A fleet that arrived and still has its order waits since then: its order was set aside.
        if duration is None:duration=p['duration'] if fleet['status']=='ARRIVED' else max(1,ceil(e.state.last_updated-fleet['departure_at']))
        # A survey that arrived has explored, also when its order was set aside.
        if p.get('mission')=='SURVEY' and fleet['status']=='ARRIVED':p['explored']=True
        p.pop(set_aside.KEY,None);p.pop(lifecycle.EXTINCT,None);p.update(mission='RETURN',target=None,duration=duration)
        # A fleet that founded a colony still carries its target, and only COLONIZE may have one.
        fleet.update(status='TRANSIT',mission='MOVE',target_planet_index=None,colonization_population=None,colonization_origin_planet_id=None,destination_x=p['origin'][0],destination_y=p['origin'][1],departure_at=e.state.last_updated,arrival_at=e.state.last_updated+duration,fuel_reserve=max(0,fleet.get('fuel_reserve',0)-p['fuel']))
        e.state.universe.setdefault('fleet_planets',{})[fleet['id']]=None
        session.add(m.UniverseOrder(universe_id=universe_id,empire_id=empire_id,kind='mission',payload=p,due_at=utc(fleet['arrival_at']),resolved=False))

    def market(self, session, empire, e, data):
        if data['action']=='offer':
            require(data['give']!=data['want'],'Recursos precisam ser diferentes.')
            for r in (data['give'],data['want']):require(r in self.catalog.items['resources'] or r in self.catalog.items['fuels'],'Recurso inválido.')
            e._pay({data['give']:data['give_amount']})
            row=m.UniverseOrder(universe_id=empire.universe_id,empire_id=empire.id,kind='market',payload={**data,'planet_id':e.state.planet_id,'name':empire.name,'status':'open'},resolved=False)
            session.add(row);session.flush();return {'id':str(row.id)}
        row=session.get(m.UniverseOrder,UUID(data['order_id']))
        require(row and row.universe_id==empire.universe_id and row.kind=='market' and row.payload['status']=='open','Oferta indisponível.')
        p=deepcopy(row.payload)
        if data['action']=='cancel':
            require(row.empire_id==empire.id,'A oferta não pertence ao jogador.')
            require(p['planet_id']==e.state.planet_id,'Selecione o mundo que criou a oferta.')
            e.state.stocks[p['give']]=e.state.stocks.get(p['give'],0)+p['give_amount'];p['status']='cancelled'
        else:
            require(row.empire_id!=empire.id,'Não aceite a própria oferta.')
            require(level(e.state,'logistics')>=1,'Contrato de transporte exige Logística 1.')
            e._pay({p['want']:p['want_amount']})
            # Contract courier: explicit 10% resource fee, not a fictional player ship.
            source=session.get(m.Planet,UUID(p['planet_id']));star=session.get(m.StarSystem,source.system_id)
            distance=((star.x-e.state.system_x)**2+(star.y-e.state.system_y)**2)**.5
            due=e.state.last_updated+pace.seconds(max(30,distance*180))
            deliveries=[[e.state.planet_id,{p['give']:p['give_amount']*COURIER_SHARE}],[p['planet_id'],{p['want']:p['want_amount']*COURIER_SHARE}]]
            session.add(m.UniverseOrder(universe_id=empire.universe_id,empire_id=empire.id,kind='trade_delivery',payload={'deliveries':deliveries},due_at=utc(due),resolved=False));p['status']='matched'
        row.payload=p;row.resolved=True
        return {'status':p['status']}

    def overview(self, session, empire, e):
        players=[];worlds={};relations={}
        for id,owner,index,x,y in session.execute(select(m.Planet.id,m.Planet.empire_id,m.Planet.planet_index,m.StarSystem.x,m.StarSystem.y).join(m.StarSystem).where(m.StarSystem.universe_id==empire.universe_id,m.Planet.empire_id.is_not(None))):
            worlds.setdefault(owner,[]).append((id,x,y,index))
        for r in session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.kind=='diplomacy',m.UniverseOrder.payload['parties'].contains([str(empire.id)]))):
            relations.setdefault(tuple(r.payload['parties']),r.payload)
        for other in session.scalars(select(m.Empire).join(m.EmpireProgress).where(m.Empire.universe_id==empire.universe_id)):
            planets=[{'id':str(id),'x':x,'y':y,'index':index,'home':id==other.home_planet_id} for id,x,y,index in worlds.get(other.id,[])]
            players.append({'id':str(other.id),'name':other.name,'self':other.id==empire.id,'planets':planets,'protected_until':epoch(lifecycle.protected_until(self.catalog,other)) if lifecycle.protected(self.catalog,other,e.state.last_updated) else None,'relation':relations.get(tuple(sorted([str(empire.id),str(other.id)])),{'status':'neutral','proposal':None})})
        orders=session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.universe_id==empire.universe_id,m.UniverseOrder.resolved==False,or_(m.UniverseOrder.kind=='market',and_(m.UniverseOrder.kind=='mission',m.UniverseOrder.empire_id==empire.id)))).all()
        return {'empire_id':str(empire.id),'name':empire.name,'players':players,'defenses':self.defense_details(session,empire,e),'battles':e.state.universe.get('battles',[]),'intelligence':intel_view(e.state,e.state.last_updated),'research':[research_quote(self.catalog,e.state,t) for t in self.catalog.items['technologies']], 'buildings':[building_quote(self.catalog,e.state,t) for t in self.catalog.items['districts'] if e.state.districts.get(t,0)<50], 'reports':self.diary(session,empire,e),'fleet_limit':2+int(effect(self.catalog,e.state,'fleet_slots')),'colony_limit':1+int(effect(self.catalog,e.state,'colonies')),'market':[{'id':str(o.id),'owner':str(o.empire_id),**o.payload} for o in orders if o.kind=='market' and o.payload['status']=='open'], 'missions':[{'id':str(o.id),'due_at':epoch(o.due_at),**set_aside.visible(o.payload)} for o in orders if o.kind=='mission' and o.empire_id==empire.id and not o.resolved]}


    def battle_report(self,engine,battle,viewer_id=None,planet_name='planeta alvo'):
        battle=deepcopy(battle)
        if viewer_id:
            own='attacker' if viewer_id==battle.get('attacker') else 'defender'
            battle['technology']={own:battle.get('technology',{}).get(own,{})}
            enemy='defending' if own=='attacker' else 'attacking'
            for suffix in ('before','after'):
                key=f'{enemy}_fleet_{suffix}'
                if key in battle:battle[key]=[{k:u[k] for k in ('id','type','hp','kind','class') if k in u} for u in battle[key]]
        engine.state.universe['battles']=[battle,*engine.state.universe.get('battles',[])][:30]
        outcome={'attacker':'vitória do atacante','defender':'vitória do defensor','draw':'sem vencedor','resolved':'salva resolvida'}.get(battle['outcome'],battle['outcome'])
        place=wording.place(battle.get('planet_name',planet_name),battle.get('coordinates'))
        self.report(engine,f'Batalha em {place}: {outcome}. Consulte o relatório detalhado.')
        if viewer_id:
            from .stellar_custody import STABILIZATION_SECONDS
            for side in ('attacker','defender'):
                other=battle['defender_name' if own=='attacker' else 'attacker_name']
                for unit in battle.get(f'{side}_stellar_after',[]):
                    if unit['hp']<=0:self.report(engine,wording.stargrave_lost(side==own,other,place,STABILIZATION_SECONDS))

    def diary(self,session,empire,e):
        """The one diary of the empire. Registros shows the newest of these lines. Reports that are older than them come after."""
        rows=session.execute(select(m.Notice.created_at,m.Notice.message).where(m.Notice.empire_id==empire.id).order_by(m.Notice.sequence.desc()).limit(100)).all()
        lines=[{'at':epoch(at),'message':message} for at,message in rows]
        older=[r for r in e.state.universe.get('reports',[]) if not lines or r['at']<lines[-1]['at']]
        # The welcome of the server is no record.
        return [line for line in lines if not line['message'].startswith('Universo persistente:')]+older

    def defense_details(self,session,empire,e):
        return {'ships':[{'id':s['id'],'hull_id':s['hull_id'],'hp':e.state.universe.get('ship_health',{}).get(s['id'],self.catalog.get('ships',s['hull_id']).hull_points)} for s in local_defenders(e,e.state.planet_id)],'inventory':e.state.defenses,'options':[defense_quote(e,d.id) for d in self.catalog.items['defenses'].values()], 'repairs':[{**defense_quote(e,u['type'],repair=u['id']),'unit_id':u['id']} for u in e.state.defenses['units'] if u['hp']<self.catalog.get('defenses',u['type']).hull_points], 'operational':min(e.capacities()['energy_coverage'],e.capacities()['workforce_coverage']), 'battles':[b for b in e.state.universe.get('battles',[]) if b['planet_id']==e.state.planet_id], 'strikes':[{'id':str(o.id),'due_at':epoch(o.due_at),**o.payload} for o in session.scalars(select(m.UniverseOrder).where(m.UniverseOrder.universe_id==empire.universe_id,m.UniverseOrder.kind=='strategic_missile',m.UniverseOrder.resolved==False,set_aside.waiting())) if o.payload['target']==e.state.planet_id or o.payload['origin_planet']==e.state.planet_id]}

    def launch_missiles(self,session,empire,e,target_id,count,target_type=None):
        target=session.get(m.Planet,UUID(target_id))
        require(target is not None and target.empire_id is not None and target.empire_id!=empire.id,'Destino precisa pertencer a outro império.')
        star=session.get(m.StarSystem,target.system_id)
        require(star.universe_id==empire.universe_id,'Destino fora do universo.')
        require(lifecycle.may_harm(self,session,empire.id,target.empire_id,e.state.last_updated),'Lançamento exige guerra declarada.')
        if target_type:require(self.catalog.get('defenses',target_type).kind=='structure','Alvo defensivo inválido.')
        require(any(u['type']=='orbital_missile_battery' for u in e.state.defenses['units']),'Construa uma bateria orbital de mísseis.')
        cap=e.capacities();require(min(cap['energy_coverage'],cap['workforce_coverage'])>=.5,'Bateria exige ao menos 50% de energia e trabalhadores.')
        distance=((star.x-e.state.system_x)**2+(star.y-e.state.system_y)**2)**.5
        require(distance<=max(self.catalog.get('defenses',u['type']).missile_range for u in e.state.defenses['units'] if u['type']=='orbital_missile_battery')*(1+effect(self.catalog,e.state,'sensors')),'Destino fora do alcance dos sensores e mísseis.')
        require(1<=count<=50 and e.state.defenses['ammunition'].get('strategic_missile',0)>=count,'Mísseis estratégicos insuficientes (salva de 1 a 50).')
        e.state.defenses['ammunition']['strategic_missile']-=count
        arrival=e.state.last_updated+pace.seconds(max(30,distance*45/(1+effect(self.catalog,e.state,'speed'))))
        row=m.UniverseOrder(universe_id=empire.universe_id,empire_id=empire.id,kind='strategic_missile',payload={'target':str(target.id),'origin_planet':e.state.planet_id,'count':count,'target_type':target_type},due_at=utc(arrival),resolved=False)
        session.add(row);session.flush();return {'id':str(row.id),'arrival_at':arrival,'count':count}

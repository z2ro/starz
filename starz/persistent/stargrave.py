"""Exceptional units on real orbital anchors, using the existing combat and settler."""
from copy import deepcopy
from fractions import Fraction
from math import ceil, floor, isfinite

from sqlalchemy import select

from ..db import models as m
from ..db.store import load, utc, epoch
from ..progression import level
from ..data import DataValidationError
from ..simulation import Engine
from ..travel import travel_distance, travel_seconds
from ..universe import generate_system
from .. import pace, wording
from .lifecycle import may_harm
from .set_aside import KEY
from .combat_rules import combat_config, experiment_rules, STELLAR_RULES, SUBSYSTEMS, BOMBARD_PREPARATION
from .stellar import MODULE_COST, PHASE_SECONDS, PHASES, identifier, planet_place, require, _request, _order

# A Stargrave at the end of its strength pays this share of the price of its five modules, and the time of one phase.
REPAIR_SHARE = Fraction(1, 2)
# Why a repair ended before its time, for its owner.
REPAIR_ENDED = {
    'battle': 'interrompido por uma batalha',
    'move': 'encerrado pela partida da unidade',
    'cancelled': 'cancelado por você',
    'place_lost': 'encerrado, porque a unidade não está mais na órbita de um planeta seu',
}


def energy_rate():
    """Energy that a Stargrave gains in one real second at the current speed."""
    return STELLAR_RULES['energy_regen'] * pace.SPEED


def settle_energy(row, now):
    p = deepcopy(row.payload)
    require(isinstance(p.get('subsystems'), dict) and set(p['subsystems']) == set(SUBSYSTEMS)
            and all(type(v) in (int, float) and isfinite(v) and v >= 0
                    for v in (p.get('hp'), p.get('shield'), *p['subsystems'].values())),
            'Integridade estelar inválida.')
    previous = p.get('energy_at', epoch(row.created_at))
    value = p.get('energy', 0)
    require(all(type(v) in (int, float) and isfinite(v) for v in (now, previous, value))
            and now >= previous and 0 <= value <= STELLAR_RULES['energy_capacity'],
            'Reserva energética estelar inválida.')
    if row.state in ('operational', 'damaged', 'transit') and p['hp'] > 0 and all(
            p['subsystems'].get(k, 0) > 0 for k in ('containment', 'control')):
        value = min(STELLAR_RULES['energy_capacity'], value + (now-previous)*energy_rate())
    p.update(energy=value, energy_at=now)
    row.payload = p
    return value


def unit_view(row, now):
    settle_energy(row, now)
    return {'id': str(row.id), 'source_id': str(row.source_id), 'project_id': str(row.project_id),
            'system_id': str(row.system_id), 'planet_id': str(row.planet_id) if row.planet_id else None,
            'state': row.state, 'payload': deepcopy(row.payload), 'stocks': dict(row.stocks)}


def cancellable(session, row):
    """The bombardment under preparation that the owner may still cancel, for the screen."""
    if row.payload.get('active_action') != 'bombard' or not row.payload.get('active_order_id'):
        return None
    order = session.get(m.UniverseOrder, identifier(row.payload['active_order_id']))
    return {'order_id': str(order.id), 'target_planet_id': order.payload['target_planet_id'], 'until': epoch(order.due_at)}


def damage(payload):
    """Share of the strength that is missing: the mean of hull, shield and subsystems, each of the three with the same weight."""
    def missing(value, maximum):
        return max(Fraction(0), 1 - Fraction(value) / maximum)
    return (missing(payload['hp'], STELLAR_RULES['structural_hp']) + missing(payload['shield'], STELLAR_RULES['shield_capacity'])
            + sum(missing(payload['subsystems'][key], STELLAR_RULES['subsystem_hp']) for key in SUBSYSTEMS) / len(SUBSYSTEMS)) / 3


def repair_price(payload):
    """What a full repair costs, and its seconds at the current speed."""
    share = damage(payload)
    return ({key: ceil(amount * len(PHASES) * REPAIR_SHARE * share) for key, amount in MODULE_COST.items()},
            pace.seconds(PHASE_SECONDS * share))


def restore(row, now):
    """Hull, shield and subsystems as new. The energy is settled first: an incapacitated unit gained none until now."""
    settle_energy(row, now)
    row.payload = {**row.payload, 'hp': STELLAR_RULES['structural_hp'], 'shield': STELLAR_RULES['shield_capacity'],
                   'subsystems': dict.fromkeys(SUBSYSTEMS, STELLAR_RULES['subsystem_hp'])}
    row.state = 'operational'


def _stocks(e, planet_id):
    return e.state.stocks if planet_id == e.state.planet_id else e.state.stocks_by_planet[planet_id]


def _anchored(session, row):
    """The own planet in whose orbit this unit stands, or None."""
    planet = session.get(m.Planet, row.planet_id) if row.planet_id else None
    return planet if planet is not None and planet.empire_id == row.empire_id and planet.system_id == row.system_id else None


def _no_repair(session, e, row):
    """Why this unit cannot be repaired now, or None."""
    if row.state == 'transit':
        return 'A Stargrave está em viagem: o conserto exige a órbita de um planeta seu.'
    if row.state not in ('operational', 'damaged', 'incapacitated') or row.payload['hp'] <= 0:
        return 'Uma Stargrave destruída não pode ser consertada.'
    if row.payload.get('active_order_id'):
        return ('A Stargrave já está em conserto.' if row.payload.get('active_action') == 'repair'
                else 'A Stargrave tem uma operação em andamento.')
    planet = _anchored(session, row)
    if planet is None:
        return 'O conserto exige que a Stargrave esteja na órbita de um planeta seu.'
    if not damage(row.payload):
        return 'A Stargrave está inteira: não há o que consertar.'
    stocks = _stocks(e, str(planet.id))
    missing = {key: amount - stocks.get(key, 0) for key, amount in repair_price(row.payload)[0].items() if stocks.get(key, 0) < amount}
    if missing:
        return 'Estoque insuficiente no planeta em órbita: faltam ' + ', '.join(
            f'{wording.name(e.catalog, key)} {wording.needed_amount(amount)}' for key, amount in missing.items()) + '.'
    return None


def repair_view(session, e, row):
    """The running repair of this unit, or what one would cost and why it cannot begin. For its owner only."""
    full = {'hp': STELLAR_RULES['structural_hp'], 'shield': STELLAR_RULES['shield_capacity'], 'subsystem': STELLAR_RULES['subsystem_hp']}
    if row.payload.get('active_action') == 'repair' and row.payload.get('active_order_id'):
        order = session.get(m.UniverseOrder, identifier(row.payload['active_order_id']))
        return {key: deepcopy(order.payload[key]) for key in ('planet_id', 'cost', 'started_at', 'until')} | {'order_id': str(order.id), 'full': full}
    cost, seconds = repair_price(row.payload)
    return {'full': full, 'cost': cost, 'seconds': seconds, 'reason': _no_repair(session, e, row)}


def energy_shortage(energy, cost):
    """What a Stargrave lacks to begin an operation. The rate and the time are in real seconds."""
    need, capacity = cost + STELLAR_RULES['containment_floor'], STELLAR_RULES['energy_capacity']
    text = (f'Energia insuficiente: a Stargrave tem {floor(energy)} e precisa de {need} '
            f'({cost} para a operação e {STELLAR_RULES["containment_floor"]} de piso de contenção). ')
    if need > capacity:
        return text + f'Ela guarda no máximo {capacity}: escolha um destino mais perto.'
    rate = f'{energy_rate():g}'.replace('.', ',')
    return text + f'No ritmo atual, de {rate} por segundo, faltam {wording.duration((need-energy)/energy_rate())}.'


def capable(snapshot, capability):
    return (snapshot['hp'] > 0 and snapshot.get('state', 'operational') in ('operational', 'damaged')
            and all(snapshot['subsystems'].get(k, 0) > 0
                    for k in ('containment', 'control', capability)))


def spend(snapshot, amount):
    if snapshot['energy'] - amount < STELLAR_RULES['containment_floor']:
        return False
    snapshot['energy'] -= amount
    return True


def prepare_salvo(units):
    for u in units:
        if u['kind'] != 'stellar':
            continue
        if u.get('_shield_active', True):
            u['_shield_charge'] = u['shield']
        u['_shield_active'] = (u['_shield_charge'] > 0 and capable(u, 'shielding')
                               and spend(u, STELLAR_RULES['shield_energy']))
        u['shield'] = u['_shield_charge'] if u['_shield_active'] else 0
        u['damage'] = STELLAR_RULES['weapon_damage'] if capable(u, 'weapons') else 0


def combat_units(rows, engine, now, experiment='intermediate'):
    experiment_rules(experiment)
    result = []
    for row in sorted(rows, key=lambda r: str(r.id)):
        require(row.state in ('operational', 'damaged', 'incapacitated'), 'Unidade não está em combate orbital.')
        settle_energy(row, now)
        p = row.payload
        result.append({'id': str(row.id), 'kind': 'stellar', 'type': 'stargrave', 'class': 'capital',
                       'hp': p['hp'], 'shield': p['shield'], 'subsystems': deepcopy(p['subsystems']),
                       'energy': p['energy'], 'state': row.state, 'damage': STELLAR_RULES['weapon_damage'],
                       'armor': STELLAR_RULES['armor'], 'modifiers': {},
                       '_weapon_energy': STELLAR_RULES['weapon_energy']})
    return result


def apply_result(rows, snapshots, now):
    by_id = {u['id']: u for u in snapshots}
    for row in rows:
        u = by_id[str(row.id)]
        p = deepcopy(row.payload)
        p.update(hp=max(0, u['hp']), shield=max(0, u['shield'] if u.get('_shield_active', True)
                                              else u['_shield_charge']),
                 subsystems=deepcopy(u['subsystems']), energy=u['energy'], energy_at=now)
        if p['hp'] <= 0:
            row.state = 'sealed_wreck'
            p.update(shield=0, energy=0)
            p.setdefault('defeated_at', now)
        elif any(p['subsystems'].get(k, 0) <= 0 for k in ('containment', 'control')):
            row.state = 'incapacitated'
        elif p['hp'] < STELLAR_RULES['structural_hp'] or any(v < STELLAR_RULES['subsystem_hp'] for v in p['subsystems'].values()):
            row.state = 'damaged'
        action = p.get('active_action')
        interrupted = (p['hp'] <= 0 or any(p['subsystems'][k] <= 0 for k in ('control', 'containment'))
                       or action in ('attack', 'bombard') and p['subsystems']['weapons'] <= 0)
        if p.get('active_order_id') and interrupted:
            p['cancelled_operations'] = [*p.get('cancelled_operations', []), p['active_order_id']]
            p.update(active_order_id=None, active_action=None)
        row.payload = p


def orbital_units(session, empire, e, planetid):
    planet = session.get(m.Planet, identifier(planetid))
    require(planet is not None, 'Âncora orbital inexistente.')
    return list(session.scalars(select(m.StellarUnit).where(
        m.StellarUnit.universe_id == empire.universe_id, m.StellarUnit.empire_id == empire.id,
        m.StellarUnit.system_id == planet.system_id, m.StellarUnit.planet_id == planet.id,
        m.StellarUnit.state.in_(('operational', 'damaged', 'incapacitated'))).order_by(m.StellarUnit.id)))


def orbital_target(store, session, empire, e, planetid, unitid):
    row = session.get(m.StellarUnit, identifier(unitid))
    planet = session.get(m.Planet, identifier(planetid))
    system = session.get(m.StarSystem, planet.system_id) if planet else None
    require(row is not None and planet is not None and system is not None
            and system.universe_id == empire.universe_id and row.universe_id == empire.universe_id
            and row.empire_id != empire.id and row.planet_id == planet.id and row.system_id == planet.system_id
            and row.state in ('operational', 'damaged', 'incapacitated') and row.payload['hp'] > 0,
            'Alvo estelar indisponível nesta órbita.')
    require(may_harm(store, session, empire.id, row.empire_id, e.state.last_updated),
            'Ataque orbital exige guerra com o proprietário da unidade.')
    return row


def authorize_aim(store, session, empire, e, targetplanet_id, unitID, subsystem):
    require(subsystem in SUBSYSTEMS and level(e.state, 'containment_warfare') >= 1,
            'Ataque dirigido exige Guerra de Contenção e subsistema válido.')
    row = orbital_target(store, session, empire, e, targetplanet_id, unitID)
    planet = session.get(m.Planet, identifier(targetplanet_id))
    require(row is not None and planet is not None and row.universe_id == empire.universe_id
            and row.planet_id == planet.id and row.system_id == planet.system_id
            and row.empire_id != empire.id
            and row.state in ('operational', 'damaged', 'incapacitated') and row.payload['hp'] > 0,
            'Alvo estelar indisponível nesta órbita.')
    now = e.state.last_updated
    known = any(r.get('planet_id') == str(planet.id) and r.get('at', now+1) <= now < r.get('expires_at', 0)
                and r.get('stellar_units', {}).get('status') == 'CONFIRMED'
                and str(row.id) in r['stellar_units'].get('value', {})
                and subsystem in r['stellar_units']['value'][str(row.id)].get('subsystems', {})
                for r in e.state.universe.get('intelligence', []))
    require(known, 'Ataque dirigido exige inteligência atual confirmada desta Stargrave.')
    if subsystem == 'containment':
        require(row.payload['shield'] <= 0 and any(row.payload['subsystems'][k] < STELLAR_RULES['subsystem_hp']
                for k in SUBSYSTEMS if k != 'containment'), 'Contenção ainda protegida.')
    return {'target_stellar_id': str(row.id), 'target_subsystem': subsystem}


def resolve_planet_battle(store, session, order, e, ships, target_engine, targetplanet):
    from .combat import resolve_battle
    owner = session.get(m.Empire, targetplanet.empire_id)
    rows = orbital_units(session, owner, target_engine, targetplanet.id)
    end_repairs(store, session, rows, target_engine)
    snapshots = combat_units(rows, target_engine, e.state.last_updated)
    report = resolve_battle(e, ships, target_engine, str(targetplanet.id),
                            config=order.payload.get('combat'), stellar_defenders=snapshots)
    apply_result(rows, snapshots, e.state.last_updated)
    return report


def _unit(session, empire, unit_id):
    row = session.get(m.StellarUnit, identifier(unit_id))
    require(row is not None and row.universe_id == empire.universe_id and row.empire_id == empire.id,
            'Unidade estelar não pertence ao império.')
    return row


def _superiority(session, row, local, owner):
    from .combat import local_defenders, fleet_units, defense_units
    armed = any(u['hp'] > 0 and u['damage'] > 0 and
                (not u.get('ammunition') or local.state.defenses['ammunition'].get(u['ammunition'], 0) > 0)
                for u in defense_units(local))
    return (not any(u['hp'] > 0 for u in fleet_units(local, local_defenders(local, str(row.planet_id))))
            and not armed
            and not any(u.id != row.id and u.payload['hp'] > 0
                        for u in orbital_units(session, owner, local, row.planet_id)))


def command(store, session, empire, e, data):
    action = data['action']
    if action == 'cancel':
        return cancel(store, session, empire, e, data)
    if action == 'repair':
        return repair(store, session, empire, e, data)
    require(action in ('move', 'attack', 'bombard'), 'Operação estelar desconhecida.')
    unit_id, target_id = identifier(data['unit_id']), identifier(data['target_planet_id'])
    experiment = data.get('experiment', 'intermediate')
    experiment_rules(experiment)
    config = combat_config(data.get('combat') or {k: data[k] for k in (
        'doctrine', 'weapon_profile', 'target_subsystem', 'target_stellar_id') if data.get(k) is not None})
    config['experiment'] = experiment
    request_data = {'unit_id': str(unit_id), 'target_planet_id': str(target_id), 'combat': config,
                    'experiment': experiment}
    order_id, request, prior = _request(session, empire, data['idempotency_key'], action, request_data)
    if prior:
        return deepcopy(prior.payload['result'])
    row = _unit(session, empire, unit_id)
    target = session.get(m.Planet, target_id)
    require(target is not None, 'Destino planetário inexistente.')
    destination = session.get(m.StarSystem, target.system_id)
    require(destination is not None and destination.universe_id == empire.universe_id, 'Destino fora do universo.')
    repairing = row.payload.get('active_action') == 'repair'
    require(not repairing or action == 'move', 'A Stargrave está em conserto: cancele o conserto antes de atacar ou bombardear.')
    require(row.state in ('operational', 'damaged') and (repairing or not row.payload.get('active_order_id')),
            'Unidade indisponível ou com operação ativa.')
    require(row.payload['hp'] > 0 and all(row.payload['subsystems'][k] > 0
            for k in ('containment', 'control')), 'Controle ou contenção incapacitados.')
    require(level(e.state, 'gravitational_propulsion') >= 1, 'Requer Propulsão Gravitacional.')
    orbital = None
    if action == 'attack' and config.get('target_stellar_id'):
        orbital = orbital_target(store, session, empire, e, target.id, config['target_stellar_id'])
    if action == 'move':
        require(target.empire_id == empire.id, 'Mover a Stargrave exige um planeta próprio como destino.')
    else:
        require(orbital is not None or (target.empire_id is not None and target.empire_id != empire.id
                and may_harm(store, session, empire.id, target.empire_id, e.state.last_updated)),
                'Operação hostil exige guerra ativa.')
        require(row.payload['subsystems']['weapons'] > 0, 'Armamento incapacitado.')
        require(level(e.state, 'stellar_armaments') >= 1, 'Requer Armamentos Estelares.')
    require(config['doctrine'] == 'balanced' or level(e.state, 'fire_control_doctrine') >= 1,
            'Requer Doutrina de Controle de Tiro.')
    require(config['weapon_profile'] == 'standard' or level(e.state, 'shield_disruption') >= 1,
            'Requer Ruptura de Escudos.')
    if config.get('target_subsystem'):
        require(action == 'attack', 'Tiro dirigido exige uma ordem de ataque.')
        authorize_aim(store, session, empire, e, target.id, config['target_stellar_id'], config['target_subsystem'])
    now = e.state.last_updated
    # Preview must not mutate the ORM reserve or timestamp.
    original = deepcopy(row.payload)
    settle_energy(row, now)
    energy = row.payload['energy']
    row.payload = original
    if action == 'bombard':
        require(row.planet_id == target.id and row.system_id == target.system_id, 'Bombardeio exige órbita real do alvo.')
        owner = session.get(m.Empire, target.empire_id)
        store.engines(session, empire.universe_id, now, only={owner.id})
        local = Engine(e.catalog, load(session, owner, planet_id=target.id, catalog=e.catalog))
        require(_superiority(session, row, local, owner), 'Sem superioridade orbital.')
        duration, cost = pace.seconds(BOMBARD_PREPARATION[experiment]), STELLAR_RULES['bombard_energy']
    else:
        require(row.payload['subsystems']['propulsion'] > 0, 'Propulsão incapacitada.')
        origin = session.get(m.StarSystem, row.system_id)
        require(origin is not None and origin.universe_id == empire.universe_id, 'Origem estelar inválida.')
        distance = travel_distance((origin.x, origin.y), (destination.x, destination.y), intra_system=True)
        duration = travel_seconds(distance, STELLAR_RULES['gravitational_speed'])
        cost = ceil(distance * STELLAR_RULES['travel_energy_per_distance'])
    if energy-cost < STELLAR_RULES['containment_floor']:
        raise DataValidationError(energy_shortage(energy, cost))
    result = {'unit_id': str(row.id), 'target_planet_id': str(target.id), 'action': action,
              'order_id': str(order_id), 'departure_at': now, 'arrival_at': now+duration,
              'energy_cost': cost, 'experiment': experiment, 'experimental': True}
    if data.get('preview'):
        return result
    if repairing:
        _end_repair(store, session, _active(session, row), row, e, 'move')
    settle_energy(row, now)
    row.payload = {**row.payload, 'energy': energy-cost, 'active_order_id': str(order_id), 'active_action': action}
    if action != 'bombard':
        row.state, row.planet_id = 'transit', None
    _order(session, empire, order_id, request, result,
           'stargrave_bombard' if action == 'bombard' else 'stargrave_travel', utc(now+duration),
           unit_id=str(row.id), target_planet_id=str(target.id), mission=action, combat=config,
           experiment=experiment)
    if action == 'bombard':
        store.report(local, f'Preparação de bombardeio estelar detectada; faltam {wording.duration(duration)} para a conclusão.')
        store.save(session, target.empire_id, local)
    session.flush()
    return result


def travel(store, session, empire, e, unit_id, targetplanet, mission, key):
    return command(store, session, empire, e, {'action': mission.lower(), 'unit_id': unit_id,
        'target_planet_id': str(getattr(targetplanet, 'id', targetplanet)), 'idempotency_key': key})


def bombard(store, session, empire, e, unit_id, targetplanet, key, experiment='intermediate'):
    return command(store, session, empire, e, {'action': 'bombard', 'unit_id': unit_id,
        'target_planet_id': str(getattr(targetplanet, 'id', targetplanet)),
        'idempotency_key': key, 'experiment': experiment})


def repair(store, session, empire, e, data):
    """The owner repairs a unit in the orbit of an own planet, which pays. Everything is restored at the end."""
    unit_id = identifier(data['unit_id'])
    order_id, request, prior = _request(session, empire, data['idempotency_key'], 'repair', {'unit_id': str(unit_id)})
    if prior:
        return deepcopy(prior.payload['result'])
    row = _unit(session, empire, unit_id)
    reason = _no_repair(session, e, row)
    require(reason is None, reason)
    now, planet_id = e.state.last_updated, str(row.planet_id)
    cost, seconds = repair_price(row.payload)
    result = {'unit_id': str(row.id), 'action': 'repair', 'order_id': str(order_id), 'planet_id': planet_id,
              'cost': cost, 'started_at': now, 'until': now+seconds}
    if data.get('preview'):
        return result
    stocks = _stocks(e, planet_id)
    for key, amount in cost.items():
        stocks[key] -= amount
    row.payload = {**row.payload, 'active_order_id': str(order_id), 'active_action': 'repair'}
    _order(session, empire, order_id, request, result, 'stargrave_repair', utc(now+seconds), unit_id=str(row.id),
           planet_id=planet_id, mission='repair', cost=cost, started_at=now, until=now+seconds)
    store.report(e, f'Conserto da Stargrave iniciado em {_world(session, e, planet_id)}: termina em {wording.duration(seconds)}. '
                    f'Pago: {wording.cargo(e.catalog, cost)}.')
    session.flush()
    return result


def _active(session, row):
    return session.get(m.UniverseOrder, identifier(row.payload['active_order_id']))


def _world(session, e, planet_id):
    return planet_place(session, e.state.seed, e.catalog, planet_id)


def _finish_repair(store, session, order, row, e):
    """The repair is due. The caller saves the engine."""
    planet = _anchored(session, row)
    if planet is None or str(planet.id) != order.payload['planet_id'] or row.state not in ('operational', 'damaged', 'incapacitated'):
        return _end_repair(store, session, order, row, e, 'place_lost')
    restore(row, e.state.last_updated)
    row.payload = {**row.payload, 'active_order_id': None, 'active_action': None}
    order.payload, order.resolved = {**order.payload, 'applied': True, 'completion': 'completed'}, True
    store.report(e, f'Conserto da Stargrave concluído em {_world(session, e, planet.id)}: casco, escudos e subsistemas estão inteiros.')


def _end_repair(store, session, order, row, e, cause):
    """End a repair before its time: nothing is restored, and the planet gets back the price of the time that was left.

    The caller saves the engine. Returns what came back.
    """
    p = order.payload
    left = min(1, max(0, (p['until']-e.state.last_updated) / (p['until']-p['started_at'])))
    back = {key: amount for key, paid in p['cost'].items() if (amount := round(paid*left))}
    if p['planet_id'] in e.state.stocks_by_planet:
        stocks = _stocks(e, p['planet_id'])
        for key, amount in back.items():
            stocks[key] = stocks.get(key, 0) + amount
    else:
        back = {}
    row.payload = {**row.payload, 'active_order_id': None, 'active_action': None}
    order.payload, order.resolved = {**p, 'applied': True, 'completion': cause, 'returned': back}, True
    store.report(e, f'Conserto da Stargrave em {_world(session, e, p["planet_id"])} {REPAIR_ENDED[cause]}: nada foi restaurado. '
                    f'Devolvido: {wording.cargo(e.catalog, back) or "nada"}.')
    return back


def end_repairs(store, session, rows, e):
    """These units of the empire of ``e`` enter a battle now. A repair that is due at this very instant is done, any other ends."""
    for row in rows:
        if row.payload.get('active_action') != 'repair':
            continue
        order = _active(session, row)
        # One that was set aside failed at its end: the battle does not try it again.
        if order.payload['until'] <= e.state.last_updated and KEY not in order.payload:
            _finish_repair(store, session, order, row, e)
        else:
            _end_repair(store, session, order, row, e, 'battle')


def cancel(store, session, empire, e, data):
    """The owner gives up a repair or a bombardment under preparation. What is due by now was settled before this order."""
    unit_id, bombardment_id = identifier(data['unit_id']), identifier(data['order_id'])
    order_id, request, prior = _request(session, empire, data['idempotency_key'], 'cancel',
                                       {'unit_id': str(unit_id), 'order_id': str(bombardment_id)})
    if prior:
        return deepcopy(prior.payload['result'])
    row = _unit(session, empire, unit_id)
    order = session.get(m.UniverseOrder, bombardment_id)
    if order is not None and order.kind == 'stargrave_repair' and order.payload['unit_id'] == str(row.id):
        require(not order.resolved and row.payload.get('active_order_id') == str(order.id),
                'Este conserto já terminou: não há o que cancelar.')
        result = {'unit_id': str(row.id), 'action': 'cancel', 'order_id': str(order.id), 'cancelled_at': e.state.last_updated}
        if data.get('preview'):
            return result
        result['returned'] = _end_repair(store, session, order, row, e, 'cancelled')
        _order(session, empire, order_id, request, result)
        session.flush()
        return result
    require(order is not None and order.kind == 'stargrave_bombard' and order.payload['unit_id'] == str(row.id),
            'Esta ordem não é um bombardeio desta unidade.')
    require(not order.resolved and row.payload.get('active_order_id') == str(order.id),
            'Este bombardeio não está mais em preparação: não há o que cancelar.')
    now = e.state.last_updated
    result = {'unit_id': str(row.id), 'action': 'cancel', 'order_id': str(order.id),
              'target_planet_id': order.payload['target_planet_id'], 'cancelled_at': now}
    if data.get('preview'):
        return result
    engines = {str(empire.id): e}
    owner_id = _besieged(session, order)
    if owner_id:
        engines |= store.engines(session, empire.universe_id, now, only={owner_id})
    _end_bombardment(store, session, order, row, owner_id, engines, 'cancelled')
    if owner_id:
        store.save(session, owner_id, engines[str(owner_id)])
    _order(session, empire, order_id, request, result)
    session.flush()
    return result


def _besieged(session, order):
    """The empire that read of this preparation, or None when it is extinct: the order is then a move."""
    target = session.get(m.Planet, identifier(order.payload['target_planet_id']))
    return target.empire_id if order.payload['mission'] == 'bombard' else None


def _end_bombardment(store, session, order, row, owner_id, engines, cause):
    """End a preparation before its time and tell both sides. The caller saves the engines."""
    row.payload = {**row.payload, 'active_order_id': None, 'active_action': None}
    order.payload, order.resolved = {**order.payload, 'applied': True, 'completion': cause}, True
    e = engines[str(order.empire_id)]
    store.report(e, wording.stargrave_order('bombard', _world(session, e, order.payload['target_planet_id']), wording.BOMBARDMENT_ENDED[cause]))
    if owner_id:
        store.report(engines[str(owner_id)],
                     f'O bombardeio estelar detectado não aconteceu, porque {wording.BOMBARDMENT_CANCELLED[cause]}.')


def end_war(store, session, empire, e, other):
    """Peace ends the bombardments that these two prepare against each other. The caller brought both up to now and saves ``e``."""
    engines = {}
    for order in session.scalars(select(m.UniverseOrder).where(
            m.UniverseOrder.universe_id == empire.universe_id, m.UniverseOrder.kind == 'stargrave_bombard',
            m.UniverseOrder.resolved == False, m.UniverseOrder.empire_id.in_((empire.id, other.id)))
            .order_by(m.UniverseOrder.due_at, m.UniverseOrder.id)).all():
        owner_id = _besieged(session, order)
        row = session.get(m.StellarUnit, identifier(order.payload['unit_id']))
        # One that the Stargrave can no longer carry out says so when it is due.
        if {order.empire_id, owner_id} == {empire.id, other.id} and row.payload.get('active_order_id') == str(order.id):
            engines = engines or {str(empire.id): e, str(other.id): Engine(store.catalog, load(session, other, catalog=store.catalog))}
            _end_bombardment(store, session, order, row, owner_id, engines, 'war_over')
    if engines:
        store.save(session, other.id, engines[str(other.id)])
        session.flush()


def _tell_target(store, session, order, engines, cause):
    """The owner of the planet read of the preparation, so it reads that the bombardment did not come."""
    p = order.payload
    target = session.get(m.Planet, identifier(p['target_planet_id']))
    # The mission becomes a move when the empire that read of the preparation is extinct.
    if p['mission'] != 'bombard' or target is None or target.empire_id in (None, order.empire_id):
        return
    owner = session.get(m.Empire, target.empire_id)
    local = Engine(store.catalog, load(session, owner, planet_id=target.id, catalog=store.catalog))
    store.report(local, f'O bombardeio estelar detectado não aconteceu, porque {wording.BOMBARDMENT_CANCELLED[cause]}.')
    store.save(session, owner.id, local)
    session.flush()
    engines[str(owner.id)] = Engine(store.catalog, load(session, owner, catalog=store.catalog))


def _place(session, e, empire, owner, target):
    """Who fought and where, as the reports of the other battles say it."""
    system = session.get(m.StarSystem, target.system_id)
    # The orbit of a planet of somebody else is no planet of these two.
    name = 'órbita planetária'
    if target.empire_id in (empire.id, owner.id):
        name = generate_system(e.state.seed, system.x, system.y, e.catalog).planets[target.planet_index].name
    return {'attacker': str(empire.id), 'defender': str(owner.id), 'attacker_name': empire.name, 'defender_name': owner.name,
            'planet_name': name, 'coordinates': [system.x, system.y, target.planet_index]}


def complete(store, session, order, engines):
    if order.kind not in ('stargrave_travel', 'stargrave_bombard', 'stargrave_repair'):
        return False
    if order.resolved or order.payload.get('applied'):
        return True
    empire = session.get(m.Empire, order.empire_id)
    require(empire is not None and empire.universe_id == order.universe_id, 'Ordem fora do universo.')
    e = engines[str(empire.id)]
    now = e.state.last_updated
    require(order.due_at is not None and now >= epoch(order.due_at), 'Operação estelar ainda não venceu.')
    p = order.payload
    row = _unit(session, empire, p['unit_id'])
    # The mission becomes a move when the target is extinct. The owner reads of what was ordered.
    ordered = p['request']['action']
    if order.kind == 'stargrave_repair':
        require(row.payload.get('active_order_id') == str(order.id), 'Conserto estelar inconsistente.')
        _finish_repair(store, session, order, row, e)
        store.save(session, empire.id, e)
        session.flush()
        return True
    if str(order.id) in row.payload.get('cancelled_operations', []):
        order.payload = {**p, 'applied': True, 'completion': 'capability_lost'}
        text = wording.BOMBARDMENT_INTERRUPTED if order.kind == 'stargrave_bombard' else wording.OPERATIONS['capability_lost']
        store.report(e, wording.stargrave_order(ordered, _world(session, e, p['target_planet_id']), text))
        store.save(session, empire.id, e)
        session.flush()
        _tell_target(store, session, order, engines, 'capability_lost')
        return True
    require(row.payload.get('active_order_id') == str(order.id), 'Operação estelar inconsistente.')
    target = session.get(m.Planet, identifier(p['target_planet_id']))
    valid = row.payload['hp'] > 0 and all(row.payload['subsystems'][k] > 0 for k in ('containment', 'control'))
    reason = 'completed'
    if order.kind == 'stargrave_travel':
        valid = valid and row.state == 'transit' and row.payload['subsystems']['propulsion'] > 0
        require(target is not None, 'Destino físico deixou de existir.')
        destination = session.get(m.StarSystem, target.system_id)
        require(destination is not None and destination.universe_id == empire.universe_id,
                'Destino físico fora do universo.')
        if valid:
            damaged = row.payload['hp'] < STELLAR_RULES['structural_hp'] or any(
                value < STELLAR_RULES['subsystem_hp'] for value in row.payload['subsystems'].values())
            row.system_id, row.planet_id, row.state = target.system_id, target.id, 'damaged' if damaged else 'operational'
        else:
            reason = 'capability_lost'
            # A failed transit stays at its recorded origin system, without invented orbit.
            row.state = 'incapacitated' if row.payload['hp'] > 0 else 'sealed_wreck'
    orbital = None
    if p['mission'] == 'attack' and p['combat'].get('target_stellar_id'):
        try:
            orbital = orbital_target(store, session, empire, e, target.id, p['combat']['target_stellar_id']) if target else None
        except DataValidationError:
            pass
    hostile = (orbital is not None or (not p['combat'].get('target_stellar_id') and target is not None
               and target.empire_id is not None and target.empire_id != empire.id
               and may_harm(store, session, empire.id, target.empire_id, e.state.last_updated)))
    if valid and p['mission'] in ('attack', 'bombard'):
        valid = hostile and row.payload['subsystems']['weapons'] > 0
        if not valid:
            reason = 'hostility_or_capability_lost'
        else:
            owner = session.get(m.Empire, orbital.empire_id if orbital is not None else target.empire_id)
            native = orbital is None or orbital.empire_id == target.empire_id
            local = Engine(e.catalog, load(session, owner, planet_id=target.id if native else None, catalog=e.catalog))
            if p['mission'] == 'attack':
                from .combat import resolve_battle
                defending = orbital_units(session, owner, local, target.id) if native else [orbital]
                end_repairs(store, session, defending, local)
                attack_units = combat_units([row], e, now, p['experiment'])
                defense_units = combat_units(defending, local, now, p['experiment'])
                battle = resolve_battle(e, [], local, str(target.id), config=p['combat'],
                                        stellar_attackers=attack_units, stellar_defenders=defense_units,
                                        planet_defenses=native, allow_loot=native)
                apply_result([row], attack_units, now); apply_result(defending, defense_units, now)
                battle.update(_place(session, e, empire, owner, target))
                store.battle_report(e, battle, str(empire.id)); store.battle_report(local, battle, str(owner.id))
            else:
                valid = (row.state in ('operational', 'damaged') and row.planet_id == target.id
                         and row.system_id == target.system_id and _superiority(session, row, local, owner))
                if valid:
                    from .combat import strategic_damage
                    battle = strategic_damage(e, local, STELLAR_RULES['bombard_damage'])
                    battle.update(_place(session, e, empire, owner, target), kind='stellar_bombardment')
                    store.battle_report(e, battle, str(empire.id)); store.battle_report(local, battle, str(owner.id))
                else:
                    reason = 'orbital_superiority_lost'
            store.save(session, owner.id, local)
            session.flush()
            engines[str(owner.id)] = Engine(e.catalog, load(session, owner, catalog=e.catalog))
    if not valid and reason == 'completed':
        reason = 'cancelled'
    if reason == 'completed' and ordered != p['mission']:
        reason = 'target_extinct'
    row.payload = {**row.payload, 'active_order_id': None, 'active_action': None}
    order.payload = {**p, 'applied': True, 'completion': reason}
    store.report(e, wording.stargrave_order(ordered, _world(session, e, p['target_planet_id']), wording.OPERATIONS[reason]))
    store.save(session, empire.id, e)
    session.flush()
    if order.kind == 'stargrave_bombard' and reason != 'completed':
        _tell_target(store, session, order, engines, reason if reason == 'orbital_superiority_lost'
                     else 'capability_lost' if hostile else 'war_over')
    return True

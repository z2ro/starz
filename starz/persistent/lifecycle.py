"""Beginner protection and extinction by inactivity.

The protection follows the speed of the universe; the extinction counts real days. The numbers live in
``game_data/lifecycle``.
"""
from copy import deepcopy
from datetime import timedelta
from uuid import UUID

from sqlalchemy import and_, delete, or_, select, tuple_, update
from sqlalchemy.orm import Session

from ..db import models as m
from ..db.store import epoch, utc
from .. import pace, wording
from .set_aside import database_failed, logger

# An access is written at most once per step, rounded up: extinction may come this much late, never early.
ACCESS_STEP = timedelta(hours=1)
# Missions that act on the owner of the target planet. The others only use its position.
DIRECTED = {'TRANSPORT', 'ATTACK', 'ESPIONAGE', 'RECON'}
# In the payload of an order: the name of the extinct empire that it aimed at. It turns back when it is resolved.
EXTINCT = 'extinct'
# What a payload with a missing or wrong value raises when it is read.
UNREADABLE = (AttributeError, KeyError, TypeError, ValueError)
# Orders whose unreadable target is in the log since the start of the server.
TOLD = set()


def rules(catalog):
    return next(iter(catalog.items['lifecycle'].values()))


def inactivity(catalog):
    return timedelta(days=rules(catalog).extinction_days)


def protected_until(catalog, empire):
    """End of the protection at the current speed, or None when a war has ended it for good."""
    if empire.protection_ended_at is not None:
        return None
    return empire.created_at + timedelta(seconds=pace.seconds(rules(catalog).protection_days * 86400))


def protected(catalog, empire, now):
    until = protected_until(catalog, empire)
    return until is not None and utc(now) < until


def may_harm(store, session, attacker_id, target_id, now):
    """May the first empire act against the second at this instant? Checked at launch and again at arrival."""
    target = session.get(m.Empire, target_id)
    return (target is not None and target.extinct_at is None
            and store.relation(session, attacker_id, target_id)['status'] == 'war'
            and not protected(store.catalog, target, now))


def record_access(store, account):
    """Reset the count of inactivity. False when the empire is extinct.

    Where the count has run out and no tick saw it yet, the extinction comes first, as before a login. An empire whose
    extinction failed still exists, so an open session goes on in it.
    """
    now = utc(store.clock())
    if now <= account.last_access_at:
        return True
    for due in (True, False):
        with Session(store.database) as session, session.begin():
            # A tick with a later clock may hold this lock to end the empire. The next read then sees the end.
            current = session.get(m.PlayerAccount, account.id, with_for_update=True)
            if session.get(m.Empire, account.empire_id).extinct_at is not None:
                return False
            if (current.last_access_at > now - inactivity(store.catalog)
                    or (current.id, current.last_access_at) in store.unfinished):
                current.last_access_at = now + ACCESS_STEP
                return True
        if due:
            # The lock of the universe comes before the one of an account.
            with Session(store.database) as session, session.begin():
                store.lock(session)
                store.settle(session, store.universe(session), epoch(now))
    return False


def next_extinction(store, session, universe, stamp):
    """Account whose empire is the next to become extinct up to ``stamp``, locked against a late access.

    One whose extinction failed waits for the next start of the server. An access in between begins a new count.
    """
    return session.scalar(select(m.PlayerAccount).join(m.Empire).where(
        m.Empire.universe_id == universe.id, m.Empire.extinct_at.is_(None),
        m.PlayerAccount.last_access_at <= utc(stamp) - inactivity(store.catalog),
        tuple_(m.PlayerAccount.id, m.PlayerAccount.last_access_at).not_in(store.unfinished))
        .order_by(m.PlayerAccount.last_access_at, m.PlayerAccount.id).limit(1)
        .with_for_update(of=m.PlayerAccount).execution_options(populate_existing=True))


def extinguish(store, session, account, now):
    """End the empire of this account. The caller holds the universe lock and commits."""
    empire = session.get(m.Empire, account.empire_id)
    planets = set(session.scalars(select(m.Planet.id).where(m.Planet.empire_id == empire.id)))
    orders = list(session.scalars(select(m.UniverseOrder).where(
        m.UniverseOrder.universe_id == empire.universe_id, m.UniverseOrder.resolved == False)))
    _turn_others_back(store, session, empire, planets, [o for o in orders if o.empire_id != empire.id], now)
    _undo_trades(session, planets, orders)
    ended = _seal_stars(session, empire, now)
    for order in orders:
        if order.empire_id == empire.id:
            order.resolved = True
            if order.kind == 'market':
                order.payload = {**order.payload, 'status': 'cancelled'}
    session.flush()
    from .stellar import planet_place
    seed = session.get(m.Universe, empire.universe_id).seed
    for op in ended:
        # No answer of the API tells who conquers a core the name of its holder.
        who = 'que tinha a custódia' if op.kind == 'conquer' else empire.name
        store.tell_each(session, empire.universe_id, now, {op.actor_id: wording.core_order(
            op.kind, planet_place(session, seed, store.catalog, op.planet_id), f'encerrada, porque o império {who} foi extinto')})
    store.tell_each(session, empire.universe_id, now, dict.fromkeys(
        store.related(session, empire, 'allied'), f'O império de {empire.name}, seu aliado, foi extinto.'))
    store.tell_each(session, empire.universe_id, now, dict.fromkeys(
        store.related(session, empire, 'war'), f'O império de {empire.name}, com quem você estava em guerra, foi extinto. A guerra acabou.'))
    session.execute(delete(m.UniverseOrder).where(
        m.UniverseOrder.universe_id == empire.universe_id, m.UniverseOrder.kind == 'diplomacy',
        m.UniverseOrder.payload['parties'].contains([str(empire.id)])))
    for model in (m.FleetShip, m.Fleet, m.Ship):
        session.execute(delete(model).where(model.empire_id == empire.id))
    for model in (m.PlanetStock, m.District, m.Construction, m.PlanetDefenseState):
        session.execute(delete(model).where(model.planet_id.in_(planets)))
    # The rows of the planets stay, because a sealed core may be in orbit.
    session.execute(update(m.Planet).where(m.Planet.id.in_(planets)).values(
        empire_id=None, population_total=0, last_updated=utc(now)))
    for model in (m.Research, m.CompletedTechnology, m.Notice, m.SystemKnowledge, m.EmpireProgress):
        session.execute(delete(model).where(model.empire_id == empire.id))
    session.execute(delete(m.PlayerSession).where(m.PlayerSession.account_id == account.id))
    empire.home_planet_id, empire.extinct_at, empire.last_updated = None, utc(now), utc(now)
    session.flush()
    session.expire_all()


def _aimed(session, empire, planets, order):
    """Is this order an act on the extinct empire, that must not arrive?"""
    p = order.payload
    if order.kind == 'mission' and p['mission'] not in DIRECTED:
        return False
    unit_id = p.get('combat', {}).get('target_stellar_id')
    if unit_id:
        unit = session.get(m.StellarUnit, UUID(unit_id))
        return unit is not None and unit.empire_id == empire.id
    target = p.get('target') or p.get('target_planet_id')
    return target is not None and UUID(target) in planets


def _turn_others_back(store, session, empire, planets, orders, now):
    """Turn back what others have on the way to the extinct empire. A fault of one of them does not stop the extinction."""
    affected = {}
    for order in orders:
        try:
            if _aimed(session, empire, planets, order):
                affected.setdefault(order.empire_id, []).append(order)
        except UNREADABLE as error:
            # Nobody can tell its target. It is set aside when it is due, if it was not yet.
            if order.id not in TOLD:
                TOLD.add(order.id)
                logger.error(f'Order {order.id} ({order.kind}) of empire {order.empire_id} has a target that cannot be read. '
                             f'The extinction of empire {empire.id} leaves it as it is.', exc_info=error)
    for owner_id, own in affected.items():
        try:
            with session.begin_nested():
                e = store.engines(session, empire.universe_id, now, only={owner_id})[str(owner_id)]
                for order in own:
                    turn_back(store, session, order, e, empire.name)
                store.save(session, owner_id, e)
                session.flush()
        except Exception as error:
            if database_failed(error):
                raise
            # The orders stay with their fleets and cargo, and turn back when they can be resolved.
            for order in own:
                order.payload = {**order.payload, EXTINCT: empire.name, **({'mission': 'move'} if order.kind.startswith('stargrave_') else {})}
            session.flush()


def turn_back(store, session, order, e, name):
    """A fleet returns with its cargo, missiles end, a Stargrave arrives without a fight. The caller saves the engine."""
    if order.kind == 'mission':
        order.resolved = True
        fleet = next((f for f in e.state.fleets if f['id'] == order.payload['fleet_id']), None)
        if fleet:
            store.send_home(session, order.universe_id, order.empire_id, e, fleet, deepcopy(order.payload))
            store.report(e, f'O império {name} foi extinto. {wording.fleet(fleet["name"])} retorna à origem.')
    elif order.kind == 'strategic_missile':
        order.resolved = True
        store.report(e, f'Mísseis autodestruídos: o império {name} foi extinto. Munição lançada não é devolvida.')
    else:
        order.payload = {**order.payload, 'mission': 'move'}
        store.report(e, f'O império {name} foi extinto. A Stargrave conclui a manobra sem combate.')


def _undo_trades(session, planets, orders):
    """The other party gets back what it gave, when the contract was due; the goods of the extinct empire end."""
    from .service import COURIER_SHARE
    for order in orders:
        if order.kind != 'trade_delivery':
            continue
        try:
            deliveries = [(UUID(planet), {resource: amount / COURIER_SHARE for resource, amount in goods.items()})
                          for planet, goods in order.payload['deliveries']]
        except UNREADABLE:
            continue  # Left as it is, for the administrator.
        lost = [planet in planets for planet, _ in deliveries]
        if not any(lost):
            continue
        order.resolved = True
        if len(deliveries) == 2 and not all(lost):
            keeper, gone = lost.index(False), lost.index(True)
            planet = session.get(m.Planet, deliveries[keeper][0])
            if planet is None or planet.empire_id is None:
                continue  # An order that was set aside may name a planet of nobody.
            # What was on the way to the extinct empire is the payment of the keeper, without the courier fee.
            session.add(m.UniverseOrder(universe_id=order.universe_id, empire_id=planet.empire_id, kind='trade_delivery',
                payload={'deliveries': [[str(planet.id), deliveries[gone][1]]], 'returned': True}, due_at=order.due_at, resolved=False))


def _seal_stars(session, empire, now):
    """Orphan the cores, seal the Stargraves and give back the stars of unfinished projects. Returns the ended orders of others."""
    from .stellar_custody import ACTIVE, _terminal
    units = list(session.scalars(select(m.StellarUnit).where(or_(
        and_(m.StellarUnit.empire_id == empire.id, m.StellarUnit.state.in_(('operational', 'damaged', 'incapacitated', 'transit'))),
        and_(m.StellarUnit.custodian_empire_id == empire.id, m.StellarUnit.state.in_(('sealed_wreck', 'rebuilding', 'core_transit'))),
        # Destroyed on a journey: a wreck already, that nobody holds and nobody can reach.
        and_(m.StellarUnit.empire_id == empire.id, m.StellarUnit.custodian_empire_id.is_(None),
             m.StellarUnit.state == 'sealed_wreck', m.StellarUnit.planet_id.is_(None))))))
    anchors, others = {}, []
    for op in session.scalars(select(m.StellarOperation).where(m.StellarOperation.status.in_(ACTIVE), or_(
            m.StellarOperation.actor_id == empire.id, m.StellarOperation.recipient_id == empire.id,
            m.StellarOperation.unit_id.in_([u.id for u in units])))):
        anchors[op.unit_id] = op.planet_id
        _terminal(session, op, 'cancelled', now, 'empire_extinct')
        if op.actor_id != empire.id:
            others.append(op)
    for unit in units:
        if unit.state in ('transit', 'core_transit'):
            # A core in tow is again at the orbit where it was collected; a Stargrave ends at the orbit it was flying to.
            order = session.get(m.UniverseOrder, UUID(unit.payload['active_order_id'])) if unit.state == 'transit' else None
            anchor = session.get(m.Planet, UUID(order.payload['target_planet_id']) if order else anchors[unit.id])
            unit.system_id, unit.planet_id = anchor.system_id, anchor.id
        elif unit.planet_id is None:
            # Never moved, or its journey failed. In deep space nobody could claim the core, so it changes place
            # without a journey.
            home = session.get(m.Planet, empire.home_planet_id)
            unit.system_id, unit.planet_id = home.system_id, home.id
        p = deepcopy(unit.payload)
        for key in ('core_fleet_id', 'withdrawal_grant'):
            p.pop(key, None)
        p.update(hp=0, shield=0, energy=0, energy_at=now, active_order_id=None, active_action=None)
        p.setdefault('defeated_at', now)
        unit.payload, unit.state = p, 'sealed_wreck'
        unit.custodian_empire_id, unit.custody_version = None, unit.custody_version + 1
    for project in session.scalars(select(m.StellarProject).where(
            m.StellarProject.empire_id == empire.id, m.StellarProject.status.in_(('reserved', 'building')))):
        project.status, project.stocks, project.updated_at = 'cancelled', {}, utc(now)
        session.get(m.StellarSource, project.source_id).removed_at = None
    session.flush()
    # Consumed modules stay: they are the material that a later owner of the core may recover.
    session.execute(delete(m.StellarModule).where(m.StellarModule.empire_id == empire.id, m.StellarModule.status != 'consumed'))
    session.execute(update(m.StellarModule).where(m.StellarModule.empire_id == empire.id).values(origin_planet_id=None, current_planet_id=None))
    return others

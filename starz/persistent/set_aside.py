"""Orders that raised an error. They wait for the administrator (``python -m starz.orders``) and hold up nobody else."""
import logging

from sqlalchemy import event, select
from sqlalchemy.exc import DataError, DBAPIError, IntegrityError, PendingRollbackError, TimeoutError as PoolTimeout
from sqlalchemy.orm import Session

from ..db import models as m

KEY = 'set_aside'
logger = logging.getLogger('starz.orders')


def database_failed(error):
    """A lost connection, a deadlock, a missing table. A row that the database refuses is a fault of the order."""
    return (isinstance(error, (DBAPIError, PoolTimeout, PendingRollbackError))
            and not isinstance(error, (DataError, IntegrityError)))


def waiting():
    """Condition of the orders that were not set aside."""
    return ~m.UniverseOrder.payload.has_key(KEY)


def set_aside(session, order, error, now):
    """Mark the order. The caller has undone its effects."""
    text = f'{type(error).__name__}: {error}'[:500]
    order.payload = {**order.payload, KEY: {'at': now, 'error': text}}
    session.flush()
    # Written when the transaction ends: a refused request takes the mark back, and the next one sets it again.
    session.info.setdefault(KEY, []).append(
        (f'Order {order.id} ({order.payload.get("mission", order.kind)}) of empire {order.empire_id} set aside: {text}', error))


@event.listens_for(Session, 'after_commit')
def _write(session):
    if not session.in_nested_transaction():
        for message, error in session.info.pop(KEY, []):
            logger.error(message, exc_info=error)


def holds(session, empire, fleet_ids):
    """Does an order that was set aside still need one of these fleets? It has the cargo of the fleet."""
    return any(KEY in order.payload and order.payload.get('fleet_id') in fleet_ids for order in session.scalars(
        select(m.UniverseOrder).where(m.UniverseOrder.empire_id == empire.id, m.UniverseOrder.kind == 'mission',
                                      m.UniverseOrder.resolved == False, m.UniverseOrder.payload.has_key(KEY))))


def visible(payload):
    """The payload for a player, without the error."""
    return {key: value for key, value in payload.items() if key != KEY}

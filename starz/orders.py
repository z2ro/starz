"""Orders that were set aside after an error, for the administrator, on the server.

python -m starz.orders                 lists them
python -m starz.orders repeat <id>...  gives them back to the next heartbeat
"""
import argparse
import sys
from time import time
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import models as m
from .db.store import database_engine, utc
from .persistent.service import PersistentStore
from .persistent.set_aside import KEY, visible
from .settings import Settings


def pending(session):
    """Each order with its empire, the oldest first."""
    return session.execute(select(m.UniverseOrder, m.Empire).join(m.Empire, m.Empire.id == m.UniverseOrder.empire_id).where(
        m.UniverseOrder.resolved == False, m.UniverseOrder.payload.has_key(KEY))
        .order_by(m.UniverseOrder.due_at, m.UniverseOrder.id)).all()


def repeat(database, order_id, now):
    """Remove the mark. The order becomes due now, so that all its empires are brought to the same instant."""
    with Session(database) as session, session.begin():
        PersistentStore(database, None).lock(session)
        order = session.get(m.UniverseOrder, order_id)
        if order is None or order.resolved or KEY not in order.payload:
            return False
        order.payload, order.due_at = visible(order.payload), utc(now)
        return True


def main(arguments=None):
    parser = argparse.ArgumentParser(prog='python -m starz.orders', description='Ordens postas de lado depois de um erro.')
    commands = parser.add_subparsers(dest='command')
    commands.add_parser('repeat', help='devolve ordens ao próximo heartbeat').add_argument('order', type=UUID, nargs='+')
    options = parser.parse_args(arguments)
    database = database_engine(Settings.from_env().database_url)
    try:
        if options.command == 'repeat':
            given = [repeat(database, order, time()) for order in options.order]
            for order, done in zip(options.order, given):
                print(f'Ordem {order} devolvida ao próximo heartbeat.' if done
                      else f'Nenhuma ordem posta de lado com este id: {order}', file=sys.stdout if done else sys.stderr)
            return 0 if all(given) else 1
        with Session(database) as session:
            rows = pending(session)
            for order, empire in rows:
                print(f'{order.id}  {order.payload.get("mission", order.kind)}  {empire.name}  venceu {order.due_at:%Y-%m-%d %H:%M:%S}Z  {order.payload[KEY]["error"]}')
            print(f'Ordens postas de lado: {len(rows)}')
        return 0
    finally:
        database.dispose()


if __name__ == '__main__':
    sys.exit(main())

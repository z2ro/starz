"""Commands for the administrator, on the server: python -m starz.admin reset-password <user>"""
import argparse
import sys

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .db import models as m
from .db.store import database_engine
from .persistent.security import password_hash, random_code
from .settings import Settings


def reset_password(database, username):
    """Set a random password, end the sessions and the recovery code. None when there is no such account."""
    password = random_code(4)
    hashed = password_hash(password)
    with Session(database) as session, session.begin():
        account = session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.username == username.lower()).with_for_update())
        if account is None:
            return None
        account.password_hash, account.recovery_code_hash = hashed, None
        session.execute(delete(m.PlayerSession).where(m.PlayerSession.account_id == account.id))
    return password


def main(arguments=None):
    parser = argparse.ArgumentParser(prog='python -m starz.admin')
    commands = parser.add_subparsers(dest='command', required=True)
    reset = commands.add_parser('reset-password', help='gera uma senha temporária e encerra as sessões da conta')
    reset.add_argument('user')
    user = parser.parse_args(arguments).user
    database = database_engine(Settings.from_env().database_url)
    try:
        password = reset_password(database, user)
    finally:
        database.dispose()
    if password is None:
        print(f'Conta não encontrada: {user}', file=sys.stderr)
        return 1
    print(f'Senha temporária de {user.lower()}: {password}')
    print('Sessões encerradas e código de recuperação anulado.')
    return 0


if __name__ == '__main__':
    sys.exit(main())

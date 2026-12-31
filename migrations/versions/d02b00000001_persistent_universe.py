"""Accounts and persistent universe orders; existing empires/saves are retained."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.schema import CreateTable
from starz.db.models import PlayerSession, EmpireProgress, UniverseOrder
revision = 'd02b00000001'
down_revision = '8c9d3e2f5a01'
branch_labels = None
depends_on = None
# This historical revision predates the columns that the model has today.
PLAYER_ACCOUNT = sa.Table('player_account', sa.MetaData(),
    sa.Column('id', sa.Uuid(), primary_key=True),
    sa.Column('username', sa.String(), nullable=False, unique=True),
    sa.Column('password_hash', sa.String(), nullable=False),
    sa.Column('empire_id', sa.Uuid(), nullable=False, unique=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False))
TABLES = (PLAYER_ACCOUNT, PlayerSession.__table__, EmpireProgress.__table__, UniverseOrder.__table__)
def upgrade():
    for table in TABLES:
        if table is UniverseOrder.__table__:
            # This historical revision predates the composite FK and its referenced unique key.
            foreign_keys = [fk for fk in table.foreign_key_constraints
                            if fk.name != 'fk_universe_order_empire_universe']
            op.execute(CreateTable(table, include_foreign_key_constraints=foreign_keys))
            for index in table.indexes:
                index.create(op.get_bind())
        else:
            table.create(op.get_bind())
            if table is PLAYER_ACCOUNT:
                op.create_foreign_key(None, 'player_account', 'empire', ['empire_id'], ['id'])
def downgrade():
    for table in reversed(TABLES):
        table.drop(op.get_bind())

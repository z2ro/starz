"""Store the hash of the recovery code of an account."""
from alembic import op
import sqlalchemy as sa

revision = 'd11000000001'
down_revision = 'd10000000001'
branch_labels = None
depends_on = None


def upgrade():
    # Accounts that exist have no code until they ask for one.
    op.add_column('player_account', sa.Column('recovery_code_hash', sa.String(), nullable=True))


def downgrade():
    op.drop_column('player_account', 'recovery_code_hash')

"""Bring the core of a Stargrave without an orbit to the old home planet of its extinct empire."""
from alembic import op

revision = 'd10000000001'
down_revision = 'd08000000001'
branch_labels = None
depends_on = None


def upgrade():
    # Since this version the extinction does it. A home planet is always the planet 0 of the home system.
    op.execute("""
        UPDATE stellar_unit u SET planet_id = p.id, system_id = p.system_id
        FROM empire e JOIN planet_state p ON p.system_id = e.home_system_id AND p.planet_index = 0
        WHERE e.id = u.empire_id AND e.extinct_at IS NOT NULL
        AND u.state = 'sealed_wreck' AND u.planet_id IS NULL AND u.custodian_empire_id IS NULL
    """)


def downgrade():
    # The older code reads a wreck in orbit like this one, and the old place is not recorded.
    pass

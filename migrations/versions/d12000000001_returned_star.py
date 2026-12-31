"""Free the stars that were given back: a finished project may end, and a star may have a later Stargrave."""
from alembic import op
import sqlalchemy as sa

revision = 'd12000000001'
down_revision = 'd11000000001'
branch_labels = None
depends_on = None

STATUS = "status IN ('reserved', 'building', 'commissioned', 'cancelled'{})"
FINISHED = "(status {}) = (completed_phases = 5)"


def checks(status, finished):
    op.create_check_constraint('stellar_project_status', 'stellar_project', status)
    op.create_check_constraint('stellar_project_commissioned', 'stellar_project', finished)


def drop_rules():
    op.drop_index('stellar_project_active_source', 'stellar_project')
    for name in ('stellar_project_status', 'stellar_project_commissioned'):
        op.drop_constraint(name, 'stellar_project', type_='check')


def upgrade():
    drop_rules()
    op.execute("""
        UPDATE stellar_project p SET status = 'reinstalled'
        FROM stellar_unit u WHERE u.project_id = p.id AND u.state = 'reinstalled'
    """)
    checks(STATUS.format(", 'reinstalled'"), FINISHED.format("IN ('commissioned', 'reinstalled')"))
    op.create_index('stellar_project_active_source', 'stellar_project', ['source_id'], unique=True,
                    postgresql_where=sa.text("status NOT IN ('cancelled', 'reinstalled')"))
    # Absent after a downgrade that found a star with two Stargraves.
    op.execute('ALTER TABLE stellar_unit DROP CONSTRAINT IF EXISTS stellar_unit_source_id_key')
    op.create_index('stellar_unit_active_source', 'stellar_unit', ['source_id'], unique=True,
                    postgresql_where=sa.text("state <> 'reinstalled'"))


def downgrade():
    """The history of a star that was used again does not fit the older unique rules.

    Where there is such a star the rule is left out, and the older code checks the reservation itself.
    """
    def repeated(table, where):
        return op.get_bind().scalar(sa.text(
            f'SELECT EXISTS (SELECT 1 FROM {table} WHERE {where} GROUP BY source_id HAVING count(*) > 1)'))

    drop_rules()
    op.execute("UPDATE stellar_project SET status = 'commissioned' WHERE status = 'reinstalled'")
    checks(STATUS.format(''), FINISHED.format("= 'commissioned'"))
    op.create_index('stellar_project_active_source', 'stellar_project', ['source_id'],
                    unique=not repeated('stellar_project', "status <> 'cancelled'"),
                    postgresql_where=sa.text("status <> 'cancelled'"))
    op.drop_index('stellar_unit_active_source', 'stellar_unit')
    if not repeated('stellar_unit', 'true'):
        op.create_unique_constraint('stellar_unit_source_id_key', 'stellar_unit', ['source_id'])

"""Protection of new empires, extinction by inactivity and the last access of an account."""
from alembic import op
import sqlalchemy as sa

revision = 'd08000000001'
down_revision = 'd07000000001'
branch_labels = None
depends_on = None

# The older schema has no mark for an extinct empire, so the downgrade writes it in the name.
MARK = "' (extinto ' || id || ')'"


def upgrade():
    # now() is the instant of this migration: nobody is inactive before it.
    op.add_column('player_account', sa.Column('last_access_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False))
    op.add_column('player_account', sa.Column('extinction_notice_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('empire', sa.Column('protection_ended_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('empire', sa.Column('extinct_at', sa.DateTime(timezone=True), nullable=True))
    # A player who came back has a living empire with the same name, so the old constraint ends first.
    op.drop_constraint('empire_universe_id_name_key', 'empire', type_='unique')
    op.execute(f"UPDATE empire SET extinct_at = last_updated, name = left(name, -length({MARK})) WHERE right(name, length({MARK})) = {MARK}")
    # An old war does not say who declared it, so it goes on for both sides as it was.
    op.execute("""
        UPDATE empire SET protection_ended_at = now() WHERE EXISTS (
            SELECT 1 FROM universe_order o WHERE o.kind = 'diplomacy' AND o.universe_id = empire.universe_id
            AND o.payload->>'status' = 'war' AND o.payload->'parties' ? empire.id::text)
    """)
    op.create_index('empire_living_name', 'empire', ['universe_id', 'name'], unique=True, postgresql_where=sa.text('extinct_at IS NULL'))
    op.alter_column('stellar_module', 'origin_planet_id', nullable=True)


def downgrade():
    op.execute(f'UPDATE empire SET name = name || {MARK} WHERE extinct_at IS NOT NULL')
    # Consumed modules of extinct empires have no owned planet to point at.
    op.execute('DELETE FROM stellar_module WHERE origin_planet_id IS NULL')
    op.alter_column('stellar_module', 'origin_planet_id', nullable=False)
    op.drop_index('empire_living_name', table_name='empire')
    op.create_unique_constraint('empire_universe_id_name_key', 'empire', ['universe_id', 'name'])
    op.drop_column('empire', 'extinct_at')
    op.drop_column('empire', 'protection_ended_at')
    op.drop_column('player_account', 'extinction_notice_at')
    op.drop_column('player_account', 'last_access_at')

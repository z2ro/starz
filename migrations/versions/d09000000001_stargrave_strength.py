"""Bring the Stargraves that exist to the strength chosen on 31/12/2026: the share that is left stays the same."""
from alembic import op

revision = 'd09000000001'
down_revision = 'd08000000001'
branch_labels = None
depends_on = None


def rescale(sign):
    """New maximum / old one: structure 160,000 / 5,000, shield 40,000 / 2,000, subsystem 12,000 / 1,000. Energy keeps its value."""
    op.execute(f"""
        UPDATE stellar_unit SET payload = payload || (
            SELECT coalesce(jsonb_object_agg(key, CASE key
                WHEN 'hp' THEN to_jsonb(trim_scale(value::numeric {sign} 32))
                WHEN 'shield' THEN to_jsonb(trim_scale(value::numeric {sign} 20))
                ELSE (SELECT coalesce(jsonb_object_agg(k, trim_scale(v::numeric {sign} 12)), '{{}}') FROM jsonb_each(value) AS module(k, v))
            END), '{{}}')
            FROM jsonb_each(payload) WHERE key IN ('hp', 'shield', 'subsystems'))
    """)


def upgrade():
    rescale('*')


def downgrade():
    rescale('/')

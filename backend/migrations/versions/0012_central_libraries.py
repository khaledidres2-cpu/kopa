"""central libraries

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-11 18:13:53.895679
"""
from alembic import op
import sqlalchemy as sa


revision = '0012'
down_revision = '0011'
branch_labels = None
depends_on = None


RULE = ("current_setting('app.bypass', true) = 'on' OR "
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int")
NEW_CLINIC_TABLES = ("library_items", "library_favorites")


def policy_statements() -> list[str]:
    """Clinic isolation for this migration's new tables (same rule as 0010)."""
    out = []
    for table in NEW_CLINIC_TABLES:
        out += [f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY", f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY",
                f"CREATE POLICY clinic_isolation ON {table} USING ({RULE}) WITH CHECK ({RULE})"]
    return out


def upgrade() -> None:
    op.create_table('library_items',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('kind', sa.String(length=20), nullable=False),
    sa.Column('name', sa.String(length=200), nullable=False),
    sa.Column('search_key', sa.String(length=400), nullable=False),
    sa.Column('data', sa.Text(), nullable=False),
    sa.Column('active', sa.Boolean(), nullable=False),
    sa.Column('needs_review', sa.Boolean(), nullable=False),
    sa.Column('usage_count', sa.Integer(), nullable=False),
    sa.Column('last_used_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_by', sa.Integer(), nullable=True),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_library_items_kind', 'library_items', ['tenant_id', 'kind', 'active'], unique=False)
    op.create_index(op.f('ix_library_items_tenant_id'), 'library_items', ['tenant_id'], unique=False)
    op.create_table('library_favorites',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('user_id', sa.Integer(), nullable=False),
    sa.Column('item_id', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['item_id'], ['library_items.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('user_id', 'item_id')
    )
    op.create_index(op.f('ix_library_favorites_tenant_id'), 'library_favorites', ['tenant_id'], unique=False)
    op.create_index(op.f('ix_library_favorites_user_id'), 'library_favorites', ['user_id'], unique=False)

    if op.get_bind().dialect.name == "postgresql":
        for statement in policy_statements():
            op.execute(statement)


def downgrade() -> None:
    op.drop_index(op.f('ix_library_favorites_user_id'), table_name='library_favorites')
    op.drop_index(op.f('ix_library_favorites_tenant_id'), table_name='library_favorites')
    op.drop_table('library_favorites')
    op.drop_index(op.f('ix_library_items_tenant_id'), table_name='library_items')
    op.drop_index('ix_library_items_kind', table_name='library_items')
    op.drop_table('library_items')

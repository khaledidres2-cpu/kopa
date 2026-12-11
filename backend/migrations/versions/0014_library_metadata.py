"""library metadata

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-11 19:37:23.656227
"""
from alembic import op
import sqlalchemy as sa


revision = '0014'
down_revision = '0013'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('library_items', sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()))
    op.add_column('library_items', sa.Column('updated_by', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_library_items_updated_by', 'library_items', 'users', ['updated_by'], ['id'])

    # existing items: created when last updated, by whoever created them
    op.execute("UPDATE library_items SET created_at = updated_at, updated_by = created_by")


def downgrade() -> None:
    op.drop_constraint('fk_library_items_updated_by', 'library_items', type_='foreignkey')
    op.drop_column('library_items', 'updated_by')
    op.drop_column('library_items', 'created_at')

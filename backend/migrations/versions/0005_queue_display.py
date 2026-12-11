"""queue display

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-11 14:41:43.323817
"""
from alembic import op
import sqlalchemy as sa


revision = '0005'
down_revision = '0004'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('appointments', sa.Column('status_changed_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('appointments', sa.Column('queue_number', sa.Integer(), nullable=True))
    op.add_column('appointments', sa.Column('queue_order', sa.Integer(), nullable=True))
    op.add_column('appointments', sa.Column('called_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('tenants', sa.Column('display_token_hash', sa.String(length=64), nullable=True))
    op.add_column('tenants', sa.Column('display_show_first_name', sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column('tenants', sa.Column('queue_date', sa.Date(), nullable=True))
    op.add_column('tenants', sa.Column('queue_last', sa.Integer(), nullable=False, server_default=sa.text('0')))
    op.create_unique_constraint('uq_tenants_display_token_hash', 'tenants', ['display_token_hash'])


def downgrade() -> None:
    op.drop_constraint('uq_tenants_display_token_hash', 'tenants', type_='unique')
    op.drop_column('tenants', 'queue_last')
    op.drop_column('tenants', 'queue_date')
    op.drop_column('tenants', 'display_show_first_name')
    op.drop_column('tenants', 'display_token_hash')
    op.drop_column('appointments', 'called_at')
    op.drop_column('appointments', 'queue_order')
    op.drop_column('appointments', 'queue_number')
    op.drop_column('appointments', 'status_changed_at')

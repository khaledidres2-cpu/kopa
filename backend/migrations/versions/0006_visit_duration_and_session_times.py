"""visit duration and session times

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-11 14:59:58.047698
"""
from alembic import op
import sqlalchemy as sa


revision = '0006'
down_revision = '0005'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('appointments', sa.Column('session_started_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('appointments', sa.Column('session_ended_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('tenants', sa.Column('default_visit_minutes', sa.Integer(), nullable=False, server_default=sa.text('30')))


def downgrade() -> None:
    op.drop_column('tenants', 'default_visit_minutes')
    op.drop_column('appointments', 'session_ended_at')
    op.drop_column('appointments', 'session_started_at')

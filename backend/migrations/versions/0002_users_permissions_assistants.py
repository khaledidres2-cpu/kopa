"""users permissions assistants

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-11 13:50:21.628114
"""
from alembic import op
import sqlalchemy as sa


revision = '0002'
down_revision = '0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('appointments', sa.Column('assistant_id', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_appointments_assistant_id_users', 'appointments', 'users', ['assistant_id'], ['id'])
    op.add_column('tenants', sa.Column('role_permissions', sa.Text(), nullable=True))
    op.add_column('users', sa.Column('default_assistant_id', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_users_default_assistant_id_users', 'users', 'users', ['default_assistant_id'], ['id'])


def downgrade() -> None:
    op.drop_constraint('fk_users_default_assistant_id_users', 'users', type_='foreignkey')
    op.drop_column('users', 'default_assistant_id')
    op.drop_column('tenants', 'role_permissions')
    op.drop_constraint('fk_appointments_assistant_id_users', 'appointments', type_='foreignkey')
    op.drop_column('appointments', 'assistant_id')

"""platform admin and subscriptions

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-11 15:55:12.128582
"""
from alembic import op
import sqlalchemy as sa


revision = '0009'
down_revision = '0008'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('platform_admins',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('email', sa.String(length=254), nullable=False),
    sa.Column('full_name', sa.String(length=150), nullable=False),
    sa.Column('password_hash', sa.String(length=512), nullable=False),
    sa.Column('active', sa.Boolean(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('email')
    )
    op.create_table('admin_audit',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('admin_id', sa.Integer(), nullable=True),
    sa.Column('tenant_id', sa.Integer(), nullable=True),
    sa.Column('action', sa.String(length=80), nullable=False),
    sa.Column('details', sa.Text(), nullable=False),
    sa.Column('at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['admin_id'], ['platform_admins.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_admin_audit_at'), 'admin_audit', ['at'], unique=False)
    op.create_index(op.f('ix_admin_audit_tenant_id'), 'admin_audit', ['tenant_id'], unique=False)
    op.create_table('admin_sessions',
    sa.Column('token_hash', sa.String(length=64), nullable=False),
    sa.Column('admin_id', sa.Integer(), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['admin_id'], ['platform_admins.id'], ),
    sa.PrimaryKeyConstraint('token_hash')
    )
    op.create_index(op.f('ix_admin_sessions_admin_id'), 'admin_sessions', ['admin_id'], unique=False)
    op.create_table('subscription_payments',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('amount', sa.Numeric(precision=14, scale=2), nullable=False),
    sa.Column('currency', sa.String(length=3), nullable=False),
    sa.Column('paid_on', sa.Date(), nullable=False),
    sa.Column('covers_until', sa.Date(), nullable=False),
    sa.Column('method', sa.String(length=80), nullable=False),
    sa.Column('reference', sa.String(length=120), nullable=False),
    sa.Column('note', sa.String(length=500), nullable=False),
    sa.Column('recorded_by', sa.Integer(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['recorded_by'], ['platform_admins.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_subscription_payments_tenant_id'), 'subscription_payments', ['tenant_id'], unique=False)
    op.add_column('tenants', sa.Column('plan_name', sa.String(length=80), nullable=False, server_default=sa.text("''")))
    op.add_column('tenants', sa.Column('trial_ends_on', sa.Date(), nullable=True))
    op.add_column('tenants', sa.Column('paid_until', sa.Date(), nullable=True))
    op.add_column('tenants', sa.Column('monthly_price', sa.Numeric(precision=14, scale=2), nullable=True))
    op.add_column('tenants', sa.Column('price_currency', sa.String(length=3), nullable=False, server_default=sa.text("'USD'")))
    op.add_column('tenants', sa.Column('admin_notes', sa.Text(), nullable=False, server_default=sa.text("''")))
    op.add_column('tenants', sa.Column('suspended_reason', sa.String(length=300), nullable=False, server_default=sa.text("''")))


def downgrade() -> None:
    op.drop_column('tenants', 'suspended_reason')
    op.drop_column('tenants', 'admin_notes')
    op.drop_column('tenants', 'price_currency')
    op.drop_column('tenants', 'monthly_price')
    op.drop_column('tenants', 'paid_until')
    op.drop_column('tenants', 'trial_ends_on')
    op.drop_column('tenants', 'plan_name')
    op.drop_index(op.f('ix_subscription_payments_tenant_id'), table_name='subscription_payments')
    op.drop_table('subscription_payments')
    op.drop_index(op.f('ix_admin_sessions_admin_id'), table_name='admin_sessions')
    op.drop_table('admin_sessions')
    op.drop_index(op.f('ix_admin_audit_tenant_id'), table_name='admin_audit')
    op.drop_index(op.f('ix_admin_audit_at'), table_name='admin_audit')
    op.drop_table('admin_audit')
    op.drop_table('platform_admins')

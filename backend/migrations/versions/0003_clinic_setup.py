"""clinic setup services commissions payments

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-11 14:02:31.592462
"""
from alembic import op
import sqlalchemy as sa


revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('payment_methods',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('name', sa.String(length=80), nullable=False),
    sa.Column('active', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'name')
    )
    op.create_index(op.f('ix_payment_methods_tenant_id'), 'payment_methods', ['tenant_id'], unique=False)
    op.create_table('services',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('name', sa.String(length=150), nullable=False),
    sa.Column('category', sa.String(length=80), nullable=False),
    sa.Column('price', sa.Numeric(precision=14, scale=2), nullable=False),
    sa.Column('currency', sa.String(length=3), nullable=False),
    sa.Column('cost', sa.Numeric(precision=14, scale=2), nullable=False),
    sa.Column('active', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'name')
    )
    op.create_index(op.f('ix_services_tenant_id'), 'services', ['tenant_id'], unique=False)
    op.create_table('commission_rules',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('doctor_id', sa.Integer(), nullable=False),
    sa.Column('service_id', sa.Integer(), nullable=True),
    sa.Column('kind', sa.String(length=10), nullable=False),
    sa.Column('value', sa.Numeric(precision=14, scale=2), nullable=False),
    sa.Column('currency', sa.String(length=3), nullable=False),
    sa.Column('removed', sa.Boolean(), nullable=False),
    sa.Column('effective_from', sa.DateTime(timezone=True), nullable=False),
    sa.Column('created_by', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['doctor_id'], ['users.id'], ),
    sa.ForeignKeyConstraint(['service_id'], ['services.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_commission_rules_lookup', 'commission_rules', ['tenant_id', 'doctor_id', 'service_id', 'effective_from'], unique=False)
    op.create_index(op.f('ix_commission_rules_tenant_id'), 'commission_rules', ['tenant_id'], unique=False)
    op.add_column('tenants', sa.Column('address', sa.String(length=300), nullable=False, server_default=sa.text("''")))
    op.add_column('tenants', sa.Column('phone', sa.String(length=60), nullable=False, server_default=sa.text("''")))
    op.add_column('tenants', sa.Column('working_hours', sa.Text(), nullable=False, server_default=sa.text("''")))
    op.add_column('tenants', sa.Column('base_currency', sa.String(length=3), nullable=False, server_default=sa.text("'SDG'")))
    op.add_column('tenants', sa.Column('usd_enabled', sa.Boolean(), nullable=False, server_default=sa.true()))
    op.add_column('tenants', sa.Column('usd_rate', sa.Numeric(precision=14, scale=4), nullable=True))
    op.add_column('tenants', sa.Column('logo', sa.LargeBinary(), nullable=True))
    op.add_column('tenants', sa.Column('logo_type', sa.String(length=30), nullable=False, server_default=sa.text("''")))
    op.add_column('tenants', sa.Column('commission_basis', sa.String(length=20), nullable=False, server_default=sa.text("'collected'")))
    op.add_column('tenants', sa.Column('commission_deduct_costs', sa.Boolean(), nullable=False, server_default=sa.false()))
    # (existing clinics get the defaults above)
    op.add_column('tenants', sa.Column('setup_completed', sa.Boolean(), nullable=False, server_default=sa.false()))


    # Existing clinics get the default payment methods so the setup wizard starts with them.
    conn = op.get_bind()
    for (tenant_id,) in conn.execute(sa.text("SELECT id FROM tenants")).fetchall():
        for name in ("نقداً", "بنكك", "تحويل بنكي"):
            conn.execute(sa.text("INSERT INTO payment_methods (tenant_id, name, active) VALUES (:t, :n, true)"),
                         {"t": tenant_id, "n": name})


def downgrade() -> None:
    op.drop_column('tenants', 'setup_completed')
    op.drop_column('tenants', 'commission_deduct_costs')
    op.drop_column('tenants', 'commission_basis')
    op.drop_column('tenants', 'logo_type')
    op.drop_column('tenants', 'logo')
    op.drop_column('tenants', 'usd_rate')
    op.drop_column('tenants', 'usd_enabled')
    op.drop_column('tenants', 'base_currency')
    op.drop_column('tenants', 'working_hours')
    op.drop_column('tenants', 'phone')
    op.drop_column('tenants', 'address')
    op.drop_index(op.f('ix_commission_rules_tenant_id'), table_name='commission_rules')
    op.drop_index('ix_commission_rules_lookup', table_name='commission_rules')
    op.drop_table('commission_rules')
    op.drop_index(op.f('ix_services_tenant_id'), table_name='services')
    op.drop_table('services')
    op.drop_index(op.f('ix_payment_methods_tenant_id'), table_name='payment_methods')
    op.drop_table('payment_methods')

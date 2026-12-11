"""lab center

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-11 20:47:14.744737
"""
from alembic import op
import sqlalchemy as sa


revision = '0017'
down_revision = '0016'
branch_labels = None
depends_on = None

RULE = ("current_setting('app.bypass', true) = 'on' OR "
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int")


def policy_statements() -> list[str]:
    """Clinic isolation for this migration's new tables (same rule as 0010)."""
    out = []
    for t in ("lab_orders", "lab_events"):
        out += [f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY", f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
                f"CREATE POLICY clinic_isolation ON {t} USING ({RULE}) WITH CHECK ({RULE})"]
    return out


def upgrade() -> None:
    op.create_table('lab_orders',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('number', sa.Integer(), nullable=False),
    sa.Column('client_key', sa.String(length=64), nullable=True),
    sa.Column('patient_id', sa.Integer(), nullable=False),
    sa.Column('doctor_id', sa.Integer(), nullable=True),
    sa.Column('lab_id', sa.Integer(), nullable=True),
    sa.Column('procedure_id', sa.Integer(), nullable=True),
    sa.Column('plan_id', sa.Integer(), nullable=True),
    sa.Column('appointment_id', sa.Integer(), nullable=True),
    sa.Column('fit_appointment_id', sa.Integer(), nullable=True),
    sa.Column('title', sa.String(length=200), nullable=False),
    sa.Column('work_type', sa.String(length=20), nullable=False),
    sa.Column('teeth', sa.String(length=200), nullable=False),
    sa.Column('arch', sa.String(length=10), nullable=False),
    sa.Column('material', sa.String(length=120), nullable=False),
    sa.Column('specs', sa.Text(), nullable=False),
    sa.Column('shade_system', sa.String(length=20), nullable=False),
    sa.Column('shades', sa.String(length=120), nullable=False),
    sa.Column('stages', sa.Text(), nullable=False),
    sa.Column('status', sa.String(length=20), nullable=False),
    sa.Column('priority', sa.String(length=10), nullable=False),
    sa.Column('attempt', sa.Integer(), nullable=False),
    sa.Column('sent_on', sa.Date(), nullable=True),
    sa.Column('due_on', sa.Date(), nullable=True),
    sa.Column('received_on', sa.Date(), nullable=True),
    sa.Column('fitted_on', sa.Date(), nullable=True),
    sa.Column('currency', sa.String(length=3), nullable=False),
    sa.Column('cost_agreed', sa.Numeric(precision=14, scale=2), nullable=False),
    sa.Column('cost_actual', sa.Numeric(precision=14, scale=2), nullable=True),
    sa.Column('cost_extra', sa.Numeric(precision=14, scale=2), nullable=False),
    sa.Column('notes', sa.Text(), nullable=False),
    sa.Column('approved_by', sa.Integer(), nullable=True),
    sa.Column('approved_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_by', sa.Integer(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['appointment_id'], ['appointments.id'], ),
    sa.ForeignKeyConstraint(['approved_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['doctor_id'], ['users.id'], ),
    sa.ForeignKeyConstraint(['fit_appointment_id'], ['appointments.id'], ),
    sa.ForeignKeyConstraint(['lab_id'], ['library_items.id'], ),
    sa.ForeignKeyConstraint(['patient_id'], ['patients.id'], ),
    sa.ForeignKeyConstraint(['plan_id'], ['treatment_plans.id'], ),
    sa.ForeignKeyConstraint(['procedure_id'], ['library_items.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('tenant_id', 'client_key'),
    sa.UniqueConstraint('tenant_id', 'number')
    )
    op.create_index(op.f('ix_lab_orders_patient_id'), 'lab_orders', ['patient_id'], unique=False)
    op.create_index('ix_lab_orders_status', 'lab_orders', ['tenant_id', 'status'], unique=False)
    op.create_index(op.f('ix_lab_orders_tenant_id'), 'lab_orders', ['tenant_id'], unique=False)
    op.create_table('lab_events',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('order_id', sa.Integer(), nullable=False),
    sa.Column('kind', sa.String(length=12), nullable=False),
    sa.Column('from_status', sa.String(length=20), nullable=False),
    sa.Column('to_status', sa.String(length=20), nullable=False),
    sa.Column('attempt', sa.Integer(), nullable=False),
    sa.Column('note', sa.String(length=1000), nullable=False),
    sa.Column('data', sa.Text(), nullable=False),
    sa.Column('user_id', sa.Integer(), nullable=True),
    sa.Column('at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['order_id'], ['lab_orders.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_lab_events_order_id'), 'lab_events', ['order_id'], unique=False)
    op.create_index(op.f('ix_lab_events_tenant_id'), 'lab_events', ['tenant_id'], unique=False)
    op.add_column('attachments', sa.Column('lab_order_id', sa.Integer(), nullable=True))
    op.create_index(op.f('ix_attachments_lab_order_id'), 'attachments', ['lab_order_id'], unique=False)
    op.create_foreign_key('fk_attachments_lab_order', 'attachments', 'lab_orders', ['lab_order_id'], ['id'])
    op.add_column('treatment_items', sa.Column('lab_order_id', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_treatment_items_lab_order', 'treatment_items', 'lab_orders', ['lab_order_id'], ['id'])
    if op.get_bind().dialect.name == "postgresql":
        for statement in policy_statements():
            op.execute(statement)


def downgrade() -> None:
    op.drop_constraint('fk_treatment_items_lab_order', 'treatment_items', type_='foreignkey')
    op.drop_column('treatment_items', 'lab_order_id')
    op.drop_constraint('fk_attachments_lab_order', 'attachments', type_='foreignkey')
    op.drop_index(op.f('ix_attachments_lab_order_id'), table_name='attachments')
    op.drop_column('attachments', 'lab_order_id')
    op.drop_index(op.f('ix_lab_events_tenant_id'), table_name='lab_events')
    op.drop_index(op.f('ix_lab_events_order_id'), table_name='lab_events')
    op.drop_table('lab_events')
    op.drop_index(op.f('ix_lab_orders_tenant_id'), table_name='lab_orders')
    op.drop_index('ix_lab_orders_status', table_name='lab_orders')
    op.drop_index(op.f('ix_lab_orders_patient_id'), table_name='lab_orders')
    op.drop_table('lab_orders')

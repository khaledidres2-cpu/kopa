"""treatment plans

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-11 19:07:36.168677
"""
from alembic import op
import sqlalchemy as sa


revision = '0013'
down_revision = '0012'
branch_labels = None
depends_on = None


RULE = ("current_setting('app.bypass', true) = 'on' OR "
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int")
NEW_CLINIC_TABLES = ("treatment_plans", "treatment_items", "care_tasks")


def policy_statements() -> list[str]:
    """Clinic isolation for this migration's new tables (same rule as 0010)."""
    out = []
    for table in NEW_CLINIC_TABLES:
        out += [f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY", f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY",
                f"CREATE POLICY clinic_isolation ON {table} USING ({RULE}) WITH CHECK ({RULE})"]
    return out


def upgrade() -> None:
    op.create_table('treatment_plans',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('patient_id', sa.Integer(), nullable=False),
    sa.Column('title', sa.String(length=200), nullable=False),
    sa.Column('alt_group', sa.Integer(), nullable=True),
    sa.Column('status', sa.String(length=12), nullable=False),
    sa.Column('doctor_id', sa.Integer(), nullable=True),
    sa.Column('notes', sa.Text(), nullable=False),
    sa.Column('created_by', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('accepted_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('accepted_by', sa.Integer(), nullable=True),
    sa.Column('acceptance_note', sa.String(length=300), nullable=False),
    sa.Column('closed_at', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['accepted_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['doctor_id'], ['users.id'], ),
    sa.ForeignKeyConstraint(['patient_id'], ['patients.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_treatment_plans_patient', 'treatment_plans', ['tenant_id', 'patient_id'], unique=False)
    op.create_index(op.f('ix_treatment_plans_tenant_id'), 'treatment_plans', ['tenant_id'], unique=False)
    op.create_table('treatment_items',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('plan_id', sa.Integer(), nullable=False),
    sa.Column('procedure_id', sa.Integer(), nullable=True),
    sa.Column('name', sa.String(length=200), nullable=False),
    sa.Column('chart_code', sa.String(length=30), nullable=False),
    sa.Column('tooth', sa.Integer(), nullable=True),
    sa.Column('surfaces', sa.String(length=5), nullable=False),
    sa.Column('phase', sa.Integer(), nullable=False),
    sa.Column('priority', sa.String(length=10), nullable=False),
    sa.Column('est_minutes', sa.Integer(), nullable=True),
    sa.Column('price', sa.Numeric(precision=14, scale=2), nullable=False),
    sa.Column('currency', sa.String(length=3), nullable=False),
    sa.Column('note', sa.String(length=500), nullable=False),
    sa.Column('status', sa.String(length=12), nullable=False),
    sa.Column('finding_id', sa.Integer(), nullable=True),
    sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('completed_by', sa.Integer(), nullable=True),
    sa.Column('appointment_id', sa.Integer(), nullable=True),
    sa.Column('cancel_reason', sa.String(length=300), nullable=False),
    sa.Column('billed', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['appointment_id'], ['appointments.id'], ),
    sa.ForeignKeyConstraint(['completed_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['finding_id'], ['tooth_findings.id'], ),
    sa.ForeignKeyConstraint(['plan_id'], ['treatment_plans.id'], ),
    sa.ForeignKeyConstraint(['procedure_id'], ['library_items.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_treatment_items_plan_id'), 'treatment_items', ['plan_id'], unique=False)
    op.create_index(op.f('ix_treatment_items_tenant_id'), 'treatment_items', ['tenant_id'], unique=False)
    op.create_table('care_tasks',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('patient_id', sa.Integer(), nullable=False),
    sa.Column('item_id', sa.Integer(), nullable=True),
    sa.Column('kind', sa.String(length=20), nullable=False),
    sa.Column('ref_id', sa.Integer(), nullable=True),
    sa.Column('title', sa.String(length=250), nullable=False),
    sa.Column('due_date', sa.Date(), nullable=True),
    sa.Column('status', sa.String(length=10), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('done_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('done_by', sa.Integer(), nullable=True),
    sa.ForeignKeyConstraint(['done_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['item_id'], ['treatment_items.id'], ),
    sa.ForeignKeyConstraint(['patient_id'], ['patients.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_care_tasks_open', 'care_tasks', ['tenant_id', 'status'], unique=False)
    op.create_index(op.f('ix_care_tasks_patient_id'), 'care_tasks', ['patient_id'], unique=False)
    op.create_index(op.f('ix_care_tasks_tenant_id'), 'care_tasks', ['tenant_id'], unique=False)

    if op.get_bind().dialect.name == "postgresql":
        for statement in policy_statements():
            op.execute(statement)


def downgrade() -> None:
    op.drop_index(op.f('ix_care_tasks_tenant_id'), table_name='care_tasks')
    op.drop_index(op.f('ix_care_tasks_patient_id'), table_name='care_tasks')
    op.drop_index('ix_care_tasks_open', table_name='care_tasks')
    op.drop_table('care_tasks')
    op.drop_index(op.f('ix_treatment_items_tenant_id'), table_name='treatment_items')
    op.drop_index(op.f('ix_treatment_items_plan_id'), table_name='treatment_items')
    op.drop_table('treatment_items')
    op.drop_index(op.f('ix_treatment_plans_tenant_id'), table_name='treatment_plans')
    op.drop_index('ix_treatment_plans_patient', table_name='treatment_plans')
    op.drop_table('treatment_plans')

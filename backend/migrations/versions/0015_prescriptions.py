"""prescriptions

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-11 20:10:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0015'
down_revision = '0014'
branch_labels = None
depends_on = None

RULE = ("current_setting('app.bypass', true) = 'on' OR "
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int")


def policy_statements() -> list[str]:
    """Clinic isolation for this migration's new table (same rule as 0010)."""
    t = "prescriptions"
    return [f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY", f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
            f"CREATE POLICY clinic_isolation ON {t} USING ({RULE}) WITH CHECK ({RULE})"]


def upgrade() -> None:
    op.create_table('prescriptions',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('patient_id', sa.Integer(), nullable=False),
    sa.Column('doctor_id', sa.Integer(), nullable=False),
    sa.Column('items', sa.Text(), nullable=False),
    sa.Column('notes', sa.Text(), nullable=False),
    sa.Column('allergy_override', sa.Text(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('voided_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('voided_by', sa.Integer(), nullable=True),
    sa.Column('void_reason', sa.String(length=300), nullable=False),
    sa.ForeignKeyConstraint(['doctor_id'], ['users.id'], ),
    sa.ForeignKeyConstraint(['patient_id'], ['patients.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.ForeignKeyConstraint(['voided_by'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_prescriptions_patient', 'prescriptions', ['tenant_id', 'patient_id'], unique=False)
    op.create_index(op.f('ix_prescriptions_tenant_id'), 'prescriptions', ['tenant_id'], unique=False)
    if op.get_bind().dialect.name == "postgresql":
        for statement in policy_statements():
            op.execute(statement)


def downgrade() -> None:
    op.drop_index(op.f('ix_prescriptions_tenant_id'), table_name='prescriptions')
    op.drop_index('ix_prescriptions_patient', table_name='prescriptions')
    op.drop_table('prescriptions')

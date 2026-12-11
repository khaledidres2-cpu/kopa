"""dental chart

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-11 17:56:54.296616
"""
from alembic import op
import sqlalchemy as sa


revision = '0011'
down_revision = '0010'
branch_labels = None
depends_on = None


RULE = ("current_setting('app.bypass', true) = 'on' OR "
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int")
NEW_CLINIC_TABLES = ("tooth_findings",)


def policy_statements() -> list[str]:
    """Clinic isolation for this migration's new tables (same rule as 0010; rights come from 0010's defaults)."""
    out = []
    for table in NEW_CLINIC_TABLES:
        out += [f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY", f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY",
                f"CREATE POLICY clinic_isolation ON {table} USING ({RULE}) WITH CHECK ({RULE})"]
    return out


def upgrade() -> None:
    op.create_table('tooth_findings',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('patient_id', sa.Integer(), nullable=False),
    sa.Column('tooth', sa.Integer(), nullable=False),
    sa.Column('part', sa.String(length=10), nullable=False),
    sa.Column('surfaces', sa.String(length=5), nullable=False),
    sa.Column('code', sa.String(length=30), nullable=False),
    sa.Column('status', sa.String(length=12), nullable=False),
    sa.Column('note', sa.String(length=500), nullable=False),
    sa.Column('appointment_id', sa.Integer(), nullable=True),
    sa.Column('recorded_by', sa.Integer(), nullable=False),
    sa.Column('recorded_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('completed_by', sa.Integer(), nullable=True),
    sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('resolved_by_id', sa.Integer(), nullable=True),
    sa.Column('resolved_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('removed_by', sa.Integer(), nullable=True),
    sa.Column('removed_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('removed_reason', sa.String(length=300), nullable=False),
    sa.ForeignKeyConstraint(['appointment_id'], ['appointments.id'], ),
    sa.ForeignKeyConstraint(['completed_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['patient_id'], ['patients.id'], ),
    sa.ForeignKeyConstraint(['recorded_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['removed_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['resolved_by_id'], ['tooth_findings.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_tooth_findings_patient', 'tooth_findings', ['tenant_id', 'patient_id'], unique=False)
    op.create_index(op.f('ix_tooth_findings_tenant_id'), 'tooth_findings', ['tenant_id'], unique=False)
    op.add_column('attachments', sa.Column('teeth', sa.String(length=200), nullable=False, server_default=sa.text("''")))
    if op.get_bind().dialect.name == "postgresql":
        for statement in policy_statements():
            op.execute(statement)
    op.add_column('patients', sa.Column('dentition', sa.String(length=10), nullable=False, server_default=sa.text("'permanent'")))


def downgrade() -> None:
    op.drop_column('patients', 'dentition')
    op.drop_column('attachments', 'teeth')
    op.drop_index(op.f('ix_tooth_findings_tenant_id'), table_name='tooth_findings')
    op.drop_index('ix_tooth_findings_patient', table_name='tooth_findings')
    op.drop_table('tooth_findings')

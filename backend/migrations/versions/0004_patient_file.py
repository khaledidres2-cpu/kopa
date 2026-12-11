"""patient file

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-11 14:18:18.477259
"""
from alembic import op
import sqlalchemy as sa


revision = '0004'
down_revision = '0003'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('allergies',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('patient_id', sa.Integer(), nullable=False),
    sa.Column('allergen', sa.String(length=120), nullable=False),
    sa.Column('reaction', sa.String(length=200), nullable=False),
    sa.Column('severity', sa.String(length=10), nullable=False),
    sa.Column('removed', sa.Boolean(), nullable=False),
    sa.Column('created_by', sa.Integer(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['created_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['patient_id'], ['patients.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_allergies_patient_id'), 'allergies', ['patient_id'], unique=False)
    op.create_index(op.f('ix_allergies_tenant_id'), 'allergies', ['tenant_id'], unique=False)
    op.create_table('attachments',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('tenant_id', sa.Integer(), nullable=False),
    sa.Column('patient_id', sa.Integer(), nullable=False),
    sa.Column('filename', sa.String(length=200), nullable=False),
    sa.Column('content_type', sa.String(length=60), nullable=False),
    sa.Column('size', sa.Integer(), nullable=False),
    sa.Column('category', sa.String(length=20), nullable=False),
    sa.Column('note', sa.String(length=300), nullable=False),
    sa.Column('uploaded_by', sa.Integer(), nullable=False),
    sa.Column('uploaded_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('deleted', sa.Boolean(), nullable=False),
    sa.Column('deleted_by', sa.Integer(), nullable=True),
    sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(['deleted_by'], ['users.id'], ),
    sa.ForeignKeyConstraint(['patient_id'], ['patients.id'], ),
    sa.ForeignKeyConstraint(['tenant_id'], ['tenants.id'], ),
    sa.ForeignKeyConstraint(['uploaded_by'], ['users.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_attachments_patient_id'), 'attachments', ['patient_id'], unique=False)
    op.create_index(op.f('ix_attachments_tenant_id'), 'attachments', ['tenant_id'], unique=False)
    op.create_table('attachment_blobs',
    sa.Column('attachment_id', sa.Integer(), nullable=False),
    sa.Column('data', sa.LargeBinary(), nullable=False),
    sa.ForeignKeyConstraint(['attachment_id'], ['attachments.id'], ),
    sa.PrimaryKeyConstraint('attachment_id')
    )
    op.add_column('patients', sa.Column('gender', sa.String(length=10), nullable=False, server_default=sa.text("''")))
    op.add_column('patients', sa.Column('birth_date', sa.Date(), nullable=True))
    op.add_column('patients', sa.Column('address', sa.String(length=300), nullable=False, server_default=sa.text("''")))
    op.add_column('patients', sa.Column('email', sa.String(length=254), nullable=False, server_default=sa.text("''")))
    op.add_column('patients', sa.Column('emergency_name', sa.String(length=150), nullable=False, server_default=sa.text("''")))
    op.add_column('patients', sa.Column('emergency_phone', sa.String(length=40), nullable=False, server_default=sa.text("''")))
    op.add_column('patients', sa.Column('referral_source', sa.String(length=80), nullable=False, server_default=sa.text("''")))
    op.add_column('patients', sa.Column('notes', sa.Text(), nullable=False, server_default=sa.text("''")))
    op.add_column('patients', sa.Column('medical_history', sa.Text(), nullable=False, server_default=sa.text("''")))
    op.add_column('patients', sa.Column('medical_updated_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('patients', sa.Column('medical_updated_by', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_patients_medical_updated_by_users', 'patients', 'users', ['medical_updated_by'], ['id'])


def downgrade() -> None:
    op.drop_constraint('fk_patients_medical_updated_by_users', 'patients', type_='foreignkey')
    op.drop_column('patients', 'medical_updated_by')
    op.drop_column('patients', 'medical_updated_at')
    op.drop_column('patients', 'medical_history')
    op.drop_column('patients', 'notes')
    op.drop_column('patients', 'referral_source')
    op.drop_column('patients', 'emergency_phone')
    op.drop_column('patients', 'emergency_name')
    op.drop_column('patients', 'email')
    op.drop_column('patients', 'address')
    op.drop_column('patients', 'birth_date')
    op.drop_column('patients', 'gender')
    op.drop_table('attachment_blobs')
    op.drop_index(op.f('ix_attachments_tenant_id'), table_name='attachments')
    op.drop_index(op.f('ix_attachments_patient_id'), table_name='attachments')
    op.drop_table('attachments')
    op.drop_index(op.f('ix_allergies_tenant_id'), table_name='allergies')
    op.drop_index(op.f('ix_allergies_patient_id'), table_name='allergies')
    op.drop_table('allergies')

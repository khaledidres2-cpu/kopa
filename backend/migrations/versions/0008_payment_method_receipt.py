"""payment method receipt

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-11 15:36:06.585007
"""
from alembic import op
import sqlalchemy as sa


revision = '0008'
down_revision = '0007'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('payment_methods', sa.Column('requires_receipt', sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column('payment_methods', sa.Column('requires_reference', sa.Boolean(), nullable=False, server_default=sa.false()))

    # Transfers already set up (Bankak, bank transfer) start with both requirements on.
    op.execute("UPDATE payment_methods SET requires_receipt = true, requires_reference = true "
               "WHERE name IN ('بنكك', 'تحويل بنكي')")


def downgrade() -> None:
    op.drop_column('payment_methods', 'requires_reference')
    op.drop_column('payment_methods', 'requires_receipt')

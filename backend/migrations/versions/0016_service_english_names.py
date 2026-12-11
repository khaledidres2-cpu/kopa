"""service english names

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-11 20:45:00
"""
from alembic import op
import sqlalchemy as sa


revision = '0016'
down_revision = '0015'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('services', sa.Column('name_en', sa.String(length=150), nullable=False, server_default=''))
    op.add_column('services', sa.Column('category_en', sa.String(length=80), nullable=False, server_default=''))
    # services already saved as 'عربي | English' are split into their two languages
    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id, name, category FROM services WHERE name LIKE '%|%' OR category LIKE '%|%'")).all()
    taken = {n for (n,) in bind.execute(sa.text("SELECT lower(name) FROM services"))}
    for sid, name, category in rows:
        new = {}
        if "|" in name:
            ar, _, en = name.partition("|")
            ar, en = " ".join(ar.split()), " ".join(en.split())
            if ar and ar.lower() not in taken:
                new.update(name=ar, name_en=en)
        if "|" in (category or ""):
            ar, _, en = category.partition("|")
            new.update(category=" ".join(ar.split()), category_en=" ".join(en.split()))
        if new:
            sets = ", ".join(f"{k} = :{k}" for k in new)
            bind.execute(sa.text(f"UPDATE services SET {sets} WHERE id = :id"), {**new, "id": sid})


def downgrade() -> None:
    op.drop_column('services', 'category_en')
    op.drop_column('services', 'name_en')

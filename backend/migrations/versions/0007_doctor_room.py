"""doctor room

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-11 15:16:16.805960
"""
from alembic import op
import sqlalchemy as sa


revision = '0007'
down_revision = '0006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('users', sa.Column('room_id', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_users_room_id_rooms', 'users', 'rooms', ['room_id'], ['id'])

    # Each room has its doctor: pair existing doctors with rooms in order (1st doctor -> 1st room ...).
    conn = op.get_bind()
    for (tenant_id,) in conn.execute(sa.text("SELECT id FROM tenants")).fetchall():
        doctors = [r[0] for r in conn.execute(sa.text(
            "SELECT id FROM users WHERE tenant_id = :t AND role = 'doctor' AND active ORDER BY id"), {"t": tenant_id})]
        rooms = [r[0] for r in conn.execute(sa.text("SELECT id FROM rooms WHERE tenant_id = :t ORDER BY id"), {"t": tenant_id})]
        for doctor_id, room_id in zip(doctors, rooms):
            conn.execute(sa.text("UPDATE users SET room_id = :r WHERE id = :d"), {"r": room_id, "d": doctor_id})


def downgrade() -> None:
    op.drop_constraint('fk_users_room_id_rooms', 'users', type_='foreignkey')
    op.drop_column('users', 'room_id')

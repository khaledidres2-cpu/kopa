"""Database tables. Every clinic-owned table carries tenant_id (multi-tenant isolation)."""
from datetime import datetime, timezone

from sqlalchemy import (Boolean, DateTime, ForeignKey, Index, Integer, String, Text,
                        UniqueConstraint)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


# --- Roles -----------------------------------------------------------------
OWNER, DOCTOR, RECEPTION, ASSISTANT, ACCOUNTANT = "owner", "doctor", "reception", "assistant", "accountant"
ALL_ROLES = (OWNER, DOCTOR, RECEPTION, ASSISTANT, ACCOUNTANT)


class Tenant(Base):
    """One clinic. Kopa is the first tenant."""
    __tablename__ = "tenants"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(150))
    timezone: Mapped[str] = mapped_column(String(64), default="Africa/Khartoum")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    # JSON {role: [permission, ...]} chosen by the owner; empty means defaults (see permissions.py).
    role_permissions: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    full_name: Mapped[str] = mapped_column(String(150), default="")
    password_hash: Mapped[str] = mapped_column(String(512))
    role: Mapped[str] = mapped_column(String(32))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    # For doctors: the assistant added automatically to their new appointments.
    default_assistant_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class LoginSession(Base):
    """Only a SHA-256 of the session token is stored, never the token itself."""
    __tablename__ = "sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LoginAttempt(Base):
    """Used to block password guessing. Kept in the database so it survives restarts."""
    __tablename__ = "login_attempts"
    __table_args__ = (Index("ix_login_attempts_email_at", "email", "at"),
                      Index("ix_login_attempts_ip_at", "ip", "at"))
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(254))
    ip: Mapped[str] = mapped_column(String(64))
    success: Mapped[bool] = mapped_column(Boolean)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Room(Base):
    __tablename__ = "rooms"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))


class Patient(Base):
    __tablename__ = "patients"
    __table_args__ = (Index("ix_patients_tenant_name_key", "tenant_id", "name_key"),
                      Index("ix_patients_tenant_phone_digits", "tenant_id", "phone_digits"))
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(180))
    phone: Mapped[str] = mapped_column(String(40), default="")
    # Normalised copies used for search and duplicate warnings.
    name_key: Mapped[str] = mapped_column(String(180), default="")
    phone_digits: Mapped[str] = mapped_column(String(40), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# Visit journey states (see CLAUDE.md for who may move between them).
BOOKED, WAITING, CALLED, WITH_DOCTOR, AT_RECEPTION, COMPLETED, CANCELLED, NO_SHOW = (
    "booked", "waiting", "called", "with_doctor", "reception", "completed", "cancelled", "no_show")
INACTIVE_STATUSES = (CANCELLED, NO_SHOW)
IN_ROOM_STATUSES = (CALLED, WITH_DOCTOR)


class Appointment(Base):
    __tablename__ = "appointments"
    __table_args__ = (Index("ix_appointments_tenant_start", "tenant_id", "start"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    room_id: Mapped[int] = mapped_column(ForeignKey("rooms.id"))
    doctor_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    assistant_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    start: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    end: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(30), default=BOOKED)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(60))
    record_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    details: Mapped[str] = mapped_column(Text, default="")  # JSON text, e.g. {"from": "waiting", "to": "called"}
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

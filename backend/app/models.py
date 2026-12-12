"""Database tables. Every clinic-owned table carries tenant_id (multi-tenant isolation)."""
from datetime import date, datetime, timezone

from decimal import Decimal

from sqlalchemy import (Boolean, Date, DateTime, ForeignKey, Index, Integer, LargeBinary, Numeric, String, Text,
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
    # --- Clinic profile (setup wizard step 1; editable later in Settings)
    address: Mapped[str] = mapped_column(String(300), default="")
    phone: Mapped[str] = mapped_column(String(60), default="")
    # JSON {"sat": ["09:00", "17:00"] or null (closed), ...}
    working_hours: Mapped[str] = mapped_column(Text, default="")
    base_currency: Mapped[str] = mapped_column(String(3), default="SDG")
    usd_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    # SDG per 1 USD. Each invoice will store the rate it used, so old invoices never change.
    usd_rate: Mapped[Decimal | None] = mapped_column(Numeric(14, 4), nullable=True)
    logo: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    logo_type: Mapped[str] = mapped_column(String(30), default="")
    # Doctor share options (calculated in Phase 3)
    commission_basis: Mapped[str] = mapped_column(String(20), default="collected")  # collected | invoiced
    commission_deduct_costs: Mapped[bool] = mapped_column(Boolean, default=False)
    # Tax on invoices and quotes (off by default; the clinic sets its own rate). Each invoice keeps the rate it used.
    tax_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    tax_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("0"), server_default="0")
    tax_name: Mapped[str] = mapped_column(String(40), default="", server_default="")
    tax_number: Mapped[str] = mapped_column(String(60), default="", server_default="")
    # --- Phase 4: growth. Country code used to turn local numbers into WhatsApp links (Sudan 249).
    phone_country_code: Mapped[str] = mapped_column(String(4), default="249", server_default="249")
    message_templates: Mapped[str] = mapped_column(Text, default="", server_default="")    # JSON {kind: text}
    recall_months: Mapped[int] = mapped_column(Integer, default=6, server_default="6")
    booking_enabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    booking_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True)
    booking_days: Mapped[int] = mapped_column(Integer, default=14, server_default="14")
    booking_note: Mapped[str] = mapped_column(String(300), default="", server_default="")
    setup_completed: Mapped[bool] = mapped_column(Boolean, default=False)
    # --- Waiting-room display: the link token is stored only as a hash; owner can revoke.
    display_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True)
    display_show_first_name: Mapped[bool] = mapped_column(Boolean, default=False)
    # Daily queue-number counter (numbers are never reused within a day).
    queue_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    queue_last: Mapped[int] = mapped_column(Integer, default=0)
    # Estimated visit length, only to draw bookings on the calendar. The real visit ends
    # when the doctor presses "End session", whatever the time.
    default_visit_minutes: Mapped[int] = mapped_column(Integer, default=30)
    # --- Subscription (managed only by the platform admin). `active` above is the on/off switch:
    # a suspended clinic cannot sign in. Dates never lock a clinic by themselves; they only warn.
    plan_name: Mapped[str] = mapped_column(String(80), default="")
    trial_ends_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    paid_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    monthly_price: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    price_currency: Mapped[str] = mapped_column(String(3), default="USD")
    admin_notes: Mapped[str] = mapped_column(Text, default="")
    suspended_reason: Mapped[str] = mapped_column(String(300), default="")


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
    # For doctors: their own room (each room has its doctor). Bookings use it by default.
    room_id: Mapped[int | None] = mapped_column(ForeignKey("rooms.id"), nullable=True)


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
    # --- Personal details
    gender: Mapped[str] = mapped_column(String(10), default="")  # "" | male | female
    birth_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    address: Mapped[str] = mapped_column(String(300), default="")
    email: Mapped[str] = mapped_column(String(254), default="")
    emergency_name: Mapped[str] = mapped_column(String(150), default="")
    emergency_phone: Mapped[str] = mapped_column(String(40), default="")
    referral_source: Mapped[str] = mapped_column(String(80), default="")  # how they heard of the clinic
    notes: Mapped[str] = mapped_column(Text, default="")
    # --- Medical history: JSON {"conditions": [...], "medications": "", "notes": ""}
    medical_history: Mapped[str] = mapped_column(Text, default="")
    medical_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    medical_updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    dentition: Mapped[str] = mapped_column(String(10), default="permanent")  # permanent | primary | mixed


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
    status_changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Queue (set when the patient arrives): number shown on the TV, and order within the room's line.
    queue_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    queue_order: Mapped[int | None] = mapped_column(Integer, nullable=True)
    called_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Actual session, recorded from the doctor's clicks (for history and later reports).
    session_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    session_ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(60))
    record_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    details: Mapped[str] = mapped_column(Text, default="")  # JSON text, e.g. {"from": "waiting", "to": "called"}
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Service(Base):
    """A treatment/service on the clinic price list."""
    __tablename__ = "services"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    name_en: Mapped[str] = mapped_column(String(150), default="")      # shown when the interface is in English
    category: Mapped[str] = mapped_column(String(80), default="")
    category_en: Mapped[str] = mapped_column(String(80), default="")
    price: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    currency: Mapped[str] = mapped_column(String(3), default="SDG")  # SDG | USD
    # Estimated lab + materials cost, optionally deducted before the doctor's share.
    cost: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class CommissionRule(Base):
    """Doctor share. Append-only: a change adds a new row, so past work keeps the rule
    that was valid at the time (the newest row per doctor/service applies from its date)."""
    __tablename__ = "commission_rules"
    __table_args__ = (Index("ix_commission_rules_lookup", "tenant_id", "doctor_id", "service_id", "effective_from"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    doctor_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    service_id: Mapped[int | None] = mapped_column(ForeignKey("services.id"), nullable=True)  # None = general rule
    kind: Mapped[str] = mapped_column(String(10))  # percent | fixed
    value: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    currency: Mapped[str] = mapped_column(String(3), default="SDG")  # for fixed amounts
    removed: Mapped[bool] = mapped_column(Boolean, default=False)  # a service override was removed
    effective_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))


class PaymentMethod(Base):
    __tablename__ = "payment_methods"
    __table_args__ = (UniqueConstraint("tenant_id", "name"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    # Transfers (e.g. Bankak): the payment screen (Phase 3) will require a screenshot of the
    # transfer notice and/or the transaction number, and flag a number or image used before.
    requires_receipt: Mapped[bool] = mapped_column(Boolean, default=False)
    requires_reference: Mapped[bool] = mapped_column(Boolean, default=False)


class Allergy(Base):
    """Shown as a red warning wherever the patient appears. Never hard-deleted."""
    __tablename__ = "allergies"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    allergen: Mapped[str] = mapped_column(String(120))
    reaction: Mapped[str] = mapped_column(String(200), default="")
    severity: Mapped[str] = mapped_column(String(10), default="moderate")  # mild | moderate | severe
    removed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Attachment(Base):
    """X-rays, photos, reports. File bytes live in AttachmentBlob so lists stay light.
    Never served by a public link: every download goes through a signed-in, permission-checked request."""
    __tablename__ = "attachments"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    filename: Mapped[str] = mapped_column(String(200))
    content_type: Mapped[str] = mapped_column(String(60))
    size: Mapped[int] = mapped_column(Integer)
    category: Mapped[str] = mapped_column(String(20), default="other")  # xray | photo | report | other
    note: Mapped[str] = mapped_column(String(300), default="")
    uploaded_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    deleted_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    teeth: Mapped[str] = mapped_column(String(200), default="")  # FDI numbers, "11,21" — links images to teeth
    lab_order_id: Mapped[int | None] = mapped_column(ForeignKey("lab_orders.id"), nullable=True, index=True)


class AttachmentBlob(Base):
    __tablename__ = "attachment_blobs"
    attachment_id: Mapped[int] = mapped_column(ForeignKey("attachments.id"), primary_key=True)
    data: Mapped[bytes] = mapped_column(LargeBinary)


# --- Platform administration (Kopa's own team, above all clinics) -------------
# Kept apart from clinic users: own table, own sign-in, own cookie. Admins see clinics, counts and
# subscriptions only — there is no admin route to any patient data.

class PlatformAdmin(Base):
    __tablename__ = "platform_admins"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    full_name: Mapped[str] = mapped_column(String(150), default="")
    password_hash: Mapped[str] = mapped_column(String(512))
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AdminSession(Base):
    __tablename__ = "admin_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    admin_id: Mapped[int] = mapped_column(ForeignKey("platform_admins.id"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AdminAudit(Base):
    __tablename__ = "admin_audit"
    id: Mapped[int] = mapped_column(primary_key=True)
    admin_id: Mapped[int | None] = mapped_column(ForeignKey("platform_admins.id"), nullable=True)
    tenant_id: Mapped[int | None] = mapped_column(ForeignKey("tenants.id"), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(80))
    details: Mapped[str] = mapped_column(Text, default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class SubscriptionPayment(Base):
    """A clinic's payment to Kopa, recorded by hand (no online billing during the trial)."""
    __tablename__ = "subscription_payments"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    currency: Mapped[str] = mapped_column(String(3))
    paid_on: Mapped[date] = mapped_column(Date)
    covers_until: Mapped[date] = mapped_column(Date)
    method: Mapped[str] = mapped_column(String(80), default="")
    reference: Mapped[str] = mapped_column(String(120), default="")
    note: Mapped[str] = mapped_column(String(500), default="")
    recorded_by: Mapped[int | None] = mapped_column(ForeignKey("platform_admins.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# --- Clinical record (Phase 2) -------------------------------------------------

class ToothFinding(Base):
    """One mark on the dental chart: a problem, earlier work, or a planned/completed treatment.

    Medical-record rule: a saved finding is never edited or deleted silently. It can be completed
    (planned -> completed), resolved by a completed treatment, or removed WITH a reason; all three
    keep who and when, so the chart can be shown as it was on any date."""
    __tablename__ = "tooth_findings"
    __table_args__ = (Index("ix_tooth_findings_patient", "tenant_id", "patient_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    tooth: Mapped[int] = mapped_column(Integer)                 # FDI
    part: Mapped[str] = mapped_column(String(10), default="whole")  # crown | root | whole
    surfaces: Mapped[str] = mapped_column(String(5), default="")    # subset of MDBLO
    code: Mapped[str] = mapped_column(String(30))
    status: Mapped[str] = mapped_column(String(12))            # existing | diagnosed | planned | completed
    note: Mapped[str] = mapped_column(String(500), default="")
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True)
    recorded_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    completed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by_id: Mapped[int | None] = mapped_column(ForeignKey("tooth_findings.id"), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    removed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    removed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    removed_reason: Mapped[str] = mapped_column(String(300), default="")


class LibraryItem(Base):
    """One entry of the clinic's central libraries. `kind` says which library; `data` holds that kind's
    fields as JSON (validated per kind in routers/library.py). Never deleted: archived (active=False),
    because records keep pointing at it."""
    __tablename__ = "library_items"
    __table_args__ = (Index("ix_library_items_kind", "tenant_id", "kind", "active"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20))   # diagnosis | procedure | medication | lab | note | template | instruction | consent
    name: Mapped[str] = mapped_column(String(200))
    search_key: Mapped[str] = mapped_column(String(400), default="")
    data: Mapped[str] = mapped_column(Text, default="{}")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    needs_review: Mapped[bool] = mapped_column(Boolean, default=False)  # suggested starter content not yet reviewed
    usage_count: Mapped[int] = mapped_column(Integer, default=0)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LibraryFavorite(Base):
    __tablename__ = "library_favorites"
    __table_args__ = (UniqueConstraint("user_id", "item_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("library_items.id"))


class TreatmentPlan(Base):
    """A proposed course of treatment. Plans with the same alt_group are alternatives for the same case:
    accepting one declines the others. A plan touches the dental chart only once it is accepted."""
    __tablename__ = "treatment_plans"
    __table_args__ = (Index("ix_treatment_plans_patient", "tenant_id", "patient_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    title: Mapped[str] = mapped_column(String(200))
    alt_group: Mapped[int | None] = mapped_column(Integer, nullable=True)   # id of the first plan of the case
    status: Mapped[str] = mapped_column(String(12), default="proposed")      # proposed | accepted | declined | completed | cancelled
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    accepted_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)  # staff who recorded it
    acceptance_note: Mapped[str] = mapped_column(String(300), default="")
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class TreatmentItem(Base):
    """One procedure (on one tooth, or none) inside a plan. Price is a snapshot taken from the price list
    when planned, so later price changes do not alter a plan the patient already saw."""
    __tablename__ = "treatment_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("treatment_plans.id"), index=True)
    procedure_id: Mapped[int | None] = mapped_column(ForeignKey("library_items.id"), nullable=True)
    name: Mapped[str] = mapped_column(String(200))
    chart_code: Mapped[str] = mapped_column(String(30), default="")
    tooth: Mapped[int | None] = mapped_column(Integer, nullable=True)
    surfaces: Mapped[str] = mapped_column(String(5), default="")
    phase: Mapped[int] = mapped_column(Integer, default=1)
    priority: Mapped[str] = mapped_column(String(10), default="normal")    # urgent | high | normal | low
    est_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    price: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    currency: Mapped[str] = mapped_column(String(3), default="SDG")
    note: Mapped[str] = mapped_column(String(500), default="")
    status: Mapped[str] = mapped_column(String(12), default="planned")     # planned | completed | cancelled
    finding_id: Mapped[int | None] = mapped_column(ForeignKey("tooth_findings.id"), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True)
    cancel_reason: Mapped[str] = mapped_column(String(300), default="")
    billed: Mapped[bool] = mapped_column(Boolean, default=False)            # for the finance phase
    lab_order_id: Mapped[int | None] = mapped_column(ForeignKey("lab_orders.id"), nullable=True)  # one order per item


class CareTask(Base):
    """Follow-up work prepared automatically from approved clinical actions (follow-up visit, aftercare
    instructions, consent to sign, lab order to send). Drafts only: a person always confirms."""
    __tablename__ = "care_tasks"
    __table_args__ = (Index("ix_care_tasks_open", "tenant_id", "status"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    item_id: Mapped[int | None] = mapped_column(ForeignKey("treatment_items.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(20))      # follow_up | instruction | consent | lab_order
    ref_id: Mapped[int | None] = mapped_column(Integer, nullable=True)  # library item (instruction/consent) when relevant
    title: Mapped[str] = mapped_column(String(250))
    due_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="open")    # open | done | dismissed
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    done_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)


class Prescription(Base):
    """Written entirely by the doctor (the system never suggests a medicine). Never edited or deleted:
    a mistake is voided with a reason and a new prescription is written."""
    __tablename__ = "prescriptions"
    __table_args__ = (Index("ix_prescriptions_patient", "tenant_id", "patient_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    doctor_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    items: Mapped[str] = mapped_column(Text, default="[]")   # JSON [{drug, dose}]
    notes: Mapped[str] = mapped_column(Text, default="")
    allergy_override: Mapped[str] = mapped_column(Text, default="")  # warnings the doctor saw and accepted
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")


class LabOrder(Base):
    """Work sent to an external dental laboratory, from the impression to the fitting. Never deleted: cancelled.
    Costs are snapshots (agreed when ordered, actual when known); they are not debts or expenses by themselves."""
    __tablename__ = "lab_orders"
    __table_args__ = (UniqueConstraint("tenant_id", "number"), UniqueConstraint("tenant_id", "client_key"),
                      Index("ix_lab_orders_status", "tenant_id", "status"))
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    number: Mapped[int] = mapped_column(Integer)                          # shown as LAB-000123, per clinic
    client_key: Mapped[str | None] = mapped_column(String(64), nullable=True)  # sent by the device: a resend is not a new order
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"), index=True)
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    lab_id: Mapped[int | None] = mapped_column(ForeignKey("library_items.id"), nullable=True)     # library kind 'lab'
    procedure_id: Mapped[int | None] = mapped_column(ForeignKey("library_items.id"), nullable=True)
    plan_id: Mapped[int | None] = mapped_column(ForeignKey("treatment_plans.id"), nullable=True)
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True)      # impression visit
    fit_appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True)  # try-in/fitting
    title: Mapped[str] = mapped_column(String(200))
    work_type: Mapped[str] = mapped_column(String(20), default="other")
    teeth: Mapped[str] = mapped_column(String(200), default="")          # "11,21" or empty when a whole arch
    arch: Mapped[str] = mapped_column(String(10), default="")             # "" | upper | lower | both
    material: Mapped[str] = mapped_column(String(120), default="")
    specs: Mapped[str] = mapped_column(Text, default="")
    shade_system: Mapped[str] = mapped_column(String(20), default="vita_classic")
    shades: Mapped[str] = mapped_column(String(120), default="")          # "A2,A3" (more than one when needed)
    stages: Mapped[str] = mapped_column(Text, default="[]")               # JSON [{name, done_at, done_by}]
    status: Mapped[str] = mapped_column(String(20), default="draft")
    priority: Mapped[str] = mapped_column(String(10), default="normal")  # normal | urgent
    attempt: Mapped[int] = mapped_column(Integer, default=1)              # 2+ after a remake
    sent_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    received_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    fitted_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="SDG")
    cost_agreed: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    cost_actual: Mapped[Decimal | None] = mapped_column(Numeric(14, 2), nullable=True)
    cost_extra: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    notes: Mapped[str] = mapped_column(Text, default="")
    approved_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)  # None = prepared by the system
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LabEvent(Base):
    """Every step of a lab order: status moves, quality checks, remakes (with who pays), cost changes, notes."""
    __tablename__ = "lab_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("lab_orders.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))        # created | status | qc | cost | stage | note | edit
    from_status: Mapped[str] = mapped_column(String(20), default="")
    to_status: Mapped[str] = mapped_column(String(20), default="")
    attempt: Mapped[int] = mapped_column(Integer, default=1)
    note: Mapped[str] = mapped_column(String(1000), default="")
    data: Mapped[str] = mapped_column(Text, default="{}")
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PerioExam(Base):
    """One periodontal charting: six sites per tooth (depth, gingival margin, bleeding, pus, plaque), mobility,
    furcation. A draft can be edited; once the doctor finalizes it, it is never changed (voided with a reason)."""
    __tablename__ = "perio_exams"
    __table_args__ = (Index("ix_perio_exams_patient", "tenant_id", "patient_id"), UniqueConstraint("tenant_id", "client_key"))
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    client_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    exam_date: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(10), default="draft")   # draft | final | voided
    data: Mapped[str] = mapped_column(Text, default="{}")
    notes: Mapped[str] = mapped_column(Text, default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    finalized_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    finalized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")


class EndoRecord(Base):
    """Root canal record for one tooth: diagnostic tests, pulpal/periapical diagnosis, canals with working
    lengths, and the visits. Open while treatment goes on; closed by the doctor; never deleted (voided)."""
    __tablename__ = "endo_records"
    __table_args__ = (Index("ix_endo_records_patient", "tenant_id", "patient_id"), UniqueConstraint("tenant_id", "client_key"))
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    tooth: Mapped[int] = mapped_column(Integer)
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    plan_item_id: Mapped[int | None] = mapped_column(ForeignKey("treatment_items.id"), nullable=True)
    client_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="open")    # open | closed | voided
    data: Mapped[str] = mapped_column(Text, default="{}")
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    closed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")


class ClinicalNote(Base):
    """A free clinical note in the record. Never edited in place: a correction is a new note pointing to the one it
    corrects (with the reason); the corrected one stays readable, marked as corrected."""
    __tablename__ = "clinical_notes"
    __table_args__ = (Index("ix_clinical_notes_patient", "tenant_id", "patient_id"), UniqueConstraint("tenant_id", "client_key"))
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True)
    tooth: Mapped[int | None] = mapped_column(Integer, nullable=True)
    body: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(10), default="current")   # current | corrected | voided
    corrects_id: Mapped[int | None] = mapped_column(ForeignKey("clinical_notes.id"), nullable=True)
    correction_reason: Mapped[str] = mapped_column(String(300), default="")
    client_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")


class ConsentForm(Base):
    """A consent prepared from the clinic's consent library (text frozen when prepared, with its fingerprint) and
    signed on screen. A drawn signature is a record of agreement; whether it is legally binding depends on local law."""
    __tablename__ = "consent_forms"
    __table_args__ = (Index("ix_consent_forms_patient", "tenant_id", "patient_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    template_id: Mapped[int | None] = mapped_column(ForeignKey("library_items.id"), nullable=True)
    care_task_id: Mapped[int | None] = mapped_column(ForeignKey("care_tasks.id"), nullable=True)
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    body_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(10), default="pending")   # pending | signed | refused | voided
    signer_name: Mapped[str] = mapped_column(String(150), default="")
    signer_role: Mapped[str] = mapped_column(String(10), default="")     # patient | guardian
    guardian_relation: Mapped[str] = mapped_column(String(60), default="")
    signature: Mapped[str] = mapped_column(Text, default="")             # PNG drawn on screen (data URL)
    signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    witness_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    refusal_reason: Mapped[str] = mapped_column(String(300), default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")


# --- Phase 3: finance --------------------------------------------------------------------------------
# All amounts are kept in the clinic's base currency (SDG). A price or payment in USD is converted with the rate
# saved on that invoice/payment, so a later rate change never alters old records. Issued documents are never
# edited: they are voided with a reason (and a new one is made).

class Invoice(Base):
    __tablename__ = "invoices"
    __table_args__ = (UniqueConstraint("tenant_id", "number"), Index("ix_invoices_patient", "tenant_id", "patient_id"))
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    number: Mapped[int | None] = mapped_column(Integer, nullable=True)        # given when issued; drafts have none
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    quote_id: Mapped[int | None] = mapped_column(ForeignKey("quotes.id"), nullable=True)
    status: Mapped[str] = mapped_column(String(8), default="draft")          # draft | issued | void
    usd_rate: Mapped[Decimal | None] = mapped_column(Numeric(14, 4), nullable=True)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    discount: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    discount_reason: Mapped[str] = mapped_column(String(200), default="")
    tax_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("0"), server_default="0")
    tax_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"), server_default="0")
    total: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    note: Mapped[str] = mapped_column(String(500), default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    issued_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")


class InvoiceLine(Base):
    __tablename__ = "invoice_lines"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    invoice_id: Mapped[int] = mapped_column(ForeignKey("invoices.id"), index=True)
    service_id: Mapped[int | None] = mapped_column(ForeignKey("services.id"), nullable=True)
    treatment_item_id: Mapped[int | None] = mapped_column(ForeignKey("treatment_items.id"), nullable=True, index=True)
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    description: Mapped[str] = mapped_column(String(250))
    tooth: Mapped[int | None] = mapped_column(Integer, nullable=True)
    qty: Mapped[int] = mapped_column(Integer, default=1)
    orig_currency: Mapped[str] = mapped_column(String(3), default="SDG")
    orig_price: Mapped[Decimal] = mapped_column(Numeric(14, 2))              # price as listed (SDG or USD)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(14, 2))              # in SDG
    cost: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))  # lab/materials estimate, SDG, whole line
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))                  # qty × unit_price


class Payment(Base):
    """Money received (kind=payment) or returned (kind=refund). Transfers whose method asks for a receipt or a
    transaction number wait as 'pending' until the accountant/owner confirms them against the bank statement;
    only confirmed money counts in balances and reports."""
    __tablename__ = "payments"
    __table_args__ = (UniqueConstraint("tenant_id", "number"), Index("ix_payments_patient", "tenant_id", "patient_id"),
                      Index("ix_payments_reference", "tenant_id", "reference"))
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    number: Mapped[int] = mapped_column(Integer)
    kind: Mapped[str] = mapped_column(String(7), default="payment")          # payment | refund
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    invoice_id: Mapped[int | None] = mapped_column(ForeignKey("invoices.id"), nullable=True, index=True)
    installment_id: Mapped[int | None] = mapped_column(ForeignKey("installments.id"), nullable=True)
    method_id: Mapped[int] = mapped_column(ForeignKey("payment_methods.id"))
    currency: Mapped[str] = mapped_column(String(3), default="SDG")
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))                  # in `currency`
    usd_rate: Mapped[Decimal | None] = mapped_column(Numeric(14, 4), nullable=True)
    amount_sdg: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    reference: Mapped[str] = mapped_column(String(80), default="")           # transaction number (normalised)
    receipt_hash: Mapped[str] = mapped_column(String(64), default="")        # SHA-256 of the transfer screenshot
    status: Mapped[str] = mapped_column(String(9), default="confirmed")      # pending | confirmed | rejected | void
    note: Mapped[str] = mapped_column(String(300), default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    verified_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reject_reason: Mapped[str] = mapped_column(String(300), default="")
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")


class PaymentReceipt(Base):
    """Screenshot of a transfer notice. Never public; served only to signed-in staff with finance access."""
    __tablename__ = "payment_receipts"
    payment_id: Mapped[int] = mapped_column(ForeignKey("payments.id"), primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    content_type: Mapped[str] = mapped_column(String(30))
    data: Mapped[bytes] = mapped_column(LargeBinary)


class Quote(Base):
    """Cost estimate shown to the patient (from a treatment plan or a list of services). Its content is frozen
    when sent (fingerprint), and it can be signed on screen at the clinic or through a private link that the
    clinic sends and can cancel. An instalment schedule may be attached."""
    __tablename__ = "quotes"
    __table_args__ = (UniqueConstraint("tenant_id", "number"), Index("ix_quotes_patient", "tenant_id", "patient_id"))
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    number: Mapped[int] = mapped_column(Integer)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    plan_id: Mapped[int | None] = mapped_column(ForeignKey("treatment_plans.id"), nullable=True)
    title: Mapped[str] = mapped_column(String(200))
    lines: Mapped[str] = mapped_column(Text)                                  # JSON snapshot
    usd_rate: Mapped[Decimal | None] = mapped_column(Numeric(14, 4), nullable=True)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    discount: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    tax_rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), default=Decimal("0"), server_default="0")
    tax_amount: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"), server_default="0")
    total: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    valid_until: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Instalments: down payment now, the rest split into `installments` payments every `interval_days`.
    down_payment: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    installments: Mapped[int] = mapped_column(Integer, default=0)
    interval_days: Mapped[int] = mapped_column(Integer, default=30)
    first_due: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(8), default="draft")          # draft | sent | signed | declined | void
    body_hash: Mapped[str] = mapped_column(String(64), default="")
    link_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    signer_name: Mapped[str] = mapped_column(String(150), default="")
    signature: Mapped[str] = mapped_column(Text, default="")
    signed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    signed_via: Mapped[str] = mapped_column(String(6), default="")           # clinic | link
    decline_reason: Mapped[str] = mapped_column(String(300), default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")


class Installment(Base):
    """One due amount of a signed quote's schedule. What is paid is counted from confirmed payments linked to it."""
    __tablename__ = "installments"
    __table_args__ = (Index("ix_installments_patient", "tenant_id", "patient_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    quote_id: Mapped[int] = mapped_column(ForeignKey("quotes.id"), index=True)
    seq: Mapped[int] = mapped_column(Integer)                                # 0 = down payment
    due_date: Mapped[date] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    cancelled: Mapped[bool] = mapped_column(Boolean, default=False)


class Expense(Base):
    __tablename__ = "expenses"
    __table_args__ = (Index("ix_expenses_day", "tenant_id", "spent_on"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    spent_on: Mapped[date] = mapped_column(Date)
    category: Mapped[str] = mapped_column(String(40))     # rent | salaries | materials | lab | utilities | maintenance | other
    description: Mapped[str] = mapped_column(String(250), default="")
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))                   # SDG
    method_id: Mapped[int | None] = mapped_column(ForeignKey("payment_methods.id"), nullable=True)
    lab_order_id: Mapped[int | None] = mapped_column(ForeignKey("lab_orders.id"), nullable=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    voided_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    void_reason: Mapped[str] = mapped_column(String(300), default="")



# --- Phase 4: CRM and growth --------------------------------------------------------------------------

class Lead(Base):
    """A possible patient (enquiry) followed on the board until they book or are lost."""
    __tablename__ = "leads"
    __table_args__ = (Index("ix_leads_stage", "tenant_id", "stage"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    phone: Mapped[str] = mapped_column(String(40), default="")
    source: Mapped[str] = mapped_column(String(20), default="other")
    interest: Mapped[str] = mapped_column(String(200), default="")
    stage: Mapped[str] = mapped_column(String(12), default="new")      # new | contacted | interested | booked | won | lost
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    follow_up_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    lost_reason: Mapped[str] = mapped_column(String(300), default="")
    patient_id: Mapped[int | None] = mapped_column(ForeignKey("patients.id"), nullable=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class LeadActivity(Base):
    __tablename__ = "lead_activities"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    lead_id: Mapped[int] = mapped_column(ForeignKey("leads.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))                      # note | stage | call | whatsapp | created
    text: Mapped[str] = mapped_column(String(500), default="")
    by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ContactLog(Base):
    """A message or call to a patient (recall, reminder, balance, rating...). WhatsApp messages are sent by a person
    from their own phone (wa.me link); this only records that it was opened, so others see who was contacted."""
    __tablename__ = "contact_logs"
    __table_args__ = (Index("ix_contact_logs_patient", "tenant_id", "patient_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    patient_id: Mapped[int | None] = mapped_column(ForeignKey("patients.id"), nullable=True)
    purpose: Mapped[str] = mapped_column(String(12))                   # recall | reminder | balance | rating | general | booking
    channel: Mapped[str] = mapped_column(String(10), default="whatsapp")  # whatsapp | call
    note: Mapped[str] = mapped_column(String(300), default="")
    by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BookingRequest(Base):
    """A request from the clinic's online booking page. Reception confirms it into a real appointment."""
    __tablename__ = "booking_requests"
    __table_args__ = (Index("ix_booking_requests_status", "tenant_id", "status"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    phone: Mapped[str] = mapped_column(String(40))
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    start: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    note: Mapped[str] = mapped_column(String(300), default="")
    status: Mapped[str] = mapped_column(String(10), default="pending")  # pending | confirmed | declined
    decline_reason: Mapped[str] = mapped_column(String(300), default="")
    patient_id: Mapped[int | None] = mapped_column(ForeignKey("patients.id"), nullable=True)
    appointment_id: Mapped[int | None] = mapped_column(ForeignKey("appointments.id"), nullable=True)
    handled_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    handled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class VisitRating(Base):
    """Patient's rating after a visit, given through a private link / QR code. One per visit."""
    __tablename__ = "visit_ratings"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    appointment_id: Mapped[int] = mapped_column(ForeignKey("appointments.id"), unique=True)
    patient_id: Mapped[int] = mapped_column(ForeignKey("patients.id"))
    doctor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    stars: Mapped[int | None] = mapped_column(Integer, nullable=True)
    comment: Mapped[str] = mapped_column(String(1000), default="")
    rated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


# --- Phase 5: operations — inventory, staff tasks, attendance ------------------------------------------

class StockItem(Base):
    """A consumable or material the clinic keeps (gloves, anaesthetic cartridges, composite...)."""
    __tablename__ = "stock_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    name: Mapped[str] = mapped_column(String(150))
    category: Mapped[str] = mapped_column(String(60), default="")
    unit: Mapped[str] = mapped_column(String(30), default="")           # piece, box, cartridge, ml...
    code: Mapped[str] = mapped_column(String(60), default="")           # barcode / supplier code
    supplier: Mapped[str] = mapped_column(String(150), default="")
    location: Mapped[str] = mapped_column(String(100), default="")
    reorder_level: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0"))
    unit_cost: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))   # last purchase cost (SDG)
    tracks_expiry: Mapped[bool] = mapped_column(Boolean, default=False)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class StockBatch(Base):
    """One delivery (lot) with its own expiry date. Use takes from the batch that expires first."""
    __tablename__ = "stock_batches"
    __table_args__ = (Index("ix_stock_batches_item", "tenant_id", "item_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("stock_items.id"))
    lot: Mapped[str] = mapped_column(String(60), default="")
    expiry_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 2))            # what is left
    received_qty: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    unit_cost: Mapped[Decimal] = mapped_column(Numeric(14, 2), default=Decimal("0"))
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class StockMove(Base):
    """Every change of stock, never edited: receive (+), use (−), auto (− procedure done), adjust (±), waste (−),
    expired (−). `shortage` > 0 means the procedure needed more than was in stock."""
    __tablename__ = "stock_moves"
    __table_args__ = (Index("ix_stock_moves_item", "tenant_id", "item_id", "at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("stock_items.id"))
    batch_id: Mapped[int | None] = mapped_column(ForeignKey("stock_batches.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(10))
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 2))            # signed
    shortage: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0"))
    reason: Mapped[str] = mapped_column(String(300), default="")
    treatment_item_id: Mapped[int | None] = mapped_column(ForeignKey("treatment_items.id"), nullable=True)
    by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProcedureSupply(Base):
    """What a procedure uses from stock (e.g. root canal → 2 anaesthetic cartridges + 1 file set)."""
    __tablename__ = "procedure_supplies"
    __table_args__ = (UniqueConstraint("tenant_id", "procedure_id", "item_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    procedure_id: Mapped[int] = mapped_column(ForeignKey("library_items.id"))
    item_id: Mapped[int] = mapped_column(ForeignKey("stock_items.id"))
    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 2))


class StaffTask(Base):
    """Day-to-day work given to a staff member (not clinical care tasks)."""
    __tablename__ = "staff_tasks"
    __table_args__ = (Index("ix_staff_tasks_assignee", "tenant_id", "assignee_id", "status"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    details: Mapped[str] = mapped_column(String(1000), default="")
    assignee_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    priority: Mapped[str] = mapped_column(String(6), default="normal")   # normal | high
    status: Mapped[str] = mapped_column(String(9), default="open")       # open | done | cancelled
    note: Mapped[str] = mapped_column(String(500), default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    done_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Attendance(Base):
    """A staff member's working day: check-in / check-out (by themselves; corrections by the owner with a reason)."""
    __tablename__ = "attendance"
    __table_args__ = (UniqueConstraint("tenant_id", "user_id", "day"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    day: Mapped[date] = mapped_column(Date)
    check_in: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    check_out: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String(8), default="present")    # present | absent | leave
    note: Mapped[str] = mapped_column(String(300), default="")
    edited_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)

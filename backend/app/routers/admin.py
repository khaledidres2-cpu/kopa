"""Platform admin panel: clinics, owners and subscriptions. Never patient data.

Separate from clinic accounts: own table, own cookie (path /api/admin), own sign-in with the same
password-guessing protection. Every admin action is written to admin_audit.
"""
import json
import secrets
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.deps import as_utc, get_db, token_digest
from app.models import (OWNER, AdminAudit, AdminSession, Appointment, Attachment, AuditLog, LoginAttempt, LoginSession,
                        Patient, PlatformAdmin, SubscriptionPayment, Tenant, User)
from app.routers.auth import _DUMMY_HASH, client_ip, password_hasher, too_many_failures
from app.routers.clinic import create_default_payment_methods
from app.subscription import clinic_today, subscription_state

router = APIRouter(prefix="/api/admin")
ADMIN_COOKIE = "kopa_admin"
ADMIN_SESSION_HOURS = 8
MIN_PASSWORD = 12


def admin_db(request: Request, db: Session = Depends(get_db)) -> Session:
    # The admin works across clinics by design (lists, counts, subscriptions).
    db.info["bypass_tenant"] = True
    return db


def current_admin(request: Request, db: Session = Depends(admin_db)) -> PlatformAdmin:
    token = request.cookies.get(ADMIN_COOKIE)
    record = db.get(AdminSession, token_digest(token)) if token else None
    if not record or as_utc(record.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(401, "Authentication required")
    admin = db.get(PlatformAdmin, record.admin_id)
    if not admin or not admin.active:
        raise HTTPException(403, "Account unavailable")
    return admin


def log(db: Session, admin: PlatformAdmin | None, action: str, tenant_id: int | None = None, **details) -> None:
    db.add(AdminAudit(admin_id=admin.id if admin else None, tenant_id=tenant_id, action=action,
                      details=json.dumps(details, ensure_ascii=False, default=str) if details else ""))


def temporary_password() -> str:
    return secrets.token_urlsafe(9)  # 12 characters, shown once to the admin


# ---- sign in ---------------------------------------------------------------

class AdminCredentials(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=256)


@router.post("/login")
def admin_login(data: AdminCredentials, request: Request, response: Response, db: Session = Depends(admin_db)):
    settings = request.app.state.settings
    email, ip = data.email.strip().lower(), client_ip(request)
    key = "admin:" + email  # counted apart from clinic sign-ins
    if too_many_failures(db, settings, key, ip):
        raise HTTPException(429, "Too many attempts. Try again later.")
    admin = db.scalar(select(PlatformAdmin).where(PlatformAdmin.email == email))
    try:
        valid = password_hasher.verify(admin.password_hash if admin else _DUMMY_HASH, data.password)
    except VerificationError:
        valid = False
    allowed = bool(valid and admin and admin.active)
    db.add(LoginAttempt(email=key, ip=ip, success=allowed))
    if not allowed:
        db.commit()
        raise HTTPException(401, "Invalid credentials")
    token = secrets.token_urlsafe(32)
    db.add(AdminSession(token_hash=token_digest(token), admin_id=admin.id,
                        expires_at=datetime.now(timezone.utc) + timedelta(hours=ADMIN_SESSION_HOURS)))
    log(db, admin, "admin.login", ip=ip)
    db.commit()
    response.set_cookie(ADMIN_COOKIE, token, httponly=True, secure=settings.secure_cookies, samesite="strict",
                        max_age=ADMIN_SESSION_HOURS * 3600, path="/api/admin")
    return {"ok": True}


@router.post("/logout")
def admin_logout(request: Request, response: Response, db: Session = Depends(admin_db)):
    token = request.cookies.get(ADMIN_COOKIE)
    if token:
        db.execute(delete(AdminSession).where(AdminSession.token_hash == token_digest(token)))
        db.commit()
    response.delete_cookie(ADMIN_COOKIE, path="/api/admin", secure=request.app.state.settings.secure_cookies,
                           httponly=True, samesite="strict")
    return {"ok": True}


@router.get("/me")
def admin_me(admin: PlatformAdmin = Depends(current_admin)):
    return {"email": admin.email, "full_name": admin.full_name}


class PasswordChange(BaseModel):
    current_password: str = Field(max_length=256)
    new_password: str = Field(min_length=MIN_PASSWORD, max_length=256)


@router.post("/password")
def admin_change_password(data: PasswordChange, request: Request, admin: PlatformAdmin = Depends(current_admin),
                          db: Session = Depends(admin_db)):
    try:
        password_hasher.verify(admin.password_hash, data.current_password)
    except VerificationError:
        raise HTTPException(400, {"code": "wrong_password"})
    admin.password_hash = password_hasher.hash(data.new_password)
    # Sign out every other admin session.
    token = token_digest(request.cookies.get(ADMIN_COOKIE, ""))
    db.execute(delete(AdminSession).where(AdminSession.admin_id == admin.id, AdminSession.token_hash != token))
    log(db, admin, "admin.password_changed")
    db.commit()
    return {"ok": True}


# ---- clinics -----------------------------------------------------------------

def clinic_summary(db: Session, tenant: Tenant, counts: dict) -> dict:
    return {
        "id": tenant.id, "name": tenant.name, "timezone": tenant.timezone, "active": tenant.active,
        "created_at": as_utc(tenant.created_at).isoformat(), "setup_completed": tenant.setup_completed,
        "plan_name": tenant.plan_name, "trial_ends_on": tenant.trial_ends_on, "paid_until": tenant.paid_until,
        "monthly_price": str(tenant.monthly_price) if tenant.monthly_price is not None else None,
        "price_currency": tenant.price_currency, "admin_notes": tenant.admin_notes,
        "suspended_reason": tenant.suspended_reason, "subscription": subscription_state(tenant),
        **{key: counts.get(key, {}).get(tenant.id, 0) for key in ("staff", "patients", "visits_30d", "storage_bytes")},
        "last_activity": counts.get("last_activity", {}).get(tenant.id),
    }


def gather_counts(db: Session) -> dict:
    """Numbers only: how big and how alive each clinic is. No names, no medical data."""
    since = datetime.now(timezone.utc) - timedelta(days=30)
    grouped = lambda stmt: dict(db.execute(stmt).all())
    return {
        "staff": grouped(select(User.tenant_id, func.count()).where(User.active.is_(True)).group_by(User.tenant_id)),
        "patients": grouped(select(Patient.tenant_id, func.count()).group_by(Patient.tenant_id)),
        "visits_30d": grouped(select(Appointment.tenant_id, func.count()).where(Appointment.start >= since)
                              .group_by(Appointment.tenant_id)),
        "storage_bytes": {k: int(v or 0) for k, v in db.execute(
            select(Attachment.tenant_id, func.sum(Attachment.size)).where(Attachment.deleted_at.is_(None))
            .group_by(Attachment.tenant_id)).all()},
        "last_activity": {k: as_utc(v).isoformat() for k, v in db.execute(
            select(AuditLog.tenant_id, func.max(AuditLog.at)).group_by(AuditLog.tenant_id)).all() if v},
    }


@router.get("/clinics")
def list_clinics(admin: PlatformAdmin = Depends(current_admin), db: Session = Depends(admin_db)):
    counts = gather_counts(db)
    return [clinic_summary(db, t, counts) for t in db.scalars(select(Tenant).order_by(Tenant.id))]


def get_clinic(db: Session, clinic_id: int) -> Tenant:
    tenant = db.get(Tenant, clinic_id)
    if not tenant:
        raise HTTPException(404, "Clinic not found")
    return tenant


def payment_view(p: SubscriptionPayment) -> dict:
    return {"id": p.id, "amount": str(p.amount), "currency": p.currency, "paid_on": p.paid_on,
            "covers_until": p.covers_until, "method": p.method, "reference": p.reference, "note": p.note,
            "created_at": as_utc(p.created_at).isoformat()}


@router.get("/clinics/{clinic_id:int}")
def clinic_detail(clinic_id: int, admin: PlatformAdmin = Depends(current_admin), db: Session = Depends(admin_db)):
    tenant = get_clinic(db, clinic_id)
    owners = db.scalars(select(User).where(User.tenant_id == tenant.id, User.role == OWNER).order_by(User.id))
    payments = db.scalars(select(SubscriptionPayment).where(SubscriptionPayment.tenant_id == tenant.id)
                          .order_by(SubscriptionPayment.paid_on.desc(), SubscriptionPayment.id.desc()))
    return {**clinic_summary(db, tenant, gather_counts(db)),
            "owners": [{"id": u.id, "email": u.email, "full_name": u.full_name, "active": u.active} for u in owners],
            "payments": [payment_view(p) for p in payments]}


def valid_timezone(value: str) -> str:
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("unknown timezone")
    return value


class NewClinic(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    timezone: str = Field(default="Africa/Khartoum", max_length=64)
    owner_name: str = Field(min_length=2, max_length=150)
    owner_email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    trial_days: int = Field(default=30, ge=0, le=365)
    plan_name: str = Field(default="", max_length=80)
    monthly_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    price_currency: str = Field(default="USD", pattern="^(USD|SDG|AED|SAR|EGP)$")

    _tz = field_validator("timezone")(valid_timezone)


@router.post("/clinics", status_code=201)
def create_clinic(data: NewClinic, admin: PlatformAdmin = Depends(current_admin), db: Session = Depends(admin_db)):
    email = data.owner_email.strip().lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, {"code": "email_taken"})
    tenant = Tenant(name=" ".join(data.name.split()), timezone=data.timezone, plan_name=data.plan_name.strip(),
                    monthly_price=data.monthly_price, price_currency=data.price_currency)
    db.add(tenant)
    db.flush()
    tenant.trial_ends_on = clinic_today(tenant) + timedelta(days=data.trial_days)
    password = temporary_password()
    owner = User(tenant_id=tenant.id, email=email, full_name=" ".join(data.owner_name.split()),
                 password_hash=password_hasher.hash(password), role=OWNER)
    db.add(owner)
    create_default_payment_methods(db, tenant.id)
    log(db, admin, "clinic.create", tenant.id, name=tenant.name, owner_email=email, trial_days=data.trial_days)
    db.commit()
    # The temporary password is returned once and never stored in clear.
    return {"id": tenant.id, "owner_email": email, "temporary_password": password}


class ClinicUpdate(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    plan_name: str = Field(default="", max_length=80)
    trial_ends_on: date | None = None
    paid_until: date | None = None
    monthly_price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    price_currency: str = Field(default="USD", pattern="^(USD|SDG|AED|SAR|EGP)$")
    admin_notes: str = Field(default="", max_length=4000)


@router.post("/clinics/{clinic_id:int}")
def update_clinic(clinic_id: int, data: ClinicUpdate, admin: PlatformAdmin = Depends(current_admin),
                  db: Session = Depends(admin_db)):
    tenant = get_clinic(db, clinic_id)
    before = {k: getattr(tenant, k) for k in data.model_dump()}
    for key, value in data.model_dump().items():
        setattr(tenant, key, " ".join(value.split()) if key == "name" else value)
    changed = {k: [before[k], getattr(tenant, k)] for k in before if before[k] != getattr(tenant, k)}
    if changed:
        log(db, admin, "clinic.update", tenant.id, **changed)
    db.commit()
    return clinic_detail(clinic_id, admin, db)


class Suspension(BaseModel):
    reason: str = Field(default="", max_length=300)


@router.post("/clinics/{clinic_id:int}/suspend")
def suspend_clinic(clinic_id: int, data: Suspension, admin: PlatformAdmin = Depends(current_admin),
                   db: Session = Depends(admin_db)):
    tenant = get_clinic(db, clinic_id)
    tenant.active, tenant.suspended_reason = False, data.reason.strip()
    # Sign everyone in this clinic out now. Nothing is deleted: reactivating restores everything.
    user_ids = select(User.id).where(User.tenant_id == tenant.id)
    db.execute(delete(LoginSession).where(LoginSession.user_id.in_(user_ids)))
    log(db, admin, "clinic.suspend", tenant.id, reason=tenant.suspended_reason)
    db.commit()
    return clinic_detail(clinic_id, admin, db)


@router.post("/clinics/{clinic_id:int}/activate")
def activate_clinic(clinic_id: int, admin: PlatformAdmin = Depends(current_admin), db: Session = Depends(admin_db)):
    tenant = get_clinic(db, clinic_id)
    tenant.active, tenant.suspended_reason = True, ""
    log(db, admin, "clinic.activate", tenant.id)
    db.commit()
    return clinic_detail(clinic_id, admin, db)


class PaymentInput(BaseModel):
    amount: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    currency: str = Field(pattern="^(USD|SDG|AED|SAR|EGP)$")
    paid_on: date
    covers_until: date
    method: str = Field(default="", max_length=80)
    reference: str = Field(default="", max_length=120)
    note: str = Field(default="", max_length=500)


@router.post("/clinics/{clinic_id:int}/payments", status_code=201)
def record_payment(clinic_id: int, data: PaymentInput, admin: PlatformAdmin = Depends(current_admin),
                   db: Session = Depends(admin_db)):
    tenant = get_clinic(db, clinic_id)
    if data.covers_until < data.paid_on:
        raise HTTPException(422, {"code": "bad_period"})
    db.add(SubscriptionPayment(tenant_id=tenant.id, recorded_by=admin.id, **data.model_dump()))
    # A payment can only extend the paid period, never shorten it.
    if tenant.paid_until is None or data.covers_until > tenant.paid_until:
        tenant.paid_until = data.covers_until
    log(db, admin, "clinic.payment", tenant.id, **data.model_dump())
    db.commit()
    return clinic_detail(clinic_id, admin, db)


class OwnerReset(BaseModel):
    user_id: int


@router.post("/clinics/{clinic_id:int}/owner-password")
def reset_owner_password(clinic_id: int, data: OwnerReset, admin: PlatformAdmin = Depends(current_admin),
                         db: Session = Depends(admin_db)):
    """For an owner who lost their password. Only owners: staff passwords are reset by their owner."""
    tenant = get_clinic(db, clinic_id)
    owner = db.scalar(select(User).where(User.id == data.user_id, User.tenant_id == tenant.id, User.role == OWNER))
    if not owner:
        raise HTTPException(404, "Owner not found")
    password = temporary_password()
    owner.password_hash = password_hasher.hash(password)
    db.execute(delete(LoginSession).where(LoginSession.user_id == owner.id))
    log(db, admin, "clinic.owner_password_reset", tenant.id, owner_email=owner.email)
    db.commit()
    return {"owner_email": owner.email, "temporary_password": password}


@router.get("/audit")
def admin_audit(limit: int = 200, admin: PlatformAdmin = Depends(current_admin), db: Session = Depends(admin_db)):
    rows = db.execute(select(AdminAudit, PlatformAdmin.email, Tenant.name)
                      .outerjoin(PlatformAdmin, PlatformAdmin.id == AdminAudit.admin_id)
                      .outerjoin(Tenant, Tenant.id == AdminAudit.tenant_id)
                      .order_by(AdminAudit.id.desc()).limit(min(max(limit, 1), 500))).all()
    return [{"id": a.id, "at": as_utc(a.at).isoformat(), "admin": email, "clinic": name, "action": a.action,
             "details": a.details} for a, email, name in rows]

"""Clinic profile, logo, doctor-share options, payment methods and the setup wizard state.
Reading is open to all staff of the clinic; changing is owner-only."""
import base64
import binascii
import json
import re
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.deps import audit, current_user, get_db, get_in_tenant, require_role
from app.models import OWNER, PaymentMethod, Tenant, User

router = APIRouter(prefix="/api")

DAYS = ("sat", "sun", "mon", "tue", "wed", "thu", "fri")
DEFAULT_HOURS = {d: (None if d == "fri" else ["09:00", "21:00"]) for d in DAYS}
# (name, requires transfer-notice screenshot, requires transaction number)
DEFAULT_PAYMENT_METHODS = (("نقداً", False, False), ("بنكك", True, True), ("تحويل بنكي", True, True))
MAX_LOGO_BYTES = 512 * 1024
LOGO_SIGNATURES = {b"\x89PNG\r\n\x1a\n": "image/png", b"\xff\xd8\xff": "image/jpeg", b"RIFF": "image/webp"}
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")


def create_default_payment_methods(db: Session, tenant_id: int) -> None:
    for name, receipt, reference in DEFAULT_PAYMENT_METHODS:
        db.add(PaymentMethod(tenant_id=tenant_id, name=name, requires_receipt=receipt, requires_reference=reference))


class ClinicInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    address: str = Field(default="", max_length=300)
    phone: str = Field(default="", max_length=60)
    working_hours: dict[str, list[str] | None] = DEFAULT_HOURS
    usd_enabled: bool = True
    usd_rate: Decimal | None = Field(default=None, gt=0, max_digits=14, decimal_places=4)
    default_visit_minutes: int = Field(default=30, ge=5, le=240)


class LogoInput(BaseModel):
    data_url: str = Field(max_length=800_000)  # "data:image/png;base64,...."


class CommissionOptions(BaseModel):
    basis: str  # collected | invoiced
    deduct_costs: bool


class PaymentMethodInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    active: bool = True
    requires_receipt: bool = False
    requires_reference: bool = False


def hours_of(tenant: Tenant) -> dict:
    return json.loads(tenant.working_hours) if tenant.working_hours else DEFAULT_HOURS


def clinic_view(t: Tenant) -> dict:
    return {"name": t.name, "address": t.address, "phone": t.phone, "timezone": t.timezone,
            "working_hours": hours_of(t), "base_currency": t.base_currency, "usd_enabled": t.usd_enabled,
            "usd_rate": str(t.usd_rate) if t.usd_rate is not None else None, "has_logo": t.logo is not None,
            "commission_basis": t.commission_basis, "commission_deduct_costs": t.commission_deduct_costs,
            "setup_completed": t.setup_completed, "default_visit_minutes": t.default_visit_minutes}


def validate_hours(hours: dict) -> dict:
    if set(hours) != set(DAYS):
        raise HTTPException(422, "Working hours must list every day")
    for day, span in hours.items():
        if span is None:
            continue
        if len(span) != 2 or not all(_TIME.match(x) for x in span) or span[0] >= span[1]:
            raise HTTPException(422, f"Invalid hours for {day}")
    return hours


@router.get("/clinic")
def get_clinic(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return clinic_view(db.get(Tenant, user.tenant_id))


@router.post("/clinic")
def update_clinic(data: ClinicInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    clinic = db.get(Tenant, user.tenant_id)
    if data.usd_enabled and data.usd_rate is None:
        raise HTTPException(422, "Exchange rate required when USD pricing is enabled")
    before = {"usd_rate": str(clinic.usd_rate) if clinic.usd_rate is not None else None}
    clinic.name = " ".join(data.name.split())
    clinic.address = data.address.strip()
    clinic.phone = data.phone.strip()
    clinic.working_hours = json.dumps(validate_hours(data.working_hours))
    clinic.usd_enabled = data.usd_enabled
    clinic.usd_rate = data.usd_rate
    clinic.default_visit_minutes = data.default_visit_minutes
    after = {"usd_rate": str(data.usd_rate) if data.usd_rate is not None else None}
    audit(db, user, "clinic.update", clinic.id, **({"usd_rate": {"from": before["usd_rate"], "to": after["usd_rate"]}}
                                                   if before != after else {}))
    db.commit()
    return clinic_view(clinic)


@router.post("/clinic/logo")
def upload_logo(data: LogoInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    try:
        raw = base64.b64decode(data.data_url.split(",", 1)[-1], validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "Invalid image")
    if len(raw) > MAX_LOGO_BYTES:
        raise HTTPException(413, "Logo too large")
    # Trust the file's own bytes, not its name or the type the browser claimed.
    kind = next((t for sig, t in LOGO_SIGNATURES.items() if raw.startswith(sig)), None)
    if kind == "image/webp" and raw[8:12] != b"WEBP":
        kind = None
    if not kind:
        raise HTTPException(422, "Logo must be PNG, JPEG or WEBP")
    clinic = db.get(Tenant, user.tenant_id)
    clinic.logo, clinic.logo_type = raw, kind
    audit(db, user, "clinic.logo", clinic.id)
    db.commit()
    return {"ok": True}


@router.get("/clinic/logo")
def get_logo(user: User = Depends(current_user), db: Session = Depends(get_db)):
    clinic = db.get(Tenant, user.tenant_id)
    if clinic.logo is None:
        raise HTTPException(404, "No logo")
    return Response(clinic.logo, media_type=clinic.logo_type,
                    headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"})


@router.post("/clinic/commission-options")
def set_commission_options(data: CommissionOptions, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    if data.basis not in ("collected", "invoiced"):
        raise HTTPException(422, "Invalid basis")
    clinic = db.get(Tenant, user.tenant_id)
    changes = {"basis": {"from": clinic.commission_basis, "to": data.basis},
               "deduct_costs": {"from": clinic.commission_deduct_costs, "to": data.deduct_costs}}
    clinic.commission_basis, clinic.commission_deduct_costs = data.basis, data.deduct_costs
    audit(db, user, "commission.options", clinic.id, **changes)
    db.commit()
    return clinic_view(clinic)


@router.post("/clinic/setup-complete")
def finish_setup(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    clinic = db.get(Tenant, user.tenant_id)
    clinic.setup_completed = True
    audit(db, user, "clinic.setup_completed", clinic.id)
    db.commit()
    return clinic_view(clinic)


# --- Payment methods --------------------------------------------------------------

def method_view(m: PaymentMethod) -> dict:
    return {"id": m.id, "name": m.name, "active": m.active, "requires_receipt": m.requires_receipt,
            "requires_reference": m.requires_reference}


@router.get("/payment-methods")
def list_payment_methods(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(PaymentMethod).where(PaymentMethod.tenant_id == user.tenant_id).order_by(PaymentMethod.id))
    return [method_view(m) for m in rows]


@router.post("/payment-methods", status_code=201)
def add_payment_method(data: PaymentMethodInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    method = PaymentMethod(tenant_id=user.tenant_id, name=" ".join(data.name.split()), active=data.active,
                           requires_receipt=data.requires_receipt, requires_reference=data.requires_reference)
    db.add(method)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Already exists")
    audit(db, user, "payment_method.create", method.id, name=method.name)
    db.commit()
    return method_view(method)


@router.post("/payment-methods/{method_id:int}")
def update_payment_method(method_id: int, data: PaymentMethodInput, user: User = Depends(current_user),
                          db: Session = Depends(get_db)):
    require_role(user, OWNER)
    method = get_in_tenant(db, PaymentMethod, method_id, user)
    method.name, method.active = " ".join(data.name.split()), data.active
    method.requires_receipt, method.requires_reference = data.requires_receipt, data.requires_reference
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Already exists")
    audit(db, user, "payment_method.update", method.id, name=method.name, active=method.active,
          requires_receipt=method.requires_receipt, requires_reference=method.requires_reference)
    db.commit()
    return method_view(method)

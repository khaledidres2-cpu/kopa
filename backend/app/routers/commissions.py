"""Doctor shares (set by the owner only). The calculation itself comes in Phase 3.

Rules are never edited in place: every change adds a dated row, so treatments done before
a change keep the old rule, and the history shows who changed what and when."""
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db, get_in_tenant, require_role
from app.models import DOCTOR, OWNER, CommissionRule, Service, User

router = APIRouter(prefix="/api")


class RuleInput(BaseModel):
    doctor_id: int
    service_id: int | None = None  # None = the doctor's general rule
    kind: str  # percent | fixed
    value: Decimal = Field(ge=0, max_digits=14, decimal_places=2)
    currency: str = "SDG"


class RemoveOverride(BaseModel):
    doctor_id: int
    service_id: int


def rule_view(r: CommissionRule) -> dict:
    return {"id": r.id, "doctor_id": r.doctor_id, "service_id": r.service_id, "kind": r.kind, "value": str(r.value),
            "currency": r.currency, "removed": r.removed, "effective_from": as_utc(r.effective_from).isoformat(),
            "created_by": r.created_by}


def current_rules(db: Session, tenant_id: int) -> list[CommissionRule]:
    """Newest rule per (doctor, service); removed overrides are dropped."""
    latest: dict[tuple, CommissionRule] = {}
    for rule in db.scalars(select(CommissionRule).where(CommissionRule.tenant_id == tenant_id)
                           .order_by(CommissionRule.effective_from, CommissionRule.id)):
        latest[(rule.doctor_id, rule.service_id)] = rule
    return [r for r in latest.values() if not r.removed]


def check_targets(db: Session, user: User, doctor_id: int, service_id: int | None) -> None:
    doctor = get_in_tenant(db, User, doctor_id, user)
    if doctor.role != DOCTOR:
        raise HTTPException(422, "Not a doctor")
    if service_id is not None:
        get_in_tenant(db, Service, service_id, user)


@router.get("/commissions")
def list_rules(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    return [rule_view(r) for r in current_rules(db, user.tenant_id)]


@router.get("/commissions/history")
def rule_history(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    rows = db.scalars(select(CommissionRule).where(CommissionRule.tenant_id == user.tenant_id)
                      .order_by(CommissionRule.effective_from.desc(), CommissionRule.id.desc()).limit(300))
    return [rule_view(r) for r in rows]


@router.post("/commissions", status_code=201)
def set_rule(data: RuleInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    check_targets(db, user, data.doctor_id, data.service_id)
    if data.kind not in ("percent", "fixed"):
        raise HTTPException(422, "Invalid kind")
    if data.kind == "percent" and data.value > 100:
        raise HTTPException(422, "Percentage cannot exceed 100")
    if data.currency not in ("SDG", "USD"):
        raise HTTPException(422, "Invalid currency")
    rule = CommissionRule(tenant_id=user.tenant_id, doctor_id=data.doctor_id, service_id=data.service_id,
                          kind=data.kind, value=data.value, currency=data.currency, created_by=user.id)
    db.add(rule)
    db.flush()
    audit(db, user, "commission.set", rule.id, doctor_id=data.doctor_id, service_id=data.service_id,
          kind=data.kind, value=str(data.value), currency=data.currency)
    db.commit()
    return rule_view(rule)


@router.post("/commissions/remove-override")
def remove_override(data: RemoveOverride, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    check_targets(db, user, data.doctor_id, data.service_id)
    rule = CommissionRule(tenant_id=user.tenant_id, doctor_id=data.doctor_id, service_id=data.service_id,
                          kind="percent", value=Decimal("0"), removed=True, created_by=user.id)
    db.add(rule)
    db.flush()
    audit(db, user, "commission.remove_override", rule.id, doctor_id=data.doctor_id, service_id=data.service_id)
    db.commit()
    return {"ok": True}

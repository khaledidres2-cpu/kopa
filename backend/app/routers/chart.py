"""Dental chart: read (now or as of a date), and save a batch of reviewed changes.

The doctor edits on screen (with undo) and then approves; only the approved batch reaches here, all or
nothing. Saved findings are never changed silently: see ToothFinding.
"""
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clinical import complete_item, item_for_finding
from app.deps import as_utc, audit, current_user, get_db
from app.dental import ALL_TEETH, CODES, DENTITIONS, RESOLVES, allowed_status, normalize_surfaces
from app.models import Appointment, Attachment, Tenant, ToothFinding, User
from app.permissions import require_permission
from app.routers.patient_file import get_patient

router = APIRouter(prefix="/api")


def finding_view(f: ToothFinding, at: datetime | None = None) -> dict:
    """As stored, or as it looked at `at` (later completion/resolution/removal hidden)."""
    iso = lambda d: as_utc(d).isoformat() if d else None
    seen = lambda d: d is not None and (at is None or as_utc(d) <= at)
    completed = seen(f.completed_at)
    return {
        "id": f.id, "tooth": f.tooth, "part": f.part, "surfaces": f.surfaces, "code": f.code,
        "status": "completed" if completed else ("planned" if f.status == "completed" else f.status),
        "note": f.note, "appointment_id": f.appointment_id,
        "recorded_by": f.recorded_by, "recorded_at": iso(f.recorded_at),
        "completed_by": f.completed_by if completed else None, "completed_at": iso(f.completed_at) if completed else None,
        "resolved_by_id": f.resolved_by_id if seen(f.resolved_at) else None,
        "resolved_at": iso(f.resolved_at) if seen(f.resolved_at) else None,
        "removed_at": iso(f.removed_at) if seen(f.removed_at) else None,
        "removed_reason": f.removed_reason if seen(f.removed_at) else "",
        "removed_by": f.removed_by if seen(f.removed_at) else None,
    }


@router.get("/patients/{patient_id:int}/chart")
def get_chart(patient_id: int, at: datetime | None = None, user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    if at is not None and at.tzinfo is None:  # a time without a zone is clinic time (project rule)
        at = at.replace(tzinfo=ZoneInfo(db.get(Tenant, user.tenant_id).timezone or "Africa/Khartoum"))
    when = as_utc(at) if at else None
    query = select(ToothFinding).where(ToothFinding.tenant_id == user.tenant_id, ToothFinding.patient_id == p.id)
    if when:
        query = query.where(ToothFinding.recorded_at <= when)
    findings = db.scalars(query.order_by(ToothFinding.id))
    images = db.scalars(select(Attachment).where(Attachment.tenant_id == user.tenant_id, Attachment.patient_id == p.id,
                                                 Attachment.deleted.is_(False), Attachment.teeth != ""))
    staff = {u.id: u.full_name for u in db.scalars(select(User).where(User.tenant_id == user.tenant_id))}
    return {"dentition": p.dentition, "at": when.isoformat() if when else None,
            "findings": [finding_view(f, when) for f in findings],
            "images": [{"id": a.id, "filename": a.filename, "category": a.category, "content_type": a.content_type,
                        "uploaded_at": as_utc(a.uploaded_at).isoformat(), "teeth": [int(t) for t in a.teeth.split(",")]}
                       for a in images],
            "staff": staff}


class NewFinding(BaseModel):
    tooth: int
    code: str
    status: str
    surfaces: str = ""
    part: str = "whole"
    note: str = Field(default="", max_length=500)

    @field_validator("tooth")
    @classmethod
    def known_tooth(cls, v: int) -> int:
        if v not in ALL_TEETH:
            raise ValueError("unknown tooth")
        return v

    @field_validator("surfaces")
    @classmethod
    def clean_surfaces(cls, v: str) -> str:
        return normalize_surfaces(v)


class Removal(BaseModel):
    id: int
    reason: str = Field(min_length=3, max_length=300)  # a removal must say why


class ChartChanges(BaseModel):
    add: list[NewFinding] = Field(default_factory=list, max_length=200)
    complete: list[int] = Field(default_factory=list, max_length=200)
    remove: list[Removal] = Field(default_factory=list, max_length=200)
    dentition: str | None = None
    appointment_id: int | None = None


def overlaps(a: ToothFinding, b: ToothFinding) -> bool:
    if CODES[b.code] != "surface" or CODES[a.code] != "surface":
        return True
    return bool(set(a.surfaces) & set(b.surfaces))


def resolve_problems(db: Session, treatment: ToothFinding, now: datetime) -> list[int]:
    """A completed treatment closes the problems it treats on the same tooth (e.g. filling → caries)."""
    targets = RESOLVES.get(treatment.code, set())
    if not targets:
        return []
    closed = []
    for problem in db.scalars(select(ToothFinding).where(
            ToothFinding.tenant_id == treatment.tenant_id, ToothFinding.patient_id == treatment.patient_id,
            ToothFinding.tooth == treatment.tooth, ToothFinding.code.in_(targets),
            ToothFinding.removed_at.is_(None), ToothFinding.resolved_at.is_(None))):
        if overlaps(treatment, problem):
            problem.resolved_by_id, problem.resolved_at = treatment.id, now
            closed.append(problem.id)
    return closed


def after_completion(db: Session, f: ToothFinding, user: User, now: datetime) -> list[int]:
    closed = resolve_problems(db, f, now)
    if f.code == "extraction":  # the tooth is now missing
        db.add(ToothFinding(tenant_id=f.tenant_id, patient_id=f.patient_id, tooth=f.tooth, code="missing",
                            status="existing", note="", recorded_by=user.id, recorded_at=now,
                            appointment_id=f.appointment_id))
    if f.code == "implant":     # an implant replaces the missing tooth (and the old extraction mark)
        for missing in db.scalars(select(ToothFinding).where(
                ToothFinding.tenant_id == f.tenant_id, ToothFinding.patient_id == f.patient_id,
                ToothFinding.tooth == f.tooth, ToothFinding.code.in_(("missing", "extraction")),
                ToothFinding.removed_at.is_(None), ToothFinding.resolved_at.is_(None))):
            missing.resolved_by_id, missing.resolved_at = f.id, now
            closed.append(missing.id)
    return closed


@router.post("/patients/{patient_id:int}/chart")
def save_chart(patient_id: int, data: ChartChanges, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    p = get_patient(db, user, patient_id)
    now = datetime.now(timezone.utc)
    if data.appointment_id is not None and not db.scalar(select(Appointment.id).where(
            Appointment.id == data.appointment_id, Appointment.tenant_id == user.tenant_id,
            Appointment.patient_id == p.id)):
        raise HTTPException(422, {"code": "bad_appointment"})
    if data.dentition is not None:
        if data.dentition not in DENTITIONS:
            raise HTTPException(422, {"code": "bad_dentition"})
        p.dentition = data.dentition

    existing = {f.id: f for f in db.scalars(select(ToothFinding).where(
        ToothFinding.tenant_id == user.tenant_id, ToothFinding.patient_id == p.id))}

    def active(fid: int) -> ToothFinding:
        f = existing.get(fid)
        if not f or f.removed_at or f.resolved_at:
            raise HTTPException(409, {"code": "finding_changed", "id": fid})  # someone else changed it meanwhile
        return f

    added: list[ToothFinding] = []
    for item in data.add:
        if item.code not in CODES or not allowed_status(item.code, item.status):
            raise HTTPException(422, {"code": "bad_finding", "tooth": item.tooth})
        scope = CODES[item.code]
        if scope == "surface" and not item.surfaces:
            raise HTTPException(422, {"code": "surfaces_needed", "tooth": item.tooth})
        f = ToothFinding(tenant_id=user.tenant_id, patient_id=p.id, tooth=item.tooth, code=item.code,
                         status=item.status, surfaces=item.surfaces if scope == "surface" else "",
                         part="root" if scope == "root" else ("crown" if scope == "surface" else "whole"),
                         note=item.note.strip(), recorded_by=user.id, recorded_at=now,
                         appointment_id=data.appointment_id)
        if item.status == "completed":
            f.completed_by, f.completed_at = user.id, now
        db.add(f)
        added.append(f)
    db.flush()

    completed, removed, resolved = [], [], []
    for fid in data.complete:
        f = active(fid)
        if f.status != "planned" or f.completed_at:
            raise HTTPException(422, {"code": "not_planned", "id": fid})
        f.status, f.completed_by, f.completed_at = "completed", user.id, now
        completed.append(f)
    for r in data.remove:
        f = active(r.id)
        f.removed_by, f.removed_at, f.removed_reason = user.id, now, r.reason.strip()
        removed.append(f.id)
        if item := item_for_finding(db, f):  # the plan item behind this mark is cancelled with the same reason
            item.status, item.cancel_reason = "cancelled", r.reason.strip()
    for f in added + completed:
        if f.status == "completed":
            resolved += after_completion(db, f, user, now)
    for f in completed:  # done from the chart: the plan item behind it is done too (and its follow-ups prepared)
        if item := item_for_finding(db, f):
            complete_item(db, item, user, now, data.appointment_id)

    audit(db, user, "chart.save", p.id, added=[(f.tooth, f.code, f.status, f.surfaces) for f in added],
          completed=[f.id for f in completed], removed=[(r.id, r.reason) for r in data.remove], resolved=resolved,
          dentition=data.dentition)
    db.commit()
    return get_chart(p.id, None, user, db)

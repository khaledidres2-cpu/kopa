"""Treatment plans: alternatives, phases, items per tooth, prices from the price list, patient acceptance,
doctor-approved completion that updates the chart, and drafts of the follow-up work (tasks)."""
import json
from datetime import datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clinical import complete_item, finish_plan_if_done, prepare_before
from app.deps import as_utc, audit, current_user, get_db
from app.dental import ALL_TEETH, CODES, normalize_surfaces
from app.models import (DOCTOR, Appointment, CareTask, LibraryItem, Service, ToothFinding, TreatmentItem,
                        TreatmentPlan, User)
from app.permissions import require_permission
from app.routers.chart import after_completion
from app.routers.patient_file import get_patient

router = APIRouter(prefix="/api")
PRIORITIES = ("urgent", "high", "normal", "low")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731


def item_view(i: TreatmentItem, english: dict[int, str] | None = None) -> dict:
    return {"id": i.id, "procedure_id": i.procedure_id, "name": i.name,
            "name_en": (english or {}).get(i.procedure_id or 0, ""), "chart_code": i.chart_code, "tooth": i.tooth,
            "surfaces": i.surfaces, "phase": i.phase, "priority": i.priority, "est_minutes": i.est_minutes,
            "price": str(i.price), "currency": i.currency, "note": i.note, "status": i.status,
            "finding_id": i.finding_id, "completed_at": iso(i.completed_at), "completed_by": i.completed_by,
            "appointment_id": i.appointment_id, "cancel_reason": i.cancel_reason, "billed": i.billed,
            "lab_order_id": i.lab_order_id}


def english_names(db: Session, tenant_id: int, procedure_ids: set[int]) -> dict[int, str]:
    """English name of each library procedure (its own, else its price-list service's), for the English interface."""
    if not procedure_ids:
        return {}
    procs = db.scalars(select(LibraryItem).where(LibraryItem.tenant_id == tenant_id, LibraryItem.id.in_(procedure_ids))).all()
    data = {x.id: json.loads(x.data or "{}") for x in procs}
    service_ids = {d.get("service_id") for d in data.values() if d.get("service_id")}
    services = {s.id: s.name_en for s in db.scalars(select(Service).where(Service.tenant_id == tenant_id,
                                                                          Service.id.in_(service_ids)))} if service_ids else {}
    return {pid: d.get("name_en") or services.get(d.get("service_id"), "") for pid, d in data.items()}


def plan_view(db: Session, p: TreatmentPlan) -> dict:
    items = list(db.scalars(select(TreatmentItem).where(TreatmentItem.plan_id == p.id)
                            .order_by(TreatmentItem.phase, TreatmentItem.id)))
    english = english_names(db, p.tenant_id, {i.procedure_id for i in items if i.procedure_id})
    live = [i for i in items if i.status != "cancelled"]
    totals: dict[str, dict[str, str]] = {}
    for cur in sorted({i.currency for i in live}):
        mine = [i for i in live if i.currency == cur]
        total = sum((i.price for i in mine), Decimal("0"))
        done = sum((i.price for i in mine if i.status == "completed"), Decimal("0"))
        totals[cur] = {"total": str(total), "done": str(done), "remaining": str(total - done)}
    return {"id": p.id, "title": p.title, "alt_group": p.alt_group or p.id, "status": p.status, "doctor_id": p.doctor_id,
            "notes": p.notes, "created_at": iso(p.created_at), "created_by": p.created_by,
            "accepted_at": iso(p.accepted_at), "accepted_by": p.accepted_by, "acceptance_note": p.acceptance_note,
            "closed_at": iso(p.closed_at), "items": [item_view(i, english) for i in items], "totals": totals,
            "progress": {"done": sum(i.status == "completed" for i in live), "total": len(live),
                         "minutes": sum(i.est_minutes or 0 for i in live if i.status == "planned")}}


def task_view(t: CareTask) -> dict:
    return {"id": t.id, "item_id": t.item_id, "kind": t.kind, "ref_id": t.ref_id, "title": t.title,
            "due_date": t.due_date.isoformat() if t.due_date else None, "status": t.status,
            "created_at": iso(t.created_at), "done_at": iso(t.done_at)}


@router.get("/patients/{patient_id:int}/plans")
def list_plans(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    plans = db.scalars(select(TreatmentPlan).where(TreatmentPlan.tenant_id == user.tenant_id,
                                                   TreatmentPlan.patient_id == p.id).order_by(TreatmentPlan.id.desc()))
    tasks = db.scalars(select(CareTask).where(CareTask.tenant_id == user.tenant_id, CareTask.patient_id == p.id)
                       .order_by(CareTask.status, CareTask.due_date, CareTask.id).limit(200))
    return {"plans": [plan_view(db, x) for x in plans], "tasks": [task_view(t) for t in tasks]}


# ---- plans -------------------------------------------------------------------------

class PlanInput(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    notes: str = Field(default="", max_length=4000)
    alternative_to: int | None = None


def get_plan(db: Session, user: User, plan_id: int, *, open_only=True) -> TreatmentPlan:
    plan = db.get(TreatmentPlan, plan_id)
    if not plan or plan.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    get_patient(db, user, plan.patient_id)  # doctors: only their own patients
    if open_only and plan.status not in ("proposed", "accepted"):
        raise HTTPException(409, {"code": "plan_closed"})
    return plan


@router.post("/patients/{patient_id:int}/plans", status_code=201)
def create_plan(patient_id: int, data: PlanInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    p = get_patient(db, user, patient_id)
    group = None
    if data.alternative_to is not None:
        other = get_plan(db, user, data.alternative_to, open_only=False)
        if other.patient_id != p.id or other.status != "proposed":
            raise HTTPException(422, {"code": "bad_alternative"})
        group = other.alt_group or other.id
        other.alt_group = group
    plan = TreatmentPlan(tenant_id=user.tenant_id, patient_id=p.id, title=" ".join(data.title.split()), notes=data.notes,
                         alt_group=group, created_by=user.id, doctor_id=user.id if user.role == DOCTOR else None)
    db.add(plan)
    db.flush()
    audit(db, user, "plan.create", p.id, plan_id=plan.id, title=plan.title, alternative_to=data.alternative_to)
    db.commit()
    return plan_view(db, plan)


class ItemsInput(BaseModel):
    procedure_id: int | None = None
    template_id: int | None = None
    teeth: list[int] = Field(default_factory=list, max_length=52)
    surfaces: dict[str, str] = Field(default_factory=dict)  # tooth -> surfaces, for surface procedures
    phase: int | None = Field(default=None, ge=1, le=20)
    priority: str = "normal"
    note: str = Field(default="", max_length=500)


def price_of(db: Session, data: dict) -> tuple[Decimal, str]:
    s = db.get(Service, data["service_id"]) if data.get("service_id") else None
    return (s.price, s.currency) if s else (Decimal("0"), "SDG")


def link_or_create_finding(db: Session, plan: TreatmentPlan, item: TreatmentItem, user: User, now: datetime) -> None:
    """An accepted item shows on the chart as planned (re-using a matching planned mark if the doctor drew one)."""
    if not item.chart_code or item.tooth is None or item.finding_id:
        return
    taken = select(TreatmentItem.finding_id).where(TreatmentItem.finding_id.is_not(None),
                                                   TreatmentItem.tenant_id == item.tenant_id)
    existing = db.scalar(select(ToothFinding).where(
        ToothFinding.tenant_id == item.tenant_id, ToothFinding.patient_id == plan.patient_id,
        ToothFinding.tooth == item.tooth, ToothFinding.code == item.chart_code, ToothFinding.status == "planned",
        ToothFinding.surfaces == item.surfaces, ToothFinding.removed_at.is_(None), ToothFinding.completed_at.is_(None),
        ToothFinding.id.not_in(taken)))
    if not existing:
        existing = ToothFinding(tenant_id=item.tenant_id, patient_id=plan.patient_id, tooth=item.tooth,
                                code=item.chart_code, status="planned", surfaces=item.surfaces,
                                part={"surface": "crown", "root": "root"}.get(CODES[item.chart_code], "whole"),
                                note=item.name, recorded_by=user.id, recorded_at=now)
        db.add(existing)
        db.flush()
    item.finding_id = existing.id


@router.post("/plans/{plan_id:int}/items", status_code=201)
def add_items(plan_id: int, data: ItemsInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Add a procedure (per selected tooth) or a whole template to a plan."""
    require_permission(db, user, "clinical.edit")
    plan = get_plan(db, user, plan_id)
    if (data.procedure_id is None) == (data.template_id is None):
        raise HTTPException(422, {"code": "procedure_or_template"})
    if data.priority not in PRIORITIES or any(t not in ALL_TEETH for t in data.teeth):
        raise HTTPException(422, {"code": "bad_item"})
    teeth = sorted(set(data.teeth))

    def library(item_id: int, kind: str) -> LibraryItem:
        item = db.get(LibraryItem, item_id)
        if not item or item.tenant_id != user.tenant_id or item.kind != kind or not item.active:
            raise HTTPException(422, {"code": "bad_link", "field": kind})
        return item

    steps: list[tuple[LibraryItem, int, bool, str]] = []
    if data.procedure_id is not None:
        steps.append((library(data.procedure_id, "procedure"), data.phase or 1, True, data.note))
    else:
        template = library(data.template_id, "template")
        base = (data.phase or 1) - 1
        for s in json.loads(template.data)["steps"]:
            steps.append((library(s["procedure_id"], "procedure"), base + s["phase"], s.get("per_tooth", True),
                          s.get("note", "") or data.note))

    now = datetime.now(timezone.utc)
    missing_surfaces: list[int] = []
    created: list[TreatmentItem] = []
    for proc, phase, per_tooth, note in steps:
        pdata = json.loads(proc.data)
        code = pdata.get("chart_code", "")
        price, currency = price_of(db, pdata)
        for tooth in (teeth if per_tooth and teeth else [None]):
            surfaces = ""
            if code and CODES.get(code) == "surface" and tooth is not None:
                surfaces = normalize_surfaces(data.surfaces.get(str(tooth), ""))
                if not surfaces:
                    if code == "sealant":
                        surfaces = "O"
                    else:
                        missing_surfaces.append(tooth)
                        continue
            item = TreatmentItem(tenant_id=user.tenant_id, plan_id=plan.id, procedure_id=proc.id, name=proc.name,
                                 chart_code=code if tooth is not None else "", tooth=tooth, surfaces=surfaces,
                                 phase=min(phase, 20), priority=data.priority, est_minutes=pdata.get("minutes"),
                                 price=price, currency=currency, note=note.strip())
            db.add(item)
            created.append(item)
    if missing_surfaces:
        raise HTTPException(422, {"code": "surfaces_needed", "teeth": sorted(set(missing_surfaces))})
    db.flush()
    if plan.status == "accepted":  # adding to a plan already agreed: shows on the chart, drafts prepared
        for item in created:
            link_or_create_finding(db, plan, item, user, now)
            prepare_before(db, item, plan.patient_id)
    audit(db, user, "plan.items_add", plan.patient_id, plan_id=plan.id,
          items=[(i.name, i.tooth, i.surfaces, str(i.price)) for i in created])
    db.commit()
    return plan_view(db, plan)


class ItemUpdate(BaseModel):
    phase: int = Field(ge=1, le=20)
    priority: str
    note: str = Field(default="", max_length=500)
    price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)


def get_item(db: Session, user: User, item_id: int) -> tuple[TreatmentItem, TreatmentPlan]:
    item = db.get(TreatmentItem, item_id)
    if not item or item.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    return item, get_plan(db, user, item.plan_id)


@router.post("/plan-items/{item_id:int}")
def update_item(item_id: int, data: ItemUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    item, plan = get_item(db, user, item_id)
    if item.status != "planned" or data.priority not in PRIORITIES:
        raise HTTPException(422, {"code": "bad_item"})
    if data.price is not None and data.price != item.price and plan.status != "proposed":
        raise HTTPException(409, {"code": "price_locked"})  # the patient already agreed to this price
    before = item_view(item)
    item.phase, item.priority, item.note = data.phase, data.priority, data.note.strip()
    if data.price is not None:
        item.price = data.price
    audit(db, user, "plan.item_update", plan.patient_id, item_id=item.id, before=before, after=item_view(item))
    db.commit()
    return plan_view(db, plan)


class Reason(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


@router.post("/plan-items/{item_id:int}/cancel")
def cancel_item(item_id: int, data: Reason, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    item, plan = get_item(db, user, item_id)
    if item.status != "planned":
        raise HTTPException(422, {"code": "bad_item"})
    now = datetime.now(timezone.utc)
    item.status, item.cancel_reason = "cancelled", data.reason.strip()
    if item.finding_id and (f := db.get(ToothFinding, item.finding_id)) and not f.removed_at and not f.completed_at:
        f.removed_by, f.removed_at, f.removed_reason = user.id, now, data.reason.strip()
    for task in db.scalars(select(CareTask).where(CareTask.item_id == item.id, CareTask.status == "open")):
        task.status, task.done_at, task.done_by = "dismissed", now, user.id
    finish_plan_if_done(db, plan, now)
    audit(db, user, "plan.item_cancel", plan.patient_id, item_id=item.id, reason=item.cancel_reason)
    db.commit()
    return plan_view(db, plan)


class Acceptance(BaseModel):
    note: str = Field(default="", max_length=300)  # e.g. "agreed verbally after explanation"


@router.post("/plans/{plan_id:int}/accept")
def accept_plan(plan_id: int, data: Acceptance, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Records the patient's agreement (signed consent comes with the consent unit)."""
    require_permission(db, user, "clinical.edit")
    plan = get_plan(db, user, plan_id)
    items = list(db.scalars(select(TreatmentItem).where(TreatmentItem.plan_id == plan.id, TreatmentItem.status == "planned")))
    if plan.status != "proposed" or not items:
        raise HTTPException(409, {"code": "cannot_accept"})
    now = datetime.now(timezone.utc)
    plan.status, plan.accepted_at, plan.accepted_by, plan.acceptance_note = "accepted", now, user.id, data.note.strip()
    if plan.alt_group:  # the other alternatives of this case are declined
        for other in db.scalars(select(TreatmentPlan).where(TreatmentPlan.tenant_id == user.tenant_id,
                                                            TreatmentPlan.alt_group == plan.alt_group,
                                                            TreatmentPlan.id != plan.id,
                                                            TreatmentPlan.status == "proposed")):
            other.status, other.closed_at = "declined", now
    for item in items:
        link_or_create_finding(db, plan, item, user, now)
        prepare_before(db, item, plan.patient_id)
    from app.routers.lab import create_lab_drafts  # local import: lab imports this module
    create_lab_drafts(db, plan, items, user)
    audit(db, user, "plan.accept", plan.patient_id, plan_id=plan.id, note=plan.acceptance_note)
    db.commit()
    return plan_view(db, plan)


@router.post("/plans/{plan_id:int}/close")
def close_plan(plan_id: int, data: Reason, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Decline a proposal or cancel an accepted plan. Completed work stays; open items are cancelled with the reason."""
    require_permission(db, user, "clinical.edit")
    plan = get_plan(db, user, plan_id)
    now = datetime.now(timezone.utc)
    for item in db.scalars(select(TreatmentItem).where(TreatmentItem.plan_id == plan.id, TreatmentItem.status == "planned")):
        item.status, item.cancel_reason = "cancelled", data.reason.strip()
        if item.finding_id and (f := db.get(ToothFinding, item.finding_id)) and not f.removed_at and not f.completed_at:
            f.removed_by, f.removed_at, f.removed_reason = user.id, now, data.reason.strip()
        for task in db.scalars(select(CareTask).where(CareTask.item_id == item.id, CareTask.status == "open")):
            task.status, task.done_at, task.done_by = "dismissed", now, user.id
    plan.status = "declined" if plan.status == "proposed" else "cancelled"
    plan.closed_at = now
    from app.routers.lab import plan_closed
    plan_closed(db, plan, user, data.reason.strip())
    plan.notes = (plan.notes + "\n" if plan.notes else "") + data.reason.strip()
    audit(db, user, "plan.close", plan.patient_id, plan_id=plan.id, status=plan.status, reason=data.reason)
    db.commit()
    return plan_view(db, plan)


def complete_with_chart(db: Session, item: TreatmentItem, user: User, now: datetime,
                        appointment_id: int | None = None) -> list:
    """Plan item done + its chart mark completed (and what it treats resolved). Shared with the lab center."""
    resolved = []
    if item.finding_id and (f := db.get(ToothFinding, item.finding_id)) and not f.removed_at and not f.completed_at:
        f.status, f.completed_by, f.completed_at = "completed", user.id, now
        f.appointment_id = appointment_id or f.appointment_id
        resolved = after_completion(db, f, user, now)
    complete_item(db, item, user, now, appointment_id)
    from app.routers.operations import consume_for_procedure   # supplies come off the stock automatically
    consume_for_procedure(db, user, item)
    return resolved


class Completion(BaseModel):
    appointment_id: int | None = None
    note: str = Field(default="", max_length=500)
    # The doctor may set the actual price of what was done (in the item's currency); kept in the audit log.
    price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)


@router.post("/plan-items/{item_id:int}/complete")
def complete(item_id: int, data: Completion, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The doctor approves that the procedure was done: plan, chart and follow-up drafts update together."""
    require_permission(db, user, "clinical.edit")
    item, plan = get_item(db, user, item_id)
    if plan.status != "accepted":
        raise HTTPException(409, {"code": "plan_not_accepted"})
    if item.status != "planned":
        raise HTTPException(422, {"code": "bad_item"})
    if data.appointment_id is not None and not db.scalar(select(Appointment.id).where(
            Appointment.id == data.appointment_id, Appointment.tenant_id == user.tenant_id,
            Appointment.patient_id == plan.patient_id)):
        raise HTTPException(422, {"code": "bad_appointment"})
    now = datetime.now(timezone.utc)
    if data.note.strip():
        item.note = (item.note + " — " if item.note else "") + data.note.strip()
    old_price = item.price
    if data.price is not None and not item.billed:
        item.price = data.price
    resolved = complete_with_chart(db, item, user, now, data.appointment_id)
    audit(db, user, "plan.item_complete", plan.patient_id, item_id=item.id, name=item.name, tooth=item.tooth,
          resolved=resolved, appointment_id=data.appointment_id,
          **({"price_from": str(old_price), "price_to": str(item.price)} if item.price != old_price else {}))
    db.commit()
    return plan_view(db, plan)


class TaskUpdate(BaseModel):
    status: str  # done | dismissed | open


@router.post("/care-tasks/{task_id:int}")
def update_task(task_id: int, data: TaskUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    task = db.get(CareTask, task_id)
    if not task or task.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    get_patient(db, user, task.patient_id)
    if data.status not in ("done", "dismissed", "open"):
        raise HTTPException(422, {"code": "bad_status"})
    task.status = data.status
    task.done_at, task.done_by = (None, None) if data.status == "open" else (datetime.now(timezone.utc), user.id)
    audit(db, user, "task.update", task.patient_id, task_id=task.id, kind=task.kind, status=task.status)
    db.commit()
    return task_view(task)


@router.get("/patients/{patient_id:int}/billable")
def billable(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Completed, not yet billed items — ready for the finance phase (nothing is billed now)."""
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    rows = db.scalars(select(TreatmentItem).join(TreatmentPlan, TreatmentPlan.id == TreatmentItem.plan_id).where(
        TreatmentItem.tenant_id == user.tenant_id, TreatmentPlan.patient_id == p.id,
        TreatmentItem.status == "completed", TreatmentItem.billed.is_(False)).order_by(TreatmentItem.completed_at))
    return [item_view(i) for i in rows]

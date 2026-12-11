"""KOPA Smart Lab Management Center: lab orders from the impression to the fitting.

Rules:
- Clinical decisions (approve a draft, fit, ask for adjustment or a remake) belong to a doctor; reception and
  assistants move the logistics (send, confirm production, receive, book the try-in).
- Nothing is booked or cancelled for the patient automatically; alerts and suggestions only.
- Every move, quality check, remake (with who pays) and cost change is an event; orders are never deleted.
- Costs are copied when ordered and never follow later price changes; they are not debts or expenses by themselves.
- No background jobs: alerts and figures are computed when asked.
"""
import json
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db
from app.models import (DOCTOR, Appointment, Attachment, CareTask, LabEvent, LabOrder, LibraryItem, Patient, Service,
                        Tenant, TreatmentItem, TreatmentPlan, User)
from app.permissions import require_permission, user_permissions
from app.routers.patient_file import get_patient
from app.routers.patients import visible_patients
from app.subscription import clinic_today

router = APIRouter(prefix="/api")

STATUSES = ("draft", "ready", "at_lab", "in_production", "received", "try_in", "needs_adjustment", "remake",
            "fitted", "cancelled")
OPEN = ("draft", "ready", "at_lab", "in_production", "received", "try_in", "needs_adjustment", "remake")
AWAY = ("at_lab", "in_production")  # the work is outside the clinic
MOVES = {
    "draft": {"ready", "cancelled"},
    "ready": {"at_lab", "draft", "cancelled"},
    "at_lab": {"in_production", "received", "ready", "cancelled"},
    "in_production": {"received", "at_lab", "cancelled"},
    "received": {"try_in", "fitted", "needs_adjustment", "remake"},
    "try_in": {"fitted", "needs_adjustment", "remake", "received"},
    "needs_adjustment": {"at_lab", "cancelled"},
    "remake": {"at_lab", "cancelled"},
}
CLINICAL = {"ready", "fitted", "needs_adjustment", "remake"}  # only a doctor decides these
WORK_TYPES = ("crown", "bridge", "implant", "veneer", "inlay", "post_core", "denture_full", "denture_partial",
              "guard", "ortho", "other")
SHADE_SYSTEMS = ("vita_classic", "vita_3d", "other")
QC_CHECKS = ("material", "shade", "integrity", "specs", "clinical")
RESPONSIBLE = ("lab", "clinic", "patient")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731
day = lambda d: d.isoformat() if d else None  # noqa: E731


def code(o: LabOrder) -> str:
    return f"LAB-{o.number:06d}"


def is_doctor(db: Session, user: User) -> bool:
    return user.role == DOCTOR and "clinical.edit" in user_permissions(db, user)


def today_of(db: Session, user: User) -> date:
    return clinic_today(db.get(Tenant, user.tenant_id))


def guess_work_type(chart_code: str, name: str) -> str:
    n = name.casefold()
    by_code = {"crown": "crown", "pontic": "bridge", "implant": "implant", "veneer": "veneer", "post_core": "post_core"}
    if chart_code in by_code and not ("جسر" in n or "bridge" in n):
        return by_code[chart_code]
    for words, kind in ((("جسر", "bridge"), "bridge"), (("زرع", "implant"), "implant"),
                        (("قشر", "فينير", "veneer"), "veneer"), (("إنلاي", "أونلاي", "أوفرلاي", "inlay", "onlay"), "inlay"),
                        (("وتد", "post"), "post_core"), (("جزئي", "partial"), "denture_partial"),
                        (("طقم", "denture"), "denture_full"), (("واقي", "جبيرة", "guard", "splint"), "guard"),
                        (("تقويم", "مثبت", "retainer", "aligner", "حافظ مسافة", "space maintainer"), "ortho"),
                        (("تاج", "crown"), "crown")):
        if any(w in n for w in words):
            return kind
    return "other"


def clean_teeth(teeth) -> str:
    from app.dental import ALL_TEETH
    values = sorted({int(t) for t in teeth if int(t) in ALL_TEETH})
    return ",".join(str(t) for t in values)


def visible_orders(user: User):
    query = select(LabOrder).where(LabOrder.tenant_id == user.tenant_id)
    if user.role in ("doctor", "assistant"):  # only their own patients, like everywhere else
        query = query.where(LabOrder.patient_id.in_(visible_patients(user).with_only_columns(Patient.id)))
    return query


def get_order(db: Session, user: User, order_id: int) -> LabOrder:
    order = db.scalar(visible_orders(user).where(LabOrder.id == order_id))
    if not order:
        raise HTTPException(404, "Not found")
    return order


def names(db: Session, model, ids) -> dict[int, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    col = model.full_name if model is User else model.name
    return dict(db.execute(select(model.id, col).where(model.id.in_(ids))).all())


def event(db: Session, order: LabOrder, user: User | None, kind: str, note: str = "", from_status: str = "",
          to_status: str = "", **data) -> None:
    db.add(LabEvent(tenant_id=order.tenant_id, order_id=order.id, kind=kind, note=note[:1000], from_status=from_status,
                    to_status=to_status, attempt=order.attempt, user_id=user.id if user else None,
                    data=json.dumps(data, ensure_ascii=False, default=str) if data else "{}"))
    order.updated_at = datetime.now(timezone.utc)


def flags(o: LabOrder, today: date, fit_start: datetime | None) -> dict:
    late = bool(o.due_on and o.due_on < today and o.status in AWAY + ("ready",))
    fit_soon = bool(fit_start and o.status in ("draft", "ready") + AWAY
                    and as_utc(fit_start).date() <= today + timedelta(days=2))
    return {"late": late, "fit_soon_not_received": fit_soon,
            "days_late": (today - o.due_on).days if late else 0}


def summary(o: LabOrder, lookups: dict, today: date) -> dict:
    fit = lookups["fits"].get(o.fit_appointment_id)
    return {"id": o.id, "code": code(o), "number": o.number, "patient_id": o.patient_id,
            "patient_name": lookups["patients"].get(o.patient_id, ""), "doctor_id": o.doctor_id,
            "doctor_name": lookups["users"].get(o.doctor_id, ""), "lab_id": o.lab_id,
            "lab_name": lookups["labs"].get(o.lab_id, ""), "title": o.title, "work_type": o.work_type,
            "teeth": [int(t) for t in o.teeth.split(",") if t], "arch": o.arch, "material": o.material,
            "shade_system": o.shade_system, "shades": [s for s in o.shades.split(",") if s], "status": o.status,
            "priority": o.priority, "attempt": o.attempt, "sent_on": day(o.sent_on), "due_on": day(o.due_on),
            "received_on": day(o.received_on), "fitted_on": day(o.fitted_on), "plan_id": o.plan_id,
            "fit_appointment_id": o.fit_appointment_id, "fit_at": iso(fit), "created_at": iso(o.created_at),
            "updated_at": iso(o.updated_at), "stages": json.loads(o.stages or "[]"), **flags(o, today, fit)}


def lookups_for(db: Session, orders: list[LabOrder]) -> dict:
    fits = {}
    fit_ids = {o.fit_appointment_id for o in orders if o.fit_appointment_id}
    if fit_ids:
        fits = dict(db.execute(select(Appointment.id, Appointment.start).where(Appointment.id.in_(fit_ids))).all())
    return {"patients": names(db, Patient, (o.patient_id for o in orders)),
            "users": names(db, User, (o.doctor_id for o in orders)),
            "labs": names(db, LibraryItem, (o.lab_id for o in orders)), "fits": fits}


def money(v) -> str | None:
    return None if v is None else str(v)


def can_costs(db: Session, user: User) -> bool:
    return "lab.costs" in user_permissions(db, user)


def detail(db: Session, user: User, o: LabOrder) -> dict:
    today = today_of(db, user)
    out = summary(o, lookups_for(db, [o]), today)
    events = list(db.scalars(select(LabEvent).where(LabEvent.order_id == o.id).order_by(LabEvent.id)))
    who = names(db, User, {e.user_id for e in events} | {o.approved_by, o.created_by})
    lab = db.get(LibraryItem, o.lab_id) if o.lab_id else None
    items = db.scalars(select(TreatmentItem).where(TreatmentItem.lab_order_id == o.id)).all()
    files = db.scalars(select(Attachment).where(Attachment.lab_order_id == o.id, Attachment.deleted.is_(False))
                       .order_by(Attachment.id)).all()
    out.update({
        "specs": o.specs, "notes": o.notes, "procedure_id": o.procedure_id, "appointment_id": o.appointment_id,
        "approved_by_name": who.get(o.approved_by, ""), "approved_at": iso(o.approved_at),
        "created_by_name": who.get(o.created_by, ""),
        "lab": {"name": lab.name, **{k: v for k, v in json.loads(lab.data or "{}").items()
                                     if k in ("phone", "contact", "address", "turnaround_days")}} if lab else None,
        "items": [{"id": i.id, "name": i.name, "tooth": i.tooth, "status": i.status} for i in items],
        "attachments": [{"id": a.id, "filename": a.filename, "content_type": a.content_type, "category": a.category,
                         "note": a.note, "uploaded_at": iso(a.uploaded_at)} for a in files],
        "events": [{"id": e.id, "kind": e.kind, "from": e.from_status, "to": e.to_status, "attempt": e.attempt,
                    "note": e.note, "data": json.loads(e.data or "{}"), "user_name": who.get(e.user_id, ""),
                    "at": iso(e.at)} for e in events],
    })
    if can_costs(db, user) or user.role == "owner":
        out["costs"] = {"currency": o.currency, "agreed": money(o.cost_agreed), "actual": money(o.cost_actual),
                        "extra": money(o.cost_extra)}
    return out


# ---- automation from treatment plans -----------------------------------------------------------------

def service_cost(db: Session, data: dict) -> tuple[Decimal, str]:
    service = db.get(Service, data["service_id"]) if data.get("service_id") else None
    return (service.cost, service.currency) if service else (Decimal("0"), "SDG")


def next_number(db: Session, tenant_id: int) -> int:
    return (db.scalar(select(func.max(LabOrder.number)).where(LabOrder.tenant_id == tenant_id)) or 0) + 1


def create_lab_drafts(db: Session, plan: TreatmentPlan, items: list[TreatmentItem], user: User) -> None:
    """Accepted plan → one draft lab order per lab procedure (all its teeth together, e.g. a 3-unit bridge).
    Items already linked to an order are skipped, so accepting again never doubles an order."""
    groups: dict[int, list[TreatmentItem]] = defaultdict(list)
    for item in items:
        if item.lab_order_id or not item.procedure_id:
            continue
        proc = db.get(LibraryItem, item.procedure_id)
        if proc and json.loads(proc.data or "{}").get("needs_lab"):
            groups[item.procedure_id].append(item)
    for proc_id, group in groups.items():
        proc = db.get(LibraryItem, proc_id)
        data = json.loads(proc.data or "{}")
        unit, currency = service_cost(db, data)
        order = LabOrder(tenant_id=plan.tenant_id, number=next_number(db, plan.tenant_id), patient_id=plan.patient_id,
                         doctor_id=plan.doctor_id or (user.id if user.role == DOCTOR else None), procedure_id=proc_id,
                         plan_id=plan.id, title=proc.name, work_type=guess_work_type(data.get("chart_code", ""), proc.name),
                         teeth=clean_teeth(i.tooth for i in group if i.tooth), cost_agreed=unit * len(group),
                         currency=currency, created_by=None)
        db.add(order)
        db.flush()
        for i in group:
            i.lab_order_id = order.id
        event(db, order, user, "created", "", to_status="draft", source="plan", plan_id=plan.id)


def plan_closed(db: Session, plan: TreatmentPlan, user: User, reason: str) -> None:
    """A declined/cancelled plan cancels its lab drafts; work already at the lab gets a note for a person to decide."""
    for o in db.scalars(select(LabOrder).where(LabOrder.plan_id == plan.id, LabOrder.status.in_(OPEN))):
        if o.status in ("draft", "ready"):
            event(db, o, user, "status", reason, o.status, "cancelled", source="plan")
            o.status = "cancelled"
            for i in db.scalars(select(TreatmentItem).where(TreatmentItem.lab_order_id == o.id,
                                                            TreatmentItem.status == "planned")):
                i.lab_order_id = None
        else:
            event(db, o, user, "note", f"plan_closed: {reason}")


# ---- orders ------------------------------------------------------------------------------------------

class OrderInput(BaseModel):
    patient_id: int | None = None   # create only
    client_key: str | None = Field(default=None, max_length=64)
    doctor_id: int | None = None
    lab_id: int | None = None
    procedure_id: int | None = None
    plan_id: int | None = None
    item_ids: list[int] = Field(default_factory=list, max_length=32)
    appointment_id: int | None = None
    fit_appointment_id: int | None = None
    title: str = Field(default="", max_length=200)
    work_type: str = "other"
    teeth: list[int] = Field(default_factory=list, max_length=32)
    arch: str = ""
    material: str = Field(default="", max_length=120)
    specs: str = Field(default="", max_length=4000)
    shade_system: str = "vita_classic"
    shades: list[str] = Field(default_factory=list, max_length=6)
    stages: list[str] = Field(default_factory=list, max_length=12)
    priority: str = "normal"
    due_on: date | None = None
    cost_agreed: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    currency: str | None = None
    notes: str = Field(default="", max_length=4000)
    confirm_duplicate: bool = False


def check_refs(db: Session, user: User, patient_id: int, data: OrderInput) -> None:
    def ok(model, id_, **where):
        if id_ is None:
            return
        row = db.get(model, id_)
        if not row or row.tenant_id != user.tenant_id or any(getattr(row, k) != v for k, v in where.items()):
            raise HTTPException(422, {"code": "bad_reference"})
    ok(LibraryItem, data.lab_id, kind="lab")
    ok(LibraryItem, data.procedure_id, kind="procedure")
    ok(TreatmentPlan, data.plan_id, patient_id=patient_id)
    ok(Appointment, data.appointment_id, patient_id=patient_id)
    ok(Appointment, data.fit_appointment_id, patient_id=patient_id)
    if data.doctor_id is not None:
        doc = db.get(User, data.doctor_id)
        if not doc or doc.tenant_id != user.tenant_id or doc.role != DOCTOR:
            raise HTTPException(422, {"code": "bad_reference"})
    if data.work_type not in WORK_TYPES or data.shade_system not in SHADE_SYSTEMS or data.priority not in ("normal", "urgent") \
            or data.arch not in ("", "upper", "lower", "both") or (data.currency or "SDG") not in ("SDG", "USD"):
        raise HTTPException(422, {"code": "invalid"})


def apply_fields(order: LabOrder, data: OrderInput, fields: set[str]) -> dict:
    """Copy the given fields; returns {field: [before, after]} for the history."""
    changed = {}
    values = {
        "doctor_id": data.doctor_id, "lab_id": data.lab_id, "procedure_id": data.procedure_id, "plan_id": data.plan_id,
        "appointment_id": data.appointment_id, "fit_appointment_id": data.fit_appointment_id,
        "title": data.title.strip(), "work_type": data.work_type, "teeth": clean_teeth(data.teeth), "arch": data.arch,
        "material": data.material.strip(), "specs": data.specs.strip(), "shade_system": data.shade_system,
        "shades": ",".join(dict.fromkeys(s.strip().upper()[:8] for s in data.shades if s.strip())),
        "priority": data.priority, "due_on": data.due_on, "notes": data.notes.strip(),
        "stages": json.dumps([{"name": n.strip()[:80], "done_at": None, "done_by": None}
                              for n in data.stages if n.strip()], ensure_ascii=False),
    }
    for f in fields:
        if f == "stages":  # keep done marks of stages that stay
            old = {s["name"]: s for s in json.loads(order.stages or "[]")}
            new = [old.get(s["name"], s) for s in json.loads(values["stages"])]
            value = json.dumps(new, ensure_ascii=False)
        else:
            value = values[f]
        before = getattr(order, f)
        if before != value:
            changed[f] = [str(before) if before is not None else None, str(value) if value is not None else None]
            setattr(order, f, value)
    return changed


@router.post("/lab/orders", status_code=201)
def create_order(data: OrderInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "lab.manage")
    if data.patient_id is None:
        raise HTTPException(422, {"code": "invalid"})
    p = get_patient(db, user, data.patient_id)
    if data.client_key and (same := db.scalar(select(LabOrder).where(LabOrder.tenant_id == user.tenant_id,
                                                                    LabOrder.client_key == data.client_key))):
        return detail(db, user, same)  # a resend from a device that lost the answer: same order, not a new one
    check_refs(db, user, p.id, data)
    items = []
    for item_id in data.item_ids:
        item = db.get(TreatmentItem, item_id)
        plan = db.get(TreatmentPlan, item.plan_id) if item else None
        if not item or item.tenant_id != user.tenant_id or plan.patient_id != p.id or item.status != "planned":
            raise HTTPException(422, {"code": "bad_reference"})
        if item.lab_order_id:
            raise HTTPException(409, {"code": "already_ordered", "order_id": item.lab_order_id})
        items.append(item)
    proc = db.get(LibraryItem, data.procedure_id) if data.procedure_id else None
    pdata = json.loads(proc.data or "{}") if proc else {}
    teeth = clean_teeth(data.teeth or [i.tooth for i in items if i.tooth])
    if not teeth and not data.arch:
        raise HTTPException(422, {"code": "teeth_needed"})
    if not data.confirm_duplicate:  # same patient, same work, same teeth, still open
        for other in db.scalars(select(LabOrder).where(LabOrder.tenant_id == user.tenant_id, LabOrder.patient_id == p.id,
                                                       LabOrder.status.in_(OPEN))):
            same_work = (data.procedure_id and other.procedure_id == data.procedure_id) or other.work_type == data.work_type
            overlap = set(teeth.split(",")) & set(other.teeth.split(",")) - {""} or (data.arch and other.arch == data.arch)
            if same_work and overlap:
                raise HTTPException(409, {"code": "possible_duplicate", "order_id": other.id, "code_label": code(other)})
    unit, currency = service_cost(db, pdata)
    order = LabOrder(tenant_id=user.tenant_id, patient_id=p.id, number=next_number(db, user.tenant_id),
                     client_key=data.client_key, created_by=user.id, title="",
                     cost_agreed=data.cost_agreed if data.cost_agreed is not None else unit * max(len(items), 1),
                     currency=data.currency or currency)
    apply_fields(order, data, {"lab_id", "procedure_id", "plan_id", "appointment_id", "fit_appointment_id", "title",
                               "work_type", "arch", "material", "specs", "shade_system", "shades", "priority", "due_on",
                               "notes", "stages"})
    order.teeth = teeth
    order.doctor_id = data.doctor_id or (user.id if user.role == DOCTOR else None)
    order.title = order.title or (proc.name if proc else "")
    if not order.title:
        raise HTTPException(422, {"code": "title_needed"})
    if data.work_type == "other" and proc:
        order.work_type = guess_work_type(pdata.get("chart_code", ""), proc.name)
    if not data.plan_id and items:
        order.plan_id = items[0].plan_id
    db.add(order)
    try:
        db.flush()
    except IntegrityError:  # two devices took the same number at once: ask to try again
        db.rollback()
        raise HTTPException(409, {"code": "busy_retry"})
    for i in items:
        i.lab_order_id = order.id
    event(db, order, user, "created", "", to_status="draft", source="manual")
    audit(db, user, "lab.create", p.id, order_id=order.id, code=code(order))
    db.commit()
    return detail(db, user, order)


@router.get("/lab/orders")
def list_orders(status: str = "", lab_id: int | None = None, doctor_id: int | None = None, work_type: str = "",
                patient_id: int | None = None, q: str = Query(default="", max_length=100), date_from: date | None = None,
                date_to: date | None = None, closed: bool = False, user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    """Small filters run in the database; text search on number/patient/title. Closed orders only when asked."""
    require_permission(db, user, "lab.view")
    query = visible_orders(user)
    if status:
        query = query.where(LabOrder.status.in_(status.split(",")))
    elif not closed:
        query = query.where(LabOrder.status.in_(OPEN) | (LabOrder.updated_at >= datetime.now(timezone.utc) - timedelta(days=14)))
    for col, value in ((LabOrder.lab_id, lab_id), (LabOrder.doctor_id, doctor_id), (LabOrder.patient_id, patient_id)):
        if value is not None:
            query = query.where(col == value)
    if work_type:
        query = query.where(LabOrder.work_type == work_type)
    if date_from:
        query = query.where(func.coalesce(LabOrder.due_on, LabOrder.sent_on) >= date_from)
    if date_to:
        query = query.where(func.coalesce(LabOrder.due_on, LabOrder.sent_on) <= date_to)
    if q.strip():
        term = q.strip().upper().removeprefix("LAB-").lstrip("0")
        like = f"%{q.strip()}%"
        query = query.join(Patient, Patient.id == LabOrder.patient_id).where(
            (LabOrder.title.ilike(like)) | (Patient.name.ilike(like)) | (Patient.phone.ilike(like))
            | ((LabOrder.number == int(term)) if term.isdigit() else False))
    orders = list(db.scalars(query.order_by(LabOrder.id.desc()).limit(500)))
    lookups, today = lookups_for(db, orders), today_of(db, user)
    return [summary(o, lookups, today) for o in orders]


@router.get("/lab/orders/{order_id:int}")
def get_order_detail(order_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "lab.view")
    o = get_order(db, user, order_id)
    audit(db, user, "lab.view", o.patient_id, order_id=o.id)
    db.commit()
    return detail(db, user, o)


@router.post("/lab/orders/{order_id:int}")
def edit_order(order_id: int, data: OrderInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Technical details are fixed once the work is at the lab (a change then is a note or an adjustment request);
    dates, priority, lab and the try-in appointment can still change. Every change is in the history."""
    require_permission(db, user, "lab.manage")
    o = get_order(db, user, order_id)
    if o.status in ("fitted", "cancelled"):
        raise HTTPException(409, {"code": "order_closed"})
    check_refs(db, user, o.patient_id, data)
    fields = {"due_on", "priority", "fit_appointment_id", "notes", "stages"}
    if o.status in ("draft", "ready", "needs_adjustment", "remake"):
        fields |= {"lab_id", "doctor_id", "title", "work_type", "arch", "material", "specs", "shade_system", "shades",
                   "appointment_id"}
        if data.teeth or data.arch:
            o.teeth = clean_teeth(data.teeth) if data.teeth else o.teeth
    if o.status == "ready" and fields & {"material", "specs", "shades", "work_type"}:
        pass  # changing an approved draft sends it back for approval (below)
    if not data.title.strip():
        fields.discard("title")
    if data.doctor_id is None:
        fields.discard("doctor_id")
    changed = apply_fields(o, data, fields)
    if o.status == "ready" and changed.keys() & {"material", "specs", "shades", "work_type", "teeth", "arch"}:
        event(db, o, user, "status", "edited_after_approval", "ready", "draft")
        o.status, o.approved_by, o.approved_at = "draft", None, None
    if changed:
        event(db, o, user, "edit", "", changes=changed)
        audit(db, user, "lab.edit", o.patient_id, order_id=o.id, changes=changed)
    db.commit()
    return detail(db, user, o)


class QC(BaseModel):
    checks: dict[str, str] = Field(default_factory=dict)  # check → ok | fail | na
    result: str = "accept"                                  # accept | adjust | remake
    reason: str = Field(default="", max_length=300)
    note: str = Field(default="", max_length=1000)


class Move(BaseModel):
    to: str
    note: str = Field(default="", max_length=1000)
    sent_on: date | None = None
    due_on: date | None = None
    qc: QC | None = None
    responsible: str | None = None   # remake: who pays (lab | clinic | patient)
    remake_cost: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    appointment_id: int | None = None  # fitting visit, for the patient record


@router.post("/lab/orders/{order_id:int}/move")
def move_order(order_id: int, data: Move, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "lab.manage")
    o = get_order(db, user, order_id)
    if data.to not in MOVES.get(o.status, set()):
        raise HTTPException(409, {"code": "step_not_allowed", "status": o.status})
    if data.to in CLINICAL and not is_doctor(db, user):
        raise HTTPException(403, {"code": "doctor_only"})
    if data.to in ("needs_adjustment", "remake", "cancelled") and not (data.note.strip() or (data.qc and data.qc.reason.strip())):
        raise HTTPException(422, {"code": "reason_needed"})
    if data.qc:
        if data.qc.result not in ("accept", "adjust", "remake") or any(
                k not in QC_CHECKS or v not in ("ok", "fail", "na") for k, v in data.qc.checks.items()):
            raise HTTPException(422, {"code": "invalid"})
    today = today_of(db, user)
    before, info = o.status, {}
    if data.to == "ready":
        if not o.teeth and not o.arch:
            raise HTTPException(422, {"code": "teeth_needed"})
        o.approved_by, o.approved_at = user.id, datetime.now(timezone.utc)
    elif data.to == "at_lab":
        if not o.lab_id:
            raise HTTPException(422, {"code": "lab_needed"})
        lab = db.get(LibraryItem, o.lab_id)
        turnaround = json.loads(lab.data or "{}").get("turnaround_days")
        o.sent_on = data.sent_on or today
        if data.due_on:
            o.due_on = data.due_on
        elif before in ("needs_adjustment", "remake") or not o.due_on:
            o.due_on = o.sent_on + timedelta(days=int(turnaround)) if turnaround else o.due_on
        o.received_on = None
        info = {"sent_on": o.sent_on, "due_on": o.due_on}
    elif data.to == "received":
        o.received_on = today
        info = {"received_on": today, "due_on": o.due_on, "on_time": bool(o.due_on and today <= o.due_on)}
    elif data.to == "remake":
        if data.responsible not in RESPONSIBLE:
            raise HTTPException(422, {"code": "responsible_needed"})
        info = {"responsible": data.responsible, "cost": data.remake_cost,
                "reason": (data.qc.reason if data.qc else "") or data.note}
        o.attempt += 1
    elif data.to == "needs_adjustment":
        info = {"reason": (data.qc.reason if data.qc else "") or data.note}
    elif data.to == "fitted":
        o.fitted_on = today
        fit_visit = data.appointment_id
        if fit_visit is not None and not db.scalar(select(Appointment.id).where(
                Appointment.id == fit_visit, Appointment.tenant_id == user.tenant_id, Appointment.patient_id == o.patient_id)):
            raise HTTPException(422, {"code": "bad_reference"})
        from app.routers.plans import complete_with_chart
        now = datetime.now(timezone.utc)
        done = []
        for item in db.scalars(select(TreatmentItem).where(TreatmentItem.lab_order_id == o.id,
                                                           TreatmentItem.status == "planned")):
            plan = db.get(TreatmentPlan, item.plan_id)
            if plan.status == "accepted":
                complete_with_chart(db, item, user, now, fit_visit or o.fit_appointment_id)
                done.append(item.id)
            for task in db.scalars(select(CareTask).where(CareTask.item_id == item.id, CareTask.kind == "lab_order",
                                                          CareTask.status == "open")):
                task.status, task.done_at, task.done_by = "done", now, user.id
        info = {"completed_items": done}
    elif data.to == "cancelled":
        for item in db.scalars(select(TreatmentItem).where(TreatmentItem.lab_order_id == o.id,
                                                           TreatmentItem.status == "planned")):
            item.lab_order_id = None  # the procedure can be ordered again
    if data.qc:
        event(db, o, user, "qc", data.qc.note, before, data.to, checks=data.qc.checks, result=data.qc.result,
              reason=data.qc.reason, stage=before)
    o.status = data.to
    event(db, o, user, "status", data.note.strip(), before, data.to, **info)
    audit(db, user, "lab.move", o.patient_id, order_id=o.id, before=before, after=data.to)
    db.commit()
    return detail(db, user, o)


class StageMark(BaseModel):
    index: int = Field(ge=0, le=11)
    done: bool


@router.post("/lab/orders/{order_id:int}/stages")
def mark_stage(order_id: int, data: StageMark, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "lab.manage")
    o = get_order(db, user, order_id)
    stages = json.loads(o.stages or "[]")
    if data.index >= len(stages):
        raise HTTPException(422, {"code": "invalid"})
    stage = stages[data.index]
    stage["done_at"] = datetime.now(timezone.utc).isoformat() if data.done else None
    stage["done_by"] = user.id if data.done else None
    o.stages = json.dumps(stages, ensure_ascii=False)
    event(db, o, user, "stage", stage["name"], done=data.done)
    db.commit()
    return detail(db, user, o)


class Note(BaseModel):
    note: str = Field(min_length=1, max_length=1000)


@router.post("/lab/orders/{order_id:int}/notes")
def add_note(order_id: int, data: Note, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "lab.manage")
    o = get_order(db, user, order_id)
    event(db, o, user, "note", data.note.strip())
    db.commit()
    return detail(db, user, o)


class Costs(BaseModel):
    agreed: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    actual: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    extra: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    currency: str | None = None
    note: str = Field(default="", max_length=300)


@router.post("/lab/orders/{order_id:int}/costs")
def set_costs(order_id: int, data: Costs, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Recorded figures only (ready for the finance phase): nothing here becomes a debt or an expense."""
    require_permission(db, user, "lab.costs")
    o = get_order(db, user, order_id)
    if data.currency and data.currency not in ("SDG", "USD"):
        raise HTTPException(422, {"code": "invalid"})
    changed = {}
    for field, value in (("cost_agreed", data.agreed), ("cost_actual", data.actual), ("cost_extra", data.extra),
                         ("currency", data.currency)):
        if value is not None and getattr(o, field) != value:
            changed[field] = [money(getattr(o, field)), money(value)]
            setattr(o, field, value)
    if changed:
        event(db, o, user, "cost", data.note.strip(), changes=changed)
        audit(db, user, "lab.costs", o.patient_id, order_id=o.id, changes=changed)
    db.commit()
    return detail(db, user, o)


# ---- alerts, figures, statement -------------------------------------------------------------------------

@router.get("/lab/alerts")
def alerts(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Computed when asked (no background checks): late work, try-ins coming without the work, received work
    without a try-in booked, drafts waiting for the doctor."""
    require_permission(db, user, "lab.view")
    today = today_of(db, user)
    orders = list(db.scalars(visible_orders(user).where(LabOrder.status.in_(OPEN))))
    lookups = lookups_for(db, orders)
    rows = [summary(o, lookups, today) for o in orders]
    mine = (lambda r: r["doctor_id"] == user.id) if user.role == DOCTOR else (lambda r: True)
    return {
        "late": [r for r in rows if r["late"]],
        "fit_soon_not_received": [r for r in rows if r["fit_soon_not_received"]],
        "received_no_fit": [r for r in rows if r["status"] in ("received", "try_in") and not r["fit_appointment_id"]],
        "drafts": [r for r in rows if r["status"] == "draft" and mine(r)],
        "urgent": [r for r in rows if r["priority"] == "urgent"],
    }


def period_events(db: Session, user: User, date_from: date, date_to: date) -> tuple[list[LabOrder], list[LabEvent]]:
    orders = list(db.scalars(visible_orders(user).where(
        func.coalesce(LabOrder.sent_on, func.date(LabOrder.created_at)) >= date_from,
        func.coalesce(LabOrder.sent_on, func.date(LabOrder.created_at)) <= date_to)))
    events = list(db.scalars(select(LabEvent).where(LabEvent.order_id.in_([o.id for o in orders]))
                             .order_by(LabEvent.id))) if orders else []
    return orders, events


@router.get("/lab/stats")
def stats(date_from: date | None = None, date_to: date | None = None, user: User = Depends(current_user),
          db: Session = Depends(get_db)):
    """Lab performance from real records: each send→receive is one delivery (remakes count again)."""
    require_permission(db, user, "lab.costs")
    today = today_of(db, user)
    date_to = date_to or today
    date_from = date_from or date_to - timedelta(days=90)
    orders, events = period_events(db, user, date_from, date_to)
    by_order = defaultdict(list)
    for e in events:
        by_order[e.order_id].append(e)
    labs = names(db, LibraryItem, (o.lab_id for o in orders))

    def blank():
        return {"orders": 0, "deliveries": 0, "days": [], "on_time": 0, "late": 0, "remakes": 0, "adjustments": 0,
                "reasons": defaultdict(int), "costs": defaultdict(Decimal), "cost_orders": defaultdict(int),
                "remake_costs": defaultdict(lambda: defaultdict(Decimal))}
    per_lab, per_type, total = defaultdict(blank), defaultdict(blank), blank()
    for o in orders:
        targets = (per_lab[o.lab_id or 0], per_type[o.work_type], total)
        sent = None
        for t in targets:
            t["orders"] += 1
            if o.status != "cancelled":
                t["costs"][o.currency] += (o.cost_actual if o.cost_actual is not None else o.cost_agreed) + o.cost_extra
                t["cost_orders"][o.currency] += 1
        for e in by_order[o.id]:
            d = json.loads(e.data or "{}")
            if e.kind != "status":
                continue
            if e.to_status == "at_lab":
                sent = date.fromisoformat(d["sent_on"]) if d.get("sent_on") else as_utc(e.at).date()
            elif e.to_status == "received" and sent:
                received = date.fromisoformat(d["received_on"]) if d.get("received_on") else as_utc(e.at).date()
                due = date.fromisoformat(d["due_on"]) if d.get("due_on") else None
                for t in targets:
                    t["deliveries"] += 1
                    t["days"].append((received - sent).days)
                    t["on_time" if (due is None or received <= due) else "late"] += 1
                sent = None
            elif e.to_status in ("remake", "needs_adjustment"):
                for t in targets:
                    t["remakes" if e.to_status == "remake" else "adjustments"] += 1
                    t["reasons"][(d.get("reason") or e.note or "—").strip()[:80]] += 1
                    if e.to_status == "remake" and d.get("cost"):
                        t["remake_costs"][o.currency][d.get("responsible", "")] += Decimal(str(d["cost"]))
        if o.status in AWAY and o.due_on and o.due_on < today:  # still out and already late
            for t in targets:
                t["late"] += 1

    def view(t):
        delivered = t["deliveries"]
        return {"orders": t["orders"], "deliveries": delivered,
                "avg_days": round(sum(t["days"]) / len(t["days"]), 1) if t["days"] else None,
                "on_time_pct": round(100 * t["on_time"] / delivered) if delivered else None,
                "late_pct": round(100 * t["late"] / max(delivered + 0, 1)) if (delivered or t["late"]) else None,
                "remake_pct": round(100 * t["remakes"] / t["orders"]) if t["orders"] else None,
                "remakes": t["remakes"], "adjustments": t["adjustments"],
                "reasons": sorted(({"reason": k, "count": v} for k, v in t["reasons"].items()), key=lambda r: -r["count"]),
                "costs": {c: str(v) for c, v in t["costs"].items()},
                "avg_cost": {c: str((v / t["cost_orders"][c]).quantize(Decimal("0.01"))) for c, v in t["costs"].items()
                             if t["cost_orders"][c]},
                "remake_costs": {c: {k: str(v) for k, v in r.items()} for c, r in t["remake_costs"].items()}}
    return {"date_from": date_from.isoformat(), "date_to": date_to.isoformat(), "total": view(total),
            "labs": [{"lab_id": k or None, "lab_name": labs.get(k, ""), **view(v)} for k, v in per_lab.items()],
            "work_types": [{"work_type": k, **view(v)} for k, v in per_type.items()]}


@router.get("/lab/statement")
def statement(lab_id: int, date_from: date, date_to: date, user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    """Works and recorded costs with one lab over a period (printable). Figures only, no balances."""
    require_permission(db, user, "lab.costs")
    lab = db.get(LibraryItem, lab_id)
    if not lab or lab.tenant_id != user.tenant_id or lab.kind != "lab":
        raise HTTPException(404, "Not found")
    orders, _ = period_events(db, user, date_from, date_to)
    orders = [o for o in orders if o.lab_id == lab_id]
    lookups, today = lookups_for(db, orders), today_of(db, user)
    totals = defaultdict(Decimal)
    rows = []
    for o in sorted(orders, key=lambda o: o.number):
        cost = (o.cost_actual if o.cost_actual is not None else o.cost_agreed) + o.cost_extra
        if o.status != "cancelled":
            totals[o.currency] += cost
        rows.append({**summary(o, lookups, today), "cost": str(cost), "currency": o.currency,
                     "cost_is_actual": o.cost_actual is not None})
    return {"lab": {"id": lab.id, "name": lab.name}, "date_from": date_from.isoformat(), "date_to": date_to.isoformat(),
            "orders": rows, "totals": {c: str(v) for c, v in totals.items()}}

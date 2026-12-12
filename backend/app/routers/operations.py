"""Phase 5 — operations: inventory (stock by batch with expiry, automatic use when a procedure is done, shortage and
expiry warnings, simple forecast), staff tasks, and staff attendance.

Stock never goes below zero: a procedure that needs more than is left uses what there is and records the shortage, so
the clinic sees it instead of a silent negative number. Every stock change is a movement row that is never edited.
"""
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db, get_in_tenant
from app.models import (OWNER, Attendance, LibraryItem, ProcedureSupply, StaffTask, StockBatch, StockItem, StockMove, Tenant,
                        TreatmentItem, User)
from app.permissions import require_permission, user_permissions
from app.routers.lab import names, today_of

router = APIRouter(prefix="/api")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731
q2 = lambda x: Decimal(x or 0).quantize(Decimal("0.01"))  # noqa: E731
EXPIRY_WARN_DAYS = 60
FORECAST_DAYS = 60


# ---- inventory ----------------------------------------------------------------------------------------

def stock_of(db: Session, tenant_id: int, item_ids=None) -> dict[int, Decimal]:
    query = select(StockBatch.item_id, func.sum(StockBatch.quantity)).where(StockBatch.tenant_id == tenant_id).group_by(StockBatch.item_id)
    if item_ids is not None:
        query = query.where(StockBatch.item_id.in_(list(item_ids) or [0]))
    return {i: q or Decimal(0) for i, q in db.execute(query)}


def take(db: Session, user: User, item: StockItem, qty: Decimal, kind: str, reason: str = "",
         treatment_item_id: int | None = None) -> Decimal:
    """Removes qty from the batches that expire first (expired ones are never used for patients). Returns shortage."""
    today = today_of(db, user)
    left = qty
    batches = db.scalars(select(StockBatch).where(StockBatch.item_id == item.id, StockBatch.quantity > 0)
                         .order_by(StockBatch.expiry_date.is_(None), StockBatch.expiry_date, StockBatch.id)).all()
    for b in batches:
        if left <= 0:
            break
        if kind in ("use", "auto") and b.expiry_date and b.expiry_date < today:
            continue
        part = min(b.quantity, left)
        b.quantity -= part
        left -= part
        db.add(StockMove(tenant_id=user.tenant_id, item_id=item.id, batch_id=b.id, kind=kind, quantity=-part, reason=reason,
                         treatment_item_id=treatment_item_id, by=user.id))
    if left > 0:
        db.add(StockMove(tenant_id=user.tenant_id, item_id=item.id, kind=kind, quantity=Decimal(0), shortage=left, reason=reason,
                         treatment_item_id=treatment_item_id, by=user.id))
    return left


def consume_for_procedure(db: Session, user: User, item: TreatmentItem) -> list[dict]:
    """Called when a plan item is marked done: takes the procedure's supplies from stock. Never blocks the clinical
    record; shortages are recorded and shown as alerts."""
    if not item.procedure_id:
        return []
    out = []
    qty_teeth = 1
    for sup in db.scalars(select(ProcedureSupply).where(ProcedureSupply.tenant_id == user.tenant_id,
                                                        ProcedureSupply.procedure_id == item.procedure_id)):
        st = db.get(StockItem, sup.item_id)
        if not st or not st.active:
            continue
        short = take(db, user, st, sup.quantity * qty_teeth, "auto", item.name, item.id)
        out.append({"item": st.name, "quantity": str(sup.quantity), "shortage": str(short)})
    return out


class ItemInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    category: str = Field(default="", max_length=60)
    unit: str = Field(default="", max_length=30)
    code: str = Field(default="", max_length=60)
    supplier: str = Field(default="", max_length=150)
    location: str = Field(default="", max_length=100)
    reorder_level: Decimal = Field(default=Decimal(0), ge=0, max_digits=12, decimal_places=2)
    unit_cost: Decimal = Field(default=Decimal(0), ge=0, max_digits=14, decimal_places=2)
    tracks_expiry: bool = False
    active: bool = True


def item_rows(db: Session, user: User, items: list[StockItem]) -> list[dict]:
    """Items with stock, expiry and a simple forecast (average daily use over the last 60 days)."""
    today = today_of(db, user)
    ids = [i.id for i in items]
    stock = stock_of(db, user.tenant_id, ids)
    since = datetime.now(timezone.utc) - timedelta(days=FORECAST_DAYS)
    used = dict(db.execute(select(StockMove.item_id, -func.sum(StockMove.quantity)).where(
        StockMove.tenant_id == user.tenant_id, StockMove.item_id.in_(ids or [0]), StockMove.kind.in_(("use", "auto")),
        StockMove.at >= since).group_by(StockMove.item_id)).all())
    short = dict(db.execute(select(StockMove.item_id, func.sum(StockMove.shortage)).where(
        StockMove.tenant_id == user.tenant_id, StockMove.item_id.in_(ids or [0]), StockMove.shortage > 0,
        StockMove.at >= since).group_by(StockMove.item_id)).all())
    exp_rows = db.execute(select(StockBatch.item_id, StockBatch.expiry_date, StockBatch.quantity).where(
        StockBatch.tenant_id == user.tenant_id, StockBatch.item_id.in_(ids or [0]), StockBatch.quantity > 0,
        StockBatch.expiry_date.is_not(None)).order_by(StockBatch.expiry_date)).all()
    soonest: dict[int, tuple] = {}
    expired: dict[int, Decimal] = {}
    for i, d, qn in exp_rows:
        soonest.setdefault(i, (d, qn))
        if d < today:
            expired[i] = expired.get(i, Decimal(0)) + qn
    can_cost = user.role == OWNER or "finance.view" in user_permissions(db, user) or "lab.costs" in user_permissions(db, user)
    out = []
    for it in items:
        qty = stock.get(it.id, Decimal(0))
        daily = (used.get(it.id) or Decimal(0)) / FORECAST_DAYS
        days_left = int(qty / daily) if daily > 0 else None
        exp = soonest.get(it.id)
        alerts = []
        if qty <= it.reorder_level:
            alerts.append("low")
        if days_left is not None and days_left < 14 and "low" not in alerts:
            alerts.append("running_out")
        if expired.get(it.id):
            alerts.append("expired")
        elif exp and (exp[0] - today).days <= EXPIRY_WARN_DAYS:
            alerts.append("expiring")
        if short.get(it.id):
            alerts.append("shortage")
        out.append({"id": it.id, "name": it.name, "category": it.category, "unit": it.unit, "code": it.code, "supplier": it.supplier,
                    "location": it.location, "reorder_level": str(q2(it.reorder_level)), "tracks_expiry": it.tracks_expiry,
                    "active": it.active, "stock": str(q2(qty)), "daily_use": str(q2(daily)), "days_left": days_left,
                    "next_expiry": exp[0].isoformat() if exp else None, "expired_qty": str(q2(expired.get(it.id, 0))),
                    "shortage_60d": str(q2(short.get(it.id, 0))), "alerts": alerts,
                    "suggest_order": str(q2(max(Decimal(0), it.reorder_level * 2 + daily * 30 - qty))) if ("low" in alerts or "running_out" in alerts) else None,
                    **({"unit_cost": str(q2(it.unit_cost)), "value": str(q2(qty * it.unit_cost))} if can_cost else {})})
    return out


@router.get("/stock/items")
def list_items(all: bool = False, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "inventory.view")
    query = select(StockItem).where(StockItem.tenant_id == user.tenant_id)
    if not all:
        query = query.where(StockItem.active.is_(True))
    return item_rows(db, user, list(db.scalars(query.order_by(StockItem.category, StockItem.name))))


@router.post("/stock/items", status_code=201)
def add_item(data: ItemInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "inventory.manage")
    it = StockItem(tenant_id=user.tenant_id, **{k: (v.strip() if isinstance(v, str) else v) for k, v in data.model_dump().items()})
    db.add(it)
    db.flush()
    audit(db, user, "stock.item_add", it.id, name=it.name)
    db.commit()
    return item_rows(db, user, [it])[0]


@router.post("/stock/items/{item_id:int}")
def edit_item(item_id: int, data: ItemInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "inventory.manage")
    it = get_in_tenant(db, StockItem, item_id, user)
    for k, v in data.model_dump().items():
        setattr(it, k, v.strip() if isinstance(v, str) else v)
    audit(db, user, "stock.item_edit", it.id, name=it.name)
    db.commit()
    return item_rows(db, user, [it])[0]


class ReceiveInput(BaseModel):
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    lot: str = Field(default="", max_length=60)
    expiry_date: date | None = None
    unit_cost: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)
    note: str = Field(default="", max_length=300)


@router.post("/stock/items/{item_id:int}/receive")
def receive(item_id: int, data: ReceiveInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "inventory.manage")
    it = get_in_tenant(db, StockItem, item_id, user)
    if it.tracks_expiry and not data.expiry_date:
        raise HTTPException(422, {"code": "expiry_needed"})
    if data.expiry_date and data.expiry_date < today_of(db, user):
        raise HTTPException(422, {"code": "already_expired"})
    cost = data.unit_cost if data.unit_cost is not None else it.unit_cost
    b = StockBatch(tenant_id=user.tenant_id, item_id=it.id, lot=data.lot.strip(), expiry_date=data.expiry_date, quantity=data.quantity,
                   received_qty=data.quantity, unit_cost=cost)
    db.add(b)
    db.flush()
    if data.unit_cost is not None:
        it.unit_cost = data.unit_cost
    db.add(StockMove(tenant_id=user.tenant_id, item_id=it.id, batch_id=b.id, kind="receive", quantity=data.quantity,
                     reason=data.note.strip(), by=user.id))
    audit(db, user, "stock.receive", it.id, quantity=str(data.quantity), lot=b.lot)
    db.commit()
    return item_rows(db, user, [it])[0]


class OutInput(BaseModel):
    kind: str                       # use | waste | expired | adjust
    quantity: Decimal = Field(max_digits=12, decimal_places=2)   # adjust may be + or −; others > 0
    reason: str = Field(default="", max_length=300)
    batch_id: int | None = None


@router.post("/stock/items/{item_id:int}/move")
def move(item_id: int, data: OutInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Manual use, waste, removal of expired stock, or a count correction (adjust, with a reason)."""
    require_permission(db, user, "inventory.manage")
    it = get_in_tenant(db, StockItem, item_id, user)
    if data.kind not in ("use", "waste", "expired", "adjust") or data.quantity == 0:
        raise HTTPException(422, {"code": "invalid"})
    if data.kind in ("waste", "adjust", "expired") and len(data.reason.strip()) < 3:
        raise HTTPException(422, {"code": "reason_needed"})
    stock = stock_of(db, user.tenant_id, [it.id]).get(it.id, Decimal(0))
    if data.kind == "adjust" and data.quantity > 0:
        b = StockBatch(tenant_id=user.tenant_id, item_id=it.id, lot="adjust", quantity=data.quantity, received_qty=data.quantity,
                       unit_cost=it.unit_cost)
        db.add(b)
        db.flush()
        db.add(StockMove(tenant_id=user.tenant_id, item_id=it.id, batch_id=b.id, kind="adjust", quantity=data.quantity,
                         reason=data.reason.strip(), by=user.id))
    else:
        qty = abs(data.quantity)
        if data.quantity < 0 and data.kind != "adjust":
            raise HTTPException(422, {"code": "invalid"})
        if qty > stock:
            raise HTTPException(422, {"code": "not_enough_stock", "stock": str(stock)})
        if data.kind == "expired":
            # remove exactly from the expired batches
            left = qty
            for b in db.scalars(select(StockBatch).where(StockBatch.item_id == it.id, StockBatch.quantity > 0,
                                                         StockBatch.expiry_date < today_of(db, user)).order_by(StockBatch.expiry_date)):
                part = min(b.quantity, left)
                b.quantity -= part
                left -= part
                db.add(StockMove(tenant_id=user.tenant_id, item_id=it.id, batch_id=b.id, kind="expired", quantity=-part,
                                 reason=data.reason.strip(), by=user.id))
                if left <= 0:
                    break
            if left > 0:
                raise HTTPException(422, {"code": "not_expired"})
        else:
            take(db, user, it, qty, data.kind, data.reason.strip())
    audit(db, user, f"stock.{data.kind}", it.id, quantity=str(data.quantity), reason=data.reason.strip())
    db.commit()
    return item_rows(db, user, [it])[0]


@router.get("/stock/items/{item_id:int}")
def item_detail(item_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "inventory.view")
    it = get_in_tenant(db, StockItem, item_id, user)
    batches = db.scalars(select(StockBatch).where(StockBatch.item_id == it.id, StockBatch.quantity > 0)
                         .order_by(StockBatch.expiry_date.is_(None), StockBatch.expiry_date))
    moves = list(db.scalars(select(StockMove).where(StockMove.item_id == it.id).order_by(StockMove.id.desc()).limit(100)))
    who = names(db, User, {m.by for m in moves})
    procs = db.execute(select(ProcedureSupply.procedure_id, LibraryItem.name, ProcedureSupply.quantity).join(
        LibraryItem, LibraryItem.id == ProcedureSupply.procedure_id).where(ProcedureSupply.item_id == it.id)).all()
    return item_rows(db, user, [it])[0] | {
        "batches": [{"id": b.id, "lot": b.lot, "expiry_date": b.expiry_date.isoformat() if b.expiry_date else None,
                     "quantity": str(q2(b.quantity)), "received_at": iso(b.received_at)} for b in batches],
        "moves": [{"kind": m.kind, "quantity": str(q2(m.quantity)), "shortage": str(q2(m.shortage)), "reason": m.reason,
                   "by": who.get(m.by, ""), "at": iso(m.at)} for m in moves],
        "used_by": [{"procedure_id": p, "procedure": n, "quantity": str(q2(qn))} for p, n, qn in procs]}


class SupplyInput(BaseModel):
    supplies: list[dict] = Field(default_factory=list, max_length=30)   # [{item_id, quantity}]


@router.get("/stock/procedures")
def procedure_supplies(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Every active procedure with what it uses from stock."""
    require_permission(db, user, "inventory.view")
    procs = db.execute(select(LibraryItem.id, LibraryItem.name).where(LibraryItem.tenant_id == user.tenant_id,
                                                                     LibraryItem.kind == "procedure", LibraryItem.active.is_(True))
                       .order_by(LibraryItem.name)).all()
    rows = db.execute(select(ProcedureSupply.procedure_id, ProcedureSupply.item_id, StockItem.name, StockItem.unit, ProcedureSupply.quantity)
                      .join(StockItem, StockItem.id == ProcedureSupply.item_id).where(ProcedureSupply.tenant_id == user.tenant_id)).all()
    by: dict[int, list] = {}
    for p, i, n, u, qn in rows:
        by.setdefault(p, []).append({"item_id": i, "name": n, "unit": u, "quantity": str(q2(qn))})
    return [{"id": p, "name": n, "supplies": by.get(p, [])} for p, n in procs]


@router.post("/stock/procedures/{procedure_id:int}")
def set_procedure_supplies(procedure_id: int, data: SupplyInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "inventory.manage")
    proc = get_in_tenant(db, LibraryItem, procedure_id, user)
    if proc.kind != "procedure":
        raise HTTPException(422, {"code": "not_procedure"})
    clean = {}
    for row in data.supplies:
        try:
            iid, qty = int(row["item_id"]), Decimal(str(row["quantity"]))
        except (KeyError, ValueError, ArithmeticError):
            raise HTTPException(422, {"code": "invalid"})
        if qty <= 0 or qty > 10000:
            raise HTTPException(422, {"code": "invalid"})
        get_in_tenant(db, StockItem, iid, user)
        clean[iid] = qty
    for old in db.scalars(select(ProcedureSupply).where(ProcedureSupply.tenant_id == user.tenant_id, ProcedureSupply.procedure_id == proc.id)):
        db.delete(old)
    db.flush()
    for iid, qty in clean.items():
        db.add(ProcedureSupply(tenant_id=user.tenant_id, procedure_id=proc.id, item_id=iid, quantity=qty))
    audit(db, user, "stock.procedure_supplies", proc.id, items={str(k): str(v) for k, v in clean.items()})
    db.commit()
    return {"ok": True}


def inventory_alerts(db: Session, user: User) -> dict:
    rows = item_rows(db, user, list(db.scalars(select(StockItem).where(StockItem.tenant_id == user.tenant_id, StockItem.active.is_(True)))))
    pick = lambda code: [{"id": r["id"], "name": r["name"], "stock": r["stock"], "unit": r["unit"]} for r in rows if code in r["alerts"]]  # noqa: E731
    return {"low": pick("low") + pick("running_out"), "expiring": pick("expiring"), "expired": pick("expired"), "shortage": pick("shortage")}


# ---- staff tasks --------------------------------------------------------------------------------------

class TaskInput(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    details: str = Field(default="", max_length=1000)
    assignee_id: int | None = None
    due_on: date | None = None
    priority: str = "normal"


def task_view(x: StaffTask, who: dict) -> dict:
    return {"id": x.id, "title": x.title, "details": x.details, "assignee_id": x.assignee_id, "assignee": who.get(x.assignee_id, ""),
            "due_on": x.due_on.isoformat() if x.due_on else None, "priority": x.priority, "status": x.status, "note": x.note,
            "created_by": who.get(x.created_by, ""), "created_at": iso(x.created_at), "done_by": who.get(x.done_by, ""), "done_at": iso(x.done_at)}


@router.get("/tasks")
def list_tasks(scope_: str = Query(default="mine", alias="scope"), status: str = "open", user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    """scope=mine (assigned to me) or all (needs tasks.manage)."""
    query = select(StaffTask).where(StaffTask.tenant_id == user.tenant_id)
    if scope_ == "all":
        require_permission(db, user, "tasks.manage")
    else:
        query = query.where(StaffTask.assignee_id == user.id)
    if status:
        query = query.where(StaffTask.status.in_(status.split(",")))
    rows = list(db.scalars(query.order_by(StaffTask.status, StaffTask.due_on.is_(None), StaffTask.due_on, StaffTask.id.desc()).limit(300)))
    who = names(db, User, {r.assignee_id for r in rows} | {r.created_by for r in rows} | {r.done_by for r in rows})
    return [task_view(r, who) for r in rows]


@router.post("/tasks", status_code=201)
def add_task(data: TaskInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    assignee = data.assignee_id or user.id
    if assignee != user.id:
        require_permission(db, user, "tasks.manage")
        target = get_in_tenant(db, User, assignee, user)
        if not target.active:
            raise HTTPException(422, {"code": "inactive_user"})
    if data.priority not in ("normal", "high"):
        raise HTTPException(422, {"code": "invalid"})
    x = StaffTask(tenant_id=user.tenant_id, title=data.title.strip(), details=data.details.strip(), assignee_id=assignee,
                  due_on=data.due_on, priority=data.priority, created_by=user.id)
    db.add(x)
    db.flush()
    audit(db, user, "task.add", x.id, assignee=assignee)
    db.commit()
    return task_view(x, names(db, User, [x.assignee_id, x.created_by]))


class TaskDone(BaseModel):
    status: str                 # done | open | cancelled
    note: str = Field(default="", max_length=500)


@router.post("/tasks/{task_id:int}/status")
def task_status(task_id: int, data: TaskDone, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The assignee closes their own task; whoever may manage tasks can close, reopen or cancel any task."""
    x = get_in_tenant(db, StaffTask, task_id, user)
    manager = user.role == OWNER or "tasks.manage" in user_permissions(db, user) or x.created_by == user.id
    if x.assignee_id != user.id and not manager:
        raise HTTPException(403, "Permission denied")
    if data.status not in ("done", "open", "cancelled") or (data.status == "cancelled" and not manager):
        raise HTTPException(422, {"code": "invalid"})
    x.status, x.note = data.status, data.note.strip() or x.note
    x.done_by, x.done_at = (user.id, datetime.now(timezone.utc)) if data.status == "done" else (None, None)
    audit(db, user, f"task.{data.status}", x.id)
    db.commit()
    return task_view(x, names(db, User, [x.assignee_id, x.created_by, x.done_by]))


# ---- attendance ---------------------------------------------------------------------------------------

def att_view(a: Attendance, who: dict | None = None) -> dict:
    hours = None
    if a.check_in and a.check_out:
        hours = round((as_utc(a.check_out) - as_utc(a.check_in)).total_seconds() / 3600, 2)
    return {"id": a.id, "user_id": a.user_id, "name": (who or {}).get(a.user_id, ""), "day": a.day.isoformat(), "check_in": iso(a.check_in),
            "check_out": iso(a.check_out), "hours": hours, "status": a.status, "note": a.note, "edited": a.edited_by is not None}


@router.get("/attendance/me")
def my_attendance(user: User = Depends(current_user), db: Session = Depends(get_db)):
    today = today_of(db, user)
    a = db.scalar(select(Attendance).where(Attendance.tenant_id == user.tenant_id, Attendance.user_id == user.id, Attendance.day == today))
    return {"day": today.isoformat(), "record": att_view(a) if a else None}


@router.post("/attendance/check")
def check(action: str = Query(pattern="^(in|out)$"), user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Check in once a day; check out after checking in (a second check-out updates the time)."""
    today = today_of(db, user)
    now = datetime.now(timezone.utc)
    a = db.scalar(select(Attendance).where(Attendance.tenant_id == user.tenant_id, Attendance.user_id == user.id, Attendance.day == today))
    if action == "in":
        if a and a.check_in:
            raise HTTPException(409, {"code": "already_in"})
        if not a:
            a = Attendance(tenant_id=user.tenant_id, user_id=user.id, day=today)
            db.add(a)
        a.check_in, a.status = now, "present"
    else:
        if not a or not a.check_in:
            raise HTTPException(409, {"code": "not_in"})
        a.check_out = now
    db.commit()
    return {"day": today.isoformat(), "record": att_view(a)}


@router.get("/attendance")
def attendance_report(date_from: date | None = None, date_to: date | None = None, user_id: int | None = None,
                      user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Everyone's attendance (attendance.view) or just mine. Shows working days without a record as missing."""
    everyone = user.role == OWNER or "attendance.view" in user_permissions(db, user)
    today = today_of(db, user)
    d1, d2 = date_from or today.replace(day=1), date_to or today
    if d2 < d1 or (d2 - d1).days > 62:
        raise HTTPException(422, {"code": "period"})
    query = select(Attendance).where(Attendance.tenant_id == user.tenant_id, Attendance.day >= d1, Attendance.day <= d2)
    if not everyone:
        query = query.where(Attendance.user_id == user.id)
    elif user_id:
        query = query.where(Attendance.user_id == user_id)
    rows = list(db.scalars(query.order_by(Attendance.day.desc(), Attendance.user_id)))
    staff = db.execute(select(User.id, User.full_name, User.role).where(User.tenant_id == user.tenant_id, User.active.is_(True))
                       .order_by(User.id)).all() if everyone else [(user.id, user.full_name, user.role)]
    who = {i: n for i, n, _ in staff} | names(db, User, {r.user_id for r in rows})
    summary = []
    for i, n, role in staff:
        mine = [r for r in rows if r.user_id == i]
        hours = sum(att_view(r)["hours"] or 0 for r in mine)
        summary.append({"user_id": i, "name": n, "role": role, "days_present": sum(r.status == "present" and r.check_in is not None for r in mine),
                        "days_absent": sum(r.status == "absent" for r in mine), "days_leave": sum(r.status == "leave" for r in mine),
                        "hours": round(hours, 1), "open_days": sum(r.check_in is not None and r.check_out is None and r.day < today for r in mine)})
    return {"from": d1.isoformat(), "to": d2.isoformat(), "summary": summary, "rows": [att_view(r, who) for r in rows]}


class AttendanceFix(BaseModel):
    user_id: int
    day: date
    status: str = "present"
    check_in: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")    # clinic time
    check_out: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    note: str = Field(max_length=300)


@router.post("/attendance/fix")
def fix_attendance(data: AttendanceFix, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Owner corrects or records a day (forgot to check out, leave, absence). Needs a note; audited."""
    if user.role != OWNER:
        raise HTTPException(403, "Permission denied")
    if data.status not in ("present", "absent", "leave") or len(data.note.strip()) < 3:
        raise HTTPException(422, {"code": "reason_needed"})
    get_in_tenant(db, User, data.user_id, user)
    tz = ZoneInfo(db.get(Tenant, user.tenant_id).timezone)
    at = lambda hhmm: datetime.combine(data.day, time.fromisoformat(hhmm), tz).astimezone(timezone.utc) if hhmm else None  # noqa: E731
    a = db.scalar(select(Attendance).where(Attendance.tenant_id == user.tenant_id, Attendance.user_id == data.user_id, Attendance.day == data.day))
    before = att_view(a) if a else None
    if not a:
        a = Attendance(tenant_id=user.tenant_id, user_id=data.user_id, day=data.day)
        db.add(a)
    a.status, a.note, a.edited_by = data.status, data.note.strip(), user.id
    a.check_in, a.check_out = (at(data.check_in), at(data.check_out)) if data.status == "present" else (None, None)
    if a.check_in and a.check_out and a.check_out <= a.check_in:
        raise HTTPException(422, {"code": "times"})
    db.flush()
    audit(db, user, "attendance.fix", data.user_id, day=data.day.isoformat(), before=before, after=att_view(a))
    db.commit()
    return att_view(a)

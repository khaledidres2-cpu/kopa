"""Links between clinical records, shared by the chart and the treatment plans:
an approved action updates everything connected to it, once, with the doctor's approval kept."""
import json
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CareTask, LibraryItem, Tenant, ToothFinding, TreatmentItem, TreatmentPlan, User
from app.subscription import clinic_today


def procedure_data(db: Session, item: TreatmentItem) -> tuple[LibraryItem | None, dict]:
    proc = db.get(LibraryItem, item.procedure_id) if item.procedure_id else None
    return proc, (json.loads(proc.data) if proc else {})


def add_task(db: Session, item: TreatmentItem, patient_id: int, kind: str, title: str, ref_id: int | None = None,
             due=None) -> None:
    # never prepare the same draft twice for the same item
    if db.scalar(select(CareTask.id).where(CareTask.tenant_id == item.tenant_id, CareTask.item_id == item.id,
                                           CareTask.kind == kind,
                                           CareTask.ref_id.is_(None) if ref_id is None else CareTask.ref_id == ref_id)):
        return
    db.add(CareTask(tenant_id=item.tenant_id, patient_id=patient_id, item_id=item.id, kind=kind, title=title,
                    ref_id=ref_id, due_date=due))


def prepare_before(db: Session, item: TreatmentItem, patient_id: int) -> None:
    """When a plan is accepted: consent to sign and lab work to order, prepared as drafts."""
    proc, data = procedure_data(db, item)
    where = f" — {item.tooth}" if item.tooth else ""
    if data.get("consent_id"):
        consent = db.get(LibraryItem, data["consent_id"])
        if consent:
            add_task(db, item, patient_id, "consent", f"{consent.name}: {item.name}{where}", consent.id)
    if data.get("needs_lab"):
        add_task(db, item, patient_id, "lab_order", f"{item.name}{where}")


def prepare_after(db: Session, item: TreatmentItem, patient_id: int) -> None:
    """When a procedure is completed: aftercare instructions to give and a follow-up visit to book."""
    proc, data = procedure_data(db, item)
    where = f" — {item.tooth}" if item.tooth else ""
    if data.get("instruction_id"):
        instruction = db.get(LibraryItem, data["instruction_id"])
        if instruction:
            add_task(db, item, patient_id, "instruction", f"{instruction.name}{where}", instruction.id)
    if data.get("follow_up_days"):
        tenant = db.get(Tenant, item.tenant_id)
        add_task(db, item, patient_id, "follow_up", f"{item.name}{where}",
                 due=clinic_today(tenant) + timedelta(days=int(data["follow_up_days"])))


def finish_plan_if_done(db: Session, plan: TreatmentPlan, now: datetime) -> None:
    items = list(db.scalars(select(TreatmentItem).where(TreatmentItem.plan_id == plan.id)))
    if items and all(i.status in ("completed", "cancelled") for i in items) and any(i.status == "completed" for i in items):
        plan.status, plan.closed_at = "completed", now


def complete_item(db: Session, item: TreatmentItem, user: User, now: datetime, appointment_id: int | None = None) -> None:
    """Mark a planned item done (the chart finding is completed by the caller or here)."""
    from app.routers.library import mark_used  # local import: library imports nothing from here
    plan = db.get(TreatmentPlan, item.plan_id)
    item.status, item.completed_at, item.completed_by = "completed", now, user.id
    item.appointment_id = appointment_id or item.appointment_id
    if item.procedure_id and (proc := db.get(LibraryItem, item.procedure_id)):
        mark_used(db, proc)
    prepare_after(db, item, plan.patient_id)
    finish_plan_if_done(db, plan, now)


def item_for_finding(db: Session, finding: ToothFinding) -> TreatmentItem | None:
    return db.scalar(select(TreatmentItem).where(TreatmentItem.tenant_id == finding.tenant_id,
                                                 TreatmentItem.finding_id == finding.id,
                                                 TreatmentItem.status == "planned"))

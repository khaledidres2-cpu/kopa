"""Unified workspace summary: one call per home screen, shaped by the person's role and permissions.

What each role gets (nothing beyond what their permissions already allow elsewhere):
- everyone: today's visits (doctors/assistants: their own), rooms, connection-free counts, recent own actions
- patients.medical: consents to sign, overdue follow-ups (operational, no diagnoses)
- lab.view: late lab work, work not back before a fitting
- doctors: own lab drafts, smart-engine counts for own patients
- owner: staff, clinic totals, plans waiting for the patient's decision, storage use, subscription, latest actions
Computed on request (opening the screen), never polled by the server.
"""
import json
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.deps import as_utc, current_user, get_db
from app.models import (ASSISTANT, DOCTOR, OWNER, Appointment, Attachment, AuditLog, CareTask, ConsentForm, LabOrder,
                        Patient, Room, Tenant, TreatmentPlan, User)
from app.permissions import user_permissions
from app.routers.lab import names, today_of
from app.routers.patient_file import CLINIC_QUOTA_BYTES
from app.routers.patients import visible_patients

router = APIRouter(prefix="/api")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731
ACTIVE = ("called", "with_doctor")


@router.get("/workspace")
def workspace(user: User = Depends(current_user), db: Session = Depends(get_db)):
    perms = user_permissions(db, user)
    can = lambda p: user.role == OWNER or p in perms  # noqa: E731
    t = user.tenant_id
    tenant = db.get(Tenant, t)
    today = today_of(db, user)
    tz = ZoneInfo(tenant.timezone or "Africa/Khartoum")
    start = datetime.combine(today, time.min, tz).astimezone(timezone.utc)
    end = start + timedelta(days=1)
    now = datetime.now(timezone.utc)
    seen = visible_patients(user).with_only_columns(Patient.id)
    out: dict = {"role": user.role, "today": today.isoformat()}

    # ---- today's visits (own for doctors/assistants) ----
    q = select(Appointment).where(Appointment.tenant_id == t, Appointment.start >= start, Appointment.start < end)
    if user.role == DOCTOR:
        q = q.where(Appointment.doctor_id == user.id)
    elif user.role == ASSISTANT:
        q = q.where(Appointment.assistant_id == user.id)
    appts = list(db.scalars(q)) if can("appointments.view") or user.role in (DOCTOR, ASSISTANT) else []
    st = lambda *s: sum(a.status in s for a in appts)  # noqa: E731
    out["visits"] = {"total": len(appts), "not_arrived": st("booked"), "waiting": st("waiting"), "in_room": st(*ACTIVE),
                     "at_reception": st("reception"), "completed": st("completed"), "no_show": st("no_show"),
                     "cancelled": st("cancelled")}
    pnames = names(db, Patient, {a.patient_id for a in appts})
    staff = names(db, User, {a.doctor_id for a in appts} | {a.assistant_id for a in appts})

    # ---- rooms and doctors right now ----
    rooms = list(db.scalars(select(Room).where(Room.tenant_id == t).order_by(Room.id)))
    all_today = appts if user.role not in (DOCTOR, ASSISTANT) else list(db.scalars(
        select(Appointment).where(Appointment.tenant_id == t, Appointment.start >= start, Appointment.start < end)))
    doctors = list(db.scalars(select(User).where(User.tenant_id == t, User.role == DOCTOR, User.active.is_(True))))
    room_view = []
    for r in rooms:
        cur = next((a for a in all_today if a.room_id == r.id and a.status in ACTIVE), None)
        doc = next((d for d in doctors if d.room_id == r.id), None)
        room_view.append({"id": r.id, "name": r.name, "doctor": doc.full_name if doc else "",
                          "busy": bool(cur), "status": cur.status if cur else "",
                          "queue_number": cur.queue_number if cur else None,
                          "waiting": sum(a.room_id == r.id and a.status == "waiting" for a in all_today)})
    out["rooms"] = room_view
    if user.role not in (DOCTOR, ASSISTANT):
        out["doctors"] = [{"id": d.id, "name": d.full_name,
                           "total": sum(a.doctor_id == d.id for a in all_today),
                           "done": sum(a.doctor_id == d.id and a.status == "completed" for a in all_today),
                           "in_room": any(a.doctor_id == d.id and a.status in ACTIVE for a in all_today)} for d in doctors]

    # ---- assistant: the patient their doctor is seeing, and the next sessions ----
    if user.role == ASSISTANT:
        cur = next((a for a in appts if a.status in ACTIVE), None)
        out["current"] = {"appointment_id": cur.id, "patient_id": cur.patient_id, "patient_name": pnames.get(cur.patient_id, ""),
                          "doctor": staff.get(cur.doctor_id, ""), "status": cur.status,
                          "started": iso(cur.session_started_at)} if cur else None
        out["next"] = [{"patient_id": a.patient_id, "patient_name": pnames.get(a.patient_id, ""), "start": iso(a.start),
                        "doctor": staff.get(a.doctor_id, ""), "status": a.status}
                       for a in sorted(appts, key=lambda a: a.start) if a.status in ("booked", "waiting")][:8]

    # ---- operational follow-up (no diagnoses) ----
    if can("patients.medical"):
        consent_tasks = list(db.execute(select(CareTask.id, CareTask.patient_id, CareTask.title).where(
            CareTask.tenant_id == t, CareTask.kind == "consent", CareTask.status == "open", CareTask.patient_id.in_(seen))).all())
        pending_forms = list(db.execute(select(ConsentForm.id, ConsentForm.patient_id, ConsentForm.title).where(
            ConsentForm.tenant_id == t, ConsentForm.status == "pending", ConsentForm.patient_id.in_(seen))).all())
        overdue = list(db.execute(select(CareTask.id, CareTask.patient_id, CareTask.title, CareTask.due_date).where(
            CareTask.tenant_id == t, CareTask.kind == "follow_up", CareTask.status == "open", CareTask.due_date < today,
            CareTask.patient_id.in_(seen)).order_by(CareTask.due_date).limit(20)).all())
        ids = {r[1] for r in consent_tasks + pending_forms + overdue}
        pn = names(db, Patient, ids)
        out["consents"] = [{"patient_id": p, "patient_name": pn.get(p, ""), "title": title} for _, p, title in consent_tasks + pending_forms][:20]
        out["followups"] = [{"patient_id": p, "patient_name": pn.get(p, ""), "title": title, "due": d.isoformat()} for _, p, title, d in overdue]

    if can("lab.view"):
        lab = select(LabOrder).where(LabOrder.tenant_id == t, LabOrder.status.in_(("ready", "at_lab", "in_production", "draft")))
        if user.role in (DOCTOR, ASSISTANT):
            lab = lab.where(LabOrder.patient_id.in_(seen))
        open_lab = list(db.scalars(lab))
        fits = dict(db.execute(select(Appointment.id, Appointment.start).where(
            Appointment.id.in_({o.fit_appointment_id for o in open_lab if o.fit_appointment_id}))).all()) if open_lab else {}
        ln = names(db, Patient, {o.patient_id for o in open_lab})
        row = lambda o: {"id": o.id, "code": f"LAB-{o.number:06d}", "title": o.title, "patient_id": o.patient_id,  # noqa: E731
                         "patient_name": ln.get(o.patient_id, ""), "status": o.status, "due_on": o.due_on.isoformat() if o.due_on else None,
                         "fit_at": iso(fits.get(o.fit_appointment_id))}
        out["lab_late"] = [row(o) for o in open_lab if o.status in ("at_lab", "in_production") and o.due_on and o.due_on < today]
        out["lab_fit_soon"] = [row(o) for o in open_lab if o.fit_appointment_id in fits
                               and as_utc(fits[o.fit_appointment_id]) < now + timedelta(days=2)]
        if user.role == DOCTOR:
            out["lab_drafts"] = [row(o) for o in open_lab if o.status == "draft" and o.doctor_id == user.id]

    if user.role in (OWNER, DOCTOR):
        plans = select(func.count(TreatmentPlan.id)).where(TreatmentPlan.tenant_id == t, TreatmentPlan.status == "proposed")
        if user.role == DOCTOR:
            plans = plans.where(TreatmentPlan.patient_id.in_(seen))
        out["plans_waiting"] = db.scalar(plans)
        waiting = select(TreatmentPlan.id, TreatmentPlan.patient_id, TreatmentPlan.title, TreatmentPlan.created_at).where(
            TreatmentPlan.tenant_id == t, TreatmentPlan.status == "proposed").order_by(TreatmentPlan.created_at).limit(20)
        if user.role == DOCTOR:
            waiting = waiting.where(TreatmentPlan.patient_id.in_(seen))
        rows = db.execute(waiting).all()
        pn = names(db, Patient, {r[1] for r in rows})
        out["plans_waiting_list"] = [{"patient_id": p, "patient_name": pn.get(p, ""), "title": title, "since": iso(at)}
                                     for _, p, title, at in rows]

    # ---- owner: the clinic at a glance ----
    if user.role == OWNER:
        staff_rows = db.execute(select(User.role, func.count(User.id)).where(User.tenant_id == t, User.active.is_(True))
                                .group_by(User.role)).all()
        used = db.scalar(select(func.coalesce(func.sum(Attachment.size), 0)).where(Attachment.tenant_id == t, Attachment.deleted.is_(False)))
        out["clinic"] = {"patients": db.scalar(select(func.count(Patient.id)).where(Patient.tenant_id == t)),
                         "new_today": db.scalar(select(func.count(Patient.id)).where(Patient.tenant_id == t, Patient.created_at >= start)),
                         "staff": {r: n for r, n in staff_rows}, "storage_used": int(used), "storage_quota": CLINIC_QUOTA_BYTES,
                         "subscription_until": (tenant.paid_until or tenant.trial_ends_on).isoformat()
                         if getattr(tenant, "paid_until", None) or getattr(tenant, "trial_ends_on", None) else None}

    # ---- money (finance.view): today's takings, transfers waiting for verification, overdue instalments ----
    if can("finance.view"):
        from app.models import Installment, Payment
        from app.routers.finance import installments_view, s as money_text
        pays = db.execute(select(Payment.kind, Payment.status, Payment.amount_sdg).where(
            Payment.tenant_id == t, Payment.created_at >= start, Payment.created_at < end)).all()
        took = sum((a if k == "payment" else -a) for k, st_, a in pays if st_ == "confirmed")
        pending = db.execute(select(func.count(Payment.id), func.coalesce(func.sum(Payment.amount_sdg), 0)).where(
            Payment.tenant_id == t, Payment.status == "pending")).one()
        due_rows = list(db.scalars(select(Installment).where(Installment.tenant_id == t, Installment.cancelled.is_(False),
                                                             Installment.due_date < today)))
        overdue = [x for x in installments_view(db, t, due_rows, today) if x["state"] == "overdue"]
        out["finance"] = {"collected_today": money_text(took), "payments_today": sum(st_ == "confirmed" for _, st_, _ in pays),
                          "pending_count": pending[0], "pending_sum": money_text(pending[1]),
                          "overdue_installments": len(overdue)}

    # ---- growth (crm.view): online booking requests waiting, leads to follow up today, rating average (30 days) ----
    if can("crm.view"):
        from app.models import BookingRequest, Lead, VisitRating
        reqs = db.scalar(select(func.count(BookingRequest.id)).where(BookingRequest.tenant_id == t, BookingRequest.status == "pending")) or 0
        follow = list(db.execute(select(Lead.id, Lead.name).where(Lead.tenant_id == t, Lead.stage.not_in(("won", "lost")),
                                                                  Lead.follow_up_on <= today).limit(20)).all())
        stars = db.execute(select(func.avg(VisitRating.stars), func.count(VisitRating.id)).where(
            VisitRating.tenant_id == t, VisitRating.rated_at >= now - timedelta(days=30))).one()
        out["crm"] = {"booking_requests": reqs, "leads_due": [{"id": i, "name": n} for i, n in follow],
                      "rating_avg": round(float(stars[0]), 2) if stars[0] is not None else None, "ratings": stars[1]}

    # ---- operations: stock alerts (inventory.view), my open tasks, my attendance today ----
    if can("inventory.view"):
        from app.routers.operations import inventory_alerts
        out["inventory"] = inventory_alerts(db, user)
    from app.models import Attendance, StaffTask
    mine = list(db.execute(select(StaffTask.id, StaffTask.title, StaffTask.due_on, StaffTask.priority).where(
        StaffTask.tenant_id == t, StaffTask.assignee_id == user.id, StaffTask.status == "open")
        .order_by(StaffTask.due_on.is_(None), StaffTask.due_on).limit(20)).all())
    out["my_tasks"] = [{"id": i, "title": ti, "due_on": d.isoformat() if d else None, "priority": pr} for i, ti, d, pr in mine]
    att = db.scalar(select(Attendance).where(Attendance.tenant_id == t, Attendance.user_id == user.id, Attendance.day == today))
    out["attendance"] = {"checked_in": bool(att and att.check_in), "checked_out": bool(att and att.check_out)}

    # ---- latest actions (owner: whole clinic; others: their own) ----
    acts = select(AuditLog).where(AuditLog.tenant_id == t, AuditLog.action.notlike("%.view"), AuditLog.action != "timeline.view")
    if user.role != OWNER:
        acts = acts.where(AuditLog.user_id == user.id)
    rows = list(db.scalars(acts.order_by(AuditLog.id.desc()).limit(8)))
    who = names(db, User, {r.user_id for r in rows})
    out["recent"] = [{"action": r.action, "by": who.get(r.user_id, ""), "at": iso(r.at)} for r in rows]
    return out

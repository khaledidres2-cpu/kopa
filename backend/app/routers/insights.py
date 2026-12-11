"""KOPA Smart Engine (rules only, no paid AI), the doctor's patient brief, the clinic follow-up worklist and
clinical reports.

Every alert comes from a fixed, readable rule over the clinic's own records. Alerts inform; they never diagnose,
prescribe, book or change anything. Everything is computed when asked (no background jobs).
"""
import json
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.deps import as_utc, current_user, get_db
from app.models import (DOCTOR, OWNER, Allergy, Appointment, CareTask, ClinicalNote, ConsentForm, EndoRecord, LabOrder,
                        LibraryItem, Patient, PerioExam, Prescription, Tenant, ToothFinding, TreatmentItem, TreatmentPlan, User)
from app.permissions import require_permission, user_permissions
from app.routers.clinical_charts import perio_summary
from app.routers.lab import names, today_of
from app.routers.patient_file import get_patient
from app.routers.patients import visible_patients

router = APIRouter(prefix="/api")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731

INVASIVE = {"extraction", "implant", "root_canal", "post_core"}
SURGICAL_WORDS = ("خلع", "زرع", "جراح", "extraction", "implant", "surgery", "graft", "ترقيع", "رفع جيب")
ORDER = {"danger": 0, "warn": 1, "info": 2}


def _planned(db: Session, p: Patient) -> list[TreatmentItem]:
    return list(db.scalars(select(TreatmentItem).join(TreatmentPlan, TreatmentPlan.id == TreatmentItem.plan_id).where(
        TreatmentPlan.tenant_id == p.tenant_id, TreatmentPlan.patient_id == p.id, TreatmentPlan.status == "accepted",
        TreatmentItem.status == "planned").order_by(TreatmentItem.phase, TreatmentItem.id)))


def _kind(item: TreatmentItem) -> set[str]:
    kinds = {item.chart_code} if item.chart_code else set()
    if any(w in item.name.lower() for w in SURGICAL_WORDS):
        kinds.add("surgical")
    return kinds


def patient_alerts(db: Session, p: Patient, today: date, now: datetime) -> list[dict]:
    """The rules. Each alert: level (danger/warn/info), code (translated by the interface), params, tab to open."""
    out = []

    def add(level, code, tab=None, **params):
        out.append({"level": level, "code": code, "tab": tab, "params": params})

    med = json.loads(p.medical_history) if p.medical_history else {}
    cond = set(med.get("conditions", []))
    planned = _planned(db, p)
    invasive = [i for i in planned if _kind(i) & (INVASIVE | {"surgical"})]
    extraction = [i for i in planned if _kind(i) & {"extraction", "implant", "surgical"}]
    label = lambda items: "، ".join(dict.fromkeys(f"{i.name}{' ' + str(i.tooth) if i.tooth else ''}" for i in items[:3]))  # noqa: E731

    n_all = db.scalar(select(func.count(Allergy.id)).where(Allergy.tenant_id == p.tenant_id, Allergy.patient_id == p.id,
                                                           Allergy.removed.is_(False)))
    if n_all:
        add("danger", "allergy", "allergies", count=n_all)
    if cond & {"anticoagulants", "bleeding_disorder"} and extraction:
        add("danger", "bleeding_risk", "plans", items=label(extraction))
    if "bisphosphonates" in cond and extraction:
        add("danger", "bisphosphonate_risk", "plans", items=label(extraction))
    if "radiotherapy" in cond and extraction:
        add("danger", "radiotherapy_risk", "plans", items=label(extraction))
    if "heart_disease" in cond and invasive:
        add("warn", "cardiac_check", "medical", items=label(invasive))
    if "pregnancy" in cond:
        add("warn", "pregnancy", "medical")
    if "smoker" in cond and any("implant" in _kind(i) or "زرع" in i.name for i in planned):
        add("warn", "smoker_implant", "plans")
    if "hypertension" in cond and invasive:
        add("info", "bp_check", "medical")
    if "diabetes" in cond and (extraction or invasive):
        add("info", "diabetes_healing", "medical")

    tasks = list(db.scalars(select(CareTask).where(CareTask.tenant_id == p.tenant_id, CareTask.patient_id == p.id,
                                                   CareTask.status == "open")))
    if (n := sum(t.kind == "consent" for t in tasks)):
        add("warn", "consent_pending", "plans", count=n)
    if (n := sum(t.kind == "follow_up" and t.due_date and t.due_date < today for t in tasks)):
        add("warn", "followup_overdue", "plans", count=n)

    upcoming = db.scalar(select(Appointment.start).where(Appointment.tenant_id == p.tenant_id, Appointment.patient_id == p.id,
                                                         Appointment.status == "booked", Appointment.start >= now)
                         .order_by(Appointment.start).limit(1))
    if planned and not upcoming:
        add("info", "book_next", "plans", count=len(planned))

    labs = list(db.scalars(select(LabOrder).where(LabOrder.tenant_id == p.tenant_id, LabOrder.patient_id == p.id,
                                                  LabOrder.status.in_(("draft", "ready", "at_lab", "in_production", "received", "try_in")))))
    if any(o.status in ("draft", "ready", "at_lab", "in_production") for o in labs) and upcoming \
            and as_utc(upcoming).date() <= today + timedelta(days=2) and any(o.fit_appointment_id for o in labs):
        add("warn", "lab_not_back", "lab")
    if (n := sum(o.status == "draft" for o in labs)):
        add("info", "lab_drafts", "lab", count=n)

    old_endo = db.scalar(select(func.count(EndoRecord.id)).where(EndoRecord.tenant_id == p.tenant_id, EndoRecord.patient_id == p.id,
                                                                 EndoRecord.status == "open", EndoRecord.created_at < now - timedelta(days=30)))
    if old_endo:
        add("warn", "endo_open_long", "endo", count=old_endo)

    last = db.scalar(select(PerioExam).where(PerioExam.tenant_id == p.tenant_id, PerioExam.patient_id == p.id,
                                             PerioExam.status == "final").order_by(PerioExam.exam_date.desc()).limit(1))
    if last:
        s = perio_summary(json.loads(last.data or "{}"))
        risky = (s["sites_6"] or 0) > 0 or (s["bop_pct"] or 0) >= 30
        months = (today - last.exam_date).days // 30
        if risky and months >= 3:
            add("info", "perio_recall", "perio", months=months)
    elif cond & {"diabetes", "smoker"}:
        add("info", "perio_screen", "perio")
    out.sort(key=lambda a: ORDER[a["level"]])
    return out


def _progress(db: Session, p: Patient) -> dict:
    """Accepted plans: done / all (cancelled items left out)."""
    rows = db.execute(select(TreatmentItem.status, func.count(TreatmentItem.id)).join(TreatmentPlan, TreatmentPlan.id == TreatmentItem.plan_id)
                      .where(TreatmentPlan.tenant_id == p.tenant_id, TreatmentPlan.patient_id == p.id,
                             TreatmentPlan.status.in_(("accepted", "completed")), TreatmentItem.status != "cancelled")
                      .group_by(TreatmentItem.status)).all()
    counts = dict(rows)
    total = sum(counts.values())
    return {"done": counts.get("completed", 0), "total": total}


@router.get("/patients/{patient_id:int}/brief")
def brief(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Everything the doctor needs at the chair, in one call."""
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    now, today = datetime.now(timezone.utc), today_of(db, user)
    planned = _planned(db, p)
    notes = list(db.scalars(select(ClinicalNote).where(ClinicalNote.tenant_id == user.tenant_id, ClinicalNote.patient_id == p.id,
                                                       ClinicalNote.status == "current").order_by(ClinicalNote.id.desc()).limit(3)))
    labs = list(db.scalars(select(LabOrder).where(LabOrder.tenant_id == user.tenant_id, LabOrder.patient_id == p.id,
                                                  LabOrder.status.notin_(("fitted", "cancelled"))).order_by(LabOrder.id.desc())))
    tasks = list(db.scalars(select(CareTask).where(CareTask.tenant_id == user.tenant_id, CareTask.patient_id == p.id,
                                                   CareTask.status == "open").order_by(CareTask.due_date, CareTask.id)))
    rx = db.scalar(select(Prescription).where(Prescription.tenant_id == user.tenant_id, Prescription.patient_id == p.id,
                                              Prescription.voided_at.is_(None)).order_by(Prescription.id.desc()).limit(1))
    last_visit = db.scalar(select(Appointment.start).where(Appointment.tenant_id == user.tenant_id, Appointment.patient_id == p.id,
                                                           Appointment.status == "completed").order_by(Appointment.start.desc()).limit(1))
    endo = list(db.scalars(select(EndoRecord).where(EndoRecord.tenant_id == user.tenant_id, EndoRecord.patient_id == p.id,
                                                    EndoRecord.status == "open")))
    perio = db.scalar(select(PerioExam).where(PerioExam.tenant_id == user.tenant_id, PerioExam.patient_id == p.id,
                                              PerioExam.status == "final").order_by(PerioExam.exam_date.desc()).limit(1))
    who = names(db, User, {n.author_id for n in notes})
    return {
        "alerts": patient_alerts(db, p, today, now),
        "next_items": [{"id": i.id, "name": i.name, "tooth": i.tooth, "surfaces": i.surfaces, "phase": i.phase,
                        "priority": i.priority, "plan_id": i.plan_id} for i in planned[:8]],
        "planned_count": len(planned),
        "plan_progress": _progress(db, p),
        "tasks": [{"id": t.id, "kind": t.kind, "title": t.title, "due_date": t.due_date.isoformat() if t.due_date else None} for t in tasks[:8]],
        "notes": [{"id": n.id, "body": n.body, "tooth": n.tooth, "at": iso(n.created_at), "by": who.get(n.author_id, "")} for n in notes],
        "labs": [{"id": o.id, "code": f"LAB-{o.number:06d}", "title": o.title, "status": o.status, "due_on": o.due_on.isoformat() if o.due_on else None} for o in labs],
        "endo": [{"id": e.id, "tooth": e.tooth} for e in endo],
        "perio": {"date": perio.exam_date.isoformat(), **perio_summary(json.loads(perio.data or "{}"))} if perio else None,
        "last_rx": {"at": iso(rx.created_at), "drugs": [x["drug"] for x in json.loads(rx.items or "[]")]} if rx else None,
        "last_visit": iso(last_visit),
    }


@router.get("/insights/worklist")
def worklist(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Patients who need an action (rules above), for the patients this person may see. Capped and computed on request."""
    require_permission(db, user, "patients.medical")
    now, today = datetime.now(timezone.utc), today_of(db, user)
    t = user.tenant_id
    seen = visible_patients(user).with_only_columns(Patient.id)
    ids = set(db.scalars(select(TreatmentPlan.patient_id).where(TreatmentPlan.tenant_id == t, TreatmentPlan.status == "accepted",
                                                                TreatmentPlan.patient_id.in_(seen))))
    ids |= set(db.scalars(select(CareTask.patient_id).where(CareTask.tenant_id == t, CareTask.status == "open", CareTask.patient_id.in_(seen))))
    ids |= set(db.scalars(select(EndoRecord.patient_id).where(EndoRecord.tenant_id == t, EndoRecord.status == "open", EndoRecord.patient_id.in_(seen))))
    ids |= set(db.scalars(select(Appointment.patient_id).where(Appointment.tenant_id == t, Appointment.status == "booked",
                                                               Appointment.start >= now, Appointment.start < now + timedelta(days=7),
                                                               Appointment.patient_id.in_(seen))))
    rows = []
    for p in db.scalars(select(Patient).where(Patient.id.in_(sorted(ids)[:300]))):
        alerts = [a for a in patient_alerts(db, p, today, now) if a["code"] != "allergy"]
        if alerts:
            rows.append({"patient_id": p.id, "patient_name": p.name, "phone": p.phone, "alerts": alerts})
    rows.sort(key=lambda r: (ORDER[r["alerts"][0]["level"]], r["patient_name"]))
    return rows


# ---- clinical reports ----------------------------------------------------------------------------------

def _bounds(db: Session, user: User, d1: date, d2: date) -> tuple[datetime, datetime]:
    tz = ZoneInfo(db.get(Tenant, user.tenant_id).timezone or "Africa/Khartoum")
    return (datetime.combine(d1, time.min, tz).astimezone(timezone.utc),
            datetime.combine(d2 + timedelta(days=1), time.min, tz).astimezone(timezone.utc))


@router.get("/reports/clinical")
def clinical_report(date_from: date | None = None, date_to: date | None = None, user: User = Depends(current_user),
                    db: Session = Depends(get_db)):
    """Counts from the records of the period. Doctors (with the permission) see only their own work."""
    if user.role != OWNER and "reports.view" not in user_permissions(db, user):
        raise HTTPException(403, {"code": "forbidden"})
    today = today_of(db, user)
    date_to = date_to or today
    date_from = date_from or date_to.replace(day=1)
    if date_from > date_to or (date_to - date_from).days > 400:
        raise HTTPException(422, {"code": "bad_period"})
    a, b = _bounds(db, user, date_from, date_to)
    t = user.tenant_id
    own = user.role == DOCTOR

    appts = list(db.execute(select(Appointment.status, Appointment.doctor_id, Appointment.patient_id).where(
        Appointment.tenant_id == t, Appointment.start >= a, Appointment.start < b,
        *( [Appointment.doctor_id == user.id] if own else []))).all())
    status = Counter(s for s, _, _ in appts)
    done_visits = [(d, pid) for s, d, pid in appts if s == "completed"]
    items = list(db.execute(select(TreatmentItem.name, TreatmentItem.completed_by, TreatmentItem.chart_code).where(
        TreatmentItem.tenant_id == t, TreatmentItem.completed_at >= a, TreatmentItem.completed_at < b,
        *( [TreatmentItem.completed_by == user.id] if own else []))).all())
    findings = list(db.execute(select(ToothFinding.code).where(
        ToothFinding.tenant_id == t, ToothFinding.recorded_at >= a, ToothFinding.recorded_at < b,
        ToothFinding.status == "diagnosed", ToothFinding.removed_at.is_(None),
        *( [ToothFinding.recorded_by == user.id] if own else []))).scalars())
    rxs = list(db.execute(select(Prescription.items, Prescription.doctor_id).where(
        Prescription.tenant_id == t, Prescription.created_at >= a, Prescription.created_at < b, Prescription.voided_at.is_(None),
        *( [Prescription.doctor_id == user.id] if own else []))).all())
    plans = list(db.execute(select(TreatmentPlan.status, TreatmentPlan.accepted_at).where(
        TreatmentPlan.tenant_id == t, TreatmentPlan.created_at >= a, TreatmentPlan.created_at < b,
        *( [TreatmentPlan.doctor_id == user.id] if own else []))).all())
    count = lambda model, col, *extra: db.scalar(select(func.count(model.id)).where(model.tenant_id == t, col >= a, col < b, *extra))  # noqa: E731
    new_patients = 0 if own else count(Patient, Patient.created_at)
    drugs = Counter(x["drug"] for items_json, _ in rxs for x in json.loads(items_json or "[]"))
    accepted = sum(1 for s, acc in plans if acc is not None)
    declined = sum(1 for s, _ in plans if s == "declined")

    per_doctor = defaultdict(lambda: {"visits": 0, "procedures": 0, "prescriptions": 0})
    for d, _ in done_visits:
        per_doctor[d]["visits"] += 1
    for _, by, _ in items:
        per_doctor[by]["procedures"] += 1
    for _, d in rxs:
        per_doctor[d]["prescriptions"] += 1
    who = names(db, User, set(per_doctor))
    total = len(appts) - status.get("cancelled", 0)
    return {
        "date_from": date_from.isoformat(), "date_to": date_to.isoformat(), "own_only": own,
        "visits": {"booked": len(appts), "completed": status.get("completed", 0), "no_show": status.get("no_show", 0),
                   "cancelled": status.get("cancelled", 0), "patients_seen": len({pid for _, pid in done_visits}),
                   "no_show_pct": round(100 * status.get("no_show", 0) / total) if total else None},
        "new_patients": new_patients,
        "procedures": {"total": len(items), "top": [{"name": n, "count": c} for n, c in Counter(n for n, _, _ in items).most_common(12)]},
        "diagnoses": [{"code": c, "count": n} for c, n in Counter(findings).most_common(10)],
        "prescriptions": {"total": len(rxs), "top": [{"drug": d, "count": c} for d, c in drugs.most_common(8)]},
        "plans": {"created": len(plans), "accepted": accepted, "declined": declined,
                  "acceptance_pct": round(100 * accepted / (accepted + declined)) if accepted + declined else None},
        "other": {
            "consents_signed": db.scalar(select(func.count(ConsentForm.id)).where(ConsentForm.tenant_id == t, ConsentForm.signed_at >= a, ConsentForm.signed_at < b)),
            "perio_exams": db.scalar(select(func.count(PerioExam.id)).where(PerioExam.tenant_id == t, PerioExam.finalized_at >= a, PerioExam.finalized_at < b)),
            "endo_closed": db.scalar(select(func.count(EndoRecord.id)).where(EndoRecord.tenant_id == t, EndoRecord.closed_at >= a, EndoRecord.closed_at < b)),
            "lab_orders": count(LabOrder, LabOrder.created_at),
        },
        "per_doctor": [] if own else sorted(({"doctor_id": k, "name": who.get(k, ""), **v} for k, v in per_doctor.items() if k),
                                            key=lambda r: -r["visits"]),
    }

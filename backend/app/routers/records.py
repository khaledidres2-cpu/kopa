"""Medical timeline (everything that happened to a patient, in order, corrections shown next to what they correct),
clinical notes with documented corrections, and consent forms signed on screen.

Rules: nothing in the record is edited silently. Notes are corrected by a new note that names the reason;
consents freeze their text (with a SHA-256 fingerprint) when prepared and cannot change after signing.
"""
import base64
import binascii
import hashlib
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db
from app.models import (DOCTOR, OWNER, Allergy, Appointment, Attachment, AuditLog, CareTask, ClinicalNote, ConsentForm,
                        EndoRecord, LabOrder, LibraryItem, PerioExam, Prescription, Tenant, ToothFinding, TreatmentItem,
                        TreatmentPlan, User)
from app.permissions import require_permission
from app.routers.lab import is_doctor, names, today_of
from app.routers.patient_file import get_patient

router = APIRouter(prefix="/api")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731
MAX_SIGNATURE = 300_000  # bytes of the drawn PNG


# ---- timeline ---------------------------------------------------------------------------------------

def ev(at, kind: str, action: str, by=None, text: str = "", tooth=None, ref: tuple | None = None, correction=None, **extra):
    return {"at": iso(at), "kind": kind, "action": action, "by": by, "text": text, "tooth": tooth,
            "ref": {"type": ref[0], "id": ref[1]} if ref else None, "correction": correction, **extra}


@router.get("/patients/{patient_id:int}/timeline")
def timeline(patient_id: int, kinds: str = Query(default="", max_length=200), user: User = Depends(current_user),
             db: Session = Depends(get_db)):
    """One query per source, merged by time. `kinds` filters (comma list). Read-only."""
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    want = set(kinds.split(",")) - {""}
    on = lambda k: not want or k in want  # noqa: E731
    t, pid, out = user.tenant_id, p.id, []
    where = lambda m: (m.tenant_id == t, m.patient_id == pid)  # noqa: E731

    if on("visit"):
        for a in db.scalars(select(Appointment).where(*where(Appointment), Appointment.status.in_(("completed", "no_show", "cancelled")))):
            out.append(ev(a.session_started_at or a.start, "visit", a.status, a.doctor_id, ref=("appointment", a.id),
                          ended=iso(a.session_ended_at)))
    if on("chart"):
        for f in db.scalars(select(ToothFinding).where(*where(ToothFinding))):
            fix = {"reason": f.removed_reason, "by": f.removed_by, "at": iso(f.removed_at)} if f.removed_at else None
            out.append(ev(f.recorded_at, "chart", f.status if f.status != "completed" else "existing_done", f.recorded_by,
                          f.code, f.tooth, ("finding", f.id), fix, surfaces=f.surfaces))
            if f.completed_at:
                out.append(ev(f.completed_at, "chart", "completed", f.completed_by, f.code, f.tooth, ("finding", f.id), surfaces=f.surfaces))
    if on("plan"):
        for pl in db.scalars(select(TreatmentPlan).where(*where(TreatmentPlan))):
            out.append(ev(pl.created_at, "plan", "created", pl.created_by, pl.title, ref=("plan", pl.id)))
            if pl.accepted_at:
                out.append(ev(pl.accepted_at, "plan", "accepted", pl.accepted_by, pl.title, ref=("plan", pl.id)))
            if pl.closed_at:
                out.append(ev(pl.closed_at, "plan", pl.status, None, pl.title, ref=("plan", pl.id)))
        items = db.execute(select(TreatmentItem, TreatmentPlan.id).join(TreatmentPlan, TreatmentPlan.id == TreatmentItem.plan_id)
                           .where(TreatmentPlan.tenant_id == t, TreatmentPlan.patient_id == pid, TreatmentItem.completed_at.is_not(None))).all()
        for i, plan_id in items:
            out.append(ev(i.completed_at, "plan", "item_done", i.completed_by, i.name, i.tooth, ("plan", plan_id)))
    if on("rx"):
        for rx in db.scalars(select(Prescription).where(*where(Prescription))):
            drugs = "، ".join(x["drug"] for x in json.loads(rx.items or "[]"))
            fix = {"reason": rx.void_reason, "by": rx.voided_by, "at": iso(rx.voided_at)} if rx.voided_at else None
            out.append(ev(rx.created_at, "rx", "written", rx.doctor_id, drugs, ref=("rx", rx.id), correction=fix))
    if on("lab"):
        for o in db.scalars(select(LabOrder).where(*where(LabOrder))):
            out.append(ev(o.created_at, "lab", "created", o.created_by, f"LAB-{o.number:06d} · {o.title}", ref=("lab", o.id)))
            if o.status in ("fitted", "cancelled"):
                out.append(ev(o.updated_at, "lab", o.status, None, f"LAB-{o.number:06d} · {o.title}", ref=("lab", o.id)))
    if on("perio"):
        for e in db.scalars(select(PerioExam).where(*where(PerioExam), PerioExam.status != "draft")):
            fix = {"reason": e.void_reason, "by": e.voided_by, "at": iso(e.voided_at)} if e.voided_at else None
            out.append(ev(e.finalized_at or e.created_at, "perio", "final", e.finalized_by, e.exam_date.isoformat(), ref=("perio", e.id), correction=fix))
    if on("endo"):
        for e in db.scalars(select(EndoRecord).where(*where(EndoRecord))):
            fix = {"reason": e.void_reason, "by": e.voided_by, "at": iso(e.voided_at)} if e.voided_at else None
            data = json.loads(e.data or "{}")
            out.append(ev(e.created_at, "endo", "opened", e.created_by, data.get("pulpal", ""), e.tooth, ("endo", e.id), fix))
            if e.closed_at:
                out.append(ev(e.closed_at, "endo", "closed", e.closed_by, data.get("periapical", ""), e.tooth, ("endo", e.id)))
    if on("file"):
        for a in db.scalars(select(Attachment).where(*where(Attachment))):
            fix = {"reason": "", "by": a.deleted_by, "at": iso(a.deleted_at)} if a.deleted else None
            out.append(ev(a.uploaded_at, "file", a.category, a.uploaded_by, a.filename, ref=("file", a.id), correction=fix))
    if on("allergy"):
        for al in db.scalars(select(Allergy).where(*where(Allergy))):
            out.append(ev(al.created_at, "allergy", "added", al.created_by, al.allergen, severity=al.severity,
                          correction={"reason": "", "by": None, "at": None} if al.removed else None))
    if on("medical"):
        for a in db.scalars(select(AuditLog).where(AuditLog.tenant_id == t, AuditLog.record_id == pid,
                                                   AuditLog.action == "patient.medical_update")):
            out.append(ev(a.at, "medical", "updated", a.user_id))
    if on("note"):
        for n in db.scalars(select(ClinicalNote).where(*where(ClinicalNote))):
            fix = None
            if n.status == "voided":
                fix = {"reason": n.void_reason, "by": n.voided_by, "at": iso(n.voided_at)}
            out.append(ev(n.created_at, "note", "correction" if n.corrects_id else "note", n.author_id, n.body, n.tooth,
                          ("note", n.id), fix, status=n.status, corrects=n.corrects_id, reason=n.correction_reason))
    if on("consent"):
        for c in db.scalars(select(ConsentForm).where(*where(ConsentForm), ConsentForm.status != "pending")):
            fix = {"reason": c.void_reason, "by": c.voided_by, "at": iso(c.voided_at)} if c.voided_at else None
            out.append(ev(c.signed_at or c.created_at, "consent", "signed" if c.signed_at else c.status, c.witness_id or c.created_by,
                          c.title, ref=("consent", c.id), correction=fix))

    who = names(db, User, {e["by"] for e in out} | {e["correction"]["by"] for e in out if e["correction"]})
    for e in out:
        e["by_name"] = who.get(e["by"], "")
        if e["correction"]:
            e["correction"]["by_name"] = who.get(e["correction"]["by"], "")
    out.sort(key=lambda e: e["at"] or "", reverse=True)
    audit(db, user, "timeline.view", pid)
    db.commit()
    return out


# ---- clinical notes -----------------------------------------------------------------------------------

class NoteInput(BaseModel):
    body: str = Field(min_length=1, max_length=4000)
    tooth: int | None = None
    appointment_id: int | None = None
    client_key: str | None = Field(default=None, max_length=64)


class Correction(BaseModel):
    body: str = Field(min_length=1, max_length=4000)
    reason: str = Field(min_length=3, max_length=300)


def note_view(n: ClinicalNote, who: dict) -> dict:
    return {"id": n.id, "body": n.body, "tooth": n.tooth, "appointment_id": n.appointment_id, "status": n.status,
            "corrects_id": n.corrects_id, "correction_reason": n.correction_reason, "author_id": n.author_id,
            "author_name": who.get(n.author_id, ""), "created_at": iso(n.created_at), "void_reason": n.void_reason,
            "voided_at": iso(n.voided_at), "voided_by_name": who.get(n.voided_by, "")}


def get_note(db: Session, user: User, note_id: int) -> ClinicalNote:
    n = db.get(ClinicalNote, note_id)
    if not n or n.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    get_patient(db, user, n.patient_id)
    return n


@router.get("/patients/{patient_id:int}/notes")
def list_notes(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    rows = list(db.scalars(select(ClinicalNote).where(ClinicalNote.tenant_id == user.tenant_id, ClinicalNote.patient_id == p.id)
                           .order_by(ClinicalNote.id.desc())))
    who = names(db, User, {x for n in rows for x in (n.author_id, n.voided_by)})
    return [note_view(n, who) for n in rows]


@router.post("/patients/{patient_id:int}/notes", status_code=201)
def add_note(patient_id: int, data: NoteInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    p = get_patient(db, user, patient_id)
    if data.client_key and (same := db.scalar(select(ClinicalNote).where(ClinicalNote.tenant_id == user.tenant_id,
                                                                        ClinicalNote.client_key == data.client_key))):
        return note_view(same, names(db, User, {same.author_id}))
    from app.dental import ALL_TEETH
    if data.tooth is not None and data.tooth not in ALL_TEETH:
        raise HTTPException(422, {"code": "bad_tooth"})
    if data.appointment_id is not None and not db.scalar(select(Appointment.id).where(
            Appointment.id == data.appointment_id, Appointment.tenant_id == user.tenant_id, Appointment.patient_id == p.id)):
        raise HTTPException(422, {"code": "bad_reference"})
    n = ClinicalNote(tenant_id=user.tenant_id, patient_id=p.id, body=data.body.strip(), tooth=data.tooth,
                     appointment_id=data.appointment_id, author_id=user.id, client_key=data.client_key)
    db.add(n)
    db.flush()
    audit(db, user, "note.add", p.id, note_id=n.id)
    db.commit()
    return note_view(n, names(db, User, {user.id}))


@router.post("/notes/{note_id:int}/correct", status_code=201)
def correct_note(note_id: int, data: Correction, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The author (or the owner) writes the corrected text and why; the original stays, marked as corrected."""
    require_permission(db, user, "clinical.edit")
    old = get_note(db, user, note_id)
    if old.status != "current":
        raise HTTPException(409, {"code": "record_locked"})
    if old.author_id != user.id and user.role != OWNER:
        raise HTTPException(403, {"code": "author_only"})
    new = ClinicalNote(tenant_id=old.tenant_id, patient_id=old.patient_id, body=data.body.strip(), tooth=old.tooth,
                       appointment_id=old.appointment_id, author_id=user.id, corrects_id=old.id,
                       correction_reason=data.reason.strip())
    old.status = "corrected"
    db.add(new)
    db.flush()
    audit(db, user, "note.correct", old.patient_id, note_id=old.id, new_note_id=new.id, reason=new.correction_reason,
          before=old.body, after=new.body)
    db.commit()
    return note_view(new, names(db, User, {user.id}))


class Reason(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


@router.post("/notes/{note_id:int}/void")
def void_note(note_id: int, data: Reason, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    n = get_note(db, user, note_id)
    if n.status != "current":
        raise HTTPException(409, {"code": "record_locked"})
    if n.author_id != user.id and user.role != OWNER:
        raise HTTPException(403, {"code": "author_only"})
    n.status, n.voided_by, n.voided_at, n.void_reason = "voided", user.id, datetime.now(timezone.utc), data.reason.strip()
    audit(db, user, "note.void", n.patient_id, note_id=n.id, reason=n.void_reason)
    db.commit()
    return note_view(n, names(db, User, {n.author_id, n.voided_by}))


# ---- consents -----------------------------------------------------------------------------------------

def consent_view(c: ConsentForm, who: dict, signature: bool = True) -> dict:
    return {"id": c.id, "title": c.title, "body": c.body, "body_hash": c.body_hash, "status": c.status,
            "template_id": c.template_id, "care_task_id": c.care_task_id, "doctor_name": who.get(c.doctor_id, ""),
            "signer_name": c.signer_name, "signer_role": c.signer_role, "guardian_relation": c.guardian_relation,
            "signature": c.signature if signature else bool(c.signature), "signed_at": iso(c.signed_at),
            "witness_name": who.get(c.witness_id, ""), "refusal_reason": c.refusal_reason,
            "created_at": iso(c.created_at), "created_by_name": who.get(c.created_by, ""),
            "voided_at": iso(c.voided_at), "voided_by_name": who.get(c.voided_by, ""), "void_reason": c.void_reason}


def consent_who(db: Session, c: ConsentForm) -> dict:
    return names(db, User, {c.doctor_id, c.witness_id, c.created_by, c.voided_by})


def get_consent(db: Session, user: User, consent_id: int) -> ConsentForm:
    c = db.get(ConsentForm, consent_id)
    if not c or c.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    get_patient(db, user, c.patient_id)
    return c


@router.get("/patients/{patient_id:int}/consents")
def list_consents(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    rows = list(db.scalars(select(ConsentForm).where(ConsentForm.tenant_id == user.tenant_id, ConsentForm.patient_id == p.id)
                           .order_by(ConsentForm.id.desc())))
    who = names(db, User, {x for c in rows for x in (c.doctor_id, c.witness_id, c.created_by, c.voided_by)})
    return [consent_view(c, who) for c in rows]


class ConsentNew(BaseModel):
    template_id: int
    care_task_id: int | None = None
    procedure: str = Field(default="", max_length=200)
    doctor_id: int | None = None


@router.post("/patients/{patient_id:int}/consents", status_code=201)
def prepare_consent(patient_id: int, data: ConsentNew, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Fill the clinic's consent text for this patient now; the text is frozen (fingerprint kept) until signed."""
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    tpl = db.get(LibraryItem, data.template_id)
    if not tpl or tpl.tenant_id != user.tenant_id or tpl.kind != "consent" or not tpl.active:
        raise HTTPException(422, {"code": "bad_reference"})
    procedure, task = data.procedure.strip(), None
    if data.care_task_id is not None:
        task = db.get(CareTask, data.care_task_id)
        if not task or task.tenant_id != user.tenant_id or task.patient_id != p.id or task.kind != "consent":
            raise HTTPException(422, {"code": "bad_reference"})
        item = db.get(TreatmentItem, task.item_id) if task.item_id else None
        if item and not procedure:
            procedure = item.name + (f" — {item.tooth}" if item.tooth else "")
    doctor_id = data.doctor_id or (user.id if user.role == DOCTOR else None)
    if task and not data.doctor_id and task.item_id:
        plan = db.get(TreatmentPlan, db.get(TreatmentItem, task.item_id).plan_id)
        doctor_id = doctor_id or plan.doctor_id
    doctor = db.get(User, doctor_id) if doctor_id else None
    if doctor and (doctor.tenant_id != user.tenant_id or doctor.role != DOCTOR):
        raise HTTPException(422, {"code": "bad_reference"})
    clinic = db.get(Tenant, user.tenant_id)
    body = json.loads(tpl.data or "{}").get("body", "")
    for key, value in (("{patient}", p.name), ("{doctor}", doctor.full_name if doctor else "____"),
                       ("{procedure}", procedure or "____"), ("{date}", today_of(db, user).isoformat()), ("{clinic}", clinic.name)):
        body = body.replace(key, value)
    c = ConsentForm(tenant_id=user.tenant_id, patient_id=p.id, template_id=tpl.id, care_task_id=task.id if task else None,
                    doctor_id=doctor.id if doctor else None, title=tpl.name, body=body,
                    body_hash=hashlib.sha256(body.encode()).hexdigest(), created_by=user.id)
    db.add(c)
    db.flush()
    audit(db, user, "consent.prepare", p.id, consent_id=c.id, title=c.title)
    db.commit()
    return consent_view(c, consent_who(db, c))


class Signing(BaseModel):
    signer_name: str = Field(min_length=2, max_length=150)
    signer_role: str = "patient"
    guardian_relation: str = Field(default="", max_length=60)
    signature: str = Field(max_length=MAX_SIGNATURE * 2)
    body_hash: str = Field(min_length=64, max_length=64)  # the text the signer saw


@router.post("/consents/{consent_id:int}/sign")
def sign_consent(consent_id: int, data: Signing, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    c = get_consent(db, user, consent_id)
    if c.status != "pending":
        raise HTTPException(409, {"code": "record_locked"})
    if data.body_hash != c.body_hash:  # the text changed after it was shown: nothing is signed
        raise HTTPException(409, {"code": "text_changed"})
    if data.signer_role not in ("patient", "guardian") or (data.signer_role == "guardian" and not data.guardian_relation.strip()):
        raise HTTPException(422, {"code": "invalid"})
    if data.signer_role == "guardian" and c.template_id:
        tpl = db.get(LibraryItem, c.template_id)
        if tpl and json.loads(tpl.data or "{}").get("guardian_allowed") is False:
            raise HTTPException(422, {"code": "guardian_not_allowed"})
    prefix = "data:image/png;base64,"
    if not data.signature.startswith(prefix):
        raise HTTPException(422, {"code": "signature_needed"})
    try:
        raw = base64.b64decode(data.signature[len(prefix):], validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, {"code": "signature_needed"})
    if not raw.startswith(b"\x89PNG\r\n\x1a\n") or len(raw) > MAX_SIGNATURE or len(raw) < 200:
        raise HTTPException(422, {"code": "signature_needed"})
    now = datetime.now(timezone.utc)
    c.status, c.signer_name, c.signer_role = "signed", data.signer_name.strip(), data.signer_role
    c.guardian_relation, c.signature, c.signed_at, c.witness_id = data.guardian_relation.strip(), data.signature, now, user.id
    if c.care_task_id and (task := db.get(CareTask, c.care_task_id)) and task.status == "open":
        task.status, task.done_at, task.done_by = "done", now, user.id
    audit(db, user, "consent.sign", c.patient_id, consent_id=c.id, body_hash=c.body_hash, signer=c.signer_name,
          role=c.signer_role, signature_sha256=hashlib.sha256(raw).hexdigest())
    db.commit()
    return consent_view(c, consent_who(db, c))


@router.post("/consents/{consent_id:int}/refuse")
def refuse_consent(consent_id: int, data: Reason, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    c = get_consent(db, user, consent_id)
    if c.status != "pending":
        raise HTTPException(409, {"code": "record_locked"})
    c.status, c.refusal_reason, c.witness_id = "refused", data.reason.strip(), user.id
    audit(db, user, "consent.refuse", c.patient_id, consent_id=c.id, reason=c.refusal_reason)
    db.commit()
    return consent_view(c, consent_who(db, c))


@router.post("/consents/{consent_id:int}/void")
def void_consent(consent_id: int, data: Reason, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A signed consent is never changed; it can be withdrawn/voided with the reason (e.g. the patient withdrew)."""
    if not (is_doctor(db, user) or user.role == OWNER):
        raise HTTPException(403, {"code": "doctor_only"})
    c = get_consent(db, user, consent_id)
    if c.status == "voided":
        raise HTTPException(409, {"code": "record_locked"})
    c.status, c.voided_by, c.voided_at, c.void_reason = "voided", user.id, datetime.now(timezone.utc), data.reason.strip()
    audit(db, user, "consent.void", c.patient_id, consent_id=c.id, reason=c.void_reason)
    db.commit()
    return consent_view(c, consent_who(db, c))

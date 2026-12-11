"""Full patient file: personal details, medical history, allergies, attachments, visits.

Every request is checked for (1) the clinic, (2) the permission, and (3) for doctors and
assistants, that the patient is one of theirs."""
import json
import os
import re
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db, require_role
from app.models import (ASSISTANT, DOCTOR, OWNER, Allergy, Appointment, Attachment, AttachmentBlob, Patient,
                        User)
from app.medical import CONDITIONS, SEVERITIES
from app.permissions import require_permission, user_permissions
from app.routers.patients import clean_name, name_key, phone_digits, visible_patients

router = APIRouter(prefix="/api")

CATEGORIES = ("xray", "photo", "report", "other")
MAX_FILE_BYTES = 8 * 1024 * 1024
CLINIC_QUOTA_BYTES = int(os.environ.get("KOPA_ATTACHMENT_QUOTA_MB", "300")) * 1024 * 1024


def detect_type(head: bytes) -> str | None:
    """Decide the file type from its bytes, never from its name."""
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return "image/webp"
    if head.startswith(b"%PDF-"):
        return "application/pdf"
    if head[4:8] == b"ftyp" and head[8:12] in (b"heic", b"heix", b"mif1", b"heim", b"heis"):
        return "image/heic"  # iPhone photos: offered as download (most browsers can't show them)
    return None


def detect_scan(data: bytes, filename: str) -> str | None:
    """3D scans for the lab (STL/PLY/OBJ), checked from their content, not only the name."""
    ext = os.path.splitext((filename or "").lower())[1]
    head = data[:512]
    if ext == ".ply" and head.startswith(b"ply"):
        return "model/ply"
    if ext == ".stl":
        if head.lstrip().lower().startswith(b"solid") and b"facet" in data[:4096]:
            return "model/stl"
        if len(data) >= 84 and len(data) == 84 + 50 * int.from_bytes(data[80:84], "little"):
            return "model/stl"
    if ext == ".obj" and all(b < 128 for b in head) and (b"\nv " in b"\n" + head or head.startswith(b"#")):
        return "model/obj"
    return None


def safe_filename(name: str) -> str:
    name = os.path.basename(name or "file").strip()
    name = re.sub(r"[^\w.\- ()؀-ۿ]", "_", name)
    return name[:200] or "file"


def get_patient(db: Session, user: User, patient_id: int) -> Patient:
    patient = db.scalar(visible_patients(user).where(Patient.id == patient_id))
    if not patient:
        raise HTTPException(404, "Record not found")
    return patient


def allergies_of(db: Session, patient: Patient) -> list[Allergy]:
    return db.scalars(select(Allergy).where(Allergy.tenant_id == patient.tenant_id, Allergy.patient_id == patient.id,
                                            Allergy.removed.is_(False)).order_by(Allergy.id)).all()


def allergy_view(a: Allergy) -> dict:
    return {"id": a.id, "allergen": a.allergen, "reaction": a.reaction, "severity": a.severity,
            "created_at": as_utc(a.created_at).isoformat()}


def medical_of(p: Patient) -> dict:
    data = json.loads(p.medical_history) if p.medical_history else {}
    return {"conditions": data.get("conditions", []), "medications": data.get("medications", ""),
            "notes": data.get("notes", ""),
            "updated_at": as_utc(p.medical_updated_at).isoformat() if p.medical_updated_at else None,
            "updated_by": p.medical_updated_by}


def file_view(db: Session, user: User, p: Patient) -> dict:
    perms = user_permissions(db, user)
    view = {"id": p.id, "name": p.name, "phone": p.phone, "gender": p.gender,
            "birth_date": p.birth_date.isoformat() if p.birth_date else None, "address": p.address, "email": p.email,
            "emergency_name": p.emergency_name, "emergency_phone": p.emergency_phone,
            "referral_source": p.referral_source, "notes": p.notes,
            "created_at": as_utc(p.created_at).isoformat(), "can_see_medical": "patients.medical" in perms}
    if "patients.medical" in perms:
        view["medical"] = medical_of(p)
        if p.medical_updated_by:  # show who recorded it, so every account sees the same story
            who = db.get(User, p.medical_updated_by)
            view["medical"]["updated_by_name"] = who.full_name if who and who.tenant_id == p.tenant_id else ""
        view["allergies"] = [allergy_view(a) for a in allergies_of(db, p)]
    return view


# --- Details ----------------------------------------------------------------------

class DetailsInput(BaseModel):
    name: str = Field(min_length=1, max_length=180)
    phone: str = Field(default="", max_length=40)
    gender: str = ""
    birth_date: date | None = None
    address: str = Field(default="", max_length=300)
    email: str = Field(default="", max_length=254)
    emergency_name: str = Field(default="", max_length=150)
    emergency_phone: str = Field(default="", max_length=40)
    referral_source: str = Field(default="", max_length=80)
    notes: str = Field(default="", max_length=4000)


@router.get("/patients/{patient_id:int}")
def get_file(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.view")
    return file_view(db, user, get_patient(db, user, patient_id))


@router.post("/patients/{patient_id:int}")
def update_details(patient_id: int, data: DetailsInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.edit")
    p = get_patient(db, user, patient_id)
    if data.gender not in ("", "male", "female"):
        raise HTTPException(422, "Invalid gender")
    if data.birth_date and not (date(1900, 1, 1) <= data.birth_date <= date.today()):
        raise HTTPException(422, "Invalid birth date")
    name = clean_name(data.name)
    if not name:
        raise HTTPException(422, "Name required")
    changed = [k for k, v in data.model_dump().items() if getattr(p, k) != (v.strip() if isinstance(v, str) else v)]
    p.name, p.name_key = name, name_key(name)
    p.phone, p.phone_digits = data.phone.strip(), phone_digits(data.phone)
    p.gender, p.birth_date = data.gender, data.birth_date
    for field in ("address", "email", "emergency_name", "emergency_phone", "referral_source", "notes"):
        setattr(p, field, getattr(data, field).strip())
    audit(db, user, "patient.update", p.id, fields=changed)  # which fields, not their (private) values
    db.commit()
    return file_view(db, user, p)


# --- Medical history & allergies ----------------------------------------------------

class MedicalInput(BaseModel):
    conditions: list[str] = []
    medications: str = Field(default="", max_length=2000)
    notes: str = Field(default="", max_length=4000)


class AllergyInput(BaseModel):
    allergen: str = Field(min_length=1, max_length=120)
    reaction: str = Field(default="", max_length=200)
    severity: str = "moderate"


@router.post("/patients/{patient_id:int}/medical")
def update_medical(patient_id: int, data: MedicalInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical.edit")
    p = get_patient(db, user, patient_id)
    unknown = set(data.conditions) - set(CONDITIONS)
    if unknown:
        raise HTTPException(422, f"Unknown conditions: {sorted(unknown)}")
    p.medical_history = json.dumps({"conditions": sorted(set(data.conditions)), "medications": data.medications.strip(),
                                    "notes": data.notes.strip()}, ensure_ascii=False)
    p.medical_updated_at, p.medical_updated_by = datetime.now(timezone.utc), user.id
    audit(db, user, "patient.medical_update", p.id)
    db.commit()
    return file_view(db, user, p)


@router.post("/patients/{patient_id:int}/allergies", status_code=201)
def add_allergy(patient_id: int, data: AllergyInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical.edit")
    p = get_patient(db, user, patient_id)
    if data.severity not in SEVERITIES:
        raise HTTPException(422, "Invalid severity")
    allergy = Allergy(tenant_id=user.tenant_id, patient_id=p.id, allergen=" ".join(data.allergen.split()),
                      reaction=data.reaction.strip(), severity=data.severity, created_by=user.id)
    db.add(allergy)
    db.flush()
    audit(db, user, "allergy.add", p.id, allergy_id=allergy.id, allergen=allergy.allergen, severity=allergy.severity)
    db.commit()
    return file_view(db, user, p)


@router.post("/patients/{patient_id:int}/allergies/{allergy_id:int}/remove")
def remove_allergy(patient_id: int, allergy_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical.edit")
    p = get_patient(db, user, patient_id)
    allergy = db.scalar(select(Allergy).where(Allergy.id == allergy_id, Allergy.patient_id == p.id,
                                              Allergy.tenant_id == user.tenant_id))
    if not allergy:
        raise HTTPException(404, "Record not found")
    allergy.removed = True  # kept for the record, hidden from the file
    audit(db, user, "allergy.remove", p.id, allergy_id=allergy.id, allergen=allergy.allergen)
    db.commit()
    return file_view(db, user, p)


@router.get("/patients/allergy-flags")
def allergy_flags(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Ids of visible patients with an active allergy, for warning badges in lists."""
    if "patients.medical" not in user_permissions(db, user):
        return []
    visible = visible_patients(user).with_only_columns(Patient.id)
    rows = db.scalars(select(Allergy.patient_id).where(Allergy.tenant_id == user.tenant_id, Allergy.removed.is_(False),
                                                       Allergy.patient_id.in_(visible)).distinct())
    return sorted(rows)


# --- Attachments ----------------------------------------------------------------------

def attachment_view(a: Attachment) -> dict:
    return {"id": a.id, "filename": a.filename, "content_type": a.content_type, "size": a.size,
            "category": a.category, "note": a.note, "uploaded_by": a.uploaded_by,
            "uploaded_at": as_utc(a.uploaded_at).isoformat(), "teeth": parse_teeth(a.teeth)}


def parse_teeth(value: str) -> list[int]:
    return [int(t) for t in value.split(",") if t]


def clean_teeth(value: str) -> str:
    """'21, 11,11' -> '11,21' (FDI numbers only)."""
    from app.dental import ALL_TEETH
    try:
        teeth = sorted({int(t) for t in value.replace(" ", "").split(",") if t})
    except ValueError:
        raise HTTPException(422, {"code": "bad_teeth"})
    if any(t not in ALL_TEETH for t in teeth):
        raise HTTPException(422, {"code": "bad_teeth"})
    return ",".join(map(str, teeth))


def get_attachment(db: Session, user: User, patient: Patient, attachment_id: int) -> Attachment:
    a = db.scalar(select(Attachment).where(Attachment.id == attachment_id, Attachment.patient_id == patient.id,
                                           Attachment.tenant_id == user.tenant_id, Attachment.deleted.is_(False)))
    if not a:
        raise HTTPException(404, "Record not found")
    return a


@router.get("/patients/{patient_id:int}/attachments")
def list_attachments(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    rows = db.scalars(select(Attachment).where(Attachment.tenant_id == user.tenant_id, Attachment.patient_id == p.id,
                                               Attachment.deleted.is_(False)).order_by(Attachment.id.desc()))
    return [attachment_view(a) for a in rows]


@router.post("/patients/{patient_id:int}/attachments", status_code=201)
async def upload_attachment(patient_id: int, file: UploadFile = File(...), category: str = Form("other"),
                            note: str = Form("", max_length=300), teeth: str = Form("", max_length=200),
                            lab_order_id: int | None = Form(None),
                            user: User = Depends(current_user),
                            db: Session = Depends(get_db)):
    require_permission(db, user, "attachments.upload")
    p = get_patient(db, user, patient_id)
    if category not in CATEGORIES:
        raise HTTPException(422, "Invalid category")
    data = await file.read(MAX_FILE_BYTES + 1)  # never read more than the limit
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(413, {"code": "too_large"})
    if not data:
        raise HTTPException(422, {"code": "empty"})
    kind = detect_type(data[:16]) or (detect_scan(data, file.filename) if lab_order_id else None)
    if lab_order_id is not None:  # a file for a lab order of this same patient
        from app.models import LabOrder
        order = db.get(LabOrder, lab_order_id)
        if not order or order.tenant_id != user.tenant_id or order.patient_id != p.id:
            raise HTTPException(422, {"code": "bad_reference"})
    if not kind:
        raise HTTPException(422, {"code": "type"})
    used = db.scalar(select(func.coalesce(func.sum(Attachment.size), 0)).where(
        Attachment.tenant_id == user.tenant_id, Attachment.deleted.is_(False)))
    if used + len(data) > CLINIC_QUOTA_BYTES:
        raise HTTPException(413, {"code": "quota"})
    a = Attachment(tenant_id=user.tenant_id, patient_id=p.id, filename=safe_filename(file.filename),
                   content_type=kind, size=len(data), category=category, note=note.strip(), uploaded_by=user.id,
                   teeth=clean_teeth(teeth), lab_order_id=lab_order_id)
    db.add(a)
    db.flush()
    db.add(AttachmentBlob(attachment_id=a.id, data=data))
    audit(db, user, "attachment.upload", p.id, attachment_id=a.id, category=category, size=len(data))
    db.commit()
    return attachment_view(a)


class TeethInput(BaseModel):
    teeth: str = Field(default="", max_length=200)


@router.post("/patients/{patient_id:int}/attachments/{attachment_id:int}/teeth")
def link_attachment_teeth(patient_id: int, attachment_id: int, data: TeethInput, user: User = Depends(current_user),
                          db: Session = Depends(get_db)):
    """Link an X-ray/photo to teeth so it shows in each tooth's history."""
    require_permission(db, user, "attachments.upload")
    p = get_patient(db, user, patient_id)
    a = get_attachment(db, user, p, attachment_id)
    before, a.teeth = a.teeth, clean_teeth(data.teeth)
    audit(db, user, "attachment.teeth", p.id, attachment_id=a.id, before=before, after=a.teeth)
    db.commit()
    return attachment_view(a)


@router.get("/patients/{patient_id:int}/attachments/{attachment_id:int}")
def download_attachment(patient_id: int, attachment_id: int, user: User = Depends(current_user),
                        db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    a = get_attachment(db, user, p, attachment_id)
    blob = db.get(AttachmentBlob, a.id)
    audit(db, user, "attachment.view", p.id, attachment_id=a.id)  # who opened which medical file
    db.commit()
    viewable = a.content_type in ("image/jpeg", "image/png", "image/webp", "application/pdf")
    from urllib.parse import quote
    disposition = f"{'inline' if viewable else 'attachment'}; filename*=UTF-8''{quote(a.filename)}"
    return Response(blob.data, media_type=a.content_type, headers={
        "Content-Disposition": disposition, "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store"})


@router.post("/patients/{patient_id:int}/attachments/{attachment_id:int}/delete")
def delete_attachment(patient_id: int, attachment_id: int, user: User = Depends(current_user),
                      db: Session = Depends(get_db)):
    """Owner only. Hidden from the file but kept for the record (medical files are not destroyed)."""
    require_role(user, OWNER)
    p = get_patient(db, user, patient_id)
    a = get_attachment(db, user, p, attachment_id)
    a.deleted, a.deleted_by, a.deleted_at = True, user.id, datetime.now(timezone.utc)
    audit(db, user, "attachment.delete", p.id, attachment_id=a.id)
    db.commit()
    return {"ok": True}


# --- Visits ---------------------------------------------------------------------------

@router.get("/patients/{patient_id:int}/visits")
def patient_visits(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "appointments.view")
    p = get_patient(db, user, patient_id)
    query = select(Appointment).where(Appointment.tenant_id == user.tenant_id, Appointment.patient_id == p.id)
    if user.role == DOCTOR:
        query = query.where(Appointment.doctor_id == user.id)
    elif user.role == ASSISTANT:
        query = query.where(Appointment.assistant_id == user.id)
    from app.routers.appointments import appointment_view
    return [appointment_view(a) for a in db.scalars(query.order_by(Appointment.start.desc()).limit(200))]

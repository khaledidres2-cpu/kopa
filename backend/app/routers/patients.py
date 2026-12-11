"""Patient registration and search, with duplicate *warnings* (not hard blocks)."""
import json
import re
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.deps import audit, current_user, get_db, lock_clinic_schedule
from app.medical import CONDITIONS, SEVERITIES
from app.models import ASSISTANT, DOCTOR, Allergy, Appointment, Patient, User
from app.permissions import require_permission, user_permissions

router = APIRouter(prefix="/api")

_ARABIC_VARIANTS = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ة": "ه", "ى": "ي", "ـ": None})
_ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")


def clean_name(name: str) -> str:
    return " ".join(name.split())


def name_key(name: str) -> str:
    """'محمد  أحمد' and 'محمد احمد' should be treated as the same name for matching."""
    return clean_name(name).translate(_ARABIC_VARIANTS).casefold()


def phone_digits(phone: str) -> str:
    """Keep the last 9 digits so +249 91..., 0091... and 091... all match."""
    digits = re.sub(r"\D", "", phone.translate(_ARABIC_DIGITS))
    return digits[-9:]


class MedicalPart(BaseModel):
    conditions: list[str] = []
    medications: str = Field(default="", max_length=2000)
    notes: str = Field(default="", max_length=4000)


class AllergyPart(BaseModel):
    allergen: str = Field(min_length=1, max_length=120)
    reaction: str = Field(default="", max_length=200)
    severity: str = "moderate"


class PatientInput(BaseModel):
    """Everything about a new patient can be sent at once (one window at reception)."""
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
    medical: MedicalPart | None = None
    allergies: list[AllergyPart] = Field(default=[], max_length=30)
    # Reception confirms "yes, this is a different person" after seeing the warning.
    confirm_not_duplicate: bool = False


def patient_view(p: Patient) -> dict:
    return {"id": p.id, "name": p.name, "phone": p.phone}


def visible_patients(user: User):
    query = select(Patient).where(Patient.tenant_id == user.tenant_id)
    # Doctors see only patients booked with them; assistants only patients they assist with.
    own = {DOCTOR: Appointment.doctor_id, ASSISTANT: Appointment.assistant_id}.get(user.role)
    if own is not None:
        query = query.where(Patient.id.in_(select(Appointment.patient_id).where(
            Appointment.tenant_id == user.tenant_id, own == user.id)))
    return query


@router.get("/patients")
def list_patients(q: str = Query(default="", max_length=100), limit: int = Query(default=50, le=200),
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.view")
    query = visible_patients(user)
    if q.strip():
        conditions = [Patient.name_key.contains(name_key(q), autoescape=True)]
        if len(digits := phone_digits(q)) >= 3:
            conditions.append(Patient.phone_digits.contains(digits, autoescape=True))
        query = query.where(or_(*conditions))
    return [patient_view(p) for p in db.scalars(query.order_by(Patient.id.desc()).limit(limit))]


@router.post("/patients", status_code=201)
def add_patient(data: PatientInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.create")
    has_medical = bool(data.allergies) or (data.medical is not None and
                                           (data.medical.conditions or data.medical.medications.strip() or data.medical.notes.strip()))
    if has_medical and "patients.medical.edit" not in user_permissions(db, user):
        raise HTTPException(403, "Permission denied")
    if data.gender not in ("", "male", "female"):
        raise HTTPException(422, "Invalid gender")
    if data.birth_date and not (date(1900, 1, 1) <= data.birth_date <= date.today()):
        raise HTTPException(422, "Invalid birth date")
    if data.medical and set(data.medical.conditions) - set(CONDITIONS):
        raise HTTPException(422, "Unknown condition")
    if any(a.severity not in SEVERITIES for a in data.allergies):
        raise HTTPException(422, "Invalid severity")
    lock_clinic_schedule(db, user)
    name, phone = clean_name(data.name), data.phone.strip()
    if not name:
        raise HTTPException(422, "Name required")
    key, digits = name_key(name), phone_digits(phone)

    if not data.confirm_not_duplicate:
        same = [Patient.name_key == key]
        if len(digits) >= 6:
            same.append(Patient.phone_digits == digits)
        matches = db.scalars(select(Patient).where(Patient.tenant_id == user.tenant_id, or_(*same)).limit(5)).all()
        if matches:
            raise HTTPException(409, {"code": "possible_duplicate",
                                      "matches": [patient_view(p) for p in matches]})

    patient = Patient(tenant_id=user.tenant_id, name=name, phone=phone, name_key=key, phone_digits=digits,
                      gender=data.gender, birth_date=data.birth_date)
    for field in ("address", "email", "emergency_name", "emergency_phone", "referral_source", "notes"):
        setattr(patient, field, getattr(data, field).strip())
    if has_medical and data.medical:
        patient.medical_history = json.dumps({"conditions": sorted(set(data.medical.conditions)),
                                              "medications": data.medical.medications.strip(),
                                              "notes": data.medical.notes.strip()}, ensure_ascii=False)
        patient.medical_updated_at, patient.medical_updated_by = datetime.now(timezone.utc), user.id
    db.add(patient)
    db.flush()
    for a in data.allergies:
        db.add(Allergy(tenant_id=user.tenant_id, patient_id=patient.id, allergen=" ".join(a.allergen.split()),
                       reaction=a.reaction.strip(), severity=a.severity, created_by=user.id))
    audit(db, user, "patient.create", patient.id, duplicate_confirmed=data.confirm_not_duplicate,
          with_medical=bool(has_medical), allergies=len(data.allergies))
    db.commit()
    return patient_view(patient)

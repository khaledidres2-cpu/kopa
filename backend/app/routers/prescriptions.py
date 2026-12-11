"""Prescriptions: written entirely by the doctor. The system never suggests or fills in a medicine; it only
warns when a written medicine matches one of the patient's recorded allergies, and prints."""
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db
from app.models import DOCTOR, LibraryItem, Prescription, User
from app.permissions import require_permission
from app.routers.library import lib_key
from app.routers.patient_file import allergies_of, get_patient

router = APIRouter(prefix="/api")


class RxLine(BaseModel):
    drug: str = Field(min_length=1, max_length=200)
    dose: str = Field(default="", max_length=300)


class RxInput(BaseModel):
    items: list[RxLine] = Field(min_length=1, max_length=20)
    notes: str = Field(default="", max_length=2000)
    confirm_allergy: bool = False


class VoidInput(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


def rx_view(db: Session, rx: Prescription) -> dict:
    doctor = db.get(User, rx.doctor_id)
    return {"id": rx.id, "doctor_id": rx.doctor_id, "doctor_name": doctor.full_name if doctor else "",
            "items": json.loads(rx.items or "[]"), "notes": rx.notes,
            "allergy_override": json.loads(rx.allergy_override) if rx.allergy_override else [],
            "created_at": as_utc(rx.created_at).isoformat(),
            "voided_at": as_utc(rx.voided_at).isoformat() if rx.voided_at else None, "void_reason": rx.void_reason}


def _words(text: str) -> set[str]:
    """Search-form words, Arabic article removed (البنسلين → بنسلين), short words ignored."""
    out = set()
    for w in lib_key(text).replace("-", " ").replace("/", " ").split():
        if w.startswith("ال") and len(w) > 4:
            w = w[2:]
        if len(w) >= 3:
            out.add(w)
    return out


def allergy_matches(db: Session, patient, lines: list[RxLine]) -> list[dict]:
    """A written medicine matches an allergy when a word of one contains a word of the other (spelling-tolerant),
    or when a medication in the clinic library with that name lists the allergy among its allergen words."""
    allergies = [(a, _words(a.allergen)) for a in allergies_of(db, patient)]
    if not allergies:
        return []
    meds = db.scalars(select(LibraryItem).where(LibraryItem.tenant_id == patient.tenant_id,
                                                LibraryItem.kind == "medication"))
    library = []  # (identifying words of a library medicine, its allergen words)
    for m in meds:
        d = json.loads(m.data or "{}")
        names = {w for w in _words(" ".join([m.name, str(d.get("generic", "")), str(d.get("name_en", ""))]))
                 if len(w) >= 5 and not w.isdigit()}
        library.append((names, _words(" ".join(d.get("allergens", [])))))
    found = []
    for line in lines:
        words = _words(line.drug)
        for names, allergens in library:  # the written medicine names a library medicine (e.g. its generic name)
            if names & words:
                words = words | allergens
        for a, keys in allergies:
            if any(k in w or w in k for k in keys for w in words):
                found.append({"drug": line.drug, "allergen": a.allergen, "severity": a.severity})
    return found


@router.get("/patients/{patient_id:int}/prescriptions")
def list_prescriptions(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    rows = db.scalars(select(Prescription).where(Prescription.tenant_id == user.tenant_id,
                                                 Prescription.patient_id == p.id).order_by(Prescription.id.desc()))
    return [rx_view(db, r) for r in rows]


@router.post("/patients/{patient_id:int}/prescriptions", status_code=201)
def write_prescription(patient_id: int, data: RxInput, user: User = Depends(current_user),
                       db: Session = Depends(get_db)):
    if user.role != DOCTOR:
        raise HTTPException(403, {"code": "doctor_only"})
    require_permission(db, user, "clinical.edit")
    p = get_patient(db, user, patient_id)
    lines = [RxLine(drug=x.drug.strip(), dose=x.dose.strip()) for x in data.items if x.drug.strip()]
    if not lines:
        raise HTTPException(422, {"code": "no_items"})
    matches = allergy_matches(db, p, lines)
    if matches and not data.confirm_allergy:
        raise HTTPException(409, {"code": "allergy_warning", "matches": matches})
    rx = Prescription(tenant_id=user.tenant_id, patient_id=p.id, doctor_id=user.id,
                      items=json.dumps([x.model_dump() for x in lines], ensure_ascii=False), notes=data.notes.strip(),
                      allergy_override=json.dumps(matches, ensure_ascii=False) if matches else "")
    db.add(rx)
    db.flush()
    audit(db, user, "prescription.write", rx.id, patient_id=p.id, drugs=[x.drug for x in lines],
          allergy_override=matches or None)
    db.commit()
    return rx_view(db, rx)


@router.post("/prescriptions/{rx_id:int}/void")
def void_prescription(rx_id: int, data: VoidInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    rx = db.get(Prescription, rx_id)
    if not rx or rx.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    get_patient(db, user, rx.patient_id)
    if rx.doctor_id != user.id:  # only the doctor who wrote it
        raise HTTPException(403, {"code": "doctor_only"})
    if rx.voided_at:
        raise HTTPException(409, {"code": "already_voided"})
    rx.voided_at, rx.voided_by, rx.void_reason = datetime.now(timezone.utc), user.id, data.reason.strip()
    audit(db, user, "prescription.void", rx.id, patient_id=rx.patient_id, reason=rx.void_reason)
    db.commit()
    return rx_view(db, rx)


@router.post("/prescriptions/{rx_id:int}/printed")
def mark_printed(rx_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Prints are recorded in the audit log (broader audit plan)."""
    require_permission(db, user, "patients.medical")
    rx = db.get(Prescription, rx_id)
    if not rx or rx.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    get_patient(db, user, rx.patient_id)
    audit(db, user, "prescription.print", rx.id, patient_id=rx.patient_id)
    db.commit()
    return {"ok": True}

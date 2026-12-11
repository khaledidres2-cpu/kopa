"""Periodontal chart and root canal (endodontic) records.

- Measurements are typed by the clinician; the system only checks ranges and adds up figures (bleeding %,
  deep pockets, attachment loss). Any staging text is a hint for the doctor, never a diagnosis.
- Drafts/open records can be edited (every save is in the audit log with what changed); a finalized perio exam
  or a closed endo record is never edited: it is voided with a reason and a new one is made.
"""
import json
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.dental import ALL_TEETH
from app.deps import as_utc, audit, current_user, get_db
from app.models import EndoRecord, PerioExam, TreatmentItem, TreatmentPlan, User
from app.permissions import require_permission
from app.routers.lab import is_doctor, names, today_of
from app.routers.patient_file import get_patient

router = APIRouter(prefix="/api")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731

SITES = ("mb", "b", "db", "ml", "l", "dl")   # three buccal/labial sites, three lingual/palatal sites
MOLARS = {q * 10 + n for q in (1, 2, 3, 4) for n in (6, 7, 8)} | {q * 10 + n for q in (5, 6, 7, 8) for n in (4, 5)}


# ---- perio --------------------------------------------------------------------------------------------

def _int(v, lo, hi):
    if v is None or v == "":
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or int(v) != v or not lo <= v <= hi:
        raise HTTPException(422, {"code": "out_of_range"})
    return int(v)


def clean_perio(raw: dict) -> dict:
    """Keep only known fields, check every number (pocket 0-15 mm, margin -5..15 mm, mobility/furcation 0-3)."""
    teeth = {}
    for key, t in (raw.get("teeth") or {}).items():
        tooth = int(key) if str(key).isdigit() else 0
        if tooth not in ALL_TEETH or not isinstance(t, dict):
            raise HTTPException(422, {"code": "bad_tooth"})
        sites = {}
        for s in SITES:
            v = (t.get("sites") or {}).get(s) or {}
            site = {"pd": _int(v.get("pd"), 0, 15), "gm": _int(v.get("gm"), -5, 15),
                    "bop": bool(v.get("bop")), "sup": bool(v.get("sup")), "plq": bool(v.get("plq"))}
            if site["pd"] is not None or site["gm"] is not None or site["bop"] or site["sup"] or site["plq"]:
                sites[s] = site
        fur = t.get("furcation") or {}
        entry = {"missing": bool(t.get("missing")), "implant": bool(t.get("implant")),
                 "mobility": _int(t.get("mobility"), 0, 3), "sites": sites,
                 "furcation": {k: _int(fur.get(k), 0, 3) for k in ("b", "l") if tooth in MOLARS and fur.get(k) not in (None, "")}}
        if entry["missing"] or entry["implant"] or entry["mobility"] is not None or sites or entry["furcation"]:
            teeth[str(tooth)] = entry
    return {"teeth": teeth}


def perio_summary(data: dict) -> dict:
    measured = bleeding = plaque = pus = deep4 = deep6 = 0
    pd_sum = cal_sum = cal_n = 0
    max_cal = 0
    mobile = furc = present = 0
    for t in data.get("teeth", {}).values():
        if t.get("missing"):
            continue
        present += 1
        mobile += (t.get("mobility") or 0) > 0
        furc += any((v or 0) > 0 for v in (t.get("furcation") or {}).values())
        for s in t.get("sites", {}).values():
            if s.get("pd") is not None:
                measured += 1
                pd_sum += s["pd"]
                deep4 += s["pd"] >= 4
                deep6 += s["pd"] >= 6
                cal = s["pd"] + (s.get("gm") or 0)
                cal_sum, cal_n, max_cal = cal_sum + cal, cal_n + 1, max(max_cal, cal)
            bleeding += bool(s.get("bop"))
            plaque += bool(s.get("plq"))
            pus += bool(s.get("sup"))
    pct = lambda n: round(100 * n / measured) if measured else None  # noqa: E731
    return {"teeth_charted": present, "sites": measured, "mean_pd": round(pd_sum / measured, 1) if measured else None,
            "mean_cal": round(cal_sum / cal_n, 1) if cal_n else None, "max_cal": max_cal if cal_n else None,
            "bop_pct": pct(bleeding), "plaque_pct": pct(plaque), "pus_sites": pus, "sites_4": deep4, "sites_6": deep6,
            "mobile_teeth": mobile, "furcation_teeth": furc}


def perio_view(db: Session, e: PerioExam, who: dict) -> dict:
    data = json.loads(e.data or "{}")
    return {"id": e.id, "exam_date": e.exam_date.isoformat(), "status": e.status, "doctor_id": e.doctor_id,
            "doctor_name": who.get(e.doctor_id, ""), "notes": e.notes, "data": data, "summary": perio_summary(data),
            "created_by_name": who.get(e.created_by, ""), "created_at": iso(e.created_at), "updated_at": iso(e.updated_at),
            "finalized_by_name": who.get(e.finalized_by, ""), "finalized_at": iso(e.finalized_at),
            "voided_by_name": who.get(e.voided_by, ""), "voided_at": iso(e.voided_at), "void_reason": e.void_reason}


def get_exam(db: Session, user: User, exam_id: int) -> PerioExam:
    e = db.get(PerioExam, exam_id)
    if not e or e.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    get_patient(db, user, e.patient_id)  # doctors: own patients only
    return e


@router.get("/patients/{patient_id:int}/perio")
def list_perio(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    exams = list(db.scalars(select(PerioExam).where(PerioExam.tenant_id == user.tenant_id, PerioExam.patient_id == p.id)
                            .order_by(PerioExam.exam_date.desc(), PerioExam.id.desc())))
    who = names(db, User, {x for e in exams for x in (e.doctor_id, e.created_by, e.finalized_by, e.voided_by)})
    return [perio_view(db, e, who) for e in exams]


class PerioNew(BaseModel):
    client_key: str | None = Field(default=None, max_length=64)
    exam_date: date | None = None
    copy_from: int | None = None   # carry missing teeth / implants from an earlier exam (not the measurements)


@router.post("/patients/{patient_id:int}/perio", status_code=201)
def new_perio(patient_id: int, data: PerioNew, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    p = get_patient(db, user, patient_id)
    if data.client_key and (same := db.scalar(select(PerioExam).where(PerioExam.tenant_id == user.tenant_id,
                                                                     PerioExam.client_key == data.client_key))):
        return perio_view(db, same, names(db, User, {same.doctor_id, same.created_by}))
    start = {"teeth": {}}
    if data.copy_from:
        prev = get_exam(db, user, data.copy_from)
        for k, t in json.loads(prev.data or "{}").get("teeth", {}).items():
            if t.get("missing") or t.get("implant"):
                start["teeth"][k] = {"missing": t.get("missing", False), "implant": t.get("implant", False),
                                     "mobility": None, "sites": {}, "furcation": {}}
    e = PerioExam(tenant_id=user.tenant_id, patient_id=p.id, client_key=data.client_key, created_by=user.id,
                  doctor_id=user.id if user.role == "doctor" else None, exam_date=data.exam_date or today_of(db, user),
                  data=json.dumps(start))
    db.add(e)
    db.flush()
    audit(db, user, "perio.create", p.id, exam_id=e.id)
    db.commit()
    return perio_view(db, e, names(db, User, {e.doctor_id, e.created_by}))


class PerioSave(BaseModel):
    data: dict
    notes: str = Field(default="", max_length=4000)
    exam_date: date | None = None


@router.post("/perio/{exam_id:int}")
def save_perio(exam_id: int, body: PerioSave, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    e = get_exam(db, user, exam_id)
    if e.status != "draft":
        raise HTTPException(409, {"code": "record_locked"})
    data = clean_perio(body.data)
    before = json.loads(e.data or "{}").get("teeth", {})
    changed = sorted({k for k in set(before) | set(data["teeth"]) if before.get(k) != data["teeth"].get(k)}, key=int)
    e.data, e.notes = json.dumps(data), body.notes.strip()
    e.exam_date = body.exam_date or e.exam_date
    e.updated_at = datetime.now(timezone.utc)
    if changed or body.notes:
        audit(db, user, "perio.save", e.patient_id, exam_id=e.id, teeth=changed)
    db.commit()
    return perio_view(db, e, names(db, User, {e.doctor_id, e.created_by}))


@router.post("/perio/{exam_id:int}/finalize")
def finalize_perio(exam_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not is_doctor(db, user):
        raise HTTPException(403, {"code": "doctor_only"})
    e = get_exam(db, user, exam_id)
    if e.status != "draft":
        raise HTTPException(409, {"code": "record_locked"})
    if not perio_summary(json.loads(e.data or "{}"))["sites"]:
        raise HTTPException(422, {"code": "empty"})
    e.status, e.finalized_by, e.finalized_at = "final", user.id, datetime.now(timezone.utc)
    e.doctor_id = e.doctor_id or user.id
    audit(db, user, "perio.finalize", e.patient_id, exam_id=e.id, summary=perio_summary(json.loads(e.data)))
    db.commit()
    return perio_view(db, e, names(db, User, {e.doctor_id, e.created_by, e.finalized_by}))


class Void(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


@router.post("/perio/{exam_id:int}/void")
def void_perio(exam_id: int, body: Void, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not is_doctor(db, user):
        raise HTTPException(403, {"code": "doctor_only"})
    e = get_exam(db, user, exam_id)
    if e.status == "voided":
        raise HTTPException(409, {"code": "record_locked"})
    e.status, e.voided_by, e.voided_at, e.void_reason = "voided", user.id, datetime.now(timezone.utc), body.reason.strip()
    audit(db, user, "perio.void", e.patient_id, exam_id=e.id, reason=e.void_reason)
    db.commit()
    return perio_view(db, e, names(db, User, {e.doctor_id, e.created_by, e.finalized_by, e.voided_by}))


# ---- endo ---------------------------------------------------------------------------------------------

THERMAL = ("normal", "none", "lingering", "exaggerated", "na")
TENDER = ("normal", "tender", "na")
YESNO = ("yes", "no", "na")
TESTS = {"cold": THERMAL, "heat": THERMAL, "percussion": TENDER, "palpation": TENDER, "bite": TENDER,
         "swelling": YESNO, "sinus_tract": YESNO}
PULPAL = ("normal", "reversible_pulpitis", "symptomatic_irreversible", "asymptomatic_irreversible", "necrosis",
          "previously_treated", "previously_initiated")
PERIAPICAL = ("normal", "symptomatic_ap", "asymptomatic_ap", "acute_abscess", "chronic_abscess", "condensing_osteitis")
CANAL_STATUS = ("located", "shaped", "obturated", "calcified", "not_found")


def _txt(v, n):
    return str(v or "").strip()[:n]


def _num(v, lo, hi):
    if v in (None, ""):
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        raise HTTPException(422, {"code": "out_of_range"})
    if not lo <= f <= hi:
        raise HTTPException(422, {"code": "out_of_range"})
    return round(f, 1)


def clean_endo(raw: dict, tooth: int) -> dict:
    tests = {}
    for k, allowed in TESTS.items():
        v = (raw.get("tests") or {}).get(k)
        if v not in (None, ""):
            if v not in allowed:
                raise HTTPException(422, {"code": "invalid"})
            tests[k] = v
    t = raw.get("tests") or {}
    tests["ept"] = _num(t.get("ept"), 0, 80)
    tests["mobility"] = _int(t.get("mobility"), 0, 3)
    tests["probing"] = _int(t.get("probing"), 0, 15)
    tests["control"] = _txt(t.get("control"), 120)
    for k in ("pulpal", "periapical"):
        if raw.get(k) not in (None, "") and raw.get(k) not in (PULPAL if k == "pulpal" else PERIAPICAL):
            raise HTTPException(422, {"code": "invalid"})
    canals = []
    for c in (raw.get("canals") or [])[:8]:
        if c.get("status") not in (None, "") and c.get("status") not in CANAL_STATUS:
            raise HTTPException(422, {"code": "invalid"})
        name = _txt(c.get("name"), 10)
        if name:
            canals.append({"name": name, "wl": _num(c.get("wl"), 5, 40), "ref": _txt(c.get("ref"), 30),
                           "maf": _txt(c.get("maf"), 12), "taper": _txt(c.get("taper"), 8),
                           "obturation": _txt(c.get("obturation"), 60), "status": c.get("status") or "located"})
    sessions = []
    for s in (raw.get("sessions") or [])[:30]:
        try:
            when = date.fromisoformat(str(s.get("date")))
        except ValueError:
            raise HTTPException(422, {"code": "invalid"})
        sessions.append({"date": when.isoformat(), "work": _txt(s.get("work"), 300), "irrigation": _txt(s.get("irrigation"), 120),
                         "medicament": _txt(s.get("medicament"), 120), "note": _txt(s.get("note"), 1000),
                         "by": _txt(s.get("by"), 120)})
    return {"tooth": tooth, "complaint": _txt(raw.get("complaint"), 1000), "tests": tests,
            "pulpal": raw.get("pulpal") or "", "periapical": raw.get("periapical") or "",
            "radiograph": _txt(raw.get("radiograph"), 1000), "canals": canals, "sessions": sessions,
            "plan": _txt(raw.get("plan"), 1000), "prognosis": raw.get("prognosis") if raw.get("prognosis") in ("good", "fair", "poor", "hopeless") else ""}


def endo_view(e: EndoRecord, who: dict) -> dict:
    return {"id": e.id, "tooth": e.tooth, "status": e.status, "doctor_id": e.doctor_id, "doctor_name": who.get(e.doctor_id, ""),
            "plan_item_id": e.plan_item_id, "data": json.loads(e.data or "{}"), "created_at": iso(e.created_at),
            "updated_at": iso(e.updated_at), "created_by_name": who.get(e.created_by, ""),
            "closed_by_name": who.get(e.closed_by, ""), "closed_at": iso(e.closed_at),
            "voided_by_name": who.get(e.voided_by, ""), "voided_at": iso(e.voided_at), "void_reason": e.void_reason}


def endo_who(db: Session, e: EndoRecord) -> dict:
    return names(db, User, {e.doctor_id, e.created_by, e.closed_by, e.voided_by})


def get_endo(db: Session, user: User, record_id: int) -> EndoRecord:
    e = db.get(EndoRecord, record_id)
    if not e or e.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    get_patient(db, user, e.patient_id)
    return e


@router.get("/patients/{patient_id:int}/endo")
def list_endo(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "patients.medical")
    p = get_patient(db, user, patient_id)
    rows = list(db.scalars(select(EndoRecord).where(EndoRecord.tenant_id == user.tenant_id, EndoRecord.patient_id == p.id)
                           .order_by(EndoRecord.id.desc())))
    who = names(db, User, {x for e in rows for x in (e.doctor_id, e.created_by, e.closed_by, e.voided_by)})
    return [endo_view(e, who) for e in rows]


class EndoNew(BaseModel):
    tooth: int
    plan_item_id: int | None = None
    client_key: str | None = Field(default=None, max_length=64)


@router.post("/patients/{patient_id:int}/endo", status_code=201)
def new_endo(patient_id: int, body: EndoNew, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    p = get_patient(db, user, patient_id)
    if body.client_key and (same := db.scalar(select(EndoRecord).where(EndoRecord.tenant_id == user.tenant_id,
                                                                      EndoRecord.client_key == body.client_key))):
        return endo_view(same, endo_who(db, same))
    if body.tooth not in ALL_TEETH:
        raise HTTPException(422, {"code": "bad_tooth"})
    if (open_one := db.scalar(select(EndoRecord.id).where(EndoRecord.tenant_id == user.tenant_id, EndoRecord.patient_id == p.id,
                                                          EndoRecord.tooth == body.tooth, EndoRecord.status == "open"))):
        raise HTTPException(409, {"code": "open_exists", "record_id": open_one})
    if body.plan_item_id is not None:
        item = db.get(TreatmentItem, body.plan_item_id)
        plan = db.get(TreatmentPlan, item.plan_id) if item else None
        if not item or item.tenant_id != user.tenant_id or plan.patient_id != p.id:
            raise HTTPException(422, {"code": "bad_reference"})
    e = EndoRecord(tenant_id=user.tenant_id, patient_id=p.id, tooth=body.tooth, plan_item_id=body.plan_item_id,
                   client_key=body.client_key, created_by=user.id, doctor_id=user.id if user.role == "doctor" else None,
                   data=json.dumps(clean_endo({}, body.tooth)))
    db.add(e)
    db.flush()
    audit(db, user, "endo.create", p.id, endo_id=e.id, tooth=e.tooth)
    db.commit()
    return endo_view(e, endo_who(db, e))


class EndoSave(BaseModel):
    data: dict


@router.post("/endo/{record_id:int}")
def save_endo(record_id: int, body: EndoSave, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "clinical.edit")
    e = get_endo(db, user, record_id)
    if e.status != "open":
        raise HTTPException(409, {"code": "record_locked"})
    before = json.loads(e.data or "{}")
    after = clean_endo(body.data, e.tooth)
    changed = [k for k in after if before.get(k) != after.get(k)]
    e.data, e.updated_at = json.dumps(after, ensure_ascii=False), datetime.now(timezone.utc)
    if changed:  # what changed is kept, so nothing changes silently
        audit(db, user, "endo.save", e.patient_id, endo_id=e.id, tooth=e.tooth, fields=changed,
              before={k: before.get(k) for k in changed if k in ("pulpal", "periapical", "canals")},
              after={k: after.get(k) for k in changed if k in ("pulpal", "periapical", "canals")})
    db.commit()
    return endo_view(e, endo_who(db, e))


@router.post("/endo/{record_id:int}/close")
def close_endo(record_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not is_doctor(db, user):
        raise HTTPException(403, {"code": "doctor_only"})
    e = get_endo(db, user, record_id)
    if e.status != "open":
        raise HTTPException(409, {"code": "record_locked"})
    data = json.loads(e.data or "{}")
    if not data.get("pulpal") or not data.get("periapical"):
        raise HTTPException(422, {"code": "diagnosis_needed"})
    e.status, e.closed_by, e.closed_at = "closed", user.id, datetime.now(timezone.utc)
    e.doctor_id = e.doctor_id or user.id
    audit(db, user, "endo.close", e.patient_id, endo_id=e.id, tooth=e.tooth)
    db.commit()
    return endo_view(e, endo_who(db, e))


@router.post("/endo/{record_id:int}/void")
def void_endo(record_id: int, body: Void, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not is_doctor(db, user):
        raise HTTPException(403, {"code": "doctor_only"})
    e = get_endo(db, user, record_id)
    if e.status == "voided":
        raise HTTPException(409, {"code": "record_locked"})
    e.status, e.voided_by, e.voided_at, e.void_reason = "voided", user.id, datetime.now(timezone.utc), body.reason.strip()
    audit(db, user, "endo.void", e.patient_id, endo_id=e.id, reason=e.void_reason)
    db.commit()
    return endo_view(e, endo_who(db, e))

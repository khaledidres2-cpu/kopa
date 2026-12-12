"""Phase 4 — CRM and growth: leads board, ready WhatsApp messages (wa.me links opened by a person), recall list for
periodic check-ups, the clinic's online booking page (requests confirmed by reception), and post-visit ratings via a
private link / QR code.

Nothing is sent automatically: Kopa prepares the message and the link; a staff member sends it from their own WhatsApp.
Public pages (booking, rating) show no patient data and accept only what they need.
"""
import json
import re
import secrets
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.deps import across_clinics, as_utc, audit, current_user, get_db, get_in_tenant, scope, token_digest
from app.models import (DOCTOR, OWNER, Appointment, BookingRequest, ContactLog, Lead, LeadActivity, Patient, Tenant, User,
                        VisitRating)
from app.permissions import require_permission
from app.routers.clinic import DAYS, hours_of
from app.routers.lab import names, today_of

router = APIRouter(prefix="/api")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731
STAGES = ("new", "contacted", "interested", "booked", "won", "lost")
SOURCES = ("walk_in", "phone", "whatsapp", "facebook", "instagram", "tiktok", "referral", "website", "online_booking", "other")
PURPOSES = ("recall", "reminder", "balance", "rating", "general", "booking", "lead")
ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
DEFAULT_TEMPLATES = {
    "reminder": "مرحباً {name}، نذكّرك بموعدك في {clinic} يوم {date} الساعة {time} مع {doctor}. للتعديل يرجى الرد على هذه الرسالة.",
    "recall": "مرحباً {name}، مرّ وقت على آخر زيارة لك في {clinic}. ننصح بفحص دوري للأسنان، هل نحجز لك موعداً؟",
    "balance": "مرحباً {name}، نود تذكيرك بأن المتبقي على حسابك في {clinic} هو {amount}. شكراً لك.",
    "rating": "شكراً لزيارتك {clinic} يا {name}. يسعدنا تقييمك للزيارة من هذا الرابط: {link}",
    "lead": "مرحباً {name}، شكراً لتواصلك مع {clinic}. يسعدنا مساعدتك وحجز موعد مناسب لك.",
    "booking": "مرحباً {name}، تم تأكيد موعدك في {clinic} يوم {date} الساعة {time}. نراك قريباً.",
    "general": "مرحباً {name}، معك {clinic}.",
}


def templates_of(t: Tenant) -> dict:
    saved = json.loads(t.message_templates) if t.message_templates else {}
    return {k: saved.get(k) or v for k, v in DEFAULT_TEMPLATES.items()}


def wa_number(phone: str, country: str) -> str:
    """'0912 345 678' → '249912345678'; '+249…' / '00249…' kept; other forms returned as digits."""
    digits = re.sub(r"\D", "", (phone or "").translate(ARABIC_DIGITS))
    if digits.startswith("00"):
        return digits[2:]
    if digits.startswith(country):
        return digits
    if digits.startswith("0"):
        return country + digits[1:]
    return country + digits if len(digits) <= 9 else digits


# ---- leads --------------------------------------------------------------------------------------------

class LeadInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    phone: str = Field(default="", max_length=40)
    source: str = "other"
    interest: str = Field(default="", max_length=200)
    owner_id: int | None = None
    follow_up_on: date | None = None
    note: str = Field(default="", max_length=500)


def lead_view(x: Lead, who: dict | None = None) -> dict:
    return {"id": x.id, "name": x.name, "phone": x.phone, "source": x.source, "interest": x.interest, "stage": x.stage,
            "owner_id": x.owner_id, "owner": (who or {}).get(x.owner_id, ""), "follow_up_on": x.follow_up_on.isoformat() if x.follow_up_on else None,
            "lost_reason": x.lost_reason, "patient_id": x.patient_id, "created_at": iso(x.created_at), "updated_at": iso(x.updated_at)}


def check_owner(db: Session, user: User, owner_id: int | None) -> None:
    if owner_id is not None:
        get_in_tenant(db, User, owner_id, user)


def activity(db: Session, user: User | None, lead: Lead, kind: str, text: str = "") -> None:
    db.add(LeadActivity(tenant_id=lead.tenant_id, lead_id=lead.id, kind=kind, text=text[:500], by=user.id if user else None))
    lead.updated_at = datetime.now(timezone.utc)


@router.get("/leads")
def list_leads(closed: bool = False, q: str = Query(default="", max_length=100), user: User = Depends(current_user),
               db: Session = Depends(get_db)):
    require_permission(db, user, "crm.view")
    query = select(Lead).where(Lead.tenant_id == user.tenant_id)
    if not closed:  # won/lost leave the board after 30 days
        query = query.where((Lead.stage.not_in(("won", "lost"))) | (Lead.updated_at >= datetime.now(timezone.utc) - timedelta(days=30)))
    if q.strip():
        query = query.where(Lead.name.ilike(f"%{q.strip()}%") | Lead.phone.ilike(f"%{q.strip()}%"))
    rows = list(db.scalars(query.order_by(Lead.follow_up_on.is_(None), Lead.follow_up_on, Lead.id.desc()).limit(500)))
    who = names(db, User, {r.owner_id for r in rows})
    return [lead_view(r, who) for r in rows]


@router.post("/leads", status_code=201)
def add_lead(data: LeadInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "crm.manage")
    if data.source not in SOURCES:
        raise HTTPException(422, {"code": "source"})
    check_owner(db, user, data.owner_id)
    lead = Lead(tenant_id=user.tenant_id, name=data.name.strip(), phone=data.phone.strip(), source=data.source,
                interest=data.interest.strip(), owner_id=data.owner_id or user.id, follow_up_on=data.follow_up_on, created_by=user.id)
    db.add(lead)
    db.flush()
    activity(db, user, lead, "created", data.note.strip())
    audit(db, user, "lead.create", lead.id, source=lead.source)
    db.commit()
    return lead_view(lead, names(db, User, [lead.owner_id]))


@router.get("/leads/{lead_id:int}")
def read_lead(lead_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "crm.view")
    lead = get_in_tenant(db, Lead, lead_id, user)
    acts = list(db.scalars(select(LeadActivity).where(LeadActivity.lead_id == lead.id).order_by(LeadActivity.id.desc())))
    who = names(db, User, {a.by for a in acts} | {lead.owner_id})
    return lead_view(lead, who) | {"activities": [{"kind": a.kind, "text": a.text, "by": who.get(a.by, ""), "at": iso(a.at)} for a in acts]}


@router.post("/leads/{lead_id:int}")
def edit_lead(lead_id: int, data: LeadInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "crm.manage")
    lead = get_in_tenant(db, Lead, lead_id, user)
    if data.source not in SOURCES:
        raise HTTPException(422, {"code": "source"})
    check_owner(db, user, data.owner_id)
    lead.name, lead.phone, lead.source, lead.interest = data.name.strip(), data.phone.strip(), data.source, data.interest.strip()
    lead.owner_id, lead.follow_up_on = data.owner_id, data.follow_up_on
    if data.note.strip():
        activity(db, user, lead, "note", data.note.strip())
    lead.updated_at = datetime.now(timezone.utc)
    db.commit()
    return lead_view(lead, names(db, User, [lead.owner_id]))


class StageInput(BaseModel):
    stage: str
    reason: str = Field(default="", max_length=300)
    follow_up_on: date | None = None


@router.post("/leads/{lead_id:int}/stage")
def move_lead(lead_id: int, data: StageInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "crm.manage")
    lead = get_in_tenant(db, Lead, lead_id, user)
    if data.stage not in STAGES:
        raise HTTPException(422, {"code": "stage"})
    if data.stage == "lost" and len(data.reason.strip()) < 3:
        raise HTTPException(422, {"code": "reason_needed"})
    if data.stage == "won" and not lead.patient_id:
        raise HTTPException(422, {"code": "link_patient_first"})
    before = lead.stage
    lead.stage, lead.lost_reason = data.stage, data.reason.strip() if data.stage == "lost" else ""
    if data.follow_up_on is not None:
        lead.follow_up_on = data.follow_up_on
    activity(db, user, lead, "stage", f"{before} → {data.stage}" + (f" · {lead.lost_reason}" if lead.lost_reason else ""))
    db.commit()
    return lead_view(lead, names(db, User, [lead.owner_id]))


class NoteInput(BaseModel):
    kind: str = "note"     # note | call | whatsapp
    text: str = Field(default="", max_length=500)
    follow_up_on: date | None = None


@router.post("/leads/{lead_id:int}/note")
def lead_note(lead_id: int, data: NoteInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "crm.manage")
    lead = get_in_tenant(db, Lead, lead_id, user)
    if data.kind not in ("note", "call", "whatsapp"):
        raise HTTPException(422, {"code": "kind"})
    if data.kind == "note" and not data.text.strip():
        raise HTTPException(422, {"code": "text_needed"})
    activity(db, user, lead, data.kind, data.text.strip())
    if data.kind in ("call", "whatsapp") and lead.stage == "new":
        lead.stage = "contacted"
    if data.follow_up_on is not None:
        lead.follow_up_on = data.follow_up_on
    db.commit()
    return lead_view(lead, names(db, User, [lead.owner_id]))


class LinkInput(BaseModel):
    patient_id: int


@router.post("/leads/{lead_id:int}/link")
def link_lead(lead_id: int, data: LinkInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """The enquiry became a patient (registered with the usual duplicate checks): link it and mark it won."""
    require_permission(db, user, "crm.manage")
    lead = get_in_tenant(db, Lead, lead_id, user)
    p = get_in_tenant(db, Patient, data.patient_id, user)
    lead.patient_id, lead.stage = p.id, "won"
    activity(db, user, lead, "stage", f"→ won · #{p.id}")
    if not p.referral_source:
        p.referral_source = lead.source
    db.commit()
    return lead_view(lead, names(db, User, [lead.owner_id]))


# ---- messages (WhatsApp links) -------------------------------------------------------------------------

@router.get("/messages/templates")
def get_templates(user: User = Depends(current_user), db: Session = Depends(get_db)):
    t = db.get(Tenant, user.tenant_id)
    return {"templates": templates_of(t), "defaults": DEFAULT_TEMPLATES, "country_code": t.phone_country_code}


class TemplatesInput(BaseModel):
    templates: dict[str, str]
    country_code: str = Field(default="249", pattern=r"^\d{1,4}$")


@router.post("/messages/templates")
def set_templates(data: TemplatesInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != OWNER:
        raise HTTPException(403, "Permission denied")
    if set(data.templates) - set(DEFAULT_TEMPLATES) or any(len(v) > 1000 for v in data.templates.values()):
        raise HTTPException(422, {"code": "invalid"})
    t = db.get(Tenant, user.tenant_id)
    t.message_templates = json.dumps({k: v.strip() for k, v in data.templates.items() if v.strip()}, ensure_ascii=False)
    t.phone_country_code = data.country_code
    audit(db, user, "clinic.messages", None)
    db.commit()
    return get_templates(user, db)


class ContactInput(BaseModel):
    patient_id: int | None = None
    lead_id: int | None = None
    purpose: str = "general"
    channel: str = "whatsapp"
    note: str = Field(default="", max_length=300)


@router.post("/contacts", status_code=201)
def log_contact(data: ContactInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Records that someone opened a WhatsApp message / called (so the team sees who was already contacted)."""
    if data.purpose not in PURPOSES or data.channel not in ("whatsapp", "call"):
        raise HTTPException(422, {"code": "invalid"})
    if data.lead_id is not None:
        require_permission(db, user, "crm.manage")
        lead = get_in_tenant(db, Lead, data.lead_id, user)
        activity(db, user, lead, data.channel, data.note.strip())
        if lead.stage == "new":
            lead.stage = "contacted"
    if data.patient_id is not None:
        require_permission(db, user, "patients.view")
        from app.routers.patient_file import get_patient
        get_patient(db, user, data.patient_id)
        db.add(ContactLog(tenant_id=user.tenant_id, patient_id=data.patient_id, purpose=data.purpose, channel=data.channel,
                          note=data.note.strip(), by=user.id))
    db.commit()
    return {"ok": True}


# ---- recall list --------------------------------------------------------------------------------------

@router.get("/crm/recall")
def recall_list(months: int | None = Query(default=None, ge=1, le=36), user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Patients whose last completed visit is older than N months (clinic setting) and who have no upcoming booking,
    with the last time someone contacted them for a recall."""
    require_permission(db, user, "crm.view")
    t = db.get(Tenant, user.tenant_id)
    n = months or t.recall_months
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=round(n * 30.4))
    last = (select(Appointment.patient_id, func.max(Appointment.start).label("last")).where(
        Appointment.tenant_id == t.id, Appointment.status == "completed").group_by(Appointment.patient_id).subquery())
    upcoming = select(Appointment.patient_id).where(Appointment.tenant_id == t.id, Appointment.start >= now,
                                                    Appointment.status.in_(("booked", "waiting")))
    rows = db.execute(select(Patient.id, Patient.name, Patient.phone, last.c.last).join(last, last.c.patient_id == Patient.id)
                      .where(Patient.tenant_id == t.id, last.c.last < cutoff, Patient.id.not_in(upcoming))
                      .order_by(last.c.last).limit(300)).all()
    contacted = dict(db.execute(select(ContactLog.patient_id, func.max(ContactLog.at)).where(
        ContactLog.tenant_id == t.id, ContactLog.purpose == "recall", ContactLog.patient_id.in_([r[0] for r in rows] or [0]))
        .group_by(ContactLog.patient_id)).all())
    return {"months": n, "patients": [{"patient_id": pid, "name": nm, "phone": ph, "last_visit": iso(lv),
                                       "months_since": round((now - as_utc(lv)).days / 30.4, 1),
                                       "last_contact": iso(contacted.get(pid))} for pid, nm, ph, lv in rows]}


class GrowthSettings(BaseModel):
    recall_months: int = Field(default=6, ge=1, le=36)
    booking_days: int = Field(default=14, ge=1, le=60)
    booking_note: str = Field(default="", max_length=300)


@router.post("/crm/settings")
def growth_settings(data: GrowthSettings, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != OWNER:
        raise HTTPException(403, "Permission denied")
    t = db.get(Tenant, user.tenant_id)
    t.recall_months, t.booking_days, t.booking_note = data.recall_months, data.booking_days, data.booking_note.strip()
    audit(db, user, "clinic.growth", None, recall_months=t.recall_months, booking_days=t.booking_days)
    db.commit()
    return booking_settings_view(t)


# ---- online booking -----------------------------------------------------------------------------------

def booking_settings_view(t: Tenant) -> dict:
    return {"enabled": t.booking_enabled and bool(t.booking_token_hash), "booking_days": t.booking_days,
            "booking_note": t.booking_note, "recall_months": t.recall_months}


@router.get("/crm/settings")
def read_growth_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return booking_settings_view(db.get(Tenant, user.tenant_id))


@router.post("/crm/booking-link")
def new_booking_link(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Owner: turn the online booking page on with a new link (an older link stops working). Token shown once."""
    if user.role != OWNER:
        raise HTTPException(403, "Permission denied")
    t = db.get(Tenant, user.tenant_id)
    token = secrets.token_urlsafe(12)
    t.booking_token_hash, t.booking_enabled = token_digest(token), True
    audit(db, user, "clinic.booking_link", None)
    db.commit()
    return booking_settings_view(t) | {"token": token}


@router.post("/crm/booking-off")
def booking_off(user: User = Depends(current_user), db: Session = Depends(get_db)):
    if user.role != OWNER:
        raise HTTPException(403, "Permission denied")
    t = db.get(Tenant, user.tenant_id)
    t.booking_token_hash, t.booking_enabled = None, False
    audit(db, user, "clinic.booking_off", None)
    db.commit()
    return booking_settings_view(t)


def clinic_for_booking(db: Session, token: str) -> Tenant:
    if not token or len(token) > 100:
        raise HTTPException(404, "Record not found")
    with across_clinics(db):
        t = db.scalar(select(Tenant).where(Tenant.booking_token_hash == token_digest(token)))
    if not t or not t.booking_enabled or not t.active:
        raise HTTPException(404, "Record not found")
    scope(db, t.id)
    return t


def free_slots(db: Session, t: Tenant, doctor_id: int | None, days: int) -> list[dict]:
    """Free start times per day from working hours, the clinic's default visit length and existing bookings. A slot is
    free if the chosen doctor (or, with none chosen, at least one doctor) has nothing booked then."""
    tz = ZoneInfo(t.timezone)
    step = timedelta(minutes=t.default_visit_minutes or 30)
    now = datetime.now(timezone.utc) + timedelta(hours=1)
    doctors = [d for d, in db.execute(select(User.id).where(User.tenant_id == t.id, User.role == DOCTOR, User.active.is_(True)))]
    if doctor_id is not None:
        doctors = [d for d in doctors if d == doctor_id]
    if not doctors:
        return []
    today = datetime.now(tz).date()
    end_all = datetime.combine(today + timedelta(days=days + 1), time.min, tz)
    busy = db.execute(select(Appointment.doctor_id, Appointment.start, Appointment.end).where(
        Appointment.tenant_id == t.id, Appointment.start < end_all.astimezone(timezone.utc),
        Appointment.start >= datetime.combine(today, time.min, tz).astimezone(timezone.utc),
        Appointment.status.not_in(("cancelled", "no_show")))).all()
    pending = db.execute(select(BookingRequest.doctor_id, BookingRequest.start).where(
        BookingRequest.tenant_id == t.id, BookingRequest.status == "pending")).all()
    hours = hours_of(t)
    out = []
    for k in range(days + 1):
        day = today + timedelta(days=k)
        span = hours.get(DAYS[(day.weekday() + 2) % 7])   # Monday=0 → 'mon' is index 2
        if not span:
            continue
        a = datetime.combine(day, time.fromisoformat(span[0]), tz)
        b = datetime.combine(day, time.fromisoformat(span[1]), tz)
        times = []
        while a + step <= b:
            s_utc, e_utc = a.astimezone(timezone.utc), (a + step).astimezone(timezone.utc)
            if s_utc >= now:
                free = [d for d in doctors if not any(
                    bd == d and as_utc(bs) < e_utc and as_utc(be or bs + step) > s_utc for bd, bs, be in busy)
                    and not any(pd in (d, None) and as_utc(ps) == s_utc for pd, ps in pending)]
                if free:
                    times.append(a.strftime("%H:%M"))
            a += step
        if times:
            out.append({"date": day.isoformat(), "times": times})
    return out


@router.get("/public/booking/{token}")
def public_booking(token: str, doctor_id: int | None = None, db: Session = Depends(get_db)):
    t = clinic_for_booking(db, token)
    doctors = [{"id": i, "name": n} for i, n in db.execute(select(User.id, User.full_name).where(
        User.tenant_id == t.id, User.role == DOCTOR, User.active.is_(True)).order_by(User.id))]
    if doctor_id is not None and doctor_id not in {d["id"] for d in doctors}:
        raise HTTPException(404, "Record not found")
    return {"clinic": t.name, "address": t.address, "phone": t.phone, "note": t.booking_note, "doctors": doctors,
            "minutes": t.default_visit_minutes, "slots": free_slots(db, t, doctor_id, t.booking_days)}


class PublicBookingInput(BaseModel):
    name: str = Field(min_length=2, max_length=150)
    phone: str = Field(min_length=7, max_length=40)
    doctor_id: int | None = None
    date: date
    time: str = Field(pattern=r"^\d{2}:\d{2}$")
    note: str = Field(default="", max_length=300)
    website: str = ""   # left empty by people; bots fill it


@router.post("/public/booking/{token}", status_code=201)
def public_book(token: str, data: PublicBookingInput, db: Session = Depends(get_db)):
    t = clinic_for_booking(db, token)
    if data.website:
        raise HTTPException(422, {"code": "invalid"})
    phone = re.sub(r"\D", "", data.phone.translate(ARABIC_DIGITS))
    if len(phone) < 7:
        raise HTTPException(422, {"code": "phone"})
    open_by_phone = db.scalar(select(func.count(BookingRequest.id)).where(
        BookingRequest.tenant_id == t.id, BookingRequest.status == "pending", BookingRequest.phone == phone)) or 0
    open_all = db.scalar(select(func.count(BookingRequest.id)).where(
        BookingRequest.tenant_id == t.id, BookingRequest.status == "pending")) or 0
    if open_by_phone >= 2 or open_all >= 100:
        raise HTTPException(429, {"code": "too_many_requests"})
    if data.time not in next((d["times"] for d in free_slots(db, t, data.doctor_id, t.booking_days)
                              if d["date"] == data.date.isoformat()), []):
        raise HTTPException(409, {"code": "slot_taken"})
    start = datetime.combine(data.date, time.fromisoformat(data.time), ZoneInfo(t.timezone)).astimezone(timezone.utc)
    req = BookingRequest(tenant_id=t.id, name=data.name.strip(), phone=phone, doctor_id=data.doctor_id, start=start,
                         note=data.note.strip())
    db.add(req)
    db.commit()
    return {"ok": True, "date": data.date.isoformat(), "time": data.time, "clinic": t.name, "phone": t.phone}


def request_view(r: BookingRequest, who: dict) -> dict:
    return {"id": r.id, "name": r.name, "phone": r.phone, "doctor_id": r.doctor_id, "doctor": who.get(r.doctor_id, ""),
            "start": iso(r.start), "note": r.note, "status": r.status, "decline_reason": r.decline_reason,
            "patient_id": r.patient_id, "appointment_id": r.appointment_id, "created_at": iso(r.created_at)}


@router.get("/booking-requests")
def list_requests(status: str = "pending", user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "crm.view")
    query = select(BookingRequest).where(BookingRequest.tenant_id == user.tenant_id)
    if status:
        query = query.where(BookingRequest.status.in_(status.split(",")))
    rows = list(db.scalars(query.order_by(BookingRequest.start).limit(300)))
    who = names(db, User, {r.doctor_id for r in rows})
    return [request_view(r, who) for r in rows]


class ConfirmInput(BaseModel):
    patient_id: int | None = None           # an existing patient (chosen from the duplicate warning)
    confirm_not_duplicate: bool = False
    doctor_id: int
    room_id: int | None = None              # default: the doctor's room
    start: datetime | None = None           # clinic time; default = requested time
    allow_overlap: bool = False


@router.post("/booking-requests/{request_id:int}/confirm")
def confirm_request(request_id: int, data: ConfirmInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Registers the person (usual duplicate check → 409 possible_duplicate) and books the appointment (usual overlap
    warning → 409 time_taken), then closes the request."""
    require_permission(db, user, "crm.manage")
    from app.routers.appointments import AppointmentInput, book
    from app.routers.patients import PatientInput, add_patient
    req = get_in_tenant(db, BookingRequest, request_id, user)
    if req.status != "pending":
        raise HTTPException(409, {"code": "not_pending"})
    pid = data.patient_id or req.patient_id
    if pid is None:
        created = add_patient(PatientInput(name=req.name, phone=req.phone, referral_source="online_booking",
                                           confirm_not_duplicate=data.confirm_not_duplicate), user, db)
        pid = created["id"]
        req = db.get(BookingRequest, request_id)
        req.patient_id = pid
        db.commit()
    else:
        get_in_tenant(db, Patient, pid, user)
    tz = db.get(Tenant, user.tenant_id).timezone
    start = data.start or as_utc(req.start).astimezone(ZoneInfo(tz)).replace(tzinfo=None)
    appt = book(AppointmentInput(patient_id=pid, doctor_id=data.doctor_id, room_id=data.room_id, start=start, allow_overlap=data.allow_overlap), user, db)
    req = db.get(BookingRequest, request_id)
    req.status, req.patient_id, req.appointment_id = "confirmed", pid, appt["id"]
    req.handled_by, req.handled_at = user.id, datetime.now(timezone.utc)
    audit(db, user, "booking_request.confirm", pid, request_id=req.id, appointment_id=appt["id"])
    db.commit()
    return request_view(req, names(db, User, [req.doctor_id])) | {"appointment": appt}


class DeclineInput(BaseModel):
    reason: str = Field(max_length=300)


@router.post("/booking-requests/{request_id:int}/decline")
def decline_request(request_id: int, data: DeclineInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "crm.manage")
    req = get_in_tenant(db, BookingRequest, request_id, user)
    if req.status != "pending":
        raise HTTPException(409, {"code": "not_pending"})
    if len(data.reason.strip()) < 3:
        raise HTTPException(422, {"code": "reason_needed"})
    req.status, req.decline_reason, req.handled_by, req.handled_at = "declined", data.reason.strip(), user.id, datetime.now(timezone.utc)
    audit(db, user, "booking_request.decline", None, request_id=req.id, reason=req.decline_reason)
    db.commit()
    return request_view(req, {})


# ---- ratings ------------------------------------------------------------------------------------------

@router.post("/appointments/{appointment_id:int}/rating-link")
def rating_link(appointment_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A private link (and QR) for the patient to rate this visit. A new call replaces an unused link."""
    require_permission(db, user, "appointments.view")
    a = get_in_tenant(db, Appointment, appointment_id, user)
    if a.status not in ("reception", "completed"):
        raise HTTPException(409, {"code": "visit_not_done"})
    r = db.scalar(select(VisitRating).where(VisitRating.appointment_id == a.id))
    if r and r.rated_at:
        raise HTTPException(409, {"code": "already_rated"})
    token = secrets.token_urlsafe(16)
    if not r:
        r = VisitRating(tenant_id=user.tenant_id, appointment_id=a.id, patient_id=a.patient_id, doctor_id=a.doctor_id,
                        token_hash=token_digest(token), expires_at=datetime.now(timezone.utc) + timedelta(days=14), created_by=user.id)
        db.add(r)
    else:
        r.token_hash, r.expires_at = token_digest(token), datetime.now(timezone.utc) + timedelta(days=14)
    db.commit()
    return {"token": token, "expires_at": iso(r.expires_at)}


def rating_for(db: Session, token: str) -> VisitRating:
    if not token or len(token) > 100:
        raise HTTPException(404, "Record not found")
    with across_clinics(db):
        r = db.scalar(select(VisitRating).where(VisitRating.token_hash == token_digest(token)))
    if not r or as_utc(r.expires_at) < datetime.now(timezone.utc):
        raise HTTPException(404, "Record not found")
    scope(db, r.tenant_id)
    return r


@router.get("/public/rate/{token}")
def public_rating(token: str, db: Session = Depends(get_db)):
    r = rating_for(db, token)
    t = db.get(Tenant, r.tenant_id)
    doctor = db.get(User, r.doctor_id) if r.doctor_id else None
    return {"clinic": t.name, "doctor": doctor.full_name if doctor else "", "done": r.rated_at is not None, "stars": r.stars}


class RatingInput(BaseModel):
    stars: int = Field(ge=1, le=5)
    comment: str = Field(default="", max_length=1000)


@router.post("/public/rate/{token}")
def public_rate(token: str, data: RatingInput, db: Session = Depends(get_db)):
    r = rating_for(db, token)
    if r.rated_at:
        raise HTTPException(409, {"code": "already_rated"})
    r.stars, r.comment, r.rated_at = data.stars, data.comment.strip(), datetime.now(timezone.utc)
    db.commit()
    return {"ok": True}


@router.get("/crm/ratings")
def ratings(date_from: date | None = None, date_to: date | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "crm.view")
    today = today_of(db, user)
    d1, d2 = date_from or today - timedelta(days=90), date_to or today
    tz = ZoneInfo(db.get(Tenant, user.tenant_id).timezone)
    a = datetime.combine(d1, time.min, tz).astimezone(timezone.utc)
    b = datetime.combine(d2 + timedelta(days=1), time.min, tz).astimezone(timezone.utc)
    rows = list(db.scalars(select(VisitRating).where(VisitRating.tenant_id == user.tenant_id, VisitRating.rated_at >= a,
                                                     VisitRating.rated_at < b).order_by(VisitRating.rated_at.desc())))
    sent = db.scalar(select(func.count(VisitRating.id)).where(VisitRating.tenant_id == user.tenant_id, VisitRating.created_at >= a,
                                                             VisitRating.created_at < b)) or 0
    dn = names(db, User, {r.doctor_id for r in rows})
    pn = names(db, Patient, {r.patient_id for r in rows})
    per: dict = {}
    for r in rows:
        x = per.setdefault(r.doctor_id, [0, 0])
        x[0] += r.stars
        x[1] += 1
    return {"from": d1.isoformat(), "to": d2.isoformat(), "count": len(rows), "links_sent": sent,
            "average": round(sum(r.stars for r in rows) / len(rows), 2) if rows else None,
            "distribution": {str(k): sum(r.stars == k for r in rows) for k in range(1, 6)},
            "doctors": [{"doctor_id": d, "name": dn.get(d, ""), "average": round(v[0] / v[1], 2), "count": v[1]} for d, v in per.items()],
            "recent": [{"stars": r.stars, "comment": r.comment, "doctor": dn.get(r.doctor_id, ""), "patient_name": pn.get(r.patient_id, ""),
                        "patient_id": r.patient_id, "at": iso(r.rated_at)} for r in rows[:50]]}

"""Booking (no overlaps) and the visit journey state machine."""
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db, get_in_tenant, lock_clinic_schedule
from app.models import (ASSISTANT, AT_RECEPTION, BOOKED, CALLED, CANCELLED, COMPLETED, DOCTOR,
                        IN_ROOM_STATUSES, INACTIVE_STATUSES, NO_SHOW, WAITING, WITH_DOCTOR,
                        Appointment, Patient, Room, Tenant, User)
from app.permissions import require_permission

router = APIRouter(prefix="/api")

# Which status can follow which. Steps marked "undo" fix a mistake:
# waiting->booked (arrival by mistake), called->waiting (wrong call), reception->with_doctor
# (session ended too early), completed->reception (visit closed too early, within UNDO_COMPLETE_MINUTES),
# no_show->booked (patient did come).
TRANSITIONS = {
    BOOKED: {WAITING, CANCELLED, NO_SHOW},
    WAITING: {CALLED, CANCELLED, NO_SHOW, BOOKED},
    CALLED: {WITH_DOCTOR, WAITING},
    WITH_DOCTOR: {AT_RECEPTION},
    AT_RECEPTION: {COMPLETED, WITH_DOCTOR},
    COMPLETED: {AT_RECEPTION},
    NO_SHOW: {BOOKED},
}
UNDO_COMPLETE_MINUTES = 30
# Only the treating doctor ends the session (with_doctor -> reception). A doctor may only move
# their own patient into and out of the chair. Everything else needs "appointments.flow".
DOCTOR_MOVES = {(CALLED, WITH_DOCTOR), (CALLED, WAITING), (WITH_DOCTOR, AT_RECEPTION), (AT_RECEPTION, WITH_DOCTOR)}
DOCTOR_ONLY_MOVES = {(WITH_DOCTOR, AT_RECEPTION)}


class AppointmentInput(BaseModel):
    patient_id: int
    doctor_id: int
    room_id: int | None = None  # None = the doctor's own room
    # None = use the doctor's default assistant; 0 = no assistant for this visit.
    assistant_id: int | None = None
    # Times without a timezone are read as clinic local time (Khartoum for Kopa),
    # so a wrongly-set reception computer clock zone cannot shift bookings.
    start: datetime
    # Only an estimate for the calendar: give an end, or minutes, or neither (clinic default).
    end: datetime | None = None
    minutes: int | None = Field(default=None, ge=5, le=480)
    # Overlaps are a warning: reception confirms after seeing them.
    allow_overlap: bool = False


class StatusInput(BaseModel):
    status: str


def to_utc(value: datetime, clinic_tz: str) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=ZoneInfo(clinic_tz))
    return value.astimezone(timezone.utc)


def iso(value: datetime | None) -> str | None:
    return as_utc(value).isoformat() if value else None


def appointment_view(a: Appointment, patient_name: str | None = None) -> dict:
    view = {"id": a.id, "patient_id": a.patient_id, "room_id": a.room_id, "doctor_id": a.doctor_id,
            "assistant_id": a.assistant_id, "status": a.status,
            "start": as_utc(a.start).isoformat(), "end": as_utc(a.end).isoformat(),
            "queue_number": a.queue_number, "queue_order": a.queue_order,
            "called_at": iso(a.called_at), "status_changed_at": iso(a.status_changed_at),
            "session_started_at": iso(a.session_started_at), "session_ended_at": iso(a.session_ended_at)}
    if patient_name is not None:
        view["patient_name"] = patient_name
    return view


class MoveInput(BaseModel):
    room_id: int
    doctor_id: int
    assistant_id: int | None = None  # None = keep current assistant; 0 = none
    start: datetime
    end: datetime | None = None
    minutes: int | None = Field(default=None, ge=5, le=480)
    allow_overlap: bool = False


# Visits that have not reached the chair yet can still be moved.
MOVABLE_STATUSES = (BOOKED, WAITING)


def find_conflicts(db: Session, tenant_id: int, start: datetime, end: datetime, room_id: int, doctor_id: int,
                   patient_id: int, assistant_id: int | None, ignore_id: int | None = None) -> list[dict]:
    """Other bookings for the same room, doctor, patient or assistant in [start, end).
    Durations are estimates, so these are shown as a warning that reception may accept."""
    busy = (Appointment.room_id == room_id) | (Appointment.doctor_id == doctor_id) | (Appointment.patient_id == patient_id)
    if assistant_id:
        busy = busy | (Appointment.assistant_id == assistant_id)
    query = select(Appointment, Patient.name).join(Patient, Patient.id == Appointment.patient_id).where(
        Appointment.tenant_id == tenant_id, Appointment.status.not_in(INACTIVE_STATUSES),
        Appointment.start < end, Appointment.end > start, busy)
    if ignore_id is not None:
        query = query.where(Appointment.id != ignore_id)
    result = []
    for a, name in db.execute(query.order_by(Appointment.start).limit(5)).all():
        same = [k for k, hit in (("patient", a.patient_id == patient_id), ("doctor", a.doctor_id == doctor_id),
                                 ("room", a.room_id == room_id), ("assistant", bool(assistant_id) and a.assistant_id == assistant_id)) if hit]
        result.append({"id": a.id, "start": as_utc(a.start).isoformat(), "patient_name": name, "same": same})
    return result


def resolve_times(data, tenant: Tenant) -> tuple[datetime, datetime]:
    start = to_utc(data.start, tenant.timezone)
    if data.end is not None:
        end = to_utc(data.end, tenant.timezone)
    else:
        end = start + timedelta(minutes=data.minutes or tenant.default_visit_minutes or 30)
    if end <= start:
        raise HTTPException(422, "Invalid appointment")
    return start, end


def active_staff(db: Session, user: User, role: str):
    return db.scalars(select(User).where(User.tenant_id == user.tenant_id, User.role == role,
                                         User.active.is_(True)).order_by(User.id))


@router.get("/doctors")
def list_doctors(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "appointments.view")
    return [{"id": d.id, "full_name": d.full_name or d.email, "default_assistant_id": d.default_assistant_id,
             "room_id": d.room_id} for d in active_staff(db, user, DOCTOR)]


@router.get("/assistants")
def list_assistants(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "appointments.view")
    return [{"id": a.id, "full_name": a.full_name or a.email} for a in active_staff(db, user, ASSISTANT)]


@router.get("/appointments")
def list_appointments(date_from: date | None = Query(default=None), date_to: date | None = Query(default=None),
                      doctor_id: int | None = None, room_id: int | None = None,
                      user: User = Depends(current_user), db: Session = Depends(get_db)):
    """date_from/date_to are clinic-local calendar days (date_to exclusive), e.g. one week of Khartoum time."""
    require_permission(db, user, "appointments.view")
    query = select(Appointment, Patient.name).join(Patient, Patient.id == Appointment.patient_id) \
        .where(Appointment.tenant_id == user.tenant_id)
    if user.role == DOCTOR:
        query = query.where(Appointment.doctor_id == user.id)
    elif user.role == ASSISTANT:
        query = query.where(Appointment.assistant_id == user.id)
    if date_from or date_to:
        if not (date_from and date_to) or date_to <= date_from or (date_to - date_from).days > 62:
            raise HTTPException(422, "Give date_from and date_to, at most 62 days apart")
        tz = ZoneInfo(db.get(Tenant, user.tenant_id).timezone)
        begin = datetime.combine(date_from, time.min, tz).astimezone(timezone.utc)
        finish = datetime.combine(date_to, time.min, tz).astimezone(timezone.utc)
        query = query.where(Appointment.start < finish, Appointment.end > begin)
    if doctor_id:
        query = query.where(Appointment.doctor_id == doctor_id)
    if room_id:
        query = query.where(Appointment.room_id == room_id)
    rows = db.execute(query.order_by(Appointment.start).limit(1000)).all()
    return [appointment_view(a, name) for a, name in rows]


def pick_assistant(db: Session, user: User, doctor: User, requested: int | None) -> int | None:
    if requested == 0:
        return None
    assistant_id = doctor.default_assistant_id if requested is None else requested
    if assistant_id is None:
        return None
    assistant = db.scalar(select(User).where(User.id == assistant_id, User.tenant_id == user.tenant_id))
    if not assistant or assistant.role != ASSISTANT or not assistant.active:
        if requested is None:
            return None  # stale default (assistant left): just book without one
        raise HTTPException(422, "Invalid assistant")
    return assistant.id


@router.post("/appointments", status_code=201)
def book(data: AppointmentInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "appointments.book")
    lock_clinic_schedule(db, user)
    get_in_tenant(db, Patient, data.patient_id, user)
    doctor = get_in_tenant(db, User, data.doctor_id, user)
    if doctor.role != DOCTOR or not doctor.active:
        raise HTTPException(422, "Invalid appointment")
    room_id = data.room_id or doctor.room_id
    if room_id is None:
        raise HTTPException(422, {"code": "no_room"})  # doctor has no room yet: choose one
    get_in_tenant(db, Room, room_id, user)
    data.room_id = room_id
    start, end = resolve_times(data, db.get(Tenant, user.tenant_id))
    assistant_id = pick_assistant(db, user, doctor, data.assistant_id)
    conflicts = find_conflicts(db, user.tenant_id, start, end, data.room_id, data.doctor_id, data.patient_id, assistant_id)
    if conflicts and not data.allow_overlap:
        raise HTTPException(409, {"code": "time_taken", "conflicts": conflicts})

    appt = Appointment(tenant_id=user.tenant_id, patient_id=data.patient_id, room_id=data.room_id,
                       doctor_id=data.doctor_id, assistant_id=assistant_id, start=start, end=end, status=BOOKED)
    db.add(appt)
    db.flush()
    audit(db, user, "appointment.create", appt.id, **({"overlap_accepted": [c["id"] for c in conflicts]} if conflicts else {}))
    db.commit()
    return appointment_view(appt)


@router.post("/appointments/{appointment_id:int}/move")
def move(appointment_id: int, data: MoveInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Reschedule: new time, room or doctor, with the same conflict rules as booking."""
    require_permission(db, user, "appointments.book")
    lock_clinic_schedule(db, user)
    appt = get_in_tenant(db, Appointment, appointment_id, user)
    if appt.status not in MOVABLE_STATUSES:
        raise HTTPException(409, "Only booked or waiting visits can be moved")
    get_in_tenant(db, Room, data.room_id, user)
    doctor = get_in_tenant(db, User, data.doctor_id, user)
    start, end = resolve_times(data, db.get(Tenant, user.tenant_id))
    if doctor.role != DOCTOR or not doctor.active:
        raise HTTPException(422, "Invalid appointment")
    if data.assistant_id is None:
        assistant_id = appt.assistant_id if data.doctor_id == appt.doctor_id else pick_assistant(db, user, doctor, None)
    else:
        assistant_id = pick_assistant(db, user, doctor, data.assistant_id)
    conflicts = find_conflicts(db, user.tenant_id, start, end, data.room_id, data.doctor_id, appt.patient_id,
                               assistant_id, ignore_id=appt.id)
    if conflicts and not data.allow_overlap:
        raise HTTPException(409, {"code": "time_taken", "conflicts": conflicts})
    before = {"start": as_utc(appt.start).isoformat(), "room_id": appt.room_id, "doctor_id": appt.doctor_id}
    appt.room_id, appt.doctor_id, appt.assistant_id, appt.start, appt.end = data.room_id, data.doctor_id, assistant_id, start, end
    audit(db, user, "appointment.move", appt.id, before=before,
          after={"start": start.isoformat(), "room_id": data.room_id, "doctor_id": data.doctor_id})
    db.commit()
    return appointment_view(appt)


def clinic_day_start(db: Session, tenant_id: int) -> datetime:
    """Midnight today in the clinic's timezone, as UTC. Queue and room state reset every day."""
    tz = ZoneInfo(db.get(Tenant, tenant_id).timezone)
    return datetime.combine(datetime.now(tz).date(), time.min, tz).astimezone(timezone.utc)


def today_activity(db: Session, tenant_id: int):
    """Visits whose state changed today. Older open visits are 'stale' and never block a room."""
    return Appointment.status_changed_at >= clinic_day_start(db, tenant_id)


def occupied_by(db: Session, appt: Appointment) -> dict | None:
    """Who is in this room (or with this doctor) right now — today only."""
    row = db.execute(select(Appointment, Patient.name).join(Patient, Patient.id == Appointment.patient_id).where(
        Appointment.tenant_id == appt.tenant_id, Appointment.id != appt.id,
        Appointment.status.in_(IN_ROOM_STATUSES), today_activity(db, appt.tenant_id),
        (Appointment.room_id == appt.room_id) | (Appointment.doctor_id == appt.doctor_id)).limit(1)).first()
    if row is None:
        return None
    other, name = row
    room = db.get(Room, other.room_id)
    return {"code": "room_busy" if other.room_id == appt.room_id else "doctor_busy",
            "patient_name": name, "queue_number": other.queue_number, "room": room.name if room else ""}


def next_queue_number(db: Session, tenant: Tenant) -> int:
    """Daily numbers 1, 2, 3... per clinic, never reused the same day (clinic is locked by the caller)."""
    today = datetime.now(ZoneInfo(tenant.timezone)).date()
    if tenant.queue_date != today:
        tenant.queue_date, tenant.queue_last = today, 0
    tenant.queue_last += 1
    return tenant.queue_last


def apply_status(db: Session, user: User, appt: Appointment, new_status: str) -> None:
    if new_status in IN_ROOM_STATUSES and (occupant := occupied_by(db, appt)):  # never two patients in one room / with one doctor
        raise HTTPException(409, occupant)
    previous = appt.status
    now = datetime.now(timezone.utc)
    if new_status == WAITING and previous == BOOKED:          # arrival: take a number, join the end of the line
        tenant = db.get(Tenant, appt.tenant_id)
        appt.queue_number = next_queue_number(db, tenant)
        last = db.scalar(select(func.max(Appointment.queue_order)).where(
            Appointment.tenant_id == appt.tenant_id, Appointment.room_id == appt.room_id, Appointment.status == WAITING))
        appt.queue_order = (last or 0) + 1
    if new_status == BOOKED:                                  # undo arrival / no-show
        appt.queue_number = appt.queue_order = None
    if new_status == CALLED:
        appt.called_at = now
    if new_status == WITH_DOCTOR and previous == CALLED:      # the session starts now
        appt.session_started_at, appt.session_ended_at = now, None
    if new_status == AT_RECEPTION and previous == WITH_DOCTOR:  # doctor pressed "End session" — whatever the time
        appt.session_ended_at = now
    if new_status == WITH_DOCTOR and previous == AT_RECEPTION:  # undo "End session"
        appt.session_ended_at = None
    appt.status, appt.status_changed_at = new_status, now
    audit(db, user, "appointment." + new_status, appt.id, previous=previous)


class QueueAction(BaseModel):
    action: str  # up | down | emergency | skip


def waiting_line(db: Session, tenant_id: int, room_id: int) -> list[Appointment]:
    return db.scalars(select(Appointment).where(
        Appointment.tenant_id == tenant_id, Appointment.room_id == room_id, Appointment.status == WAITING,
        today_activity(db, tenant_id)).order_by(Appointment.queue_order, Appointment.id)).all()


OPEN_STATUSES = (WAITING, CALLED, WITH_DOCTOR, AT_RECEPTION)


@router.get("/appointments/stale")
def stale_visits(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Visits left open on an earlier day (e.g. 'called' but never finished). Shown to reception to close."""
    require_permission(db, user, "appointments.flow")
    begin = clinic_day_start(db, user.tenant_id)
    rows = db.execute(select(Appointment, Patient.name).join(Patient, Patient.id == Appointment.patient_id).where(
        Appointment.tenant_id == user.tenant_id, Appointment.status.in_(OPEN_STATUSES),
        (Appointment.status_changed_at < begin) | Appointment.status_changed_at.is_(None))
        .order_by(Appointment.start).limit(100)).all()
    return [appointment_view(a, name) for a, name in rows]


@router.post("/appointments/{appointment_id:int}/close-stale")
def close_stale(appointment_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Close a visit left open on an earlier day: seen visits become 'completed', never-seen ones 'no_show'."""
    require_permission(db, user, "appointments.flow")
    lock_clinic_schedule(db, user)
    appt = get_in_tenant(db, Appointment, appointment_id, user)
    changed = as_utc(appt.status_changed_at) if appt.status_changed_at else None
    if appt.status not in OPEN_STATUSES or (changed and changed >= clinic_day_start(db, user.tenant_id)):
        raise HTTPException(409, {"code": "step_not_allowed"})
    previous = appt.status
    appt.status = COMPLETED if previous in (WITH_DOCTOR, AT_RECEPTION) else NO_SHOW
    appt.status_changed_at = datetime.now(timezone.utc)
    audit(db, user, "appointment.close_stale", appt.id, previous=previous, to=appt.status)
    db.commit()
    return appointment_view(appt)


@router.post("/appointments/{appointment_id:int}/queue")
def reorder(appointment_id: int, data: QueueAction, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Reception changes the waiting order: up/down, emergency (first), skip (last)."""
    require_permission(db, user, "appointments.flow")
    lock_clinic_schedule(db, user)
    appt = get_in_tenant(db, Appointment, appointment_id, user)
    if appt.status != WAITING:
        raise HTTPException(409, "Only waiting patients can be reordered")
    line = waiting_line(db, user.tenant_id, appt.room_id)
    i = next(i for i, a in enumerate(line) if a.id == appt.id)
    if data.action == "emergency":
        line.insert(0, line.pop(i))
    elif data.action == "skip":
        line.append(line.pop(i))
    elif data.action == "up" and i > 0:
        line[i - 1], line[i] = line[i], line[i - 1]
    elif data.action == "down" and i < len(line) - 1:
        line[i + 1], line[i] = line[i], line[i + 1]
    elif data.action not in ("up", "down"):
        raise HTTPException(422, "Invalid action")
    for position, a in enumerate(line, start=1):
        a.queue_order = position
    audit(db, user, "queue." + data.action, appt.id)
    db.commit()
    return [appointment_view(a) for a in line]


@router.post("/rooms/{room_id:int}/call-next")
def call_next(room_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """'Bring in the next patient' for a room — pressed by reception, or by the room's own doctor.
    Never automatic."""
    if not (user.role == DOCTOR and user.room_id == room_id):
        require_permission(db, user, "appointments.flow")
    lock_clinic_schedule(db, user)
    get_in_tenant(db, Room, room_id, user)
    line = waiting_line(db, user.tenant_id, room_id)
    if not line:
        raise HTTPException(404, "Nobody is waiting for this room")
    apply_status(db, user, line[0], CALLED)
    db.commit()
    return appointment_view(line[0])


@router.post("/appointments/{appointment_id:int}/status")
def change_status(appointment_id: int, data: StatusInput, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    lock_clinic_schedule(db, user)
    appt = get_in_tenant(db, Appointment, appointment_id, user)
    if user.role == DOCTOR:
        if appt.doctor_id != user.id:
            raise HTTPException(404, "Record not found")
    else:
        require_permission(db, user, "appointments.flow")
    if data.status not in TRANSITIONS.get(appt.status, set()):
        raise HTTPException(409, {"code": "step_not_allowed"})  # usually: someone else already moved this visit
    move = (appt.status, data.status)
    if (move in DOCTOR_ONLY_MOVES and user.role != DOCTOR) or (user.role == DOCTOR and move not in DOCTOR_MOVES):
        raise HTTPException(403, "Permission denied")

    if appt.status == COMPLETED and data.status == AT_RECEPTION:
        changed = as_utc(appt.status_changed_at) if appt.status_changed_at else None
        if not changed or datetime.now(timezone.utc) - changed > timedelta(minutes=UNDO_COMPLETE_MINUTES):
            raise HTTPException(409, "Too late to undo")
    apply_status(db, user, appt, data.status)
    db.commit()
    return appointment_view(appt)

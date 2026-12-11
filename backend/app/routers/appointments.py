"""Booking (no overlaps) and the visit journey state machine."""
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db, get_in_tenant, lock_clinic_schedule, require_role
from app.models import (AT_RECEPTION, BOOKED, CALLED, CANCELLED, COMPLETED, DOCTOR, IN_ROOM_STATUSES,
                        INACTIVE_STATUSES, NO_SHOW, OWNER, RECEPTION, WAITING, WITH_DOCTOR,
                        Appointment, Patient, Room, Tenant, User)

router = APIRouter(prefix="/api")

# Which status can follow which. "called -> waiting" is the undo for a wrong call.
TRANSITIONS = {
    BOOKED: {WAITING, CANCELLED, NO_SHOW},
    WAITING: {CALLED, CANCELLED, NO_SHOW},
    CALLED: {WITH_DOCTOR, WAITING},
    WITH_DOCTOR: {AT_RECEPTION},
    AT_RECEPTION: {COMPLETED},
}
# Only the doctor ends the session; the doctor may only move their own patient in/out of the chair.
DOCTOR_ONLY = {AT_RECEPTION}
DOCTOR_ALLOWED = {WITH_DOCTOR, AT_RECEPTION}


class AppointmentInput(BaseModel):
    patient_id: int
    room_id: int
    doctor_id: int
    # Times without a timezone are read as clinic local time (Khartoum for Kopa),
    # so a wrongly-set reception computer clock zone cannot shift bookings.
    start: datetime
    end: datetime


class StatusInput(BaseModel):
    status: str


def to_utc(value: datetime, clinic_tz: str) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=ZoneInfo(clinic_tz))
    return value.astimezone(timezone.utc)


def appointment_view(a: Appointment) -> dict:
    return {"id": a.id, "patient_id": a.patient_id, "room_id": a.room_id, "doctor_id": a.doctor_id,
            "status": a.status, "start": as_utc(a.start).isoformat(), "end": as_utc(a.end).isoformat()}


@router.get("/doctors")
def list_doctors(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER, RECEPTION, DOCTOR)
    doctors = db.scalars(select(User).where(User.tenant_id == user.tenant_id, User.role == DOCTOR,
                                            User.active.is_(True)).order_by(User.id))
    return [{"id": d.id, "full_name": d.full_name or d.email} for d in doctors]


@router.get("/appointments")
def list_appointments(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER, RECEPTION, DOCTOR)
    query = select(Appointment).where(Appointment.tenant_id == user.tenant_id)
    if user.role == DOCTOR:
        query = query.where(Appointment.doctor_id == user.id)
    return [appointment_view(a) for a in db.scalars(query.order_by(Appointment.start).limit(500))]


@router.post("/appointments", status_code=201)
def book(data: AppointmentInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER, RECEPTION)
    lock_clinic_schedule(db, user)
    get_in_tenant(db, Patient, data.patient_id, user)
    get_in_tenant(db, Room, data.room_id, user)
    doctor = get_in_tenant(db, User, data.doctor_id, user)
    clinic_tz = db.get(Tenant, user.tenant_id).timezone
    start, end = to_utc(data.start, clinic_tz), to_utc(data.end, clinic_tz)
    if doctor.role != DOCTOR or not doctor.active or end <= start:
        raise HTTPException(422, "Invalid appointment")

    overlap = db.scalar(select(Appointment.id).where(
        Appointment.tenant_id == user.tenant_id,
        Appointment.status.not_in(INACTIVE_STATUSES),
        Appointment.start < end, Appointment.end > start,
        (Appointment.room_id == data.room_id) | (Appointment.doctor_id == data.doctor_id)
        | (Appointment.patient_id == data.patient_id)).limit(1))
    if overlap:
        raise HTTPException(409, "Appointment conflict")

    appt = Appointment(tenant_id=user.tenant_id, patient_id=data.patient_id, room_id=data.room_id,
                       doctor_id=data.doctor_id, start=start, end=end, status=BOOKED)
    db.add(appt)
    db.flush()
    audit(db, user, "appointment.create", appt.id)
    db.commit()
    return appointment_view(appt)


@router.post("/appointments/{appointment_id}/status")
def change_status(appointment_id: int, data: StatusInput, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    require_role(user, OWNER, RECEPTION, DOCTOR)
    lock_clinic_schedule(db, user)
    appt = get_in_tenant(db, Appointment, appointment_id, user)
    if user.role == DOCTOR and appt.doctor_id != user.id:
        raise HTTPException(404, "Record not found")
    if data.status not in TRANSITIONS.get(appt.status, set()):
        raise HTTPException(409, "Invalid transition")
    if (data.status in DOCTOR_ONLY and user.role != DOCTOR) or \
       (user.role == DOCTOR and data.status not in DOCTOR_ALLOWED):
        raise HTTPException(403, "Permission denied")

    if data.status in IN_ROOM_STATUSES:  # never two patients in one room / with one doctor
        busy = db.scalar(select(Appointment.id).where(
            Appointment.tenant_id == user.tenant_id, Appointment.id != appt.id,
            Appointment.status.in_(IN_ROOM_STATUSES),
            (Appointment.room_id == appt.room_id) | (Appointment.doctor_id == appt.doctor_id)).limit(1))
        if busy:
            raise HTTPException(409, "Room or doctor occupied")

    previous = appt.status
    appt.status = data.status
    audit(db, user, "appointment." + data.status, appt.id, previous=previous)
    db.commit()
    return appointment_view(appt)

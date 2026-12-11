"""Waiting-room TV screen.

The owner creates a secret link (only its hash is stored) and can revoke it at any time.
The screen is read-only and shows queue numbers and room names — optionally the first name —
never anything medical or financial."""
import secrets
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db, require_role, token_digest, across_clinics, scope
from app.models import (AT_RECEPTION, CALLED, COMPLETED, OWNER, WAITING, WITH_DOCTOR, Appointment, Patient,
                        Room, Tenant, User)

router = APIRouter(prefix="/api")
SHOW_COMPLETED_MINUTES = 3


class DisplayOptions(BaseModel):
    show_first_name: bool


def settings_view(t: Tenant) -> dict:
    return {"active": t.display_token_hash is not None, "show_first_name": t.display_show_first_name}


@router.get("/clinic/display")
def get_display_settings(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    return settings_view(db.get(Tenant, user.tenant_id))


@router.post("/clinic/display")
def set_display_options(data: DisplayOptions, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    clinic = db.get(Tenant, user.tenant_id)
    clinic.display_show_first_name = data.show_first_name
    audit(db, user, "display.options", clinic.id, show_first_name=data.show_first_name)
    db.commit()
    return settings_view(clinic)


@router.post("/clinic/display/link")
def new_display_link(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Creates a new secret link (any older link stops working). The token is shown only now."""
    require_role(user, OWNER)
    clinic = db.get(Tenant, user.tenant_id)
    token = secrets.token_urlsafe(24)
    clinic.display_token_hash = token_digest(token)
    audit(db, user, "display.link_created", clinic.id)
    db.commit()
    return {**settings_view(clinic), "token": token}


@router.post("/clinic/display/revoke")
def revoke_display_link(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    clinic = db.get(Tenant, user.tenant_id)
    clinic.display_token_hash = None
    audit(db, user, "display.link_revoked", clinic.id)
    db.commit()
    return settings_view(clinic)


def clinic_for_token(db: Session, token: str) -> Tenant:
    if not token or len(token) > 100:
        raise HTTPException(404, "Not found")
    with across_clinics(db):  # the secret link is what tells us the clinic
        clinic = db.scalar(select(Tenant).where(Tenant.display_token_hash == token_digest(token)))
    if not clinic or not clinic.active:
        raise HTTPException(404, "Not found")
    scope(db, clinic.id)
    return clinic


@router.get("/display/{token}")
def display_state(token: str, response: Response, db: Session = Depends(get_db)):
    """Public, read-only. Polled every few seconds by the TV."""
    clinic = clinic_for_token(db, token)
    tz = ZoneInfo(clinic.timezone)
    now = datetime.now(timezone.utc)
    today = now.astimezone(tz).date()
    begin = datetime.combine(today, time.min, tz).astimezone(timezone.utc)
    rows = db.execute(select(Appointment, Patient.name).join(Patient, Patient.id == Appointment.patient_id).where(
        Appointment.tenant_id == clinic.id, Appointment.queue_number.is_not(None),
        Appointment.status.in_([WAITING, CALLED, WITH_DOCTOR, AT_RECEPTION, COMPLETED]),
        Appointment.status_changed_at >= begin)).all()
    rooms = db.scalars(select(Room).where(Room.tenant_id == clinic.id).order_by(Room.id)).all()
    room_names = {r.id: r.name for r in rooms}

    def entry(a: Appointment, name: str) -> dict:
        item = {"key": f"{a.id}", "number": a.queue_number, "room": room_names.get(a.room_id, ""),
                "room_id": a.room_id, "stage": a.status}
        if clinic.display_show_first_name:
            item["first_name"] = (name.split() or [""])[0]
        if a.status == CALLED:
            item["called_at"] = as_utc(a.called_at).isoformat() if a.called_at else None
        return item

    visible = []
    for a, name in rows:
        if a.status == COMPLETED and as_utc(a.status_changed_at) < now - timedelta(minutes=SHOW_COMPLETED_MINUTES):
            continue  # finished visits disappear after a few minutes
        visible.append((a, name))
    visible.sort(key=lambda r: (r[0].queue_order or 0, r[0].queue_number or 0))

    response.headers["Cache-Control"] = "no-store"
    return {
        "clinic": clinic.name, "has_logo": clinic.logo is not None, "timezone": clinic.timezone,
        "server_time": now.isoformat(),
        "rooms": [{"id": r.id, "name": r.name,
                   "current": [entry(a, n) for a, n in visible if a.room_id == r.id and a.status in (CALLED, WITH_DOCTOR)],
                   "waiting": [entry(a, n) for a, n in visible if a.room_id == r.id and a.status == WAITING]}
                  for r in rooms],
        "called": [entry(a, n) for a, n in visible if a.status == CALLED],
        "reception": [entry(a, n) for a, n in visible if a.status == AT_RECEPTION],
        "done": [entry(a, n) for a, n in visible if a.status == COMPLETED],
    }


@router.get("/display/{token}/logo")
def display_logo(token: str, db: Session = Depends(get_db)):
    clinic = clinic_for_token(db, token)
    if clinic.logo is None:
        raise HTTPException(404, "No logo")
    return Response(clinic.logo, media_type=clinic.logo_type,
                    headers={"Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff"})

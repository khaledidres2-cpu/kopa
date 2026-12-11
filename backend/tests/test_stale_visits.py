"""A visit left open on an earlier day must never block today's rooms."""
from datetime import datetime, timedelta, timezone

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import Appointment
from tests.conftest import DOCTOR_1, ROOM_1


def visit(client, name, day="2027-07-01", start="09:00"):
    pid = client.post("/api/patients", json={"name": name, "confirm_not_duplicate": True}).json()["id"]
    return client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                                  "start": f"{day}T{start}", "allow_overlap": True}).json()["id"]


def make_old(app, *ids, days=1):
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        db.execute(update(Appointment).where(Appointment.id.in_(ids)).values(
            status_changed_at=datetime.now(timezone.utc) - timedelta(days=days)))
        db.commit()


def test_old_open_visit_does_not_block_and_can_be_closed(client, app):
    client.login_as("reception")
    old_called, old_seen = visit(client, "قديم نودي"), visit(client, "قديم عند الطبيب", start="10:00")
    for s in ("waiting", "called"):
        client.post(f"/api/appointments/{old_called}/status", json={"status": s})
    make_old(app, old_called)
    today = visit(client, "اليوم", start="11:00")
    client.post(f"/api/appointments/{today}/status", json={"status": "waiting"})
    r = client.post(f"/api/rooms/{ROOM_1}/call-next")                       # yesterday's 'called' does not block
    assert r.status_code == 200 and r.json()["id"] == today

    # while today's patient is called, a second call shows WHO is in the room
    second = visit(client, "ثاني", start="12:00")
    client.post(f"/api/appointments/{second}/status", json={"status": "waiting"})
    busy = client.post(f"/api/appointments/{second}/status", json={"status": "called"})
    assert busy.status_code == 409
    assert busy.json()["detail"] == {"code": "room_busy", "patient_name": "اليوم", "queue_number": busy.json()["detail"]["queue_number"], "room": "Room"}

    # stale list and closing
    client.post(f"/api/appointments/{old_seen}/status", json={"status": "waiting"})
    make_old(app, old_seen)
    stale = {a["id"]: a for a in client.get("/api/appointments/stale").json()}
    assert set(stale) == {old_called, old_seen} and stale[old_called]["patient_name"] == "قديم نودي"
    assert client.post(f"/api/appointments/{old_called}/close-stale").json()["status"] == "no_show"
    assert client.post(f"/api/appointments/{today}/close-stale").status_code == 409       # today's visits are not stale
    client.login_as("doctor")
    assert client.get("/api/appointments/stale").status_code == 403


def test_yesterdays_waiting_patient_is_not_called_today(client, app):
    client.login_as("reception")
    old = visit(client, "من الأمس")
    client.post(f"/api/appointments/{old}/status", json={"status": "waiting"})
    make_old(app, old)
    assert client.post(f"/api/rooms/{ROOM_1}/call-next").status_code == 404

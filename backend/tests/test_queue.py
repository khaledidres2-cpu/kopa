"""Waiting-room queue and the public TV screen."""
from datetime import datetime, timedelta, timezone

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import Appointment
from tests.conftest import DOCTOR_1, ROOM_1


def visit(client, name, start):
    pid = client.post("/api/patients", json={"name": name, "confirm_not_duplicate": True}).json()["id"]
    return client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                                  "start": f"2027-05-01T{start}", "end": f"2027-05-01T{start[:2]}:20"}).json()["id"]


def status(client, aid, s):
    return client.post(f"/api/appointments/{aid}/status", json={"status": s})


def test_numbers_order_and_call_next(client):
    client.login_as("reception")
    a, b, c = visit(client, "أحمد علي", "09:00"), visit(client, "بكري", "10:00"), visit(client, "سامية", "11:00")
    nums = [status(client, x, "waiting").json()["queue_number"] for x in (a, b, c)]
    assert nums == [1, 2, 3]
    # emergency puts c first; skip sends it last; up/down swap
    order = lambda r: [x["id"] for x in r.json()]
    assert order(client.post(f"/api/appointments/{c}/queue", json={"action": "emergency"})) == [c, a, b]
    assert order(client.post(f"/api/appointments/{c}/queue", json={"action": "skip"})) == [a, b, c]
    assert order(client.post(f"/api/appointments/{b}/queue", json={"action": "up"})) == [b, a, c]
    assert client.post(f"/api/appointments/{b}/queue", json={"action": "fly"}).status_code == 422
    # call next takes the first in line; a second call is refused while the room is busy
    r = client.post(f"/api/rooms/{ROOM_1}/call-next")
    assert r.status_code == 200 and r.json()["id"] == b and r.json()["called_at"]
    assert client.post(f"/api/rooms/{ROOM_1}/call-next").status_code == 409
    # undo a wrong arrival: the number is dropped and never reused today
    assert status(client, c, "booked").json()["queue_number"] is None
    assert status(client, c, "waiting").json()["queue_number"] == 4
    client.login_as("doctor")
    assert client.post(f"/api/rooms/{ROOM_1}/call-next").status_code == 403
    assert client.post(f"/api/appointments/{a}/queue", json={"action": "up"}).status_code == 403


def test_undo_steps(client, app):
    client.login_as("reception")
    a = visit(client, "مريض", "09:00")
    for s in ("waiting", "called", "with_doctor"):
        assert status(client, a, s).status_code == 200
    client.login_as("doctor")
    assert status(client, a, "reception").status_code == 200                 # doctor ends the session
    assert status(client, a, "with_doctor").status_code == 200               # ...and can undo it
    assert status(client, a, "reception").status_code == 200
    client.login_as("reception")
    assert status(client, a, "with_doctor").status_code == 200               # reception may also undo it
    client.login_as("doctor")
    status(client, a, "reception")
    client.login_as("reception")
    assert status(client, a, "completed").status_code == 200
    assert status(client, a, "reception").status_code == 200                 # undo closing the visit
    assert status(client, a, "completed").status_code == 200
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:                                    # 31 minutes later: too late
        db.execute(update(Appointment).where(Appointment.id == a).values(
            status_changed_at=datetime.now(timezone.utc) - timedelta(minutes=31)))
        db.commit()
    assert status(client, a, "reception").status_code == 409
    b = visit(client, "غائب", "10:00")
    status(client, b, "no_show")
    assert status(client, b, "booked").status_code == 200                    # he did come after all


def test_display_link_privacy_and_revoke(client):
    client.login_as("reception")
    assert client.post("/api/clinic/display/link").status_code == 403
    a = visit(client, "فاطمة الزهراء عثمان", "09:00")
    status(client, a, "waiting")
    client.login_as("owner")
    token = client.post("/api/clinic/display/link").json()["token"]
    client.post("/api/logout")                                               # the TV is not signed in

    screen = client.get(f"/api/display/{token}")
    assert screen.status_code == 200 and screen.headers["cache-control"] == "no-store"
    data = screen.json()
    waiting = data["rooms"][0]["waiting"]
    assert waiting[0]["number"] == 1 and "first_name" not in waiting[0]
    text = str(data)
    assert "فاطمة" not in text and "patient_id" not in text and "phone" not in text   # nothing private

    client.login_as("owner")
    client.post("/api/clinic/display", json={"show_first_name": True})
    client.post("/api/logout")
    assert client.get(f"/api/display/{token}").json()["rooms"][0]["waiting"][0]["first_name"] == "فاطمة"
    assert "الزهراء" not in str(client.get(f"/api/display/{token}").json())        # first name only

    client.login_as("reception")
    client.post(f"/api/rooms/{ROOM_1}/call-next")
    client.post("/api/logout")
    called = client.get(f"/api/display/{token}").json()["called"]
    assert called[0]["number"] == 1 and called[0]["room"] == "Room" and called[0]["called_at"]

    client.login_as("owner")
    new_token = client.post("/api/clinic/display/link").json()["token"]          # new link replaces the old
    client.post("/api/logout")
    assert client.get(f"/api/display/{token}").status_code == 404
    assert client.get(f"/api/display/{new_token}").status_code == 200
    client.login_as("owner")
    client.post("/api/clinic/display/revoke")
    client.post("/api/logout")
    assert client.get(f"/api/display/{new_token}").status_code == 404
    assert client.get("/api/display/guess").status_code == 404


def test_display_shows_only_its_own_clinic(client):
    client.login_as("owner", clinic=2)
    token2 = client.post("/api/clinic/display/link").json()["token"]
    client.login_as("reception")
    status(client, visit(client, "مريض العيادة الأولى", "09:00"), "waiting")
    client.post("/api/logout")
    data = client.get(f"/api/display/{token2}").json()
    assert data["clinic"] == "Clinic 2" and all(not r["waiting"] for r in data["rooms"])

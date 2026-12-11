"""Calendar queries (clinic-local days) and rescheduling."""
from tests.conftest import DOCTOR_1, DOCTOR_B_1, ROOM_1


def patient(client, name):
    return client.post("/api/patients", json={"name": name, "confirm_not_duplicate": True}).json()["id"]


def book(client, pid, day, start, end, doctor=DOCTOR_1, room=ROOM_1):
    return client.post("/api/appointments", json={"patient_id": pid, "room_id": room, "doctor_id": doctor,
                                                  "start": f"{day}T{start}", "end": f"{day}T{end}"})


def test_range_uses_clinic_days_and_names(client):
    client.login_as("reception")
    early = book(client, patient(client, "مبكر"), "2027-04-02", "00:30", "01:00").json()   # 22:30 UTC on Apr 1
    late = book(client, patient(client, "متأخر"), "2027-04-01", "23:00", "23:30").json()
    book(client, patient(client, "بعيد"), "2027-04-10", "10:00", "10:30")
    day1 = client.get("/api/appointments", params={"date_from": "2027-04-01", "date_to": "2027-04-02"}).json()
    day2 = client.get("/api/appointments", params={"date_from": "2027-04-02", "date_to": "2027-04-03"}).json()
    assert [a["id"] for a in day1] == [late["id"]] and day1[0]["patient_name"] == "متأخر"
    assert [a["id"] for a in day2] == [early["id"]]
    week = client.get("/api/appointments", params={"date_from": "2027-04-01", "date_to": "2027-04-08"}).json()
    assert len(week) == 2
    assert client.get("/api/appointments", params={"date_from": "2027-04-01"}).status_code == 422
    assert client.get("/api/appointments", params={"date_from": "2027-01-01", "date_to": "2027-06-01"}).status_code == 422


def test_filters_and_doctor_scope(client):
    client.login_as("reception")
    book(client, patient(client, "أ"), "2027-04-05", "09:00", "09:30", doctor=DOCTOR_1)
    client.login_as("owner")
    room2 = client.post("/api/rooms", json={"name": "غرفة ٢"}).json()["id"]
    client.login_as("reception")
    book(client, patient(client, "ب"), "2027-04-05", "09:00", "09:30", doctor=DOCTOR_B_1, room=room2)
    rng = {"date_from": "2027-04-05", "date_to": "2027-04-06"}
    assert len(client.get("/api/appointments", params=rng).json()) == 2
    assert [a["patient_name"] for a in client.get("/api/appointments", params={**rng, "room_id": room2}).json()] == ["ب"]
    assert [a["patient_name"] for a in client.get("/api/appointments", params={**rng, "doctor_id": DOCTOR_1}).json()] == ["أ"]
    client.login_as("doctor")
    assert [a["patient_name"] for a in client.get("/api/appointments", params=rng).json()] == ["أ"]
    client.login_as("owner", clinic=2)
    assert client.get("/api/appointments", params=rng).json() == []


def test_move_with_conflicts_and_rules(client):
    client.login_as("owner")
    room2 = client.post("/api/rooms", json={"name": "غرفة ٢"}).json()["id"]
    client.login_as("reception")
    a = book(client, patient(client, "متنقل"), "2027-04-06", "09:00", "09:30").json()
    b = book(client, patient(client, "ثابت"), "2027-04-06", "10:00", "10:30").json()
    move = lambda **kw: client.post(f"/api/appointments/{a['id']}/move", json={
        "room_id": ROOM_1, "doctor_id": DOCTOR_1, "start": "2027-04-06T11:00", "end": "2027-04-06T11:30", **kw})
    r = move()
    assert r.status_code == 200 and r.json()["start"].startswith("2027-04-06T09:00")          # 11:00 Khartoum = 09:00 UTC
    clash = move(start="2027-04-06T10:15", end="2027-04-06T10:45")                              # overlaps b: warning
    assert clash.status_code == 409 and clash.json()["detail"]["conflicts"][0]["id"] == b["id"]
    assert move(start="2027-04-06T10:15", end="2027-04-06T10:45", room_id=room2, doctor_id=DOCTOR_B_1).status_code == 200
    assert move(start="2027-04-06T11:00", end="2027-04-06T11:00").status_code == 422            # empty slot
    client.post(f"/api/appointments/{b['id']}/status", json={"status": "waiting"})
    client.post(f"/api/appointments/{b['id']}/status", json={"status": "called"})
    assert client.post(f"/api/appointments/{b['id']}/move", json={"room_id": ROOM_1, "doctor_id": DOCTOR_1,
                       "start": "2027-04-06T12:00", "end": "2027-04-06T12:30"}).status_code == 409   # already in the room
    client.login_as("doctor")
    assert client.post(f"/api/appointments/{a['id']}/move", json={"room_id": ROOM_1, "doctor_id": DOCTOR_1,
                       "start": "2027-04-06T13:00", "end": "2027-04-06T13:30"}).status_code == 403
    client.login_as("owner")
    assert any(x["action"] == "appointment.move" for x in client.get("/api/audit").json())
    client.login_as("owner", clinic=2)
    assert client.post(f"/api/appointments/{a['id']}/move", json={"room_id": ROOM_1, "doctor_id": DOCTOR_1,
                       "start": "2027-04-06T13:00", "end": "2027-04-06T13:30"}).status_code == 404

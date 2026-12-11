"""Each room has its own doctor: bookings follow the doctor, and the doctor can call the next patient."""
from tests.conftest import DOCTOR_1, DOCTOR_B_1, ROOM_1


def setup_rooms(client):
    client.login_as("owner")
    room2 = client.post("/api/rooms", json={"name": "غرفة ٢"}).json()["id"]
    assert client.post(f"/api/users/{DOCTOR_1}", json={"room_id": ROOM_1}).json()["room_id"] == ROOM_1
    assert client.post(f"/api/users/{DOCTOR_B_1}", json={"room_id": room2}).status_code == 200
    return room2


def test_booking_takes_the_doctors_room(client):
    room2 = setup_rooms(client)
    client.login_as("reception")
    doctors = {d["id"]: d["room_id"] for d in client.get("/api/doctors").json()}
    assert doctors[DOCTOR_1] == ROOM_1 and doctors[DOCTOR_B_1] == room2
    pid = client.post("/api/patients", json={"name": "مريض"}).json()["id"]
    a = client.post("/api/appointments", json={"patient_id": pid, "doctor_id": DOCTOR_B_1, "start": "2027-06-01T09:00"})
    assert a.status_code == 201 and a.json()["room_id"] == room2
    # an exception (e.g. a stand-in) can still choose another room
    b = client.post("/api/appointments", json={"patient_id": pid, "doctor_id": DOCTOR_1, "room_id": room2,
                                               "start": "2027-06-01T11:00"})
    assert b.status_code == 201 and b.json()["room_id"] == room2


def test_doctor_without_room_needs_a_room_choice(client):
    client.login_as("reception")
    pid = client.post("/api/patients", json={"name": "مريض"}).json()["id"]
    r = client.post("/api/appointments", json={"patient_id": pid, "doctor_id": DOCTOR_1, "start": "2027-06-01T09:00"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "no_room"


def test_doctor_calls_next_in_own_room_only(client):
    room2 = setup_rooms(client)
    client.login_as("reception")
    ids = []
    for name, start in (("أ", "09:00"), ("ب", "09:30")):
        pid = client.post("/api/patients", json={"name": name, "confirm_not_duplicate": True}).json()["id"]
        aid = client.post("/api/appointments", json={"patient_id": pid, "doctor_id": DOCTOR_1, "start": f"2027-06-02T{start}"}).json()["id"]
        client.post(f"/api/appointments/{aid}/status", json={"status": "waiting"})
        ids.append(aid)
    client.login_as("doctor")
    assert client.post(f"/api/rooms/{room2}/call-next").status_code == 403          # not his room
    called = client.post(f"/api/rooms/{ROOM_1}/call-next").json()
    assert called["id"] == ids[0] and called["status"] == "called"
    assert client.post(f"/api/appointments/{ids[0]}/status", json={"status": "waiting"}).status_code == 200   # undo call
    client.post(f"/api/rooms/{ROOM_1}/call-next")
    for s in ("with_doctor", "reception"):
        assert client.post(f"/api/appointments/{ids[0]}/status", json={"status": s}).status_code == 200
    assert client.post(f"/api/rooms/{ROOM_1}/call-next").json()["id"] == ids[1]


def test_room_assignment_rules(client):
    client.login_as("owner")
    assert client.post("/api/users/112", json={"room_id": ROOM_1}).status_code == 422     # reception has no room
    assert client.post(f"/api/users/{DOCTOR_1}", json={"room_id": 2}).status_code == 404  # other clinic's room
    client.post(f"/api/users/{DOCTOR_1}", json={"room_id": ROOM_1})
    assert client.post(f"/api/users/{DOCTOR_1}", json={"clear_room": True}).json()["room_id"] is None
    assert client.post(f"/api/users/{DOCTOR_1}", json={"room_id": ROOM_1}).status_code == 200
    assert client.post(f"/api/users/{DOCTOR_1}", json={"role": "reception"}).json()["room_id"] is None  # no longer a doctor

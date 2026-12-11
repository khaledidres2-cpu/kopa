from tests.conftest import DOCTOR_1, DOCTOR_B_1, ROOM_1


def make_patient(client, name="Fake"):
    return client.post("/api/patients", json={"name": name, "confirm_not_duplicate": True}).json()["id"]


def book(client, patient, start="09:00", end="10:00", doctor=DOCTOR_1, room=ROOM_1):
    return client.post("/api/appointments", json={"patient_id": patient, "room_id": room, "doctor_id": doctor,
                                                  "start": f"2027-01-01T{start}:00", "end": f"2027-01-01T{end}:00"})


def test_times_are_clinic_local(client):
    client.login_as("reception")
    r = book(client, make_patient(client))
    # 09:00 Khartoum (UTC+2) is stored as 07:00 UTC regardless of the reception PC's settings
    assert r.status_code == 201 and r.json()["start"].startswith("2027-01-01T07:00:00")


def test_overlap_is_a_warning_that_can_be_accepted(client):
    """Durations are only estimates: overlapping bookings are shown, and reception may accept them."""
    client.login_as("reception")
    p1, p2 = make_patient(client, "A"), make_patient(client, "B")
    assert book(client, p1).status_code == 201
    r = book(client, p2, "09:30", "10:30")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "time_taken"
    clash = r.json()["detail"]["conflicts"][0]
    assert clash["patient_name"] == "A" and set(clash["same"]) == {"doctor", "room"}
    assert book(client, p2, "09:30", "10:30", doctor=DOCTOR_B_1).json()["detail"]["conflicts"][0]["same"] == ["room"]
    accepted = client.post("/api/appointments", json={"patient_id": p2, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                                      "start": "2027-01-01T09:30:00", "allow_overlap": True})
    assert accepted.status_code == 201
    assert book(client, p1, "10:00", "11:00").status_code == 201                 # back-to-back is not an overlap
    assert book(client, p1, "09:00", "08:00").status_code == 422                 # end before start


def test_booking_needs_only_a_start_time(client):
    client.login_as("owner")
    hours = {d: ["09:00", "17:00"] for d in ("sat", "sun", "mon", "tue", "wed", "thu")} | {"fri": None}
    client.post("/api/clinic", json={"name": "Clinic 1", "working_hours": hours, "usd_enabled": False, "default_visit_minutes": 20})
    client.login_as("reception")
    pid = make_patient(client)
    a = client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1, "start": "2027-02-01T09:00"}).json()
    assert a["start"].startswith("2027-02-01T07:00") and a["end"].startswith("2027-02-01T07:20")   # clinic default 20 min
    b = client.post("/api/appointments", json={"patient_id": make_patient(client, "X"), "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                               "start": "2027-02-01T10:00", "minutes": 75}).json()
    assert b["end"].startswith("2027-02-01T09:15")


def test_session_ends_whenever_the_doctor_says(client):
    client.login_as("reception")
    aid = book(client, make_patient(client)).json()["id"]
    path = f"/api/appointments/{aid}/status"
    for s in ("waiting", "called", "with_doctor"):
        client.post(path, json={"status": s})
    client.login_as("doctor")
    r = client.post(path, json={"status": "reception"}).json()                 # long before the booked end time
    assert r["session_started_at"] and r["session_ended_at"] and r["status"] == "reception"
    assert client.post(path, json={"status": "with_doctor"}).json()["session_ended_at"] is None   # undo


def test_visit_journey_and_roles(client):
    client.login_as("reception")
    aid = book(client, make_patient(client)).json()["id"]
    path = f"/api/appointments/{aid}/status"
    assert client.post(path, json={"status": "completed"}).status_code == 409   # can't skip steps
    for state in ("waiting", "called", "waiting", "called", "with_doctor"):     # includes undo of a wrong call
        assert client.post(path, json={"status": state}).status_code == 200
    assert client.post(path, json={"status": "reception"}).status_code == 403   # only the doctor ends the session

    client.login_as("doctor-b")
    assert client.post(path, json={"status": "reception"}).status_code == 404   # not their patient
    client.login_as("doctor")
    assert client.post(path, json={"status": "reception"}).status_code == 200

    client.login_as("reception")
    assert client.post(path, json={"status": "completed"}).status_code == 200
    assert client.get("/api/audit").status_code == 403

    client.login_as("owner")
    log = client.get("/api/audit").json()
    changes = [a for a in log if a["record_id"] == aid and a["action"].startswith("appointment.")]
    assert len(changes) == 8 and changes[0]["details"] == {"previous": "reception"}


def test_one_patient_per_room_at_a_time(client):
    client.login_as("reception")
    a1 = book(client, make_patient(client, "A")).json()["id"]
    a2 = book(client, make_patient(client, "B"), "10:00", "11:00").json()["id"]
    for aid in (a1, a2):
        client.post(f"/api/appointments/{aid}/status", json={"status": "waiting"})
    assert client.post(f"/api/appointments/{a1}/status", json={"status": "called"}).status_code == 200
    assert client.post(f"/api/appointments/{a2}/status", json={"status": "called"}).status_code == 409

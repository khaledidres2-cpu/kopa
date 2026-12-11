"""Proof that one clinic can never see or change another clinic's data."""
from tests.conftest import DOCTOR_1, ROOM_1


def test_clinics_are_isolated(client):
    client.login_as("owner", clinic=1)
    pid = client.post("/api/patients", json={"name": "مريض وهمي", "phone": "0912345678"}).json()["id"]
    booking = {"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
               "start": "2027-01-01T09:00:00", "end": "2027-01-01T10:00:00"}
    aid = client.post("/api/appointments", json=booking).json()["id"]
    client.post("/api/rooms", json={"name": "Private room"})

    client.login_as("owner", clinic=2)
    assert client.get("/api/patients").json() == []
    assert client.get("/api/patients?q=0912345678").json() == []
    assert client.get("/api/appointments").json() == []
    assert "Private room" not in [r["name"] for r in client.get("/api/rooms").json()]
    assert all(d["id"] != DOCTOR_1 for d in client.get("/api/doctors").json())
    assert all(a["action"] != "patient.create" for a in client.get("/api/audit").json())
    # Using clinic 1's ids from clinic 2 behaves as "not found"
    assert client.post("/api/appointments", json=booking).status_code == 404
    assert client.post(f"/api/appointments/{aid}/status", json={"status": "waiting"}).status_code == 404
    # Same patient name in clinic 2 is NOT a duplicate (different clinic)
    assert client.post("/api/patients", json={"name": "مريض وهمي", "phone": "0912345678"}).status_code == 201

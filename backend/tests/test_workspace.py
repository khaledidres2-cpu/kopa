"""Workspace summary is shaped by role: owner sees the clinic; reception no smart medical data; doctor/assistant own."""
from tests.conftest import DOCTOR_1, ROOM_1


def test_workspace_by_role(client):
    client.login_as("owner")
    pid = client.post("/api/patients", json={"name": "مريض المساحة", "confirm_not_duplicate": True}).json()["id"]
    import datetime
    soon = (datetime.datetime.now() + datetime.timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M")
    client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1, "start": soon, "allow_overlap": True})
    w = client.get("/api/workspace").json()
    assert w["role"] == "owner" and w["clinic"]["patients"] >= 1 and "doctors" in w and w["rooms"] and "plans_waiting" in w
    assert w["recent"] and w["recent"][0]["by"]
    client.login_as("reception")
    r = client.get("/api/workspace").json()
    assert "clinic" not in r and "plans_waiting" not in r and "consents" in r and r["visits"]["total"] >= 1
    assert all(x["by"] for x in r["recent"])
    client.login_as("doctor")
    d = client.get("/api/workspace").json()
    assert "doctors" not in d and "clinic" not in d and d["visits"]["total"] >= 1 and "lab_drafts" in d
    client.login_as("doctor-b")
    assert client.get("/api/workspace").json()["visits"]["total"] == 0
    client.login_as("owner", clinic=2)
    assert client.get("/api/workspace").json()["clinic"]["patients"] == 0

"""The owner decides what each role may do; the API enforces it."""
from tests.conftest import DOCTOR_1, ROOM_1


def test_defaults_are_reported(client):
    client.login_as("owner")
    data = client.get("/api/permissions").json()
    assert "patients.create" in data["roles"]["reception"]
    assert data["roles"]["accountant"] == ["finance.bill", "finance.expenses", "finance.reports", "finance.verify",
                                          "finance.view", "inventory.view", "lab.costs", "patients.view"]
    client.login_as("reception")
    assert "appointments.book" in client.get("/api/me").json()["permissions"]


def test_owner_removes_and_grants_permissions(client):
    client.login_as("owner")
    roles = client.get("/api/permissions").json()["roles"]
    roles["reception"] = [p for p in roles["reception"] if p != "patients.create"]
    roles["doctor"] = roles["doctor"] + ["audit.view"]
    assert client.post("/api/permissions", json={"roles": roles}).status_code == 200

    client.login_as("reception")
    assert client.post("/api/patients", json={"name": "Blocked"}).status_code == 403
    assert "patients.create" not in client.get("/api/me").json()["permissions"]
    client.login_as("doctor")
    assert client.get("/api/audit").status_code == 200

    # other clinic keeps its defaults
    client.login_as("reception", clinic=2)
    assert client.post("/api/patients", json={"name": "Allowed"}).status_code == 201


def test_unknown_permission_rejected(client):
    client.login_as("owner")
    assert client.post("/api/permissions", json={"roles": {"reception": ["patients.delete_everything"]}}).status_code == 422


def test_reception_flow_requires_permission(client):
    client.login_as("reception")
    pid = client.post("/api/patients", json={"name": "P"}).json()["id"]
    aid = client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                                 "start": "2027-01-01T09:00", "end": "2027-01-01T09:30"}).json()["id"]
    client.login_as("owner")
    roles = client.get("/api/permissions").json()["roles"]
    roles["reception"] = [p for p in roles["reception"] if p != "appointments.flow"]
    client.post("/api/permissions", json={"roles": roles})
    client.login_as("reception")
    assert client.post(f"/api/appointments/{aid}/status", json={"status": "waiting"}).status_code == 403

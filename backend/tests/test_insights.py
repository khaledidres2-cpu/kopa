"""Smart rules (medical history × planned work, tasks, follow-ups), brief, worklist, clinical report scoping."""
from tests.conftest import DOCTOR_1, ROOM_1


def setup(client):
    client.login_as("owner")
    client.post("/api/library/starter")
    pid = client.post("/api/patients", json={"name": "مريض القواعد", "confirm_not_duplicate": True}).json()["id"]
    client.post(f"/api/patients/{pid}/medical", json={"conditions": ["anticoagulants", "heart_disease"], "medications": "وارفارين"})
    client.post(f"/api/patients/{pid}/allergies", json={"allergen": "البنسلين", "severity": "severe"})
    client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                           "start": "2020-01-01T09:00", "allow_overlap": True})
    return pid


def test_rules_brief_worklist_report(client):
    pid = setup(client)
    client.login_as("doctor")
    procs = {i["name"]: i for i in client.get("/api/library", params={"kind": "procedure"}).json()}
    ext = next(v for k, v in procs.items() if "خلع" in k)
    plan = client.post(f"/api/patients/{pid}/plans", json={"title": "خلع"}).json()
    client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": ext["id"], "teeth": [38]})
    client.post(f"/api/plans/{plan['id']}/accept", json={})
    b = client.get(f"/api/patients/{pid}/brief").json()
    codes = [a["code"] for a in b["alerts"]]
    assert codes[0] in ("allergy", "bleeding_risk") and {"allergy", "bleeding_risk", "cardiac_check", "book_next", "consent_pending"} <= set(codes)
    assert b["next_items"][0]["tooth"] == 38 and b["planned_count"] == 1
    wl = client.get("/api/insights/worklist").json()
    assert wl[0]["patient_id"] == pid and all(a["code"] != "allergy" for a in wl[0]["alerts"])
    item = b["next_items"][0]
    client.post(f"/api/plan-items/{item['id']}/complete", json={})
    client.post(f"/api/patients/{pid}/prescriptions", json={"items": [{"drug": "باراسيتامول", "dose": "عند الألم"}]})
    r = client.get("/api/reports/clinical").json()
    assert "own_only" in r, r
    assert r["own_only"] and r["procedures"]["total"] == 1 and r["prescriptions"]["top"][0]["drug"] == "باراسيتامول"
    assert r["plans"]["acceptance_pct"] == 100 and r["per_doctor"] == []
    client.login_as("reception")
    assert client.get("/api/reports/clinical").status_code == 403
    client.login_as("owner")
    full = client.get("/api/reports/clinical").json()
    assert not full["own_only"] and full["new_patients"] >= 1 and full["per_doctor"][0]["procedures"] == 1
    assert client.get("/api/reports/clinical", params={"date_from": "2026-02-01", "date_to": "2026-01-01"}).status_code == 422
    client.login_as("doctor-b")
    assert client.get(f"/api/patients/{pid}/brief").status_code == 404 and client.get("/api/insights/worklist").json() == []

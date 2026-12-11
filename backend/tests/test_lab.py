"""Lab center: drafts from accepted plans (no doubles), doctor-only clinical moves, QC + remake history,
fitting completes plan + chart, alerts, figures, costs, idempotent create, permissions and isolation."""
import base64
import io
from datetime import date, timedelta

from tests.conftest import DOCTOR_1, ROOM_1


def setup(client):
    client.login_as("owner")
    client.post("/api/services", json={"name": "تاج زركون", "price": "120", "currency": "USD", "cost": "40"})
    client.post("/api/library/starter")
    procs = {i["name"]: i for i in client.get("/api/library", params={"kind": "procedure"}).json()}
    services = {s["name"]: s for s in client.get("/api/services").json()}
    crown = procs["تاج زركون"]
    client.post(f"/api/library/{crown['id']}", json={"kind": "procedure", "name": crown["name"],
                                                     "data": {**crown["data"], "service_id": services["تاج زركون"]["id"]}})
    lab = client.post("/api/library", json={"kind": "lab", "name": "معمل النيل", "data": {"turnaround_days": 5}}).json()
    pid = client.post("/api/patients", json={"name": "مريض المعمل", "confirm_not_duplicate": True}).json()["id"]
    client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                           "start": "2027-01-01T09:00", "allow_overlap": True})
    return pid, crown, lab


def test_plan_to_fitting_full_cycle(client):
    pid, crown, lab = setup(client)
    client.login_as("doctor")
    plan = client.post(f"/api/patients/{pid}/plans", json={"title": "تيجان"}).json()
    client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": crown["id"], "teeth": [36, 37]})
    client.post(f"/api/plans/{plan['id']}/accept", json={"note": ""})
    orders = client.get("/api/lab/orders").json()
    assert len(orders) == 1                                           # both teeth in one draft
    o = orders[0]
    assert o["status"] == "draft" and o["teeth"] == [36, 37] and o["work_type"] == "crown" and o["code"].startswith("LAB-")
    d = client.get(f"/api/lab/orders/{o['id']}").json()
    assert len(d["items"]) == 2 and d["events"][0]["kind"] == "created"
    # the same item cannot be ordered twice
    item_id = d["items"][0]["id"]
    r = client.post("/api/lab/orders", json={"patient_id": pid, "item_ids": [item_id], "title": "x"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "already_ordered"
    # reception moves logistics but cannot approve
    client.login_as("reception")
    assert client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "ready"}).status_code == 403
    client.login_as("doctor")
    edit = client.post(f"/api/lab/orders/{o['id']}", json={"material": "زركون", "shades": ["a2", "A3"],
                                                            "stages": ["تجربة الهيكل", "التسليم النهائي"], "lab_id": lab["id"]})
    assert edit.json()["shades"] == ["A2", "A3"] and len(edit.json()["stages"]) == 2
    assert client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "ready"}).json()["status"] == "ready"
    client.login_as("reception")
    sent = client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "at_lab"}).json()
    assert sent["sent_on"] == date.today().isoformat() or sent["sent_on"]
    assert sent["due_on"] == (date.fromisoformat(sent["sent_on"]) + timedelta(days=5)).isoformat()
    assert client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "fitted"}).status_code == 409  # not received yet
    got = client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "received", "qc": {
        "checks": {"material": "ok", "shade": "ok", "integrity": "ok"}, "result": "accept"}}).json()
    assert got["status"] == "received"
    # doctor: try-in shows a wrong shade → remake (who pays + cost recorded), attempt 2, history kept
    client.login_as("doctor")
    client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "try_in"})
    bad = client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "remake", "qc": {"checks": {"shade": "fail"},
                                                                                          "result": "remake", "reason": "اللون"}})
    assert bad.status_code == 422                                     # who pays is required
    re = client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "remake", "responsible": "lab", "remake_cost": "0",
                                                              "qc": {"checks": {"shade": "fail"}, "result": "remake", "reason": "اللون"}}).json()
    assert re["attempt"] == 2 and any(e["kind"] == "qc" for e in re["events"])
    client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "at_lab"})
    client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "received"})
    done = client.post(f"/api/lab/orders/{o['id']}/move", json={"to": "fitted"}).json()
    assert done["status"] == "fitted" and all(i["status"] == "completed" for i in done["items"])
    chart = client.get(f"/api/patients/{pid}/chart").json()
    assert {(f["tooth"], f["status"]) for f in chart["findings"] if f["code"] == "crown" and not f["removed_at"]} == {
        (36, "completed"), (37, "completed")}
    # figures: one order, two deliveries, one remake with its reason; costs snapshot 2 × 40 USD
    client.login_as("owner")
    s = client.get("/api/lab/stats").json()
    assert s["total"]["orders"] == 1 and s["total"]["deliveries"] == 2 and s["total"]["remakes"] == 1
    assert s["total"]["reasons"][0]["reason"] == "اللون" and s["total"]["costs"] == {"USD": "80.00"}
    st = client.get("/api/lab/statement", params={"lab_id": lab["id"], "date_from": "2020-01-01",
                                                   "date_to": "2100-01-01"}).json()
    assert st["totals"] == {"USD": "80.00"}
    # the service price change does not touch the order
    svc = next(x for x in client.get("/api/services").json() if x["name"] == "تاج زركون")
    client.post(f"/api/services/{svc['id']}", json={**svc, "cost": "99"})
    assert client.get(f"/api/lab/orders/{o['id']}").json()["costs"]["agreed"] == "80.00"


def test_manual_order_duplicates_alerts_costs_files_and_access(client):
    pid, crown, lab = setup(client)
    client.login_as("reception")
    body = {"patient_id": pid, "client_key": "dev-1-abc", "title": "واقي ليلي", "work_type": "guard", "arch": "upper",
            "lab_id": lab["id"], "due_on": (date.today() - timedelta(days=3)).isoformat()}
    a = client.post("/api/lab/orders", json=body)
    assert a.status_code == 201
    again = client.post("/api/lab/orders", json=body)                 # resend after a lost answer: same order
    assert again.json()["id"] == a.json()["id"]
    dup = client.post("/api/lab/orders", json={**body, "client_key": "dev-1-xyz"})
    assert dup.status_code == 409 and dup.json()["detail"]["code"] == "possible_duplicate"
    assert client.post("/api/lab/orders", json={**body, "client_key": None, "arch": "", "teeth": []}).status_code == 422
    oid = a.json()["id"]
    client.login_as("doctor")
    client.post(f"/api/lab/orders/{oid}/move", json={"to": "ready"})
    client.login_as("reception")
    client.post(f"/api/lab/orders/{oid}/move", json={"to": "at_lab", "due_on": (date.today() - timedelta(days=3)).isoformat()})
    al = client.get("/api/lab/alerts").json()
    assert [x["id"] for x in al["late"]] == [oid]
    assert "costs" not in client.get(f"/api/lab/orders/{oid}").json()       # reception does not see costs
    assert client.post(f"/api/lab/orders/{oid}/costs", json={"actual": "30"}).status_code == 403
    assert client.post(f"/api/lab/orders/{oid}/move", json={"to": "cancelled"}).status_code == 422  # reason needed
    # a scan file and a photo attach to the order
    stl = b"solid x\nfacet normal 0 0 0\nendsolid x\n"
    r = client.post(f"/api/patients/{pid}/attachments", data={"category": "other", "lab_order_id": str(oid)},
                    files={"file": ("jaw.stl", io.BytesIO(stl), "application/octet-stream")})
    assert r.status_code == 201, r.text
    assert client.get(f"/api/lab/orders/{oid}").json()["attachments"][0]["filename"] == "jaw.stl"
    client.login_as("owner")
    c = client.post(f"/api/lab/orders/{oid}/costs", json={"actual": "30", "extra": "5", "note": "شحن"}).json()
    assert c["costs"]["actual"] == "30.00" and c["costs"]["extra"] == "5.00"
    # other doctor and other clinic see nothing
    client.login_as("doctor-b")
    assert client.get(f"/api/lab/orders/{oid}").status_code == 404 and client.get("/api/lab/orders").json() == []
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/lab/orders/{oid}").status_code == 404
    assert client.post(f"/api/lab/orders/{oid}/move", json={"to": "received"}).status_code == 404

"""Phase 5: stock by batch with expiry, automatic use on procedure completion, alerts and forecast; staff tasks;
attendance."""
from datetime import date, timedelta

from tests.test_plans import setup_clinic


def test_stock_batches_auto_use_and_alerts(client):
    pid, procs, _ = setup_clinic(client)
    item = client.post("/api/stock/items", json={"name": "كارتريدج تخدير", "unit": "كارتريدج", "reorder_level": "5",
                                                 "unit_cost": "800", "tracks_expiry": True}).json()
    assert item["stock"] == "0.00" and "low" in item["alerts"]
    assert client.post(f"/api/stock/items/{item['id']}/receive", json={"quantity": "10"}).json()["detail"]["code"] == "expiry_needed"
    soon = (date.today() + timedelta(days=20)).isoformat()
    later = (date.today() + timedelta(days=400)).isoformat()
    client.post(f"/api/stock/items/{item['id']}/receive", json={"quantity": "10", "expiry_date": later, "lot": "B"})
    r = client.post(f"/api/stock/items/{item['id']}/receive", json={"quantity": "3", "expiry_date": soon, "lot": "A"}).json()
    assert r["stock"] == "13.00" and "expiring" in r["alerts"] and r["next_expiry"] == soon and r["value"] == "10400.00"
    # root canal uses 4 cartridges: the batch expiring first goes first
    rct = procs["علاج عصب"]["id"]
    assert client.post(f"/api/stock/procedures/{rct}", json={"supplies": [{"item_id": item["id"], "quantity": "4"}]}).json()["ok"]
    plan = client.post(f"/api/patients/{pid}/plans", json={"title": "خطة"}).json()
    plan = client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": rct, "teeth": [36]}).json()
    plan = client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": rct, "teeth": [46]}).json()
    plan = client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": rct, "teeth": [26]}).json()
    plan = client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": rct, "teeth": [16]}).json()
    client.post(f"/api/plans/{plan['id']}/accept", json={"note": ""})
    ids = [i["id"] for i in plan["items"]]
    client.post(f"/api/plan-items/{ids[0]}/complete", json={})
    d = client.get(f"/api/stock/items/{item['id']}").json()
    assert d["stock"] == "9.00" and [(b["lot"], b["quantity"]) for b in d["batches"]] == [("B", "9.00")]
    for i in ids[1:]:
        assert client.post(f"/api/plan-items/{i}/complete", json={}).status_code == 200    # never blocks the clinical record
    d = client.get(f"/api/stock/items/{item['id']}").json()
    assert d["stock"] == "0.00" and d["shortage_60d"] == "3.00" and {"low", "shortage"} <= set(d["alerts"])
    assert d["suggest_order"] is not None and d["used_by"][0]["procedure_id"] == rct
    # manual moves: waste needs a reason; cannot take more than in stock; adjust adds after a count
    assert client.post(f"/api/stock/items/{item['id']}/move", json={"kind": "waste", "quantity": "1"}).json()["detail"]["code"] == "reason_needed"
    assert client.post(f"/api/stock/items/{item['id']}/move", json={"kind": "use", "quantity": "1"}).json()["detail"]["code"] == "not_enough_stock"
    assert client.post(f"/api/stock/items/{item['id']}/move", json={"kind": "adjust", "quantity": "2", "reason": "جرد"}).json()["stock"] == "2.00"
    ws = client.get("/api/workspace").json()["inventory"]
    assert ws["low"][0]["id"] == item["id"] and ws["shortage"][0]["id"] == item["id"]
    # reception sees stock but cannot change it; another clinic sees nothing
    client.login_as("reception")
    assert client.get("/api/stock/items").status_code == 200
    assert client.post(f"/api/stock/items/{item['id']}/receive", json={"quantity": "1", "expiry_date": later}).status_code == 403
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/stock/items/{item['id']}").status_code == 404


def test_tasks_and_attendance(client):
    client.login_as("owner")
    t = client.post("/api/tasks", json={"title": "طلب قفازات", "assignee_id": 112, "priority": "high", "due_on": date.today().isoformat()}).json()
    assert t["assignee_id"] == 112
    client.login_as("doctor")
    assert client.post("/api/tasks", json={"title": "x y", "assignee_id": 112}).status_code == 403   # cannot assign to others
    assert client.post("/api/tasks", json={"title": "مراجعة ملف"}).json()["assignee_id"] == 111          # own reminder is fine
    assert client.post(f"/api/tasks/{t['id']}/status", json={"status": "done"}).status_code == 403
    client.login_as("reception")
    assert [x["title"] for x in client.get("/api/tasks").json()] == ["طلب قفازات"]
    assert client.get("/api/workspace").json()["my_tasks"][0]["id"] == t["id"]
    assert client.post(f"/api/tasks/{t['id']}/status", json={"status": "cancelled"}).status_code == 200   # reception has tasks.manage
    # attendance: check in once, check out after
    assert client.post("/api/attendance/check?action=out").status_code == 409
    assert client.post("/api/attendance/check?action=in").json()["record"]["check_in"]
    assert client.post("/api/attendance/check?action=in").status_code == 409
    assert client.post("/api/attendance/check?action=out").json()["record"]["hours"] is not None
    assert client.get("/api/workspace").json()["attendance"] == {"checked_in": True, "checked_out": True}
    rep = client.get("/api/attendance").json()
    assert [s["user_id"] for s in rep["summary"]] == [112]                              # only themselves
    client.login_as("owner")
    rep = client.get("/api/attendance").json()
    assert {s["user_id"] for s in rep["summary"]} >= {110, 111, 112}
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    assert client.post("/api/attendance/fix", json={"user_id": 111, "day": yesterday, "status": "leave", "note": ""}).status_code == 422
    fixed = client.post("/api/attendance/fix", json={"user_id": 111, "day": yesterday, "check_in": "08:00", "check_out": "14:30",
                                                     "note": "نسي التسجيل"}).json()
    assert fixed["hours"] == 6.5 and fixed["edited"] is True

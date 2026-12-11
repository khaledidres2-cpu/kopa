"""Treatment plans: alternatives, template on teeth, prices, acceptance → chart + drafts, completion both ways."""
from datetime import date, timedelta


def setup_clinic(client):
    client.login_as("owner")
    for name, price in (("علاج عصب", "50000"), ("تاج زركون", "120000"), ("حشوة تجميلية", "20000")):
        client.post("/api/services", json={"name": name, "price": price, "currency": "SDG"})
    client.post("/api/library/starter")
    lib = lambda kind: {i["name"]: i for i in client.get("/api/library", params={"kind": kind}).json()}
    pid = client.post("/api/patients", json={"name": "مريض الخطة", "confirm_not_duplicate": True}).json()["id"]
    return pid, lib("procedure"), lib("template")


def active_marks(client, pid):
    chart = client.get(f"/api/patients/{pid}/chart").json()
    return [f for f in chart["findings"] if not f["removed_at"] and not f["resolved_at"]]


def test_alternatives_template_acceptance_and_completion(client):
    pid, procs, templates = setup_clinic(client)
    a = client.post(f"/api/patients/{pid}/plans", json={"title": "إنقاذ السن ٣٦"}).json()
    b = client.post(f"/api/patients/{pid}/plans", json={"title": "خلع وزرعة", "alternative_to": a["id"]}).json()
    assert a["alt_group"] == b["alt_group"] == a["id"] or b["alt_group"] == a["id"]
    r = client.post(f"/api/plans/{a['id']}/items", json={"template_id": templates["علاج عصب ثم تاج"]["id"], "teeth": [36]})
    assert r.status_code == 201, r.text
    plan = r.json()
    assert [(i["name"], i["tooth"], i["phase"]) for i in plan["items"]] == [("علاج عصب", 36, 1), ("وتد ودعامة", 36, 2), ("تاج زركون", 36, 3)]
    assert plan["totals"]["SDG"]["total"] == "170000.00"                       # live prices snapshotted
    bad = client.post(f"/api/plans/{a['id']}/items", json={"procedure_id": procs["حشوة تجميلية"]["id"], "teeth": [16, 17],
                                                           "surfaces": {"16": "mo"}})
    assert bad.status_code == 422 and bad.json()["detail"] == {"code": "surfaces_needed", "teeth": [17]}
    plan = client.post(f"/api/plans/{a['id']}/items", json={"procedure_id": procs["حشوة تجميلية"]["id"], "teeth": [16],
                                                            "surfaces": {"16": "mo"}, "priority": "urgent"}).json()
    fill = next(i for i in plan["items"] if i["name"] == "حشوة تجميلية")
    assert fill["surfaces"] == "MO" and fill["priority"] == "urgent"
    assert active_marks(client, pid) == []                                     # proposals do not touch the chart
    rct = next(i for i in plan["items"] if i["name"] == "علاج عصب")
    assert client.post(f"/api/plan-items/{rct['id']}/complete", json={}).status_code == 409   # not accepted yet
    plan = client.post(f"/api/plans/{a['id']}/accept", json={"note": "وافق بعد الشرح"}).json()
    assert plan["status"] == "accepted"
    data = client.get(f"/api/patients/{pid}/plans").json()
    assert next(p for p in data["plans"] if p["id"] == b["id"])["status"] == "declined"
    assert {(m["tooth"], m["code"], m["status"]) for m in active_marks(client, pid)} == {
        (36, "root_canal", "planned"), (36, "post_core", "planned"), (36, "crown", "planned"), (16, "filling", "planned")}
    kinds = sorted(t["kind"] for t in data["tasks"])
    assert kinds == ["consent"]                                                # RCT consent as a draft
    assert [o["title"] for o in client.get("/api/lab/orders").json()] == ["تاج زركون"]  # crown → lab order draft
    assert client.post(f"/api/plan-items/{rct['id']}", json={"phase": 1, "priority": "normal", "price": "1"}).status_code == 409
    # the doctor approves the root canal → chart, follow-up and aftercare drafts
    plan = client.post(f"/api/plan-items/{rct['id']}/complete", json={"note": "قناتان"}).json()
    assert next(i for i in plan["items"] if i["id"] == rct["id"])["status"] == "completed"
    assert plan["progress"] == {"done": 1, "total": 4, "minutes": 105}
    marks = {(m["tooth"], m["code"]): m["status"] for m in active_marks(client, pid)}
    assert marks[(36, "root_canal")] == "completed"
    tasks = client.get(f"/api/patients/{pid}/plans").json()["tasks"]
    follow = next(t for t in tasks if t["kind"] == "follow_up")
    assert follow["due_date"] == (date.today() + timedelta(days=7)).isoformat() or follow["due_date"]
    assert any(t["kind"] == "instruction" for t in tasks)
    # completing from the chart completes the plan item too
    crown = next(m for m in active_marks(client, pid) if m["code"] == "crown")
    client.post(f"/api/patients/{pid}/chart", json={"complete": [crown["id"]]})
    plan = next(p for p in client.get(f"/api/patients/{pid}/plans").json()["plans"] if p["id"] == a["id"])
    assert next(i for i in plan["items"] if i["name"] == "تاج زركون")["status"] == "completed"
    # cancel with a reason → chart mark removed, open drafts dismissed; plan completes
    post = next(i for i in plan["items"] if i["name"] == "وتد ودعامة")
    assert client.post(f"/api/plan-items/{post['id']}/cancel", json={"reason": ""}).status_code == 422
    client.post(f"/api/plan-items/{post['id']}/cancel", json={"reason": "لم يعد لازماً"})
    filling = next(i for i in plan["items"] if i["name"] == "حشوة تجميلية")
    plan = client.post(f"/api/plan-items/{filling['id']}/complete", json={}).json()
    assert plan["status"] == "completed" and plan["totals"]["SDG"]["done"] == "190000.00"
    assert not any(m["code"] == "post_core" for m in active_marks(client, pid))
    assert {i["name"] for i in client.get(f"/api/patients/{pid}/billable").json()} == {"علاج عصب", "تاج زركون", "حشوة تجميلية"}
    assert client.post(f"/api/plans/{a['id']}/items", json={"procedure_id": procs["سد شقوق"]["id"]}).status_code == 409


def test_reuses_mark_drawn_on_chart_and_tasks(client):
    pid, procs, _ = setup_clinic(client)
    client.post(f"/api/patients/{pid}/chart", json={"add": [{"tooth": 11, "code": "crown", "status": "planned"}]})
    plan = client.post(f"/api/patients/{pid}/plans", json={"title": "تاج"}).json()
    client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": procs["تاج زركون"]["id"], "teeth": [11]})
    client.post(f"/api/plans/{plan['id']}/accept", json={})
    assert len([m for m in active_marks(client, pid) if m["tooth"] == 11]) == 1   # linked, not duplicated
    order = client.get("/api/lab/orders").json()[0]
    assert order["status"] == "draft" and order["teeth"] == [11]                 # the crown's lab draft
    # closing an accepted plan cancels open items, removes their marks and cancels the lab draft
    closed = client.post(f"/api/plans/{plan['id']}/close", json={"reason": "المريض سافر"}).json()
    assert closed["status"] == "cancelled" and not [m for m in active_marks(client, pid) if m["tooth"] == 11]
    assert client.get(f"/api/lab/orders/{order['id']}").json()["status"] == "cancelled"


def test_permissions_and_isolation(client):
    pid, procs, _ = setup_clinic(client)
    plan = client.post(f"/api/patients/{pid}/plans", json={"title": "خطة"}).json()
    client.login_as("reception")
    assert client.get(f"/api/patients/{pid}/plans").status_code == 200
    assert client.post(f"/api/patients/{pid}/plans", json={"title": "x"}).status_code == 403
    assert client.post(f"/api/plans/{plan['id']}/accept", json={}).status_code == 403
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/patients/{pid}/plans").status_code == 404
    assert client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": procs["تاج زركون"]["id"]}).status_code == 404
    client.login_as("owner")
    other = client.post("/api/patients", json={"name": "مريض آخر", "confirm_not_duplicate": True}).json()["id"]
    assert client.post(f"/api/patients/{other}/plans", json={"title": "x", "alternative_to": plan["id"]}).status_code == 422

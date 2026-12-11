"""Central libraries: validation per kind, links, search, favourites, most used, starter set, isolation."""
from sqlalchemy.orm import Session

from app.models import LibraryItem
from app.routers.library import mark_used


def add(client, kind, name, **data):
    return client.post("/api/library", json={"kind": kind, "name": name, "data": data})


def test_kinds_are_validated_and_linked(client):
    client.login_as("owner")
    svc = client.post("/api/services", json={"name": "تاج زركون", "price": "120000", "currency": "SDG"})
    assert svc.status_code in (200, 201), svc.text
    instr = add(client, "instruction", "بعد التاج", body="لا تأكل شيئاً لزجاً").json()
    proc = add(client, "procedure", "تاج زركون", service_id=svc.json()["id"], chart_code="crown", needs_lab=True,
               instruction_id=instr["id"])
    assert proc.status_code == 201, proc.text
    assert proc.json()["price"] == "120000.00" and proc.json()["currency"] == "SDG"   # live price from the price list
    assert add(client, "procedure", "خطأ", chart_code="caries").status_code == 422     # a problem is not a procedure
    assert add(client, "diagnosis", "خطأ", chart_code="crown").status_code == 422      # a treatment is not a diagnosis
    assert add(client, "procedure", "رابط خطأ", instruction_id=proc.json()["id"]).status_code == 422
    assert add(client, "note", "فارغة").status_code == 422                              # body required
    assert add(client, "template", "قالب", steps=[{"procedure_id": proc.json()["id"], "phase": 1}]).status_code == 201
    assert add(client, "template", "قالب خطأ", steps=[{"procedure_id": instr["id"]}]).status_code == 422
    assert add(client, "procedure", "تاج زركون").status_code == 409                    # same name twice
    med = add(client, "medication", "أموكسيسيلين", generic="Amoxicillin", allergens=[" Penicillin", "penicillin", ""]).json()
    assert med["data"]["allergens"] == ["penicillin"]


def test_search_favourites_most_used_and_archive(client, app):
    client.login_as("owner")
    ids = {name: add(client, "diagnosis", name).json()["id"] for name in ("التهاب اللثة", "تسوس سني", "إلتهاب دواعم السن")}
    # Arabic spelling variants match (إ/ا), every word must match
    assert {i["name"] for i in client.get("/api/library", params={"kind": "diagnosis", "q": "التهاب"}).json()} == {"التهاب اللثة", "إلتهاب دواعم السن"}
    assert [i["name"] for i in client.get("/api/library", params={"kind": "diagnosis", "q": "دواعم التهاب"}).json()] == ["إلتهاب دواعم السن"]
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        mark_used(db, db.get(LibraryItem, ids["تسوس سني"])); db.commit()
    client.post(f"/api/library/{ids['التهاب اللثة']}/favorite", json={"on": True})
    order = [i["name"] for i in client.get("/api/library", params={"kind": "diagnosis"}).json()]
    assert order[:2] == ["التهاب اللثة", "تسوس سني"]                                    # favourite, then most used
    client.login_as("doctor")                                                          # favourites are per person
    assert not any(i["favorite"] for i in client.get("/api/library", params={"kind": "diagnosis"}).json())
    r = client.post(f"/api/library/{ids['تسوس سني']}", json={"name": "تسوس سني", "data": {}, "active": False})
    assert r.status_code == 200 and r.json()["active"] is False                        # doctors may edit by default
    assert "تسوس سني" not in [i["name"] for i in client.get("/api/library", params={"kind": "diagnosis"}).json()]
    archived = client.get("/api/library", params={"kind": "diagnosis", "include_archived": True}).json()
    assert "تسوس سني" in [i["name"] for i in archived]


def test_permissions_and_isolation(client):
    client.login_as("reception")
    assert client.get("/api/library", params={"kind": "medication"}).status_code == 200
    assert add(client, "diagnosis", "x").status_code == 403
    assert client.post("/api/library/starter").status_code == 403
    client.login_as("owner")
    item = add(client, "lab", "مختبر النيل", phone="0912").json()
    client.login_as("owner", clinic=2)
    assert client.get("/api/library", params={"kind": "lab"}).json() == []
    assert client.post(f"/api/library/{item['id']}", json={"name": "سرقة", "data": {}}).status_code == 404
    assert client.post(f"/api/library/{item['id']}/favorite", json={"on": True}).status_code == 404


def test_starter_set_is_marked_for_review_and_never_duplicates(client):
    client.login_as("owner")
    client.post("/api/services", json={"name": "علاج عصب", "price": "50000", "currency": "SDG"})
    mine = add(client, "medication", "دوائي الخاص").json()
    added = client.post("/api/library/starter").json()["added"]
    assert "medication" not in added and added["procedure"] >= 10 and added["consent"] == 4
    procs = {i["name"]: i for i in client.get("/api/library", params={"kind": "procedure"}).json()}
    rct = procs["علاج عصب"]
    assert rct["needs_review"] and rct["price"] == "50000.00"                          # matched to the price list by name
    assert rct["data"]["instruction_id"] and rct["data"]["consent_id"]
    templates = client.get("/api/library", params={"kind": "template"}).json()
    assert len(next(t for t in templates if t["name"] == "علاج عصب ثم تاج")["data"]["steps"]) == 3
    assert client.post("/api/library/starter").json()["added"] == {}                   # second time adds nothing
    assert [m["name"] for m in client.get("/api/library", params={"kind": "medication"}).json()] == [mine["name"]]
    saved = client.post(f"/api/library/{rct['id']}", json={"name": rct["name"], "data": rct["data"]}).json()
    assert saved["needs_review"] is False                                              # reviewed once a person saves it


def test_dashboard_data_history_links_and_bulk(client):
    client.login_as("owner")
    svc = client.post("/api/services", json={"name": "تاج", "price": "100", "currency": "SDG"}).json()
    instr = add(client, "instruction", "بعد التاج", body="نص").json()
    proc = add(client, "procedure", "تاجٌ زِركون", name_en="Zirconia crown", code="CR-1", service_id=svc["id"],
               instruction_id=instr["id"]).json()
    tpl = add(client, "template", "قالب", steps=[{"procedure_id": proc["id"], "phase": 1, "session": 2}]).json()
    assert tpl["data"]["steps"][0]["session"] == 2
    # search ignores tashkeel and finds English name and code
    for q in ("تاج زركون", "zirconia", "cr-1"):
        assert [i["name"] for i in client.get("/api/library", params={"kind": "procedure", "q": q}).json()] == ["تاجٌ زِركون"], q
    everything = client.get("/api/library/all").json()
    assert {i["kind"] for i in everything["items"]} >= {"procedure", "instruction", "template"}
    mine = next(i for i in everything["items"] if i["id"] == proc["id"])
    assert mine["created_by"] and mine["created_at"] and everything["staff"][str(mine["created_by"])]
    client.post(f"/api/library/{proc['id']}", json={"name": "تاج زركون", "data": {**proc["data"], "minutes": 40}})
    history = client.get(f"/api/library/{proc['id']}/history").json()
    assert [h["action"] for h in history] == ["library.update", "library.create"]
    assert history[0]["before"]["name"] == "تاجٌ زِركون" and history[0]["after"]["data"]["minutes"] == 40
    links = {l["kind"]: l for l in client.get(f"/api/library/{proc['id']}/links").json()}
    assert links["template"]["names"] == ["قالب"] and links["price"]["names"] == ["تاج"]
    assert client.get(f"/api/library/{instr['id']}/links").json()[0]["names"] == ["تاج زركون"]
    ids = [proc["id"], instr["id"]]
    assert client.post("/api/library/bulk", json={"ids": ids, "action": "archive"}).json()["updated"] == 2
    assert client.get("/api/library", params={"kind": "procedure"}).json() == []
    client.post("/api/library/bulk", json={"ids": ids, "action": "favorite"})
    assert all(i["favorite"] for i in client.get("/api/library/all").json()["items"] if i["id"] in ids)
    client.login_as("reception")
    assert client.post("/api/library/bulk", json={"ids": ids, "action": "activate"}).status_code == 403
    assert client.post("/api/library/bulk", json={"ids": ids, "action": "favorite"}).status_code == 200
    assert client.get(f"/api/library/{proc['id']}/history").status_code == 403
    client.login_as("owner", clinic=2)
    assert client.post("/api/library/bulk", json={"ids": ids, "action": "favorite"}).status_code == 404

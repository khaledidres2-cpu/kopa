"""Dental chart: batch save, no silent edits, automatic resolution, history by date, permissions."""
import time
from datetime import datetime, timezone

from tests.conftest import PASSWORD  # noqa: F401  (shared fixtures)


def new_patient(client, name="مريض الأسنان"):
    r = client.post("/api/patients", json={"name": name, "confirm_not_duplicate": True})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def save(client, pid, **changes):
    return client.post(f"/api/patients/{pid}/chart", json=changes)


def active(chart, tooth=None):
    return [f for f in chart["findings"] if not f["removed_at"] and not f["resolved_at"]
            and (tooth is None or f["tooth"] == tooth)]


def test_batch_save_and_validation(client):
    client.login_as("owner")
    pid = new_patient(client)
    assert client.get(f"/api/patients/{pid}/chart").json()["dentition"] == "permanent"
    r = save(client, pid, dentition="mixed", add=[
        {"tooth": 16, "code": "caries", "status": "diagnosed", "surfaces": "om"},
        {"tooth": 16, "code": "filling", "status": "planned", "surfaces": "MO"},
        {"tooth": 55, "code": "missing", "status": "existing"},
        {"tooth": 36, "code": "root_canal", "status": "planned", "surfaces": "MO"}])
    assert r.status_code == 200, r.text
    chart = r.json()
    assert chart["dentition"] == "mixed" and len(active(chart)) == 4
    caries = next(f for f in chart["findings"] if f["code"] == "caries")
    assert caries["surfaces"] == "MO" and caries["part"] == "crown"
    assert next(f for f in chart["findings"] if f["code"] == "root_canal")["surfaces"] == ""  # roots have no surfaces
    # all or nothing: one bad item rejects the whole batch
    bad = save(client, pid, add=[{"tooth": 11, "code": "crown", "status": "planned"},
                                 {"tooth": 19, "code": "crown", "status": "planned"}])
    assert bad.status_code == 422
    assert save(client, pid, add=[{"tooth": 11, "code": "caries", "status": "planned", "surfaces": "B"}]).status_code == 422
    assert save(client, pid, add=[{"tooth": 11, "code": "caries", "status": "diagnosed"}]).status_code == 422  # surfaces needed
    assert save(client, pid, add=[{"tooth": 11, "code": "missing", "status": "planned"}]).status_code == 422
    assert save(client, pid, add=[{"tooth": 11, "code": "filling", "status": "planned", "surfaces": "X"}]).status_code == 422
    assert save(client, pid, dentition="adult").status_code == 422
    assert len(active(client.get(f"/api/patients/{pid}/chart").json())) == 4


def test_completing_treatment_resolves_the_problem(client):
    client.login_as("owner")
    pid = new_patient(client)
    chart = save(client, pid, add=[
        {"tooth": 16, "code": "caries", "status": "diagnosed", "surfaces": "MO"},
        {"tooth": 16, "code": "caries", "status": "diagnosed", "surfaces": "B"},
        {"tooth": 16, "code": "filling", "status": "planned", "surfaces": "MO"},
        {"tooth": 46, "code": "extraction", "status": "planned"},
        {"tooth": 46, "code": "periapical", "status": "diagnosed"}]).json()
    filling = next(f["id"] for f in chart["findings"] if f["code"] == "filling")
    extraction = next(f["id"] for f in chart["findings"] if f["code"] == "extraction")
    chart = save(client, pid, complete=[filling, extraction]).json()
    left = {(f["tooth"], f["code"], f["surfaces"], f["status"]) for f in active(chart)}
    assert (16, "caries", "B", "diagnosed") in left           # other surface untouched
    assert (16, "caries", "MO", "diagnosed") not in left      # treated surface resolved
    assert (16, "filling", "MO", "completed") in left
    assert (46, "missing", "", "existing") in left            # extracted tooth becomes missing
    assert not any(t == 46 and c == "periapical" for t, c, *_ in left)
    # completing twice, or completing a problem, is refused
    assert save(client, pid, complete=[filling]).status_code == 422
    caries_b = next(f["id"] for f in active(chart, 16) if f["code"] == "caries")
    assert save(client, pid, complete=[caries_b]).status_code == 422
    # an implant replaces the missing mark
    chart = save(client, pid, add=[{"tooth": 46, "code": "implant", "status": "completed"}]).json()
    assert {f["code"] for f in active(chart, 46)} == {"implant"}


def test_removal_needs_a_reason_and_keeps_history(client):
    client.login_as("owner")
    pid = new_patient(client)
    chart = save(client, pid, add=[{"tooth": 21, "code": "crown", "status": "planned", "note": "زركون"}]).json()
    fid = chart["findings"][0]["id"]
    assert save(client, pid, remove=[{"id": fid, "reason": ""}]).status_code == 422
    chart = save(client, pid, remove=[{"id": fid, "reason": "سُجّل على السن الخطأ"}]).json()
    f = chart["findings"][0]
    assert f["removed_at"] and f["removed_reason"] == "سُجّل على السن الخطأ" and f["note"] == "زركون"
    # a removed finding cannot be changed again (someone else may have removed it meanwhile)
    r = save(client, pid, remove=[{"id": fid, "reason": "مرة ثانية"}])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "finding_changed"
    log = client.get("/api/audit").json()
    rows = log if isinstance(log, list) else log.get("entries", log.get("rows", []))
    assert any(e["action"] == "chart.save" for e in rows)


def test_chart_as_of_a_date_for_before_after(client):
    client.login_as("owner")
    pid = new_patient(client)
    chart = save(client, pid, add=[{"tooth": 11, "code": "crown", "status": "planned"}]).json()
    before = datetime.now(timezone.utc).isoformat()
    time.sleep(0.05)
    save(client, pid, complete=[chart["findings"][0]["id"]],
         add=[{"tooth": 12, "code": "watch", "status": "diagnosed"}])
    then = client.get(f"/api/patients/{pid}/chart", params={"at": before}).json()
    assert [(f["tooth"], f["status"]) for f in then["findings"]] == [(11, "planned")]
    now = client.get(f"/api/patients/{pid}/chart").json()
    assert {(f["tooth"], f["status"]) for f in now["findings"]} == {(11, "completed"), (12, "diagnosed")}


def test_images_linked_to_teeth(client):
    client.login_as("owner")
    pid = new_patient(client)
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 64
    r = client.post(f"/api/patients/{pid}/attachments", files={"file": ("x.png", png, "image/png")},
                    data={"category": "xray", "teeth": "21, 11,11"})
    assert r.status_code == 201 and r.json()["teeth"] == [11, 21]
    aid = r.json()["id"]
    assert client.post(f"/api/patients/{pid}/attachments/{aid}/teeth", json={"teeth": "99"}).status_code == 422
    assert client.post(f"/api/patients/{pid}/attachments/{aid}/teeth", json={"teeth": "36"}).json()["teeth"] == [36]
    assert client.get(f"/api/patients/{pid}/chart").json()["images"][0]["teeth"] == [36]


def test_permissions_and_clinic_isolation(client):
    client.login_as("reception")
    pid = new_patient(client)
    assert client.get(f"/api/patients/{pid}/chart").status_code == 200        # reception may view (medical)
    assert save(client, pid, add=[{"tooth": 11, "code": "crown", "status": "planned"}]).status_code == 403
    client.login_as("doctor")
    me = client.get("/api/me").json()
    assert "clinical.edit" in me["permissions"]
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/patients/{pid}/chart").status_code == 404
    assert save(client, pid, add=[{"tooth": 11, "code": "crown", "status": "planned"}]).status_code == 404

"""Perio chart (validation, figures, draft → final → locked, void) and endo records (tests, diagnosis, canals,
one open per tooth, close needs a diagnosis, doctor-only steps, isolation)."""
from tests.conftest import DOCTOR_1, ROOM_1


def setup(client):
    client.login_as("owner")
    pid = client.post("/api/patients", json={"name": "مريض اللثة", "confirm_not_duplicate": True}).json()["id"]
    client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                           "start": "2027-01-01T09:00", "allow_overlap": True})
    return pid


def site(pd, gm=0, bop=False, plq=False):
    return {"pd": pd, "gm": gm, "bop": bop, "plq": plq}


def test_perio_exam_cycle(client):
    pid = setup(client)
    client.login_as("doctor")
    e = client.post(f"/api/patients/{pid}/perio", json={"client_key": "k1"}).json()
    assert client.post(f"/api/patients/{pid}/perio", json={"client_key": "k1"}).json()["id"] == e["id"]  # resend
    data = {"teeth": {
        "16": {"mobility": 1, "furcation": {"b": 2}, "sites": {"mb": site(5, 2, True), "b": site(3), "db": site(6, 1, True, True),
                                                             "ml": site(3), "l": site(2), "dl": site(4)}},
        "11": {"sites": {"b": site(2), "l": site(3, 0, False, True)}, "furcation": {"b": 1}},  # no furcation on incisors
        "18": {"missing": True}}}
    saved = client.post(f"/api/perio/{e['id']}", json={"data": data, "notes": "نزف عام"}).json()
    s = saved["summary"]
    assert s["sites"] == 8 and s["sites_4"] == 3 and s["sites_6"] == 1 and s["bop_pct"] == 25 and s["max_cal"] == 7
    assert s["mobile_teeth"] == 1 and s["furcation_teeth"] == 1 and saved["data"]["teeth"]["11"]["furcation"] == {}
    bad = {"teeth": {"16": {"sites": {"b": site(22)}}}}
    assert client.post(f"/api/perio/{e['id']}", json={"data": bad}).status_code == 422
    assert client.post(f"/api/perio/{e['id']}", json={"data": {"teeth": {"99": {}}}}).status_code == 422
    client.login_as("reception")                                   # reception: view only, cannot finalize
    assert client.get(f"/api/patients/{pid}/perio").status_code == 200
    assert client.post(f"/api/perio/{e['id']}/finalize").status_code == 403
    client.login_as("doctor")
    fin = client.post(f"/api/perio/{e['id']}/finalize").json()
    assert fin["status"] == "final" and fin["finalized_by_name"]
    assert client.post(f"/api/perio/{e['id']}", json={"data": data}).status_code == 409   # locked
    # a new exam copies missing teeth only
    e2 = client.post(f"/api/patients/{pid}/perio", json={"copy_from": e["id"]}).json()
    assert e2["data"]["teeth"] == {"18": {"missing": True, "implant": False, "mobility": None, "sites": {}, "furcation": {}}}
    assert client.post(f"/api/perio/{e['id']}/void", json={"reason": ""}).status_code == 422
    v = client.post(f"/api/perio/{e['id']}/void", json={"reason": "سُجل لمريض آخر"}).json()
    assert v["status"] == "voided" and v["void_reason"]
    client.login_as("doctor-b")
    assert client.get(f"/api/patients/{pid}/perio").status_code == 404
    client.login_as("owner", clinic=2)
    assert client.post(f"/api/perio/{e2['id']}", json={"data": data}).status_code == 404


def test_endo_record_cycle(client):
    pid = setup(client)
    client.login_as("doctor")
    r = client.post(f"/api/patients/{pid}/endo", json={"tooth": 36}).json()
    assert client.post(f"/api/patients/{pid}/endo", json={"tooth": 36}).status_code == 409    # one open per tooth
    data = {"complaint": "ألم ليلي", "tests": {"cold": "lingering", "percussion": "tender", "ept": 40, "probing": 3},
            "pulpal": "symptomatic_irreversible", "periapical": "symptomatic_ap",
            "canals": [{"name": "MB", "wl": 20.5, "ref": "MB cusp", "maf": "25", "taper": ".06"},
                       {"name": "ML", "wl": 20}, {"name": "D", "wl": 21.5, "status": "obturated"}, {"name": ""}],
            "sessions": [{"date": "2026-12-12", "work": "فتح وتنظيف", "irrigation": "NaOCl 3%", "medicament": "CaOH"}]}
    saved = client.post(f"/api/endo/{r['id']}", json={"data": data}).json()["data"]
    assert [c["name"] for c in saved["canals"]] == ["MB", "ML", "D"] and saved["canals"][0]["wl"] == 20.5
    assert saved["tests"]["cold"] == "lingering" and saved["sessions"][0]["medicament"] == "CaOH"
    assert client.post(f"/api/endo/{r['id']}", json={"data": {**data, "pulpal": "made_up"}}).status_code == 422
    assert client.post(f"/api/endo/{r['id']}", json={"data": {**data, "canals": [{"name": "MB", "wl": 90}]}}).status_code == 422
    client.login_as("reception")
    assert client.post(f"/api/endo/{r['id']}/close").status_code == 403
    client.login_as("doctor")
    empty = client.post(f"/api/patients/{pid}/endo", json={"tooth": 11}).json()
    assert client.post(f"/api/endo/{empty['id']}/close").status_code == 422        # diagnosis needed
    closed = client.post(f"/api/endo/{r['id']}/close").json()
    assert closed["status"] == "closed" and client.post(f"/api/endo/{r['id']}", json={"data": data}).status_code == 409
    assert client.post(f"/api/patients/{pid}/endo", json={"tooth": 36}).status_code == 201   # retreatment later: new record
    client.login_as("owner")
    actions = [a["action"] for a in client.get("/api/audit").json()]
    assert "endo.save" in actions and "endo.close" in actions
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/patients/{pid}/endo").status_code == 404

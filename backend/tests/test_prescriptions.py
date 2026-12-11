"""Prescriptions: doctor-only writing, allergy warning (direct + library allergen words), void with reason, print log."""
from tests.conftest import DOCTOR_1, ROOM_1


def setup(client):
    client.login_as("owner")
    client.post("/api/library/starter")
    pid = client.post("/api/patients", json={"name": "مريض الوصفة", "confirm_not_duplicate": True}).json()["id"]
    client.post(f"/api/patients/{pid}/allergies", json={"allergen": "البنسلين", "severity": "severe"})
    client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                           "start": "2027-01-01T09:00", "allow_overlap": True})
    return pid


def test_doctor_writes_with_allergy_warning_void_and_print(client):
    pid = setup(client)
    rx = {"items": [{"drug": "باراسيتامول 500", "dose": "قرص كل ٨ ساعات لمدة ٣ أيام"}], "notes": "بعد الأكل"}
    assert client.post(f"/api/patients/{pid}/prescriptions", json=rx).status_code == 403      # owner is not the doctor
    client.login_as("doctor")
    r = client.post(f"/api/patients/{pid}/prescriptions", json=rx)
    assert r.status_code == 201, r.text
    first = r.json()
    assert first["items"][0]["dose"].startswith("قرص") and first["doctor_name"] is not None
    # amoxicillin written by name: the library lists penicillin among its allergen words → warning
    lib = {i["name"]: i for i in client.get("/api/library", params={"kind": "medication"}).json()}
    amox = next(n for n in lib if "أموكسيسيلين" in n)
    risky = {"items": [{"drug": amox, "dose": "كبسولة ٣ مرات يومياً"}]}
    w = client.post(f"/api/patients/{pid}/prescriptions", json=risky)
    assert w.status_code == 409 and w.json()["detail"]["code"] == "allergy_warning"
    assert w.json()["detail"]["matches"][0]["allergen"] == "البنسلين"
    # direct name match without the library
    w3 = client.post(f"/api/patients/{pid}/prescriptions", json={"items": [{"drug": "أموكسيسيلين ٥٠٠ ملغ", "dose": ""}]})
    assert w3.status_code == 409                                                 # typed freely, generic word matches
    w2 = client.post(f"/api/patients/{pid}/prescriptions", json={"items": [{"drug": "بنسلين حقن", "dose": ""}]})
    assert w2.status_code == 409
    ok = client.post(f"/api/patients/{pid}/prescriptions", json={**risky, "confirm_allergy": True})
    assert ok.status_code == 201 and ok.json()["allergy_override"][0]["allergen"] == "البنسلين"
    # void needs a reason; only the writer; never twice
    assert client.post(f"/api/prescriptions/{ok.json()['id']}/void", json={"reason": ""}).status_code == 422
    v = client.post(f"/api/prescriptions/{ok.json()['id']}/void", json={"reason": "خطأ في الدواء"})
    assert v.status_code == 200 and v.json()["voided_at"]
    assert client.post(f"/api/prescriptions/{ok.json()['id']}/void", json={"reason": "مرة أخرى"}).status_code == 409
    assert client.post(f"/api/prescriptions/{first['id']}/printed").status_code == 200
    listed = client.get(f"/api/patients/{pid}/prescriptions").json()
    assert [x["id"] for x in listed] == [ok.json()["id"], first["id"]]
    # reception may view and print, not write or void; other clinic sees nothing
    client.login_as("reception")
    assert client.get(f"/api/patients/{pid}/prescriptions").status_code == 200
    assert client.post(f"/api/patients/{pid}/prescriptions", json=rx).status_code == 403
    assert client.post(f"/api/prescriptions/{first['id']}/void", json={"reason": "لا يجوز"}).status_code == 403
    client.login_as("doctor-b")
    assert client.get(f"/api/patients/{pid}/prescriptions").status_code == 404
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/patients/{pid}/prescriptions").status_code == 404
    assert client.post(f"/api/prescriptions/{first['id']}/printed").status_code == 404
    client.login_as("owner")
    actions = [a["action"] for a in client.get("/api/audit").json()]
    assert {"prescription.write", "prescription.void", "prescription.print"} <= set(actions)

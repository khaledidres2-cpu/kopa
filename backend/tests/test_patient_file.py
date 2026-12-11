"""Full patient file: details, medical history, allergies, attachments, visits — with privacy checks."""
from tests.conftest import DOCTOR_1, ROOM_1

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 200
PDF = b"%PDF-1.4\n" + b"0" * 100


def new_patient(client, name="مريض"):
    return client.post("/api/patients", json={"name": name, "confirm_not_duplicate": True}).json()["id"]


def book(client, pid, start="09:00", end="09:30", doctor=DOCTOR_1):
    return client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": doctor,
                                                  "start": f"2027-03-01T{start}", "end": f"2027-03-01T{end}"})


def upload(client, pid, data=JPEG, name="xray.jpg", category="xray"):
    return client.post(f"/api/patients/{pid}/attachments", files={"file": (name, data, "image/jpeg")},
                       data={"category": category, "note": "بانوراما"})


def test_details_update(client):
    client.login_as("reception")
    pid = new_patient(client)
    r = client.post(f"/api/patients/{pid}", json={"name": "سارة  أحمد", "phone": "+249 91 111 2222", "gender": "female",
                                                  "birth_date": "1990-05-01", "address": "أم درمان",
                                                  "referral_source": "فيسبوك", "notes": "تفضل المواعيد الصباحية"})
    assert r.status_code == 200 and r.json()["name"] == "سارة أحمد" and r.json()["birth_date"] == "1990-05-01"
    assert client.get("/api/patients", params={"q": "سارة احمد"}).json()[0]["id"] == pid      # search keys updated
    assert client.post(f"/api/patients/{pid}", json={"name": "x", "gender": "other"}).status_code == 422
    assert client.post(f"/api/patients/{pid}", json={"name": "x", "birth_date": "2999-01-01"}).status_code == 422
    client.login_as("owner")
    entry = next(a for a in client.get("/api/audit").json() if a["action"] == "patient.update")
    assert "notes" in entry["details"]["fields"] and "تفضل" not in str(entry["details"])        # no private values in log


def test_medical_history_and_allergies(client):
    client.login_as("reception")
    pid = new_patient(client)
    r = client.post(f"/api/patients/{pid}/medical", json={"conditions": ["diabetes", "anticoagulants"],
                                                         "medications": "وارفارين", "notes": ""})
    assert r.status_code == 200 and r.json()["medical"]["conditions"] == ["anticoagulants", "diabetes"]
    assert client.post(f"/api/patients/{pid}/medical", json={"conditions": ["made_up"]}).status_code == 422
    r = client.post(f"/api/patients/{pid}/allergies", json={"allergen": "البنسلين", "reaction": "طفح", "severity": "severe"})
    assert r.status_code == 201 and r.json()["allergies"][0]["allergen"] == "البنسلين"
    assert client.post(f"/api/patients/{pid}/allergies", json={"allergen": "x", "severity": "deadly"}).status_code == 422
    assert pid in client.get("/api/patients/allergy-flags").json()
    aid = r.json()["allergies"][0]["id"]
    assert client.post(f"/api/patients/{pid}/allergies/{aid}/remove").json()["allergies"] == []
    assert pid not in client.get("/api/patients/allergy-flags").json()


def test_accountant_sees_no_medical_data(client):
    client.login_as("reception")
    pid = new_patient(client)
    client.post(f"/api/patients/{pid}/allergies", json={"allergen": "لاتكس", "severity": "mild"})
    upload(client, pid)
    client.login_as("owner")
    client.post("/api/users", json={"full_name": "محاسب", "email": "acc@test.invalid", "role": "accountant", "password": "longpass1"})
    client.post("/api/logout"); client.post("/api/login", json={"email": "acc@test.invalid", "password": "longpass1"})
    file = client.get(f"/api/patients/{pid}").json()
    assert "allergies" not in file and "medical" not in file and file["can_see_medical"] is False
    assert client.get(f"/api/patients/{pid}/attachments").status_code == 403
    assert client.get("/api/patients/allergy-flags").json() == []
    assert client.post(f"/api/patients/{pid}", json={"name": "x"}).status_code == 403


def test_attachments_type_size_privacy(client):
    client.login_as("reception")
    pid = new_patient(client)
    r = upload(client, pid)
    assert r.status_code == 201 and r.json()["content_type"] == "image/jpeg"
    att = r.json()["id"]
    assert upload(client, pid, PDF, "report.pdf", "report").json()["content_type"] == "application/pdf"
    # a script renamed to .jpg is refused; so is a huge file and an unknown category
    assert upload(client, pid, b"<html><script>alert(1)</script>", "evil.jpg").status_code == 422
    assert upload(client, pid, JPEG + b"0" * (8 * 1024 * 1024), "big.jpg").status_code == 413
    assert upload(client, pid, category="secret").status_code == 422
    # odd file names are made safe
    assert upload(client, pid, name="../../etc/passwd.jpg").json()["filename"] == "passwd.jpg"

    got = client.get(f"/api/patients/{pid}/attachments/{att}")
    assert got.status_code == 200 and got.content == JPEG
    assert got.headers["x-content-type-options"] == "nosniff" and "no-store" in got.headers["cache-control"]
    assert len(client.get(f"/api/patients/{pid}/attachments").json()) == 3

    assert client.post(f"/api/patients/{pid}/attachments/{att}/delete").status_code == 403    # owner only
    client.login_as("owner")
    assert client.post(f"/api/patients/{pid}/attachments/{att}/delete").status_code == 200
    assert client.get(f"/api/patients/{pid}/attachments/{att}").status_code == 404
    actions = [a["action"] for a in client.get("/api/audit").json()]
    assert "attachment.view" in actions and "attachment.delete" in actions

    client.post("/api/logout")
    assert client.get(f"/api/patients/{pid}/attachments/{att + 1}").status_code == 401         # no public links
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/patients/{pid}").status_code == 404
    assert client.get(f"/api/patients/{pid}/attachments/{att + 1}").status_code == 404
    assert upload(client, pid).status_code == 404


def test_doctor_only_sees_own_patients_files(client):
    client.login_as("reception")
    mine, other = new_patient(client, "مريضي"), new_patient(client, "مريض غيري")
    book(client, mine)
    upload(client, mine)
    client.login_as("doctor")
    assert client.get(f"/api/patients/{mine}").json()["can_see_medical"] is True
    assert len(client.get(f"/api/patients/{mine}/attachments").json()) == 1
    assert len(client.get(f"/api/patients/{mine}/visits").json()) == 1
    assert client.get(f"/api/patients/{other}").status_code == 404
    assert client.post(f"/api/patients/{other}/medical", json={"conditions": []}).status_code == 404
    client.login_as("doctor-b")
    assert client.get(f"/api/patients/{mine}/attachments").status_code == 404


def test_new_permissions_reach_clinics_that_saved_old_settings(client, app):
    """A clinic that saved permissions before the patient file existed still gives doctors medical access."""
    import json
    from sqlalchemy.orm import Session
    from app.models import Tenant
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        t = db.get(Tenant, 1)
        t.role_permissions = json.dumps({"doctor": ["patients.view", "appointments.view", "audit.view"],
                                         "reception": ["patients.view"], "assistant": [], "accountant": []})
        db.commit()
    client.login_as("doctor")
    perms = client.get("/api/me").json()["permissions"]
    assert "patients.medical" in perms and "audit.view" in perms
    client.login_as("reception")
    assert "patients.create" not in client.get("/api/me").json()["permissions"]   # owner's old choice kept

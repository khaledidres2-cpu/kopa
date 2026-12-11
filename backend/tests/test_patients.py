from tests.conftest import DOCTOR_1, ROOM_1


def test_duplicate_is_a_warning_not_a_block(client):
    client.login_as("reception")
    assert client.post("/api/patients", json={"name": "محمد أحمد", "phone": "+249 91 234 5678"}).status_code == 201
    # same phone written differently (local format, Arabic digits) -> warning
    r = client.post("/api/patients", json={"name": "Someone Else", "phone": "٠٩١٢٣٤٥٦٧٨"})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "possible_duplicate"
    # same name with spelling variants and no phone -> warning
    r = client.post("/api/patients", json={"name": "محمد  احمد", "phone": ""})
    assert r.status_code == 409 and r.json()["detail"]["matches"][0]["name"] == "محمد أحمد"
    # reception confirms it is a different person -> saved
    assert client.post("/api/patients", json={"name": "محمد احمد", "confirm_not_duplicate": True}).status_code == 201
    assert len(client.get("/api/patients").json()) == 2


def test_search_by_name_or_phone(client):
    client.login_as("reception")
    client.post("/api/patients", json={"name": "فاطمة الزهراء", "phone": "0912000111"})
    client.post("/api/patients", json={"name": "عمر حسن", "phone": "0999888777"})
    assert [p["name"] for p in client.get("/api/patients", params={"q": "فاطمه"}).json()] == ["فاطمة الزهراء"]
    assert [p["name"] for p in client.get("/api/patients", params={"q": "888"}).json()] == ["عمر حسن"]
    assert client.get("/api/patients", params={"q": "%"}).json() == []


def test_doctor_sees_only_own_patients(client):
    client.login_as("reception")
    mine = client.post("/api/patients", json={"name": "Mine"}).json()["id"]
    client.post("/api/patients", json={"name": "Not mine"})
    client.post("/api/appointments", json={"patient_id": mine, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                           "start": "2027-01-01T09:00:00", "end": "2027-01-01T09:30:00"})
    client.login_as("doctor")
    assert [p["name"] for p in client.get("/api/patients").json()] == ["Mine"]
    assert client.post("/api/patients", json={"name": "x"}).status_code == 403
    client.login_as("doctor-b")
    assert client.get("/api/patients").json() == []


def test_register_everything_in_one_go(client):
    client.login_as("reception")
    r = client.post("/api/patients", json={
        "name": "منى  الطيب", "phone": "0912333444", "gender": "female", "birth_date": "1988-02-03",
        "address": "بحري", "emergency_name": "زوجها", "emergency_phone": "0912000000", "referral_source": "إنستغرام",
        "medical": {"conditions": ["pregnancy", "asthma"], "medications": "بخاخ", "notes": ""},
        "allergies": [{"allergen": "البنسلين", "reaction": "طفح", "severity": "severe"},
                      {"allergen": "اللاتكس", "severity": "mild"}]})
    assert r.status_code == 201
    pid = r.json()["id"]
    file = client.get(f"/api/patients/{pid}").json()
    assert file["name"] == "منى الطيب" and file["birth_date"] == "1988-02-03" and file["referral_source"] == "إنستغرام"
    assert file["medical"]["conditions"] == ["asthma", "pregnancy"] and file["medical"]["updated_at"]
    assert [a["allergen"] for a in file["allergies"]] == ["البنسلين", "اللاتكس"]
    assert pid in client.get("/api/patients/allergy-flags").json()


def test_register_checks_medical_permission_and_values(client):
    client.login_as("reception")
    assert client.post("/api/patients", json={"name": "x", "gender": "other"}).status_code == 422
    assert client.post("/api/patients", json={"name": "x", "medical": {"conditions": ["made_up"]}}).status_code == 422
    assert client.post("/api/patients", json={"name": "x", "allergies": [{"allergen": "y", "severity": "deadly"}]}).status_code == 422
    client.login_as("owner")
    roles = client.get("/api/permissions").json()["roles"]
    roles["reception"] = [p for p in roles["reception"] if p != "patients.medical.edit"]
    client.post("/api/permissions", json={"roles": roles})
    client.login_as("reception")
    assert client.post("/api/patients", json={"name": "y", "allergies": [{"allergen": "z"}]}).status_code == 403
    assert client.post("/api/patients", json={"name": "y", "medical": {"conditions": []}}).status_code == 201   # empty medical is fine

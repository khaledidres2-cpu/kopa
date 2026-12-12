"""Phase 4: leads board, WhatsApp numbers, recall list, online booking requests, post-visit ratings."""
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.models import Appointment
from app.routers.crm import wa_number
from tests.conftest import DOCTOR_1, ROOM_1


def add_visit(app, patient_id, when, status="completed"):
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        a = Appointment(tenant_id=1, patient_id=patient_id, doctor_id=DOCTOR_1, room_id=ROOM_1, start=when,
                        end=when + timedelta(minutes=30), status=status)
        db.add(a)
        db.commit()
        return a.id


def test_whatsapp_numbers():
    assert wa_number("0912 345 678", "249") == "249912345678"
    assert wa_number("+249 912345678", "249") == "249912345678"
    assert wa_number("00971501234567", "249") == "971501234567"
    assert wa_number("٠٩١٢٣٤٥٦٧٨", "249") == "249912345678"


def test_leads_board(client):
    client.login_as("reception")
    lead = client.post("/api/leads", json={"name": "سلمى أحمد", "phone": "0911111111", "source": "facebook", "interest": "تقويم",
                                           "follow_up_on": "2030-01-05", "note": "سألت عن السعر"}).json()
    assert lead["stage"] == "new" and lead["owner_id"] == 112
    assert client.post("/api/leads", json={"name": "x y", "source": "pigeon"}).status_code == 422
    assert client.post(f"/api/leads/{lead['id']}/note", json={"kind": "whatsapp"}).json()["stage"] == "contacted"
    assert client.post(f"/api/leads/{lead['id']}/stage", json={"stage": "lost"}).json()["detail"]["code"] == "reason_needed"
    assert client.post(f"/api/leads/{lead['id']}/stage", json={"stage": "won"}).json()["detail"]["code"] == "link_patient_first"
    pid = client.post("/api/patients", json={"name": "سلمى أحمد", "phone": "0911111111"}).json()["id"]
    won = client.post(f"/api/leads/{lead['id']}/link", json={"patient_id": pid}).json()
    assert won["stage"] == "won" and won["patient_id"] == pid
    detail = client.get(f"/api/leads/{lead['id']}").json()
    assert [a["kind"] for a in detail["activities"]] == ["stage", "whatsapp", "created"]
    client.login_as("doctor")
    assert client.get("/api/leads").status_code == 403
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/leads/{lead['id']}").status_code == 404
    assert client.get("/api/leads").json() == []


def test_recall_list_and_contact_log(client, app):
    client.login_as("reception")
    old = client.post("/api/patients", json={"name": "مريض قديم", "phone": "0912222222"}).json()["id"]
    recent = client.post("/api/patients", json={"name": "مريض حديث", "phone": "0913333333", "confirm_not_duplicate": True}).json()["id"]
    booked = client.post("/api/patients", json={"name": "مريض محجوز", "phone": "0914444444", "confirm_not_duplicate": True}).json()["id"]
    now = datetime.now(timezone.utc)
    add_visit(app, old, now - timedelta(days=250))
    add_visit(app, recent, now - timedelta(days=30))
    add_visit(app, booked, now - timedelta(days=300))
    add_visit(app, booked, now + timedelta(days=3), status="booked")
    r = client.get("/api/crm/recall").json()
    assert r["months"] == 6 and [p["patient_id"] for p in r["patients"]] == [old]
    client.post("/api/contacts", json={"patient_id": old, "purpose": "recall"})
    assert client.get("/api/crm/recall").json()["patients"][0]["last_contact"] is not None
    assert [p["patient_id"] for p in client.get("/api/crm/recall", params={"months": 1}).json()["patients"]] == [old, recent]


def test_online_booking_and_rating(client, app):
    client.login_as("owner")
    assert client.post("/api/crm/booking-link").status_code == 200
    token = client.post("/api/crm/booking-link").json()["token"]          # a new link replaces the old one
    client.post("/api/logout")
    page = client.get(f"/api/public/booking/{token}").json()
    assert page["clinic"] == "Clinic 1" and {d["id"] for d in page["doctors"]} == {DOCTOR_1, 113}
    day = page["slots"][1]
    when = {"name": "عمر خالد", "phone": "0915555555", "doctor_id": DOCTOR_1, "date": day["date"], "time": day["times"][0]}
    assert client.post(f"/api/public/booking/{token}", json={**when, "website": "spam"}).status_code == 422
    assert client.post(f"/api/public/booking/{token}", json=when).status_code == 201
    taken = client.post(f"/api/public/booking/{token}", json={**when, "phone": "0916666666"})
    assert taken.status_code == 409                                         # the same slot is now held
    client.login_as("reception")
    reqs = client.get("/api/booking-requests").json()
    assert len(reqs) == 1 and reqs[0]["phone"] == "0915555555"
    done = client.post(f"/api/booking-requests/{reqs[0]['id']}/confirm", json={"doctor_id": DOCTOR_1, "room_id": ROOM_1}).json()
    assert done["status"] == "confirmed" and done["appointment"]["patient_id"] == done["patient_id"]
    # a second request from the same person → duplicate warning, then confirmed for the existing patient
    client.post("/api/logout")
    client.post(f"/api/public/booking/{token}", json={**when, "time": day["times"][1]})
    client.login_as("reception")
    req2 = client.get("/api/booking-requests").json()[0]
    dup = client.post(f"/api/booking-requests/{req2['id']}/confirm", json={"doctor_id": DOCTOR_1, "room_id": ROOM_1})
    assert dup.status_code == 409 and dup.json()["detail"]["code"] == "possible_duplicate"
    ok = client.post(f"/api/booking-requests/{req2['id']}/confirm", json={"doctor_id": DOCTOR_1, "room_id": ROOM_1, "patient_id": done["patient_id"]}).json()
    assert ok["status"] == "confirmed"
    client.login_as("owner")
    client.post("/api/crm/booking-off")
    client.post("/api/logout")
    assert client.get(f"/api/public/booking/{token}").status_code == 404
    # rating after the visit
    client.login_as("reception")
    visit = add_visit(app, done["patient_id"], datetime.now(timezone.utc) - timedelta(hours=1))
    assert client.post(f"/api/appointments/{ok['appointment_id']}/rating-link").status_code == 409   # not done yet
    rt = client.post(f"/api/appointments/{visit}/rating-link").json()["token"]
    client.post("/api/logout")
    assert client.get(f"/api/public/rate/{rt}").json()["done"] is False
    assert client.post(f"/api/public/rate/{rt}", json={"stars": 6}).status_code == 422
    assert client.post(f"/api/public/rate/{rt}", json={"stars": 4, "comment": "ممتاز"}).status_code == 200
    assert client.post(f"/api/public/rate/{rt}", json={"stars": 1}).status_code == 409
    client.login_as("owner")
    rep = client.get("/api/crm/ratings").json()
    assert rep["average"] == 4 and rep["recent"][0]["comment"] == "ممتاز" and rep["doctors"][0]["doctor_id"] == DOCTOR_1

"""Platform admin panel: clinics + subscriptions, kept apart from clinic accounts and patient data."""
from datetime import date, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.bootstrap_admin import bootstrap_admin
from app.models import PlatformAdmin, Tenant
from app.routers.auth import password_hasher
from tests.conftest import PASSWORD

ADMIN_PW = "admin-pass-long-1"


@pytest.fixture
def admin(app, client):
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        db.add(PlatformAdmin(email="root@kopa.invalid", password_hash=password_hasher.hash(ADMIN_PW)))
        db.commit()

    def login():
        r = client.post("/api/admin/login", json={"email": "root@kopa.invalid", "password": ADMIN_PW})
        assert r.status_code == 200, r.text
    client.admin_login = login
    return client


def test_admin_and_clinic_accounts_are_separate(admin):
    assert admin.post("/api/admin/login", json={"email": "root@kopa.invalid", "password": "wrong"}).status_code == 401
    admin.login_as("owner")                                   # a clinic owner is not a platform admin
    assert admin.get("/api/admin/clinics").status_code == 401
    admin.post("/api/logout")
    admin.admin_login()
    assert admin.get("/api/admin/clinics").status_code == 200
    assert admin.get("/api/me").status_code == 401            # the admin cookie opens no clinic screens
    # a clinic owner's email/password cannot sign in to the admin panel
    assert admin.post("/api/admin/login", json={"email": "owner1@test.invalid", "password": PASSWORD}).status_code == 401


def test_admin_sees_counts_but_never_patient_data(admin):
    admin.login_as("reception")
    assert admin.post("/api/patients", json={"name": "اسم سري جدا", "phone": "0911000000"}).status_code == 201
    admin.post("/api/logout")
    admin.admin_login()
    clinics = admin.get("/api/admin/clinics").json()
    assert [c["patients"] for c in clinics] == [1, 0] and clinics[0]["staff"] == 4
    detail = admin.get("/api/admin/clinics/1")
    for text in (admin.get("/api/admin/clinics").text, detail.text):
        assert "اسم سري" not in text and "0911000000" not in text


def test_create_clinic_gives_owner_a_one_time_password(admin):
    admin.admin_login()
    r = admin.post("/api/admin/clinics", json={"name": "عيادة النيل", "owner_name": "د. أحمد", "owner_email": "Nile@Clinic.invalid",
                                                "trial_days": 30, "monthly_price": "50", "price_currency": "USD"})
    assert r.status_code == 201, r.text
    new = r.json()
    assert new["owner_email"] == "nile@clinic.invalid" and len(new["temporary_password"]) >= 12
    detail = admin.get(f"/api/admin/clinics/{new['id']}").json()
    assert detail["subscription"]["status"] == "trial" and detail["subscription"]["days_left"] == 30
    assert admin.post("/api/admin/clinics", json={"name": "x2", "owner_name": "ab", "owner_email": "nile@clinic.invalid"}).status_code == 409
    assert admin.post("/api/admin/clinics", json={"name": "x3", "owner_name": "ab", "owner_email": "owner1@test.invalid"}).status_code == 409
    # the new owner signs in, lands in the setup wizard, and sees only an empty clinic
    admin.post("/api/admin/logout")
    assert admin.post("/api/login", json={"email": "nile@clinic.invalid", "password": new["temporary_password"]}).status_code == 200
    me = admin.get("/api/me").json()
    assert me["clinic"] == "عيادة النيل" and me["setup_completed"] is False and me["subscription"]["status"] == "trial"
    assert admin.get("/api/patients").json() == []
    assert {m["name"] for m in admin.get("/api/payment-methods").json()} >= {"نقداً", "بنكك"}


def test_suspend_signs_everyone_out_and_activate_restores(admin):
    admin.login_as("reception")
    assert admin.get("/api/me").status_code == 200
    staff_cookie = admin.cookies.get("kopa_session")
    admin.admin_login()
    assert admin.post("/api/admin/clinics/1/suspend", json={"reason": "لم يدفع"}).json()["subscription"]["status"] == "suspended"
    admin.cookies.set("kopa_session", staff_cookie)
    assert admin.get("/api/me").status_code == 401             # session removed at once
    r = admin.post("/api/login", json={"email": "owner1@test.invalid", "password": PASSWORD})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "clinic_suspended"
    # a wrong password learns nothing about the clinic's state
    assert admin.post("/api/login", json={"email": "owner1@test.invalid", "password": "nope"}).status_code == 401
    admin.login_as("owner", clinic=2)                          # other clinics unaffected
    admin.admin_login()
    admin.post("/api/admin/clinics/1/activate")
    admin.login_as("owner")


def test_payments_extend_and_never_shorten(admin):
    admin.admin_login()
    today = date.today()
    pay = lambda until, **kw: admin.post("/api/admin/clinics/1/payments", json={
        "amount": "50", "currency": "USD", "paid_on": today.isoformat(), "covers_until": until.isoformat(), **kw})
    assert pay(today + timedelta(days=30), method="بنكك", reference="TX1").status_code == 201
    detail = pay(today + timedelta(days=10)).json()
    assert detail["paid_until"] == (today + timedelta(days=30)).isoformat()
    assert detail["subscription"]["status"] == "active" and len(detail["payments"]) == 2
    assert pay(today - timedelta(days=1)).status_code == 422
    assert admin.post("/api/admin/clinics/1/payments", json={"amount": "0", "currency": "USD", "paid_on": today.isoformat(),
                                                             "covers_until": today.isoformat()}).status_code == 422


def test_owner_sees_reminder_staff_do_not(admin, app):
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        db.get(Tenant, 1).trial_ends_on = date.today() + timedelta(days=3)
        db.commit()
    admin.login_as("owner")
    sub = admin.get("/api/me").json()["subscription"]
    assert sub["warn"] is True and sub["status"] == "trial"
    admin.login_as("reception")
    assert admin.get("/api/me").json()["subscription"] is None
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        db.get(Tenant, 1).trial_ends_on = date.today() - timedelta(days=2)
        db.commit()
    admin.login_as("owner")                                   # expired still works: only an admin suspends
    assert admin.get("/api/me").json()["subscription"]["status"] == "expired"


def test_owner_password_reset(admin):
    admin.admin_login()
    owners = admin.get("/api/admin/clinics/1").json()["owners"]
    assert admin.post("/api/admin/clinics/1/owner-password", json={"user_id": 112}).status_code == 404  # not an owner
    assert admin.post("/api/admin/clinics/2/owner-password", json={"user_id": owners[0]["id"]}).status_code == 404  # other clinic
    temp = admin.post("/api/admin/clinics/1/owner-password", json={"user_id": owners[0]["id"]}).json()["temporary_password"]
    assert admin.post("/api/login", json={"email": "owner1@test.invalid", "password": PASSWORD}).status_code == 401
    assert admin.post("/api/login", json={"email": "owner1@test.invalid", "password": temp}).status_code == 200


def test_admin_actions_are_audited_and_password_change(admin):
    admin.admin_login()
    admin.post("/api/admin/clinics/2/suspend", json={"reason": "اختبار"})
    admin.post("/api/admin/clinics/2", json={"name": "Clinic 2", "plan_name": "أساسي", "admin_notes": "ملاحظة"})
    actions = [a["action"] for a in admin.get("/api/admin/audit").json()]
    assert {"admin.login", "clinic.suspend", "clinic.update"} <= set(actions)
    assert admin.post("/api/admin/password", json={"current_password": "bad", "new_password": "x" * 12}).status_code == 400
    assert admin.post("/api/admin/password", json={"current_password": ADMIN_PW, "new_password": "short"}).status_code == 422
    assert admin.post("/api/admin/password", json={"current_password": ADMIN_PW, "new_password": "new-admin-pass-2"}).status_code == 200
    admin.post("/api/admin/logout")
    assert admin.post("/api/admin/login", json={"email": "root@kopa.invalid", "password": "new-admin-pass-2"}).status_code == 200


def test_bootstrap_admin_from_environment(app, monkeypatch):
    monkeypatch.setenv("KOPA_ADMIN_EMAIL", "Boss@Kopa.invalid")
    monkeypatch.setenv("KOPA_ADMIN_PASSWORD", "short")
    assert "skipped" in bootstrap_admin(app.state.engine)
    monkeypatch.setenv("KOPA_ADMIN_PASSWORD", "long-enough-pass")
    assert bootstrap_admin(app.state.engine) == "admin created"
    monkeypatch.setenv("KOPA_ADMIN_PASSWORD", "another-long-pass")
    assert bootstrap_admin(app.state.engine) == "admin already exists"   # never overwrites
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        admin = db.scalar(select(PlatformAdmin).where(PlatformAdmin.email == "boss@kopa.invalid"))
        assert password_hasher.verify(admin.password_hash, "long-enough-pass")

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.models import Tenant


def test_requires_login(client):
    assert client.get("/api/rooms").status_code == 401
    assert client.get("/api/me").status_code == 401


def test_login_logout(client):
    assert client.post("/api/login", json={"email": "owner1@test.invalid", "password": "wrong"}).status_code == 401
    client.login_as("owner")
    me = client.get("/api/me").json()
    assert me["clinic"] == "Clinic 1" and me["timezone"] == "Africa/Khartoum" and me["full_name"] == "owner 1"
    client.post("/api/logout")
    assert client.get("/api/me").status_code == 401


def test_email_is_case_insensitive(client):
    assert client.post("/api/login", json={"email": " OWNER1@Test.invalid ", "password": "test-pass"}).status_code == 200


def test_password_guessing_is_blocked(client):
    for _ in range(5):
        assert client.post("/api/login", json={"email": "owner1@test.invalid", "password": "x"}).status_code == 401
    # even the correct password is refused while blocked
    assert client.post("/api/login", json={"email": "owner1@test.invalid", "password": "test-pass"}).status_code == 429
    # other accounts are unaffected
    client.login_as("reception")


def test_cross_site_write_rejected(client):
    client.login_as("owner")
    r = client.post("/api/rooms", headers={"origin": "https://evil.invalid"}, json={"name": "Bad"})
    assert r.status_code == 403


def test_suspended_clinic_cannot_sign_in(client, app):
    client.login_as("owner")
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        db.execute(update(Tenant).where(Tenant.id == 1).values(active=False))
        db.commit()
    assert client.get("/api/me").status_code == 403  # existing session stops working
    r = client.post("/api/login", json={"email": "owner1@test.invalid", "password": "test-pass"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "clinic_suspended"

"""Staff management by the clinic owner."""
from tests.conftest import DOCTOR_1, PASSWORD, ROOM_1


def add_user(client, role, email, **extra):
    return client.post("/api/users", json={"full_name": f"Test {role}", "email": email, "role": role,
                                           "password": "longpass1", **extra})


def sign_in(client, email, password="longpass1"):
    client.post("/api/logout")
    return client.post("/api/login", json={"email": email, "password": password})


def test_owner_adds_staff_who_can_sign_in(client):
    client.login_as("owner")
    r = add_user(client, "assistant", "New.Assistant@test.invalid")
    assert r.status_code == 201 and r.json()["email"] == "new.assistant@test.invalid"
    assert add_user(client, "assistant", "new.assistant@test.invalid").status_code == 409   # email taken
    assert add_user(client, "owner", "x@test.invalid").status_code == 422                   # no second owner here
    assert client.post("/api/users", json={"full_name": "Short", "email": "s@test.invalid", "role": "doctor",
                                           "password": "short"}).status_code == 422          # weak password
    assert sign_in(client, "new.assistant@test.invalid").status_code == 200
    assert client.get("/api/me").json()["role"] == "assistant"


def test_only_owner_manages_users(client):
    for role in ("reception", "doctor"):
        client.login_as(role)
        assert client.get("/api/users").status_code == 403
        assert add_user(client, "doctor", "y@test.invalid").status_code == 403
        assert client.get("/api/permissions").status_code == 403


def test_deactivated_user_is_signed_out_immediately(client):
    client.login_as("owner")
    uid = add_user(client, "reception", "temp@test.invalid").json()["id"]
    sign_in(client, "temp@test.invalid")
    assert client.get("/api/me").status_code == 200
    staff_cookie = client.cookies.get("kopa_session")

    client.login_as("owner")
    assert client.post(f"/api/users/{uid}", json={"active": False}).status_code == 200
    client.cookies.set("kopa_session", staff_cookie)
    assert client.get("/api/me").status_code == 401                       # old session gone
    assert sign_in(client, "temp@test.invalid").status_code == 401       # cannot sign in again


def test_owner_cannot_be_disabled_or_demoted(client):
    client.login_as("owner")
    me = next(u for u in client.get("/api/users").json() if u["role"] == "owner")
    assert client.post(f"/api/users/{me['id']}", json={"active": False}).status_code == 422
    assert client.post(f"/api/users/{me['id']}", json={"role": "doctor"}).status_code == 422


def test_password_reset_and_own_change(client):
    client.login_as("owner")
    uid = add_user(client, "doctor", "doc@test.invalid").json()["id"]
    assert client.post(f"/api/users/{uid}/password", json={"password": "brandnew99"}).status_code == 200
    assert sign_in(client, "doc@test.invalid", "longpass1").status_code == 401
    assert sign_in(client, "doc@test.invalid", "brandnew99").status_code == 200
    assert client.post("/api/me/password", json={"current_password": "wrong", "new_password": "another99"}).status_code == 422
    assert client.post("/api/me/password", json={"current_password": "brandnew99", "new_password": "another99"}).status_code == 200
    assert sign_in(client, "doc@test.invalid", "another99").status_code == 200


def test_default_assistant_joins_bookings_and_sees_only_them(client):
    client.login_as("owner")
    aid = add_user(client, "assistant", "asst@test.invalid").json()["id"]
    assert client.post(f"/api/users/{DOCTOR_1}", json={"default_assistant_id": aid}).status_code == 200
    assert client.post(f"/api/users/{DOCTOR_1}", json={"default_assistant_id": DOCTOR_1}).status_code == 422  # not an assistant

    client.login_as("reception")
    p1 = client.post("/api/patients", json={"name": "With assistant"}).json()["id"]
    p2 = client.post("/api/patients", json={"name": "Without assistant"}).json()["id"]
    base = {"room_id": ROOM_1, "doctor_id": DOCTOR_1}
    a1 = client.post("/api/appointments", json={**base, "patient_id": p1, "start": "2027-01-01T09:00", "end": "2027-01-01T09:30"})
    a2 = client.post("/api/appointments", json={**base, "patient_id": p2, "assistant_id": 0,
                                                "start": "2027-01-01T10:00", "end": "2027-01-01T10:30"})
    assert a1.json()["assistant_id"] == aid and a2.json()["assistant_id"] is None

    sign_in(client, "asst@test.invalid")
    assert [a["id"] for a in client.get("/api/appointments").json()] == [a1.json()["id"]]
    assert [p["name"] for p in client.get("/api/patients").json()] == ["With assistant"]
    assert client.post(f"/api/appointments/{a1.json()['id']}/status", json={"status": "waiting"}).status_code == 403


def test_users_of_other_clinic_are_untouchable(client):
    client.login_as("owner", clinic=2)
    assert client.post(f"/api/users/{DOCTOR_1}", json={"full_name": "Hacked"}).status_code == 404
    assert client.post(f"/api/users/{DOCTOR_1}/password", json={"password": "hijack123"}).status_code == 404
    assert all(u["id"] != DOCTOR_1 for u in client.get("/api/users").json())

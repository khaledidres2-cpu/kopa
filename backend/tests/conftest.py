"""Every test runs against SQLite, and also against PostgreSQL when KOPA_TEST_PG_URL is set."""
import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.main import create_app
from app.models import DOCTOR, OWNER, RECEPTION, Base, Room, Tenant, User
from app.routers.auth import password_hasher

PASSWORD = "test-pass"
_HASH = password_hasher.hash(PASSWORD)
PG_URL = os.environ.get("KOPA_TEST_PG_URL")
BACKENDS = ["sqlite"] + (["postgres"] if PG_URL else [])


@pytest.fixture(params=BACKENDS)
def app(request, tmp_path):
    url = f"sqlite:///{tmp_path}/test.db" if request.param == "sqlite" else PG_URL
    application = create_app(url, secure_cookies=False, app_origin="http://localhost:5173")
    Base.metadata.drop_all(application.state.engine)
    Base.metadata.create_all(application.state.engine)
    # Two fake clinics, each with owner, reception, two doctors and one room.
    with Session(application.state.engine) as db:
        for n in (1, 2):
            db.add(Tenant(id=n, name=f"Clinic {n}"))
            db.flush()
            db.add(Room(id=n, tenant_id=n, name="Room"))
            for uid, role, label in ((10, OWNER, "owner"), (11, DOCTOR, "doctor"),
                                     (12, RECEPTION, "reception"), (13, DOCTOR, "doctor-b")):
                db.add(User(id=n * 100 + uid, tenant_id=n, email=f"{label}{n}@test.invalid",
                            full_name=f"{label} {n}", password_hash=_HASH, role=role))
        db.flush()
        if request.param == "postgres":  # move id counters past the fixed ids used above
            for table in ("tenants", "rooms", "users"):
                db.execute(text(f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), (SELECT max(id) FROM {table}))"))
        db.commit()
    yield application
    application.state.engine.dispose()


@pytest.fixture
def client(app):
    with TestClient(app) as c:
        def login_as(label, clinic=1):
            c.post("/api/logout")
            r = c.post("/api/login", json={"email": f"{label}{clinic}@test.invalid", "password": PASSWORD})
            assert r.status_code == 200, r.text
        c.login_as = login_as
        yield c


# Handy ids from the seed above
DOCTOR_1, DOCTOR_B_1, ROOM_1 = 111, 113, 1

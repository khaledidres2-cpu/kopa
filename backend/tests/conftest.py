"""Every test runs against SQLite, and also against PostgreSQL when KOPA_TEST_PG_URL is set."""
import importlib.util
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, make_url, text
from sqlalchemy.orm import Session

from app.main import create_app
from app.models import DOCTOR, OWNER, RECEPTION, Base, Room, Tenant, User
from app.routers.auth import password_hasher

PASSWORD = "test-pass"
_HASH = password_hasher.hash(PASSWORD)
PG_URL = os.environ.get("KOPA_TEST_PG_URL")
BACKENDS = ["sqlite"] + (["postgres"] if PG_URL else [])
APP_ROLE = "kopa_app_test"

def _policy_statements() -> list[str]:
    """Row-level security statements from every migration that defines them (0010 first, then newer tables)."""
    out = []
    for path in sorted((Path(__file__).resolve().parents[1] / "migrations/versions").glob("*.py")):
        spec = importlib.util.spec_from_file_location(path.stem, path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        if hasattr(module, "policy_statements"):
            out += module.policy_statements()
    return out


POLICY_STATEMENTS = _policy_statements()


def fresh_pg_schema() -> str:
    """Empty schema owned by a non-superuser role shaped like a hosted database's owner. Returns its URL."""
    admin = create_engine(PG_URL)
    with admin.begin() as conn:
        if not conn.scalar(text("SELECT 1 FROM pg_roles WHERE rolname = :r"), {"r": APP_ROLE}):
            conn.execute(text(f"CREATE ROLE {APP_ROLE} LOGIN NOSUPERUSER"))
        # Like a hosted database's default owner: may create roles and BYPASSES row-level security.
        # The tests prove the app still enforces isolation through its restricted role.
        conn.execute(text(f"ALTER ROLE {APP_ROLE} CREATEROLE BYPASSRLS"))
        conn.execute(text(f"DROP SCHEMA public CASCADE; CREATE SCHEMA public AUTHORIZATION {APP_ROLE}"))
    admin.dispose()
    return make_url(PG_URL).set(username=APP_ROLE, password=None).render_as_string(hide_password=False)


@pytest.fixture(params=BACKENDS)
def app(request, tmp_path):
    url = f"sqlite:///{tmp_path}/test.db" if request.param == "sqlite" else fresh_pg_schema()
    application = create_app(url, secure_cookies=False, app_origin="http://localhost:5173")
    Base.metadata.create_all(application.state.engine)
    if request.param == "postgres":
        with application.state.engine.begin() as conn:
            for statement in POLICY_STATEMENTS:
                conn.exec_driver_sql(statement)
    # Two fake clinics, each with owner, reception, two doctors and one room.
    with Session(application.state.engine, info={"bypass_tenant": True}) as db:
        for n in (1, 2):
            db.add(Tenant(id=n, name=f"Clinic {n}"))
            db.flush()
            db.add(Room(id=n, tenant_id=n, name="Room"))
            for uid, role, label in ((10, OWNER, "owner"), (11, DOCTOR, "doctor"),
                                     (12, RECEPTION, "reception"), (13, DOCTOR, "doctor-b")):
                db.add(User(id=n * 100 + uid, tenant_id=n, email=f"{label}{n}@test.invalid",
                            full_name=f"{label} {n}", password_hash=_HASH, role=role))
        db.commit()
    if request.param == "postgres":  # move id counters past the fixed ids used above (as the owner)
        with application.state.engine.begin() as conn:
            for table, top in (("tenants", 2), ("rooms", 2), ("users", 213)):
                conn.execute(text(f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), {top})"))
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

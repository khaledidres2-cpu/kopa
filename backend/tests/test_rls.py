"""PostgreSQL itself keeps clinics apart (row-level security), even for a query that forgets its filter."""
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.models import Patient, PlatformAdmin, Tenant, User
from tests.conftest import APP_ROLE, PG_URL, fresh_pg_schema


def only_postgres(app):
    if app.state.engine.dialect.name != "postgresql":
        pytest.skip("row-level security exists only in PostgreSQL")


@pytest.mark.skipif(not PG_URL, reason="needs KOPA_TEST_PG_URL")
def test_every_clinic_table_is_protected_after_migrations():
    url = fresh_pg_schema()
    cfg = Config("alembic.ini")
    cfg.attributes["url"] = url
    command.upgrade(cfg, "head")
    engine = create_engine(url)
    with engine.connect() as conn:
        with_tenant = set(conn.scalars(text("SELECT table_name FROM information_schema.columns "
                                            "WHERE table_schema = 'public' AND column_name = 'tenant_id'")))
        protected = set(conn.scalars(text("SELECT relname FROM pg_class WHERE relrowsecurity AND relforcerowsecurity "
                                          "AND relnamespace = 'public'::regnamespace")))
        # the role the app switches to has no way around the rules
        assert conn.scalar(text("SELECT NOT (rolsuper OR rolbypassrls OR rolcanlogin) FROM pg_roles WHERE rolname = 'kopa_app'"))
        assert conn.scalar(text("SELECT rolbypassrls FROM pg_roles WHERE rolname = :r"), {"r": APP_ROLE})  # like Neon's owner
    engine.dispose()
    assert with_tenant and with_tenant <= protected, f"tables without protection: {with_tenant - protected}"
    assert {"tenants", "attachment_blobs", "platform_admins", "admin_sessions"} <= protected


def test_database_hides_other_clinics_even_without_a_filter(app, client):
    only_postgres(app)
    for clinic in (1, 2):
        client.login_as("reception", clinic)
        assert client.post("/api/patients", json={"name": f"مريض {clinic}"}).status_code == 201
    engine = app.state.engine
    with Session(engine, info={"tenant_id": 1}) as db:          # deliberately no tenant filter in the queries
        assert db.scalar(text("SELECT current_user")) == "kopa_app"
        assert db.scalars(select(Patient.name)).all() == ["مريض 1"]
        assert db.scalars(select(Tenant.id)).all() == [1]
        assert {u.tenant_id for u in db.scalars(select(User))} == {1}
        assert db.scalar(select(func.count()).select_from(PlatformAdmin)) == 0
    with Session(engine) as db:                                  # nothing set: nothing visible
        assert db.scalar(select(func.count()).select_from(Patient)) == 0
        assert db.scalar(select(func.count()).select_from(User)) == 0
    with Session(engine, info={"tenant_id": 1}) as db:          # cannot write into another clinic
        db.add(Patient(tenant_id=2, name="دخيل", name_key="دخيل", phone_digits=""))
        with pytest.raises(DBAPIError, match="row-level security"):
            db.flush()


def test_scope_does_not_leak_between_requests(app, client):
    """Connections are reused; each transaction sets its own clinic, so nothing carries over."""
    only_postgres(app)
    client.login_as("reception", 2)
    client.post("/api/patients", json={"name": "مريض العيادة الثانية"})
    client.login_as("reception", 1)
    for _ in range(5):
        assert [p["name"] for p in client.get("/api/patients").json()] == []
        client.get("/api/patients?q=" + "مريض")
    with Session(app.state.engine) as db:
        assert db.scalar(select(func.count()).select_from(Patient)) == 0

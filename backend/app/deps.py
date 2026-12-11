"""Shared request helpers: database session, current user, role checks, audit, tenant scoping."""
import hashlib
import json
import logging
from contextlib import contextmanager
from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request
from sqlalchemy import event, select, update
from sqlalchemy.orm import Session

from app.models import AuditLog, Tenant, User, LoginSession

SESSION_COOKIE = "kopa_session"


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def as_utc(value: datetime) -> datetime:
    """Always report times in UTC. SQLite returns naive values (stored as UTC);
    PostgreSQL returns them in the server's own zone."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


# ---- Clinic isolation inside PostgreSQL (row-level security, migration 0010) ----
# Every transaction tells PostgreSQL which clinic it works for. Policies then hide every other clinic's
# rows, even if a query in the code forgets its tenant filter. With nothing set, no clinic rows are visible.
# `bypass_tenant` is only for sign-in, the public TV screen lookup, the platform admin, migrations and seeding.

RLS_ROLE = "kopa_app"  # created by migration 0010: a plain role, no BYPASSRLS
log = logging.getLogger("kopa")


def _can_use_rls_role(connection) -> bool:
    """Checked once per server process. Without the role (e.g. before migration 0010) the app still
    works and the policies still apply, unless the login role itself has BYPASSRLS — then we warn."""
    engine = connection.engine
    if not hasattr(engine, "kopa_rls_role"):
        level = "SET" if int(connection.exec_driver_sql("SHOW server_version_num").scalar()) >= 160000 else "MEMBER"
        engine.kopa_rls_role = bool(connection.exec_driver_sql(
            f"SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '{RLS_ROLE}') "
            f"AND pg_has_role(current_user, '{RLS_ROLE}', '{level}')").scalar())
        if not engine.kopa_rls_role:
            log.warning("Row-level security role %s not usable; database-level clinic isolation may be off", RLS_ROLE)
    return engine.kopa_rls_role


def _apply_scope(db: Session, connection) -> None:
    if connection.dialect.name != "postgresql":
        return
    if _can_use_rls_role(connection):
        connection.exec_driver_sql(f"SET LOCAL ROLE {RLS_ROLE}")
    tenant_id = db.info.get("tenant_id")
    connection.exec_driver_sql(
        "SELECT set_config('app.bypass', %s, true), set_config('app.tenant_id', %s, true)",
        ("on" if db.info.get("bypass_tenant") else "off", str(tenant_id) if tenant_id else ""))


@event.listens_for(Session, "after_begin")
def _scope_new_transaction(session, transaction, connection):
    _apply_scope(session, connection)


def scope(db: Session, tenant_id: int | None = None, bypass: bool = False) -> None:
    """Set which clinic this session works for (also inside an already started transaction)."""
    db.info["tenant_id"], db.info["bypass_tenant"] = tenant_id, bypass
    if db.in_transaction():
        _apply_scope(db, db.connection())


@contextmanager
def across_clinics(db: Session):
    """Briefly look across clinics (e.g. an email must be unique in the whole platform)."""
    saved = (db.info.get("tenant_id"), db.info.get("bypass_tenant", False))
    scope(db, saved[0], bypass=True)
    try:
        yield
    finally:
        scope(db, *saved)


def get_db(request: Request):
    with Session(request.app.state.engine) as session:
        yield session


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = request.cookies.get(SESSION_COOKIE)
    with across_clinics(db):  # the session row and user are found before we know the clinic
        record = db.get(LoginSession, token_digest(token)) if token else None
        user = db.get(User, record.user_id) if record else None
        clinic = db.get(Tenant, user.tenant_id) if user else None
    if not record or as_utc(record.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(401, "Authentication required")
    if not user or not user.active or not clinic.active:
        raise HTTPException(403, "Account unavailable")
    scope(db, user.tenant_id)
    return user


def require_role(user: User, *roles: str) -> None:
    """Permissions are enforced here, in the API, not only in the interface."""
    if user.role not in roles:
        raise HTTPException(403, "Permission denied")


def get_in_tenant(db: Session, model, record_id: int, user: User):
    """Fetch a record only if it belongs to the user's clinic; otherwise behave as if it doesn't exist."""
    obj = db.scalar(select(model).where(model.id == record_id, model.tenant_id == user.tenant_id))
    if not obj:
        raise HTTPException(404, "Record not found")
    return obj


def lock_clinic_schedule(db: Session, user: User) -> None:
    """Serialise scheduling writes for one clinic (row lock on the clinic), so two
    receptionists cannot book the same slot at the same instant."""
    db.execute(update(Tenant).where(Tenant.id == user.tenant_id).values(active=Tenant.active))


def audit(db: Session, user: User, action: str, record_id: int | None = None, **details) -> None:
    db.add(AuditLog(tenant_id=user.tenant_id, user_id=user.id, action=action, record_id=record_id,
                    details=json.dumps(details, ensure_ascii=False, default=str) if details else ""))

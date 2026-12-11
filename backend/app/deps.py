"""Shared request helpers: database session, current user, role checks, audit, tenant scoping."""
import hashlib
import json
from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import AuditLog, Tenant, User, LoginSession

SESSION_COOKIE = "kopa_session"


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def as_utc(value: datetime) -> datetime:
    """Always report times in UTC. SQLite returns naive values (stored as UTC);
    PostgreSQL returns them in the server's own zone."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def get_db(request: Request):
    with Session(request.app.state.engine) as session:
        yield session


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = request.cookies.get(SESSION_COOKIE)
    record = db.get(LoginSession, token_digest(token)) if token else None
    if not record or as_utc(record.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(401, "Authentication required")
    user = db.get(User, record.user_id)
    if not user or not user.active or not db.get(Tenant, user.tenant_id).active:
        raise HTTPException(403, "Account unavailable")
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

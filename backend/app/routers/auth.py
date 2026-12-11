"""Sign in / sign out / who am I, with protection against password guessing."""
import secrets
from datetime import datetime, timedelta, timezone

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.deps import SESSION_COOKIE, audit, current_user, get_db, token_digest
from app.models import LoginAttempt, LoginSession, Tenant, User
from app.permissions import user_permissions

router = APIRouter(prefix="/api")
password_hasher = PasswordHasher()
# Verifying against a dummy hash keeps response time the same for unknown emails.
_DUMMY_HASH = password_hasher.hash(secrets.token_hex(32))


class Credentials(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=256)


def client_ip(request: Request) -> str:
    # Hosting platforms put the real client address first in X-Forwarded-For.
    forwarded = request.headers.get("x-forwarded-for", "")
    return (forwarded.split(",")[0].strip() or (request.client.host if request.client else "unknown"))[:64]


def too_many_failures(db: Session, settings, email: str, ip: str) -> bool:
    since = datetime.now(timezone.utc) - timedelta(minutes=settings.login_window_minutes)
    failures = lambda cond: db.scalar(select(func.count()).select_from(LoginAttempt).where(
        cond, LoginAttempt.success.is_(False), LoginAttempt.at >= since))
    return (failures(LoginAttempt.email == email) >= settings.login_max_failures_per_email
            or failures(LoginAttempt.ip == ip) >= settings.login_max_failures_per_ip)


@router.get("/health")
def health():
    return {"status": "ok"}


@router.post("/login")
def login(data: Credentials, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = request.app.state.settings
    email, ip = data.email.strip().lower(), client_ip(request)
    if too_many_failures(db, settings, email, ip):
        raise HTTPException(429, "Too many attempts. Try again later.")

    user = db.scalar(select(User).where(User.email == email))
    try:
        valid = password_hasher.verify(user.password_hash if user else _DUMMY_HASH, data.password)
    except VerificationError:
        valid = False
    allowed = valid and user and user.active and db.get(Tenant, user.tenant_id).active

    db.add(LoginAttempt(email=email, ip=ip, success=bool(allowed)))
    if not allowed:
        db.commit()
        raise HTTPException(401, "Invalid credentials")

    token = secrets.token_urlsafe(32)
    db.add(LoginSession(token_hash=token_digest(token), user_id=user.id,
                        expires_at=datetime.now(timezone.utc) + timedelta(hours=settings.session_hours)))
    audit(db, user, "auth.login", user.id, ip=ip)
    db.commit()
    response.set_cookie(SESSION_COOKIE, token, httponly=True, secure=settings.secure_cookies,
                        samesite="strict", max_age=settings.session_hours * 3600)
    return {"role": user.role}


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(SESSION_COOKIE)
    record = db.get(LoginSession, token_digest(token)) if token else None
    if record:
        db.delete(record)
        db.commit()
    response.delete_cookie(SESSION_COOKIE, secure=request.app.state.settings.secure_cookies,
                           httponly=True, samesite="strict")
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    clinic = db.get(Tenant, user.tenant_id)
    return {"email": user.email, "full_name": user.full_name, "role": user.role, "id": user.id, "room_id": user.room_id,
            "clinic": clinic.name, "timezone": clinic.timezone,
            "permissions": sorted(user_permissions(db, user)), "setup_completed": clinic.setup_completed,
            "has_logo": clinic.logo is not None}

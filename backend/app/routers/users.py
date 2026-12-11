"""Staff accounts and role permissions. Owner only: this cannot be delegated."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.deps import across_clinics, audit, current_user, get_db, get_in_tenant, require_role
from app.models import ALL_ROLES, ASSISTANT, DOCTOR, OWNER, LoginSession, Room, Tenant, User
from app.permissions import CATALOG, CONFIGURABLE_ROLES, clinic_permissions, save_clinic_permissions
from app.routers.auth import password_hasher

router = APIRouter(prefix="/api")
STAFF_ROLES = tuple(r for r in ALL_ROLES if r != OWNER)
MIN_PASSWORD = 8


class NewUser(BaseModel):
    full_name: str = Field(min_length=2, max_length=150)
    email: str = Field(min_length=3, max_length=254)
    role: str
    password: str = Field(min_length=MIN_PASSWORD, max_length=256)
    default_assistant_id: int | None = None
    room_id: int | None = None


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=150)
    role: str | None = None
    active: bool | None = None
    default_assistant_id: int | None = None
    clear_default_assistant: bool = False
    room_id: int | None = None  # doctors: their room
    clear_room: bool = False


class NewPassword(BaseModel):
    password: str = Field(min_length=MIN_PASSWORD, max_length=256)


class OwnPasswordChange(BaseModel):
    current_password: str = Field(max_length=256)
    new_password: str = Field(min_length=MIN_PASSWORD, max_length=256)


class PermissionsInput(BaseModel):
    roles: dict[str, list[str]]


def user_view(u: User) -> dict:
    return {"id": u.id, "email": u.email, "full_name": u.full_name, "role": u.role,
            "active": u.active, "default_assistant_id": u.default_assistant_id, "room_id": u.room_id}


def end_sessions(db: Session, user_id: int, keep_hash: str | None = None) -> None:
    query = delete(LoginSession).where(LoginSession.user_id == user_id)
    if keep_hash:
        query = query.where(LoginSession.token_hash != keep_hash)
    db.execute(query)


def check_assistant(db: Session, owner: User, assistant_id: int) -> None:
    assistant = get_in_tenant(db, User, assistant_id, owner)
    if assistant.role != ASSISTANT:
        raise HTTPException(422, "Default assistant must be an assistant")


@router.get("/users")
def list_users(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    return [user_view(u) for u in db.scalars(select(User).where(User.tenant_id == user.tenant_id).order_by(User.id))]


@router.post("/users", status_code=201)
def add_user(data: NewUser, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    if data.role not in STAFF_ROLES:
        raise HTTPException(422, "Invalid role")
    email = data.email.strip().lower()
    if "@" not in email:
        raise HTTPException(422, "Invalid email")
    with across_clinics(db):  # an email is unique across all clinics
        taken = db.scalar(select(User.id).where(User.email == email))
    if taken:
        raise HTTPException(409, "Email already used")
    if data.default_assistant_id:
        if data.role != DOCTOR:
            raise HTTPException(422, "Only doctors have a default assistant")
        check_assistant(db, user, data.default_assistant_id)
    if data.room_id:
        if data.role != DOCTOR:
            raise HTTPException(422, "Only doctors have a room")
        get_in_tenant(db, Room, data.room_id, user)
    new = User(tenant_id=user.tenant_id, email=email, full_name=" ".join(data.full_name.split()), role=data.role,
               password_hash=password_hasher.hash(data.password), default_assistant_id=data.default_assistant_id or None,
               room_id=data.room_id or None)
    db.add(new)
    db.flush()
    audit(db, user, "user.create", new.id, role=new.role)
    db.commit()
    return user_view(new)


@router.post("/users/{user_id}")
def update_user(user_id: int, data: UserUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    target = get_in_tenant(db, User, user_id, user)
    changes = {}
    if target.role == OWNER and (data.role is not None or data.active is not None):
        raise HTTPException(422, "The owner account cannot be changed here")
    if data.full_name is not None:
        target.full_name = changes["full_name"] = " ".join(data.full_name.split())
    if data.role is not None and data.role != target.role:
        if data.role not in STAFF_ROLES:
            raise HTTPException(422, "Invalid role")
        changes["role"] = {"from": target.role, "to": data.role}
        target.role = data.role
        if target.role != DOCTOR:
            target.default_assistant_id = None
            target.room_id = None
        end_sessions(db, target.id)  # new role applies from the next sign-in
    if data.active is not None and data.active != target.active:
        target.active = changes["active"] = data.active
        if not data.active:
            end_sessions(db, target.id)
    if data.clear_default_assistant:
        target.default_assistant_id = changes["default_assistant_id"] = None
    elif data.default_assistant_id:
        if target.role != DOCTOR:
            raise HTTPException(422, "Only doctors have a default assistant")
        check_assistant(db, user, data.default_assistant_id)
        target.default_assistant_id = changes["default_assistant_id"] = data.default_assistant_id
    if data.clear_room:
        target.room_id = changes["room_id"] = None
    elif data.room_id:
        if target.role != DOCTOR:
            raise HTTPException(422, "Only doctors have a room")
        get_in_tenant(db, Room, data.room_id, user)
        target.room_id = changes["room_id"] = data.room_id
    audit(db, user, "user.update", target.id, **changes)
    db.commit()
    return user_view(target)


@router.post("/users/{user_id}/password")
def reset_password(user_id: int, data: NewPassword, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    target = get_in_tenant(db, User, user_id, user)
    target.password_hash = password_hasher.hash(data.password)
    if target.id != user.id:
        end_sessions(db, target.id)
    audit(db, user, "user.password_reset", target.id)
    db.commit()
    return {"ok": True}


@router.post("/me/password")
def change_own_password(data: OwnPasswordChange, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from argon2.exceptions import VerificationError
    try:
        password_hasher.verify(user.password_hash, data.current_password)
    except VerificationError:
        raise HTTPException(422, "Current password is wrong")
    user.password_hash = password_hasher.hash(data.new_password)
    audit(db, user, "user.password_change", user.id)
    db.commit()
    return {"ok": True}


@router.get("/permissions")
def get_permissions(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    current = clinic_permissions(db.get(Tenant, user.tenant_id))
    return {"catalog": list(CATALOG), "roles": {r: sorted(current[r]) for r in CONFIGURABLE_ROLES}}


@router.post("/permissions")
def set_permissions(data: PermissionsInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    saved = save_clinic_permissions(db.get(Tenant, user.tenant_id), data.roles)
    audit(db, user, "permissions.update", None, roles={r: sorted(p) for r, p in saved.items()})
    db.commit()
    return {"catalog": list(CATALOG), "roles": {r: sorted(p) for r, p in saved.items()}}

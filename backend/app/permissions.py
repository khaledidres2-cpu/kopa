"""Flexible permissions: each clinic owner decides what every role may do.

The owner always has everything. Managing users and permissions is owner-only and cannot be
delegated, so an owner can never lock themselves out. A clinic that never changed anything
gets DEFAULTS.
"""
import json

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import ACCOUNTANT, ASSISTANT, DOCTOR, OWNER, RECEPTION, Tenant, User

# Permission keys, in the order they appear in the settings screen.
CATALOG = (
    "patients.view",       # see the patient list and search
    "patients.create",     # register new patients
    "appointments.view",   # see the schedule
    "appointments.book",   # book appointments
    "appointments.flow",   # check-in, call, cancel, no-show, complete (reception journey)
    "audit.view",          # read the activity log
)
CONFIGURABLE_ROLES = (DOCTOR, RECEPTION, ASSISTANT, ACCOUNTANT)

DEFAULTS: dict[str, set[str]] = {
    DOCTOR: {"patients.view", "appointments.view"},
    RECEPTION: {"patients.view", "patients.create", "appointments.view", "appointments.book", "appointments.flow"},
    ASSISTANT: {"patients.view", "appointments.view"},
    ACCOUNTANT: {"patients.view"},
}

# Doctors and assistants only ever see their own appointments/patients, whatever is granted.
SCOPED_TO_OWN = {DOCTOR, ASSISTANT}


def clinic_permissions(tenant: Tenant) -> dict[str, set[str]]:
    stored = json.loads(tenant.role_permissions) if tenant.role_permissions else {}
    return {role: set(stored.get(role, DEFAULTS[role])) for role in CONFIGURABLE_ROLES}


def user_permissions(db: Session, user: User) -> set[str]:
    if user.role == OWNER:
        return set(CATALOG)
    return clinic_permissions(db.get(Tenant, user.tenant_id)).get(user.role, set())


def require_permission(db: Session, user: User, permission: str) -> None:
    """Enforced in the API for every request, not only hidden in the interface."""
    if permission not in user_permissions(db, user):
        raise HTTPException(403, "Permission denied")


def save_clinic_permissions(tenant: Tenant, roles: dict[str, list[str]]) -> dict[str, set[str]]:
    cleaned = {}
    for role in CONFIGURABLE_ROLES:
        granted = roles.get(role, [])
        unknown = set(granted) - set(CATALOG)
        if unknown:
            raise HTTPException(422, f"Unknown permissions: {sorted(unknown)}")
        cleaned[role] = sorted(set(granted))
    tenant.role_permissions = json.dumps(cleaned)
    return {role: set(perms) for role, perms in cleaned.items()}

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
    "patients.edit",       # edit personal details
    "patients.medical",    # see medical history, allergies and attachments
    "patients.medical.edit",  # edit medical history and allergies
    "attachments.upload",  # upload X-rays, photos and reports
    "clinical.edit",       # record diagnoses and treatments on the dental chart (Phase 2)
    "library.edit",        # manage the central libraries (diagnoses, procedures, medications, ...)
    "lab.view",            # see lab orders (lab center, patient file)
    "lab.manage",          # create lab orders, send/receive them, book try-ins (clinical approvals stay with doctors)
    "lab.costs",           # lab costs, statements and lab performance figures
    "appointments.view",   # see the schedule
    "appointments.book",   # book appointments
    "appointments.flow",   # check-in, call, cancel, no-show, complete (reception journey)
    "reports.view",        # clinical reports and the follow-up worklist (doctors see only their own numbers)
    "finance.view",        # see invoices, payments, quotes and patient balances
    "finance.bill",        # make invoices and quotes, record payments
    "finance.verify",      # confirm/reject transfers against the bank statement, refunds, voiding payments
    "finance.reports",     # daily close, income reports, doctor shares
    "finance.expenses",    # record clinic expenses
    "crm.view",            # leads board, recall list, online booking requests, ratings
    "crm.manage",          # add/move leads, log contacts, confirm online booking requests
    "inventory.view",      # see stock, batches, expiry, alerts
    "inventory.manage",    # receive, use, adjust stock; items and procedure supplies
    "tasks.manage",        # give tasks to other staff (everyone sees and closes their own)
    "attendance.view",     # see everyone's attendance (each person always sees their own)
    "audit.view",          # read the activity log
)
CONFIGURABLE_ROLES = (DOCTOR, RECEPTION, ASSISTANT, ACCOUNTANT)

DEFAULTS: dict[str, set[str]] = {
    DOCTOR: {"patients.view", "patients.edit", "patients.medical", "patients.medical.edit", "attachments.upload",
             "appointments.view", "clinical.edit", "library.edit", "lab.view", "lab.manage", "reports.view",
             "inventory.view"},
    # Reception usually fills the intake form, so it may record medical history by default.
    RECEPTION: {"patients.view", "patients.create", "patients.edit", "patients.medical", "patients.medical.edit",
                "attachments.upload", "appointments.view", "appointments.book", "appointments.flow", "lab.view", "lab.manage",
                "finance.view", "finance.bill", "crm.view", "crm.manage",
                "inventory.view", "tasks.manage"},
    ASSISTANT: {"patients.view", "patients.medical", "attachments.upload", "appointments.view", "lab.view", "lab.manage",
                "inventory.view", "inventory.manage"},
    ACCOUNTANT: {"patients.view", "lab.costs", "finance.view", "finance.bill", "finance.verify", "finance.reports",
                 "finance.expenses", "inventory.view"},
}

# Doctors and assistants only ever see their own appointments/patients, whatever is granted.
SCOPED_TO_OWN = {DOCTOR, ASSISTANT}


def clinic_permissions(tenant: Tenant) -> dict[str, set[str]]:
    """The owner's saved choices, plus defaults for permissions added to Kopa after they saved
    (so a new feature does not silently disappear for, e.g., doctors)."""
    stored = json.loads(tenant.role_permissions) if tenant.role_permissions else {}
    known = set(stored.get("_known", ("patients.view", "patients.create", "appointments.view",
                                       "appointments.book", "appointments.flow", "audit.view")))
    result = {}
    for role in CONFIGURABLE_ROLES:
        if role not in stored:
            result[role] = set(DEFAULTS[role])
        else:
            result[role] = set(stored[role]) | (DEFAULTS[role] - known)
    return result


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
    tenant.role_permissions = json.dumps({**cleaned, "_known": list(CATALOG)})
    return {role: set(perms) for role, perms in cleaned.items()}

"""Subscription state of a clinic, shared by the admin panel and the clinic's own screens."""
from datetime import date, datetime
from zoneinfo import ZoneInfo

from app.models import Tenant

WARN_DAYS = 7  # the owner sees a reminder this many days before the end date


def clinic_today(tenant: Tenant) -> date:
    return datetime.now(ZoneInfo(tenant.timezone or "Africa/Khartoum")).date()


def subscription_state(tenant: Tenant) -> dict:
    """status: suspended | active (paid) | trial | expired. Dates only warn; only an admin suspends."""
    today = clinic_today(tenant)
    if not tenant.active:
        status, ends = "suspended", None
    elif tenant.paid_until and tenant.paid_until >= today:
        status, ends = "active", tenant.paid_until
    elif tenant.paid_until is None and (tenant.trial_ends_on is None or tenant.trial_ends_on >= today):
        status, ends = "trial", tenant.trial_ends_on
    else:
        status, ends = "expired", tenant.paid_until or tenant.trial_ends_on
    days_left = (ends - today).days if ends else None
    return {"status": status, "ends_on": ends.isoformat() if ends else None, "days_left": days_left,
            "warn": status == "expired" or (days_left is not None and days_left <= WARN_DAYS)}

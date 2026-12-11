"""Create the first platform admin from environment variables (run by start.sh).

KOPA_ADMIN_EMAIL + KOPA_ADMIN_PASSWORD (12+ characters). If that admin already exists nothing changes,
so the password set later from the admin panel is never overwritten. The password is never printed.
"""
import os
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import PlatformAdmin
from app.routers.admin import MIN_PASSWORD
from app.routers.auth import password_hasher


def bootstrap_admin(engine) -> str:
    email = os.environ.get("KOPA_ADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("KOPA_ADMIN_PASSWORD", "")
    if not email or not password:
        return "skipped (KOPA_ADMIN_EMAIL / KOPA_ADMIN_PASSWORD not set)"
    if len(password) < MIN_PASSWORD:
        return f"skipped (KOPA_ADMIN_PASSWORD must be at least {MIN_PASSWORD} characters)"
    with Session(engine) as db:
        db.info["bypass_tenant"] = True
        if db.scalar(select(PlatformAdmin).where(PlatformAdmin.email == email)):
            return "admin already exists"
        db.add(PlatformAdmin(email=email, full_name="Kopa", password_hash=password_hasher.hash(password)))
        db.commit()
    return "admin created"


if __name__ == "__main__":  # python -m app.bootstrap_admin
    from app.main import create_app
    print("Platform admin:", bootstrap_admin(create_app().state.engine))
    sys.exit(0)

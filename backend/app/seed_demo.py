"""Fake demo data only (two clinics) so isolation can be checked by hand. Never real patients."""
import os

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import ACCOUNTANT, ASSISTANT, DOCTOR, OWNER, RECEPTION, Room, Tenant, User
from app.routers.auth import password_hasher
from app.routers.clinic import create_default_payment_methods

DEMO_PASSWORD = "DemoOnly123!"  # local default; online, set KOPA_DEMO_PASSWORD


def seed_demo(engine) -> None:
    if os.environ.get("KOPA_DEMO") != "1":
        raise RuntimeError("Demo data can only be loaded with KOPA_DEMO=1")
    with Session(engine, info={"bypass_tenant": True}) as db:
        if db.scalar(select(Tenant)):
            return  # never touch a database that already has clinics
        pw = password_hasher.hash(os.environ.get("KOPA_DEMO_PASSWORD") or DEMO_PASSWORD)
        for clinic, domain in (("Kopa", "kopa.test"), ("Other Demo", "other.test")):
            tenant = Tenant(name=clinic)
            db.add(tenant)
            db.flush()
            db.add(User(tenant_id=tenant.id, email=f"owner@{domain}", full_name="المالك (تجريبي)", password_hash=pw, role=OWNER))
            db.add(User(tenant_id=tenant.id, email=f"reception@{domain}", full_name="الاستقبال (تجريبي)", password_hash=pw, role=RECEPTION))
            create_default_payment_methods(db, tenant.id)
            assistant = User(tenant_id=tenant.id, email=f"assistant@{domain}", full_name="المساعد (تجريبي)", password_hash=pw, role=ASSISTANT)
            db.add(assistant)
            db.add(User(tenant_id=tenant.id, email=f"accountant@{domain}", full_name="المحاسب (تجريبي)", password_hash=pw, role=ACCOUNTANT))
            db.flush()
            for i in range(1, 4):
                room = Room(tenant_id=tenant.id, name=f"غرفة {i}")
                db.add(room)
                db.flush()
                db.add(User(tenant_id=tenant.id, email=f"doctor{i}@{domain}", full_name=f"د. تجريبي {i}", password_hash=pw, role=DOCTOR,
                            default_assistant_id=assistant.id if i == 1 else None, room_id=room.id))
        db.commit()


if __name__ == "__main__":  # python -m app.seed_demo  (after `alembic upgrade head`)
    from app.main import create_app
    seed_demo(create_app().state.engine)
    print("Demo data loaded.")

import json

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.deps import as_utc, current_user, get_db
from app.models import AuditLog, User
from app.permissions import require_permission

router = APIRouter(prefix="/api")


@router.get("/audit")
def list_audit(user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "audit.view")
    rows = db.scalars(select(AuditLog).where(AuditLog.tenant_id == user.tenant_id)
                      .order_by(AuditLog.id.desc()).limit(200))
    return [{"id": a.id, "action": a.action, "record_id": a.record_id, "user_id": a.user_id,
             "details": json.loads(a.details) if a.details else {}, "at": as_utc(a.at).isoformat()}
            for a in rows]

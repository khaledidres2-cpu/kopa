from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.deps import audit, current_user, get_db, require_role
from app.models import OWNER, Room, User

router = APIRouter(prefix="/api")


class RoomInput(BaseModel):
    name: str = Field(min_length=1, max_length=100)


def room_view(room: Room) -> dict:
    return {"id": room.id, "name": room.name}


@router.get("/rooms")
def list_rooms(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rooms = db.scalars(select(Room).where(Room.tenant_id == user.tenant_id).order_by(Room.id))
    return [room_view(r) for r in rooms]


@router.post("/rooms", status_code=201)
def add_room(data: RoomInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    name = " ".join(data.name.split())
    if not name:
        raise HTTPException(422, "Name required")
    room = Room(tenant_id=user.tenant_id, name=name)
    db.add(room)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Room already exists")
    audit(db, user, "room.create", room.id, name=name)
    db.commit()
    return room_view(room)

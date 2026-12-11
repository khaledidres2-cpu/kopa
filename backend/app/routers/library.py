"""Central libraries: one list per kind, searchable, with favourites and most-used first.

Prices are NOT duplicated here: a procedure points to the clinic's price list (services) — one source.
Items are archived, never deleted (records keep pointing at them). Other units call `mark_used`.
"""
import json
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.deps import as_utc, audit, current_user, get_db, require_role
from app.dental import PROBLEMS, TREATMENTS
from app.models import OWNER, AuditLog, LibraryFavorite, LibraryItem, Service, TreatmentItem, User
from app.permissions import require_permission
from app.routers.patients import clean_name, name_key
from app.starter_library import STARTER

router = APIRouter(prefix="/api")
KINDS = ("diagnosis", "procedure", "medication", "lab", "note", "template", "instruction", "consent")


# ---- what each kind holds ----------------------------------------------------------
Text = lambda n: Field(default="", max_length=n)  # noqa: E731


class Common(BaseModel):
    name_en: str = Text(200)   # English name, searchable
    code: str = Text(40)       # the clinic's own short code, searchable


class DiagnosisData(Common):
    chart_code: str = ""          # a dental chart problem code, or empty
    category: str = Text(80)
    notes: str = Text(1000)


class ProcedureData(Common):
    service_id: int | None = None  # price comes from the price list
    chart_code: str = ""           # a dental chart treatment code, or empty
    category: str = Text(80)
    minutes: int | None = Field(default=None, ge=1, le=600)
    needs_lab: bool = False
    follow_up_days: int | None = Field(default=None, ge=1, le=730)
    instruction_id: int | None = None   # post-treatment instructions
    consent_id: int | None = None       # consent form to sign before


class MedicationData(Common):
    generic: str = Text(150)
    form: str = Text(60)           # tablet, capsule, syrup, mouthwash...
    strength: str = Text(60)
    dose: str = Text(100)
    route: str = Text(60)
    frequency: str = Text(100)
    duration: str = Text(100)
    instructions: str = Text(500)
    allergens: list[str] = Field(default_factory=list, max_length=20)  # words matched against patient allergies


class LabData(Common):
    phone: str = Text(40)
    contact: str = Text(120)
    address: str = Text(300)
    turnaround_days: int | None = Field(default=None, ge=1, le=120)
    notes: str = Text(1000)


class NoteData(Common):
    category: str = Text(80)
    body: str = Field(min_length=1, max_length=4000)


class TemplateStep(BaseModel):
    procedure_id: int
    phase: int = Field(default=1, ge=1, le=20)
    session: int = Field(default=1, ge=1, le=50)   # session within the phase
    per_tooth: bool = True         # repeat for each selected tooth
    note: str = Text(300)


class TemplateData(Common):
    description: str = Text(1000)
    steps: list[TemplateStep] = Field(min_length=1, max_length=50)


class InstructionData(Common):
    body: str = Field(min_length=1, max_length=6000)


class ConsentData(Common):
    body: str = Field(min_length=1, max_length=12000)  # may use {patient} {procedure} {doctor} {date} {clinic}
    guardian_allowed: bool = True


SCHEMAS: dict[str, type[BaseModel]] = {
    "diagnosis": DiagnosisData, "procedure": ProcedureData, "medication": MedicationData, "lab": LabData,
    "note": NoteData, "template": TemplateData, "instruction": InstructionData, "consent": ConsentData,
}


def validate_data(db: Session, tenant_id: int, kind: str, raw: dict) -> dict:
    try:
        data = SCHEMAS[kind].model_validate(raw).model_dump()
    except ValidationError as e:
        raise HTTPException(422, {"code": "bad_library_item", "errors": e.errors(include_url=False, include_context=False)})

    def same_clinic(item_id: int | None, wanted: str) -> None:
        if item_id is None:
            return
        item = db.get(LibraryItem, item_id)
        if not item or item.tenant_id != tenant_id or item.kind != wanted:
            raise HTTPException(422, {"code": "bad_link", "field": wanted})

    if kind == "diagnosis" and data["chart_code"] and data["chart_code"] not in PROBLEMS:
        raise HTTPException(422, {"code": "bad_chart_code"})
    if kind == "procedure":
        if data["chart_code"] and data["chart_code"] not in TREATMENTS:
            raise HTTPException(422, {"code": "bad_chart_code"})
        if data["service_id"] is not None:
            s = db.get(Service, data["service_id"])
            if not s or s.tenant_id != tenant_id:
                raise HTTPException(422, {"code": "bad_link", "field": "service"})
        same_clinic(data["instruction_id"], "instruction")
        same_clinic(data["consent_id"], "consent")
    if kind == "template":
        for step in data["steps"]:
            same_clinic(step["procedure_id"], "procedure")
    if kind == "medication":
        data["allergens"] = sorted({a.strip().casefold() for a in data["allergens"] if a.strip()})
    return data


_TASHKEEL = dict.fromkeys(list(range(0x064B, 0x0660)) + [0x0670])


def lib_key(text: str) -> str:
    """Search form: Arabic letter variants unified, diacritics (tashkeel) removed, case ignored."""
    return name_key(text).translate(_TASHKEEL)


def search_text(kind: str, name: str, data: dict) -> str:
    extra = {"medication": ("generic", "strength"), "diagnosis": ("category",), "procedure": ("category",),
             "note": ("category",)}.get(kind, ())
    return lib_key(" ".join([name, str(data.get("name_en", "")), str(data.get("code", "")),
                             *(str(data.get(k, "")) for k in extra)]))[:400]


def item_view(item: LibraryItem, favorites: set[int], services: dict[int, Service] | None = None) -> dict:
    data = json.loads(item.data or "{}")
    view = {"id": item.id, "kind": item.kind, "name": item.name, "data": data, "active": item.active,
            "needs_review": item.needs_review, "usage_count": item.usage_count, "favorite": item.id in favorites,
            "last_used_at": as_utc(item.last_used_at).isoformat() if item.last_used_at else None,
            "created_at": as_utc(item.created_at).isoformat() if item.created_at else None, "created_by": item.created_by,
            "updated_at": as_utc(item.updated_at).isoformat() if item.updated_at else None, "updated_by": item.updated_by}
    if item.kind == "procedure" and services is not None and data.get("service_id") in services:
        s = services[data["service_id"]]  # Smart Pricing: the live price from the price list
        view["price"], view["currency"], view["service_name"] = str(s.price), s.currency, s.name
    return view


def mark_used(db: Session, item: LibraryItem) -> None:
    """Called by other units when an item is used (most-used ordering)."""
    item.usage_count += 1
    item.last_used_at = datetime.now(timezone.utc)


def favorites_of(db: Session, user: User) -> set[int]:
    return set(db.scalars(select(LibraryFavorite.item_id).where(LibraryFavorite.user_id == user.id)))


@router.get("/library")
def list_library(kind: str, q: str = "", include_archived: bool = False, user: User = Depends(current_user),
                 db: Session = Depends(get_db)):
    if kind not in KINDS:
        raise HTTPException(422, {"code": "bad_kind"})
    query = select(LibraryItem).where(LibraryItem.tenant_id == user.tenant_id, LibraryItem.kind == kind)
    if not include_archived:
        query = query.where(LibraryItem.active.is_(True))
    if q.strip():
        for word in lib_key(q).split():  # every word must match, in any order
            query = query.where(LibraryItem.search_key.contains(word))
    items = list(db.scalars(query.limit(500)))
    favs = favorites_of(db, user)
    # Favourites first, then the most used, then alphabetical.
    items.sort(key=lambda i: (i.id not in favs, -i.usage_count, i.name))
    services = {s.id: s for s in db.scalars(select(Service).where(Service.tenant_id == user.tenant_id))} \
        if kind == "procedure" else None
    return [item_view(i, favs, services) for i in items]


class ItemInput(BaseModel):
    kind: Literal["diagnosis", "procedure", "medication", "lab", "note", "template", "instruction", "consent"]
    name: str = Field(min_length=1, max_length=200)
    data: dict = Field(default_factory=dict)


@router.post("/library", status_code=201)
def create_item(body: ItemInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "library.edit")
    name = clean_name(body.name)
    if db.scalar(select(LibraryItem.id).where(LibraryItem.tenant_id == user.tenant_id, LibraryItem.kind == body.kind,
                                              LibraryItem.name == name)):
        raise HTTPException(409, {"code": "duplicate_name"})
    data = validate_data(db, user.tenant_id, body.kind, body.data)
    item = LibraryItem(tenant_id=user.tenant_id, kind=body.kind, name=name, data=json.dumps(data, ensure_ascii=False),
                       search_key=search_text(body.kind, name, data), created_by=user.id, updated_by=user.id)
    db.add(item)
    db.flush()
    audit(db, user, "library.create", item.id, item_id=item.id, kind=body.kind, name=name)
    db.commit()
    return item_view(item, set(), _services(db, user) if body.kind == "procedure" else None)


def _services(db: Session, user: User) -> dict[int, Service]:
    return {s.id: s for s in db.scalars(select(Service).where(Service.tenant_id == user.tenant_id))}


def get_item(db: Session, user: User, item_id: int) -> LibraryItem:
    item = db.get(LibraryItem, item_id)
    if not item or item.tenant_id != user.tenant_id:
        raise HTTPException(404, "Not found")
    return item


class ItemUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    data: dict = Field(default_factory=dict)
    active: bool = True


@router.post("/library/{item_id:int}")
def update_item(item_id: int, body: ItemUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "library.edit")
    item = get_item(db, user, item_id)
    data = validate_data(db, user.tenant_id, item.kind, body.data)
    before = {"name": item.name, "data": json.loads(item.data), "active": item.active}
    item.name, item.active = clean_name(body.name), body.active
    item.data = json.dumps(data, ensure_ascii=False)
    item.search_key = search_text(item.kind, item.name, data)
    item.needs_review = False  # saving means a person reviewed it
    item.updated_at, item.updated_by = datetime.now(timezone.utc), user.id
    audit(db, user, "library.update", item.id, item_id=item.id, kind=item.kind, before=before,
          after={"name": item.name, "data": data, "active": item.active})
    db.commit()
    return item_view(item, favorites_of(db, user), _services(db, user) if item.kind == "procedure" else None)


class FavoriteInput(BaseModel):
    on: bool


@router.post("/library/{item_id:int}/favorite")
def set_favorite(item_id: int, body: FavoriteInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    item = get_item(db, user, item_id)
    existing = db.scalar(select(LibraryFavorite).where(LibraryFavorite.user_id == user.id, LibraryFavorite.item_id == item.id))
    if body.on and not existing:
        db.add(LibraryFavorite(tenant_id=user.tenant_id, user_id=user.id, item_id=item.id))
    elif not body.on and existing:
        db.delete(existing)
    db.commit()
    return {"id": item.id, "favorite": body.on}


@router.post("/library/starter")
def add_starter(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Suggested starting content, added only on the owner's request and marked 'to review'.
    Skips any kind that already has items, so it never duplicates or overwrites the clinic's own lists."""
    require_role(user, OWNER)
    added: dict[str, int] = {}
    ids: dict[str, int] = {}
    services_by_name = {name_key(sv.name): sv.id for sv in db.scalars(select(Service).where(Service.tenant_id == user.tenant_id))}
    for kind in ("instruction", "consent", "diagnosis", "procedure", "medication", "note", "lab", "template"):
        if db.scalar(select(LibraryItem.id).where(LibraryItem.tenant_id == user.tenant_id, LibraryItem.kind == kind)):
            continue
        for name, data in STARTER.get(kind, []):
            data = dict(data)
            # starter items link to each other by name (e.g. extraction → its instructions and consent)
            for field in ("instruction_id", "consent_id"):
                if isinstance(data.get(field), str):
                    data[field] = ids.get(data[field])
            if kind == "procedure" and data.get("service_id") is None:  # link to the price list when the names match
                data["service_id"] = services_by_name.get(name_key(name))
            if kind == "template":
                data["steps"] = [{**s, "procedure_id": ids[s["procedure_id"]]} for s in data["steps"] if s["procedure_id"] in ids]
                if not data["steps"]:
                    continue
            data = validate_data(db, user.tenant_id, kind, data)
            item = LibraryItem(tenant_id=user.tenant_id, kind=kind, name=name, needs_review=True, created_by=user.id,
                               updated_by=user.id,
                               data=json.dumps(data, ensure_ascii=False), search_key=search_text(kind, name, data))
            db.add(item)
            db.flush()
            ids[name] = item.id
            added[kind] = added.get(kind, 0) + 1
    audit(db, user, "library.starter", None, added=added)
    db.commit()
    return {"added": added}


# ---- dashboard, history, links, bulk ------------------------------------------------

@router.get("/library/all")
def all_items(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Every library at once (archived included). The screen searches, sorts and filters this locally,
    so typing never waits for the server."""
    items = list(db.scalars(select(LibraryItem).where(LibraryItem.tenant_id == user.tenant_id).order_by(LibraryItem.id)))
    favs = favorites_of(db, user)
    services = _services(db, user)
    staff = {u.id: u.full_name for u in db.scalars(select(User).where(User.tenant_id == user.tenant_id))}
    return {"items": [item_view(i, favs, services) for i in items], "staff": staff}


@router.get("/library/{item_id:int}/history")
def item_history(item_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Earlier versions from the activity log (for those who may edit libraries or read the log)."""
    from app.permissions import user_permissions
    perms = user_permissions(db, user)
    if "library.edit" not in perms and "audit.view" not in perms:
        raise HTTPException(403, "Permission denied")
    item = get_item(db, user, item_id)
    rows = db.scalars(select(AuditLog).where(AuditLog.tenant_id == user.tenant_id, AuditLog.action.like("library.%"))
                      .order_by(AuditLog.id.desc()).limit(3000))
    out = []
    for r in rows:
        d = json.loads(r.details) if r.details else {}
        if r.record_id == item.id or d.get("item_id") == item.id or item.id in d.get("ids", []):
            out.append({"at": as_utc(r.at).isoformat(), "user_id": r.user_id, "action": r.action,
                        "before": d.get("before"), "after": d.get("after"), "bulk": d.get("bulk_action")})
    return out[:100]


@router.get("/library/{item_id:int}/links")
def item_links(item_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Where this item is used, so nobody archives something still relied upon without knowing."""
    item = get_item(db, user, item_id)
    links: list[dict] = []
    others = list(db.scalars(select(LibraryItem).where(LibraryItem.tenant_id == user.tenant_id, LibraryItem.id != item.id)))
    data_of = {o.id: json.loads(o.data or "{}") for o in others}
    if item.kind in ("instruction", "consent"):
        field = f"{item.kind}_id"
        users_ = [o for o in others if o.kind == "procedure" and data_of[o.id].get(field) == item.id]
        links.append({"kind": "procedure", "count": len(users_), "names": [o.name for o in users_[:8]]})
    if item.kind == "procedure":
        tpls = [o for o in others if o.kind == "template" and any(s.get("procedure_id") == item.id for s in data_of[o.id].get("steps", []))]
        links.append({"kind": "template", "count": len(tpls), "names": [o.name for o in tpls[:8]]})
        n = db.scalar(select(func.count()).select_from(TreatmentItem).where(TreatmentItem.tenant_id == user.tenant_id,
                                                                            TreatmentItem.procedure_id == item.id)) or 0
        links.append({"kind": "plan_items", "count": n, "names": []})
        if (sid := json.loads(item.data or "{}").get("service_id")) and (s := db.get(Service, sid)):
            links.append({"kind": "price", "count": 1, "names": [s.name]})
    return links


class BulkInput(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)
    action: Literal["archive", "activate", "favorite", "unfavorite", "mark_reviewed"]


@router.post("/library/bulk")
def bulk(body: BulkInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.action not in ("favorite", "unfavorite"):
        require_permission(db, user, "library.edit")
    items = list(db.scalars(select(LibraryItem).where(LibraryItem.tenant_id == user.tenant_id, LibraryItem.id.in_(body.ids))))
    if len(items) != len(set(body.ids)):
        raise HTTPException(404, "Not found")
    now = datetime.now(timezone.utc)
    favs = favorites_of(db, user)
    for item in items:
        if body.action in ("archive", "activate"):
            item.active = body.action == "activate"
            item.updated_at, item.updated_by = now, user.id
        elif body.action == "mark_reviewed":
            item.needs_review, item.updated_at, item.updated_by = False, now, user.id
        elif body.action == "favorite" and item.id not in favs:
            db.add(LibraryFavorite(tenant_id=user.tenant_id, user_id=user.id, item_id=item.id))
        elif body.action == "unfavorite" and item.id in favs:
            db.execute(delete(LibraryFavorite).where(LibraryFavorite.user_id == user.id, LibraryFavorite.item_id == item.id))
    if body.action not in ("favorite", "unfavorite"):
        audit(db, user, "library.bulk", None, bulk_action=body.action, ids=[i.id for i in items])
    db.commit()
    return {"updated": len(items)}

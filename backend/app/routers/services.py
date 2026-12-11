"""Price list: services and their prices, entered by hand or imported from Excel."""
import base64
import binascii
import io
from decimal import Decimal, InvalidOperation

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.deps import audit, current_user, get_db, get_in_tenant, require_role
from app.models import OWNER, Service, User

router = APIRouter(prefix="/api")
CURRENCIES = ("SDG", "USD")
MAX_IMPORT_BYTES = 2 * 1024 * 1024
MAX_IMPORT_ROWS = 2000

# Column headers accepted in the Excel file (Arabic or English), matched loosely.
HEADERS = {
    "name": ("الخدمة", "اسم الخدمة", "الاسم", "service", "name"),
    "name_en": ("الاسم بالإنجليزية", "الخدمة بالإنجليزية", "english name", "name (english)", "name_en"),
    "category_en": ("التصنيف بالإنجليزية", "english category", "category (english)", "category_en"),
    "price": ("السعر", "price"),
    "currency": ("العملة", "currency"),
    "category": ("التصنيف", "القسم", "category"),
    "cost": ("التكلفة", "تكلفة المعمل والمواد", "cost"),
}


class ServiceInput(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    name_en: str = Field(default="", max_length=150)
    category: str = Field(default="", max_length=80)
    category_en: str = Field(default="", max_length=80)
    price: Decimal = Field(ge=0, max_digits=14, decimal_places=2)
    currency: str = "SDG"
    cost: Decimal = Field(default=Decimal("0"), ge=0, max_digits=14, decimal_places=2)
    active: bool = True


class ImportInput(BaseModel):
    file_base64: str = Field(max_length=3_000_000)


def service_view(s: Service) -> dict:
    return {"id": s.id, "name": s.name, "name_en": s.name_en, "category": s.category, "category_en": s.category_en,
            "price": str(s.price),
            "currency": s.currency, "cost": str(s.cost), "active": s.active}


def clean(text) -> str:
    """Single spaces, no tatweel (ـ) so 'تبطيـن' is found when searching 'تبطين'."""
    return " ".join(str(text or "").replace("\u0640", "").split())


def split_bilingual(text, english="") -> tuple[str, str]:
    """'حشوة تجميلية | Composite filling' → ('حشوة تجميلية', 'Composite filling') unless English is given apart."""
    text = clean(text)
    if "|" in text and not clean(english):
        arabic, _, en = text.partition("|")
        return clean(arabic), clean(en)
    return text, clean(english)


@router.get("/services")
def list_services(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.scalars(select(Service).where(Service.tenant_id == user.tenant_id).order_by(Service.category, Service.name))
    return [service_view(s) for s in rows]


def apply(service: Service, data: ServiceInput) -> None:
    if data.currency not in CURRENCIES:
        raise HTTPException(422, "Currency must be SDG or USD")
    service.name, service.name_en = split_bilingual(data.name, data.name_en)
    service.category, service.category_en = split_bilingual(data.category, data.category_en)
    service.price, service.currency, service.cost, service.active = data.price, data.currency, data.cost, data.active


def save(db: Session, user: User, service: Service, action: str) -> dict:
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "A service with this name already exists")
    audit(db, user, action, service.id, name=service.name, price=str(service.price), currency=service.currency)
    db.commit()
    return service_view(service)


@router.post("/services", status_code=201)
def add_service(data: ServiceInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    service = Service(tenant_id=user.tenant_id)
    apply(service, data)
    db.add(service)
    return save(db, user, service, "service.create")


@router.post("/services/{service_id:int}")
def update_service(service_id: int, data: ServiceInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_role(user, OWNER)
    service = get_in_tenant(db, Service, service_id, user)
    apply(service, data)
    return save(db, user, service, "service.update")


@router.get("/services/template")
def import_template(user: User = Depends(current_user)):
    require_role(user, OWNER)
    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = "الخدمات"
    ws.sheet_view.rightToLeft = True
    ws.append(["الخدمة", "التصنيف", "السعر", "العملة", "تكلفة المعمل والمواد", "الاسم بالإنجليزية", "التصنيف بالإنجليزية"])
    ws.append(["كشف وتشخيص", "عام", 10000, "SDG", 0, "Examination and diagnosis", "General"])
    ws.append(["تاج زيركون", "تركيبات", 150, "USD", 40, "Zirconia crown", "Prosthodontics"])
    for col, width in zip("ABCDEFG", (30, 18, 12, 10, 22, 30, 20)):
        ws.column_dimensions[col].width = width
    buffer = io.BytesIO()
    wb.save(buffer)
    return Response(buffer.getvalue(),
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": 'attachment; filename="kopa-services.xlsx"'})


def read_rows(raw: bytes) -> list[dict]:
    from openpyxl import load_workbook
    try:
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    except Exception:
        raise HTTPException(422, {"code": "bad_file"})
    rows = wb.worksheets[0].iter_rows(values_only=True)
    header = [clean(h).casefold() for h in next(rows, [])]
    columns = {}
    for key, names in HEADERS.items():
        for i, h in enumerate(header):
            if h in [n.casefold() for n in names]:
                columns[key] = i
                break
    if "name" not in columns or "price" not in columns:
        raise HTTPException(422, {"code": "missing_columns"})
    result = []
    for number, row in enumerate(rows, start=2):
        if number > MAX_IMPORT_ROWS + 1:
            raise HTTPException(422, {"code": "too_many_rows"})
        cell = lambda key: row[columns[key]] if key in columns and columns[key] < len(row) else None
        if not any(v not in (None, "") for v in row):
            continue
        result.append({"row": number, "name": cell("name"), "price": cell("price"), "currency": cell("currency"),
                       "category": cell("category"), "cost": cell("cost"), "name_en": cell("name_en"),
                       "category_en": cell("category_en")})
    return result


@router.post("/services/import")
def import_services(data: ImportInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """All-or-nothing: if any row has a problem, nothing is saved and every problem is listed."""
    require_role(user, OWNER)
    try:
        raw = base64.b64decode(data.file_base64.split(",", 1)[-1], validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, {"code": "bad_file"})
    if len(raw) > MAX_IMPORT_BYTES:
        raise HTTPException(413, {"code": "too_large"})

    errors, parsed, seen = [], [], set()
    for r in read_rows(raw):
        name, name_en = split_bilingual(r["name"], r["name_en"])
        category, category_en = split_bilingual(r["category"], r["category_en"])
        currency = clean(r["currency"]).upper() or "SDG"
        try:
            price = Decimal(str(r["price"]).replace(",", "")).quantize(Decimal("0.01"))
            cost = Decimal(str(r["cost"] or 0).replace(",", "")).quantize(Decimal("0.01"))
            if price < 0 or cost < 0:
                raise InvalidOperation
        except (InvalidOperation, ValueError):
            errors.append({"row": r["row"], "problem": "price"})
            continue
        if not name or len(name) > 150 or len(name_en) > 150:
            errors.append({"row": r["row"], "problem": "name"})
        elif name.casefold() in seen:
            errors.append({"row": r["row"], "problem": "repeated"})
        elif currency not in CURRENCIES:
            errors.append({"row": r["row"], "problem": "currency"})
        else:
            seen.add(name.casefold())
            parsed.append((name, name_en[:150], category[:80], category_en[:80], price, currency, cost))
    if errors:
        raise HTTPException(422, {"code": "row_errors", "errors": errors[:50]})
    if not parsed:
        raise HTTPException(422, {"code": "empty"})

    existing = {s.name.casefold(): s for s in db.scalars(select(Service).where(Service.tenant_id == user.tenant_id))}
    created = updated = 0
    for name, name_en, category, category_en, price, currency, cost in parsed:
        service = existing.get(name.casefold())
        if service is None:
            db.add(Service(tenant_id=user.tenant_id, name=name, name_en=name_en, category=category,
                           category_en=category_en, price=price, currency=currency, cost=cost))
            created += 1
        else:
            service.category, service.price, service.currency, service.cost = category, price, currency, cost
            service.name_en = name_en or service.name_en
            service.category_en = category_en or service.category_en
            updated += 1
    audit(db, user, "service.import", None, created=created, updated=updated)
    db.commit()
    return {"created": created, "updated": updated}

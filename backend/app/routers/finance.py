"""Phase 3 — finance: invoices, payments (with transfer verification), patient balances, quotes with an on-screen or
private-link signature and instalments, expenses, daily close, income reports and doctor shares.

Rules
- Everything is stored in the clinic's base currency (SDG). USD prices/payments are converted with the rate saved on
  the invoice/payment/quote, so old records never change when the clinic rate changes.
- An issued invoice, a payment and a signed quote are never edited: they are voided with a reason.
- Transfers (methods that ask for a receipt image or a transaction number) wait as 'pending' until someone with
  finance.verify confirms them against the bank statement. A number or image used before is flagged.
- Only confirmed money counts in balances, reports and doctor shares.
"""
import base64
import binascii
import hashlib
import json
import re
import secrets
from datetime import date, datetime, time, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.deps import across_clinics, as_utc, audit, current_user, get_db, get_in_tenant, lock_clinic_schedule, scope, token_digest
from app.models import (DOCTOR, OWNER, CommissionRule, Expense, Installment, Invoice, InvoiceLine, Patient, Payment,
                        PaymentMethod, PaymentReceipt, Quote, Service, Tenant, TreatmentItem, TreatmentPlan, User)
from app.permissions import require_permission, user_permissions
from app.routers.lab import names, today_of
from app.routers.patient_file import detect_type, get_patient

router = APIRouter(prefix="/api")
iso = lambda d: as_utc(d).isoformat() if d else None  # noqa: E731
CENT = Decimal("0.01")
MAX_RECEIPT = 8 * 1024 * 1024
MAX_SIGNATURE = 300_000
EXPENSE_CATEGORIES = ("rent", "salaries", "materials", "lab", "utilities", "maintenance", "marketing", "other")
ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")


def tax_of(db: Session, user: User, taxable: Decimal) -> tuple[Decimal, Decimal]:
    """(rate %, amount) for the clinic's current tax setting; (0, 0) when tax is off."""
    t = db.get(Tenant, user.tenant_id)
    if not t.tax_enabled or not t.tax_rate:
        return Decimal(0), Decimal(0)
    return t.tax_rate, money(taxable * t.tax_rate / 100)


def money(x) -> Decimal:
    return Decimal(x or 0).quantize(CENT, rounding=ROUND_HALF_UP)


def s(x) -> str:
    return str(money(x))


def next_number(db: Session, user: User, model) -> int:
    """Gapless per-clinic numbering. The clinic row lock serialises two people issuing at the same moment."""
    lock_clinic_schedule(db, user)
    return (db.scalar(select(func.max(model.number)).where(model.tenant_id == user.tenant_id)) or 0) + 1


def clinic_rate(db: Session, user: User) -> Decimal | None:
    t = db.get(Tenant, user.tenant_id)
    return t.usd_rate if t.usd_enabled and t.usd_rate else None


def to_sdg(amount: Decimal, currency: str, rate: Decimal | None) -> Decimal:
    if currency == "SDG":
        return money(amount)
    if currency != "USD":
        raise HTTPException(422, {"code": "currency"})
    if not rate:
        raise HTTPException(422, {"code": "no_rate"})
    return money(amount * rate)


def day_bounds(db: Session, user: User, d_from: date, d_to: date) -> tuple[datetime, datetime]:
    """Clinic-local days [from, to] inclusive → UTC instants."""
    tz = ZoneInfo(db.get(Tenant, user.tenant_id).timezone)
    return (datetime.combine(d_from, time.min, tz).astimezone(timezone.utc),
            datetime.combine(d_to + timedelta(days=1), time.min, tz).astimezone(timezone.utc))


def check_reason(reason: str) -> str:
    reason = (reason or "").strip()
    if len(reason) < 3:
        raise HTTPException(422, {"code": "reason_needed"})
    return reason


# ---- balances ----------------------------------------------------------------------------------------

def paid_on_invoices(db: Session, tenant_id: int, invoice_ids) -> dict[int, Decimal]:
    ids = list(invoice_ids)
    if not ids:
        return {}
    rows = db.execute(select(Payment.invoice_id, Payment.kind, func.sum(Payment.amount_sdg)).where(
        Payment.tenant_id == tenant_id, Payment.invoice_id.in_(ids), Payment.status == "confirmed")
        .group_by(Payment.invoice_id, Payment.kind)).all()
    out: dict[int, Decimal] = {}
    for inv, kind, total in rows:
        out[inv] = out.get(inv, Decimal(0)) + (total if kind == "payment" else -total)
    return out


def patient_balance(db: Session, tenant_id: int, patient_ids) -> dict[int, dict]:
    """Per patient: issued invoices, confirmed payments − refunds, pending transfers, and what is owed (negative = credit)."""
    ids = list(patient_ids)
    out = {p: {"invoiced": Decimal(0), "paid": Decimal(0), "pending": Decimal(0)} for p in ids}
    if not ids:
        return {}
    for p, total in db.execute(select(Invoice.patient_id, func.sum(Invoice.total)).where(
            Invoice.tenant_id == tenant_id, Invoice.patient_id.in_(ids), Invoice.status == "issued").group_by(Invoice.patient_id)):
        out[p]["invoiced"] = total or Decimal(0)
    for p, kind, status, total in db.execute(select(Payment.patient_id, Payment.kind, Payment.status, func.sum(Payment.amount_sdg)).where(
            Payment.tenant_id == tenant_id, Payment.patient_id.in_(ids), Payment.status.in_(("confirmed", "pending")))
            .group_by(Payment.patient_id, Payment.kind, Payment.status)):
        sign = 1 if kind == "payment" else -1
        out[p]["paid" if status == "confirmed" else "pending"] += sign * (total or Decimal(0))
    return {p: {k: s(v) for k, v in b.items()} | {"due": s(b["invoiced"] - b["paid"])} for p, b in out.items()}


# ---- invoices -----------------------------------------------------------------------------------------

class LineInput(BaseModel):
    service_id: int | None = None
    description: str = Field(default="", max_length=250)
    price: Decimal | None = Field(default=None, ge=0, max_digits=14, decimal_places=2)   # only for a free line
    currency: str = "SDG"
    qty: int = Field(default=1, ge=1, le=100)
    tooth: int | None = Field(default=None, ge=11, le=85)


class InvoiceInput(BaseModel):
    patient_id: int
    doctor_id: int | None = None
    treatment_item_ids: list[int] = Field(default_factory=list, max_length=100)
    # Price actually charged for a done item (SDG), when it differs from the planned price. Audited.
    item_prices: dict[int, Decimal] = Field(default_factory=dict)
    lines: list[LineInput] = Field(default_factory=list, max_length=100)
    discount: Decimal = Field(default=Decimal(0), ge=0, max_digits=14, decimal_places=2)
    discount_reason: str = Field(default="", max_length=200)
    note: str = Field(default="", max_length=500)
    issue: bool = False


def service_of(db: Session, user: User, service_id: int | None) -> Service | None:
    return get_in_tenant(db, Service, service_id, user) if service_id else None


def doctor_of(db: Session, it: TreatmentItem, plan: TreatmentPlan, fallback: int | None) -> int | None:
    """Who did the work: the doctor who approved it, else the plan's doctor, else the invoice's doctor."""
    done_by = db.get(User, it.completed_by) if it.completed_by else None
    return done_by.id if done_by and done_by.role == DOCTOR else plan.doctor_id or fallback


def build_lines(db: Session, user: User, patient: Patient, data: InvoiceInput, rate: Decimal | None) -> list[InvoiceLine]:
    lines: list[InvoiceLine] = []
    if data.treatment_item_ids:
        items = list(db.scalars(select(TreatmentItem).join(TreatmentPlan, TreatmentPlan.id == TreatmentItem.plan_id).where(
            TreatmentItem.tenant_id == user.tenant_id, TreatmentItem.id.in_(data.treatment_item_ids),
            TreatmentPlan.patient_id == patient.id)))
        if len(items) != len(set(data.treatment_item_ids)):
            raise HTTPException(422, {"code": "bad_reference"})
        for it in items:
            if it.status != "completed":
                raise HTTPException(422, {"code": "not_completed", "item": it.name})
            if it.billed or db.scalar(select(InvoiceLine.id).join(Invoice).where(
                    InvoiceLine.treatment_item_id == it.id, Invoice.status != "void")):
                raise HTTPException(409, {"code": "already_billed", "item": it.name})
            plan = db.get(TreatmentPlan, it.plan_id)
            svc = None
            if it.procedure_id:
                from app.models import LibraryItem
                proc = db.get(LibraryItem, it.procedure_id)
                svc_id = json.loads(proc.data or "{}").get("service_id") if proc else None
                svc = db.get(Service, svc_id) if svc_id else None
            override = data.item_prices.get(it.id)
            if override is not None and (override < 0 or override > Decimal("1e11")):
                raise HTTPException(422, {"code": "bad_price"})
            unit = money(override) if override is not None else to_sdg(it.price, it.currency, rate)
            lines.append(InvoiceLine(tenant_id=user.tenant_id, service_id=svc.id if svc else None, treatment_item_id=it.id,
                                     doctor_id=doctor_of(db, it, plan, data.doctor_id), description=it.name,
                                     tooth=it.tooth, qty=1, orig_currency=it.currency, orig_price=money(it.price),
                                     unit_price=unit, cost=to_sdg(svc.cost, svc.currency, rate) if svc else Decimal(0), amount=unit))
    for ln in data.lines:
        svc = service_of(db, user, ln.service_id)
        if svc:
            if not svc.active:
                raise HTTPException(422, {"code": "service_inactive"})
            orig, cur, desc = svc.price, svc.currency, ln.description.strip() or svc.name
        else:
            if ln.price is None or not ln.description.strip():
                raise HTTPException(422, {"code": "line_incomplete"})
            orig, cur, desc = ln.price, ln.currency, ln.description.strip()
        unit = to_sdg(orig, cur, rate)
        lines.append(InvoiceLine(tenant_id=user.tenant_id, service_id=svc.id if svc else None, doctor_id=data.doctor_id,
                                 description=desc, tooth=ln.tooth, qty=ln.qty, orig_currency=cur, orig_price=money(orig),
                                 unit_price=unit, cost=money(to_sdg(svc.cost, svc.currency, rate) * ln.qty) if svc else Decimal(0),
                                 amount=money(unit * ln.qty)))
    if not lines:
        raise HTTPException(422, {"code": "no_lines"})
    return lines


def invoice_view(db: Session, inv: Invoice, lines: list[InvoiceLine] | None = None, paid: Decimal | None = None,
                 who: dict | None = None) -> dict:
    out = {"id": inv.id, "number": inv.number, "code": f"INV-{inv.number:06d}" if inv.number else None,
           "patient_id": inv.patient_id, "doctor_id": inv.doctor_id, "quote_id": inv.quote_id, "status": inv.status,
           "usd_rate": str(inv.usd_rate) if inv.usd_rate else None, "subtotal": s(inv.subtotal), "discount": s(inv.discount),
           "discount_reason": inv.discount_reason, "tax_rate": str(inv.tax_rate), "tax_amount": s(inv.tax_amount),
           "total": s(inv.total), "note": inv.note,
           "created_at": iso(inv.created_at), "issued_at": iso(inv.issued_at), "voided_at": iso(inv.voided_at),
           "void_reason": inv.void_reason, "created_by": inv.created_by, "issued_by": inv.issued_by}
    if paid is not None:
        out["paid"] = s(paid)
        out["remaining"] = s(inv.total - paid) if inv.status == "issued" else "0.00"
    if who is not None:
        out["patient_name"] = who.get(("p", inv.patient_id), "")
    if lines is not None:
        out["lines"] = [{"id": ln.id, "description": ln.description, "tooth": ln.tooth, "qty": ln.qty,
                         "orig_currency": ln.orig_currency, "orig_price": s(ln.orig_price), "unit_price": s(ln.unit_price),
                         "amount": s(ln.amount), "doctor_id": ln.doctor_id, "treatment_item_id": ln.treatment_item_id,
                         "service_id": ln.service_id} for ln in lines]
    return out


def issue_invoice(db: Session, user: User, inv: Invoice) -> None:
    inv.number = next_number(db, user, Invoice)
    inv.status, inv.issued_by, inv.issued_at = "issued", user.id, datetime.now(timezone.utc)
    for ln in db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == inv.id, InvoiceLine.treatment_item_id.is_not(None))):
        db.get(TreatmentItem, ln.treatment_item_id).billed = True


@router.post("/invoices", status_code=201)
def create_invoice(data: InvoiceInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.bill")
    inv = make_invoice(db, user, data)
    db.commit()
    lines = list(db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == inv.id).order_by(InvoiceLine.id)))
    return invoice_view(db, inv, lines, Decimal(0))


def make_invoice(db: Session, user: User, data: InvoiceInput) -> Invoice:
    p = get_patient(db, user, data.patient_id)
    if data.doctor_id:
        doc = get_in_tenant(db, User, data.doctor_id, user)
        if doc.role != DOCTOR:
            raise HTTPException(422, {"code": "not_doctor"})
    rate = clinic_rate(db, user)
    lines = build_lines(db, user, p, data, rate)
    subtotal = money(sum(ln.amount for ln in lines))
    if data.discount > subtotal:
        raise HTTPException(422, {"code": "discount_too_big"})
    if data.discount > 0 and len(data.discount_reason.strip()) < 3:
        raise HTTPException(422, {"code": "reason_needed"})
    tax_rate, tax = tax_of(db, user, subtotal - money(data.discount))
    inv = Invoice(tenant_id=user.tenant_id, patient_id=p.id, doctor_id=data.doctor_id, status="draft",
                  usd_rate=rate if any(ln.orig_currency == "USD" for ln in lines) else None, subtotal=subtotal,
                  discount=money(data.discount), discount_reason=data.discount_reason.strip(), tax_rate=tax_rate, tax_amount=tax,
                  total=subtotal - money(data.discount) + tax, note=data.note.strip(), created_by=user.id)
    db.add(inv)
    db.flush()
    for ln in lines:
        ln.invoice_id = inv.id
        db.add(ln)
    db.flush()
    if data.issue:
        issue_invoice(db, user, inv)
    changed = {ln.treatment_item_id: s(ln.unit_price) for ln in lines if ln.treatment_item_id in data.item_prices}
    audit(db, user, "invoice.create", p.id, invoice_id=inv.id, total=s(inv.total), issued=data.issue,
          discount=s(inv.discount), **({"prices_set": changed} if changed else {}))
    return inv


def get_invoice(db: Session, user: User, invoice_id: int) -> Invoice:
    inv = get_in_tenant(db, Invoice, invoice_id, user)
    get_patient(db, user, inv.patient_id)  # doctors only reach their own patients
    return inv


@router.get("/invoices/{invoice_id:int}")
def read_invoice(invoice_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.view")
    inv = get_invoice(db, user, invoice_id)
    lines = list(db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == inv.id).order_by(InvoiceLine.id)))
    pays = list(db.scalars(select(Payment).where(Payment.invoice_id == inv.id).order_by(Payment.id)))
    p = db.get(Patient, inv.patient_id)
    out = invoice_view(db, inv, lines, paid_on_invoices(db, user.tenant_id, [inv.id]).get(inv.id, Decimal(0)))
    who = names(db, User, {inv.created_by, inv.issued_by, inv.doctor_id} | {ln.doctor_id for ln in lines} | {x.created_by for x in pays})
    methods = dict(db.execute(select(PaymentMethod.id, PaymentMethod.name).where(PaymentMethod.tenant_id == user.tenant_id)).all())
    out |= {"patient_name": p.name, "patient_phone": p.phone, "staff": {str(k): v for k, v in who.items()},
            "payments": [payment_view(x, methods) for x in pays]}
    return out


@router.post("/invoices/{invoice_id:int}/issue")
def issue(invoice_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.bill")
    inv = get_invoice(db, user, invoice_id)
    if inv.status != "draft":
        raise HTTPException(409, {"code": "not_draft"})
    issue_invoice(db, user, inv)
    audit(db, user, "invoice.issue", inv.patient_id, invoice_id=inv.id, number=inv.number, total=s(inv.total))
    db.commit()
    return invoice_view(db, inv)


@router.post("/invoices/{invoice_id:int}/delete")
def delete_draft(invoice_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Only a draft (never issued, no number) can be removed."""
    require_permission(db, user, "finance.bill")
    inv = get_invoice(db, user, invoice_id)
    if inv.status != "draft" or db.scalar(select(Payment.id).where(Payment.invoice_id == inv.id)):
        raise HTTPException(409, {"code": "not_draft"})
    for ln in db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == inv.id)):
        db.delete(ln)
    db.flush()
    db.delete(inv)
    audit(db, user, "invoice.delete_draft", inv.patient_id, invoice_id=invoice_id)
    db.commit()
    return {"ok": True}


class ReasonInput(BaseModel):
    reason: str = Field(max_length=300)


@router.post("/invoices/{invoice_id:int}/void")
def void_invoice(invoice_id: int, data: ReasonInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Payments made on it stay as the patient's credit; its treatment items can be billed again."""
    require_permission(db, user, "finance.verify")
    inv = get_invoice(db, user, invoice_id)
    if inv.status != "issued":
        raise HTTPException(409, {"code": "not_issued"})
    inv.status, inv.voided_by, inv.voided_at, inv.void_reason = "void", user.id, datetime.now(timezone.utc), check_reason(data.reason)
    for ln in db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == inv.id, InvoiceLine.treatment_item_id.is_not(None))):
        db.get(TreatmentItem, ln.treatment_item_id).billed = False
    audit(db, user, "invoice.void", inv.patient_id, invoice_id=inv.id, number=inv.number, reason=inv.void_reason)
    db.commit()
    return invoice_view(db, inv)


@router.get("/invoices")
def list_invoices(status: str = "", date_from: date | None = None, date_to: date | None = None,
                  q: str = Query(default="", max_length=100), user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.view")
    query = select(Invoice).where(Invoice.tenant_id == user.tenant_id)
    if user.role == DOCTOR:
        from app.routers.patients import visible_patients
        query = query.where(Invoice.patient_id.in_(visible_patients(user).with_only_columns(Patient.id)))
    if status:
        query = query.where(Invoice.status.in_(status.split(",")))
    if date_from or date_to:
        a, b = day_bounds(db, user, date_from or date(2000, 1, 1), date_to or date(2100, 1, 1))
        query = query.where(Invoice.created_at >= a, Invoice.created_at < b)
    text = q.strip().translate(ARABIC_DIGITS)
    if text:
        digits = re.sub(r"\D", "", text)
        query = query.where(or_(Invoice.patient_id.in_(select(Patient.id).where(
            Patient.tenant_id == user.tenant_id, Patient.name.ilike(f"%{text}%"))),
            Invoice.number == int(digits) if digits and len(digits) < 9 else False))
    rows = list(db.scalars(query.order_by(Invoice.id.desc()).limit(300)))
    paid = paid_on_invoices(db, user.tenant_id, [r.id for r in rows])
    pn = names(db, Patient, {r.patient_id for r in rows})
    return [invoice_view(db, r, paid=paid.get(r.id, Decimal(0))) | {"patient_name": pn.get(r.patient_id, "")} for r in rows]


# ---- payments ------------------------------------------------------------------------------------------

def payment_view(x: Payment, methods: dict | None = None) -> dict:
    return {"id": x.id, "number": x.number, "code": f"RCT-{x.number:06d}", "kind": x.kind, "patient_id": x.patient_id,
            "invoice_id": x.invoice_id, "installment_id": x.installment_id, "method_id": x.method_id,
            "method": (methods or {}).get(x.method_id, ""), "currency": x.currency, "amount": s(x.amount),
            "usd_rate": str(x.usd_rate) if x.usd_rate else None, "amount_sdg": s(x.amount_sdg), "reference": x.reference,
            "has_receipt": bool(x.receipt_hash), "status": x.status, "note": x.note, "created_by": x.created_by,
            "created_at": iso(x.created_at), "verified_by": x.verified_by, "verified_at": iso(x.verified_at),
            "reject_reason": x.reject_reason, "void_reason": x.void_reason}


def clean_reference(value: str) -> str:
    return re.sub(r"[\s\-_/.]", "", (value or "").translate(ARABIC_DIGITS)).upper()[:80]


def take_payment(db: Session, user: User, p: Patient, *, method_id: int, amount: Decimal, currency: str = "SDG",
                 kind: str = "payment", inv: Invoice | None = None, installment_id: int | None = None, reference: str = "",
                 note: str = "", confirm_duplicate: bool = False, data: bytes = b"") -> Payment:
    """Records a payment/refund in the open transaction (the caller commits)."""
    if kind not in ("payment", "refund"):
        raise HTTPException(422, {"code": "kind"})
    if kind == "refund":
        require_permission(db, user, "finance.verify")
    if amount <= 0:
        raise HTTPException(422, {"code": "amount"})
    method = get_in_tenant(db, PaymentMethod, method_id, user)
    if not method.active:
        raise HTTPException(422, {"code": "method_inactive"})
    if inv is not None and (inv.patient_id != p.id or inv.status != "issued"):
        raise HTTPException(422, {"code": "bad_invoice"})
    if installment_id is not None:
        inst = get_in_tenant(db, Installment, installment_id, user)
        if inst.patient_id != p.id or inst.cancelled:
            raise HTTPException(422, {"code": "bad_installment"})
    ref = clean_reference(reference)
    if method.requires_reference and kind == "payment" and not ref:
        raise HTTPException(422, {"code": "reference_needed"})
    file_type = ""
    if data:
        if len(data) > MAX_RECEIPT:
            raise HTTPException(413, {"code": "too_large"})
        file_type = detect_type(data[:16]) or ""
        if file_type not in ("image/jpeg", "image/png", "image/webp", "application/pdf"):
            raise HTTPException(422, {"code": "type"})
    if method.requires_receipt and kind == "payment" and not data:
        raise HTTPException(422, {"code": "receipt_needed"})
    digest = hashlib.sha256(data).hexdigest() if data else ""
    rate = (inv.usd_rate if inv and inv.usd_rate else clinic_rate(db, user)) if currency == "USD" else None
    amount_sdg = to_sdg(amount, currency, rate)
    if kind == "refund":
        bal = patient_balance(db, user.tenant_id, [p.id])[p.id]
        if amount_sdg > Decimal(bal["paid"]):
            raise HTTPException(422, {"code": "refund_too_big", "paid": bal["paid"]})
    # The same transfer number or the same screenshot used before → warn (a person decides).
    dupes = []
    if ref or digest:
        conds = [c for c in (Payment.reference == ref if ref else None, Payment.receipt_hash == digest if digest else None) if c is not None]
        for d in db.scalars(select(Payment).where(Payment.tenant_id == user.tenant_id, Payment.status.in_(("pending", "confirmed")),
                                                  or_(*conds)).limit(5)):
            dupes.append({"id": d.id, "code": f"RCT-{d.number:06d}", "amount_sdg": s(d.amount_sdg), "created_at": iso(d.created_at),
                          "same": [w for w, ok in (("reference", ref and d.reference == ref), ("receipt", digest and d.receipt_hash == digest)) if ok],
                          "patient_name": names(db, Patient, [d.patient_id]).get(d.patient_id, "")})
    if dupes and not confirm_duplicate:
        raise HTTPException(409, {"code": "duplicate_transfer", "matches": dupes})
    needs_check = kind == "payment" and (method.requires_receipt or method.requires_reference)
    pay = Payment(tenant_id=user.tenant_id, number=next_number(db, user, Payment), kind=kind, patient_id=p.id,
                  invoice_id=inv.id if inv else None, installment_id=installment_id, method_id=method.id, currency=currency,
                  amount=money(amount), usd_rate=rate, amount_sdg=amount_sdg, reference=ref, receipt_hash=digest,
                  status="pending" if needs_check else "confirmed", note=note.strip(), created_by=user.id)
    db.add(pay)
    db.flush()
    if data:
        db.add(PaymentReceipt(payment_id=pay.id, tenant_id=user.tenant_id, content_type=file_type, data=data))
    audit(db, user, f"payment.{kind}", p.id, payment_id=pay.id, amount_sdg=s(amount_sdg), method=method.name,
          status=pay.status, duplicate_confirmed=bool(dupes))
    pay._method_name = method.name  # for the answer
    pay._duplicate = bool(dupes)
    return pay


async def read_receipt(receipt: UploadFile | None) -> bytes:
    if receipt is None or not receipt.filename:
        return b""
    data = await receipt.read(MAX_RECEIPT + 1)
    if len(data) > MAX_RECEIPT:
        raise HTTPException(413, {"code": "too_large"})
    return data


@router.post("/payments", status_code=201)
async def record_payment(patient_id: int = Form(...), method_id: int = Form(...), amount: Decimal = Form(..., gt=0, max_digits=14, decimal_places=2),
                         currency: str = Form("SDG"), kind: str = Form("payment"), invoice_id: int | None = Form(None),
                         installment_id: int | None = Form(None), reference: str = Form("", max_length=120),
                         note: str = Form("", max_length=300), confirm_duplicate: bool = Form(False),
                         receipt: UploadFile | None = File(None), user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.bill")
    p = get_patient(db, user, patient_id)
    inv = get_invoice(db, user, invoice_id) if invoice_id is not None else None
    pay = take_payment(db, user, p, method_id=method_id, amount=amount, currency=currency, kind=kind, inv=inv,
                       installment_id=installment_id, reference=reference, note=note, confirm_duplicate=confirm_duplicate,
                       data=await read_receipt(receipt))
    db.commit()
    return payment_view(pay, {pay.method_id: pay._method_name}) | {"duplicate_confirmed": pay._duplicate}


class CheckoutPayment(BaseModel):
    method_id: int
    amount: Decimal = Field(ge=0, max_digits=14, decimal_places=2)
    currency: str = "SDG"
    reference: str = Field(default="", max_length=120)
    note: str = Field(default="", max_length=300)
    confirm_duplicate: bool = False


class Checkout(InvoiceInput):
    payment: CheckoutPayment | None = None


def apply_credit(db: Session, user: User, inv: Invoice, credit: Decimal) -> None:
    """An initial payment taken before treatment (kept on the account) is attached to the visit's invoice, so the
    invoice shows as paid. Only whole confirmed payments that fit both the patient's credit and the invoice."""
    room = min(credit, inv.total)
    if room <= 0:
        return
    for pay in db.scalars(select(Payment).where(Payment.patient_id == inv.patient_id, Payment.invoice_id.is_(None),
                                                Payment.installment_id.is_(None), Payment.kind == "payment",
                                                Payment.status == "confirmed").order_by(Payment.id)):
        if pay.amount_sdg <= room:
            pay.invoice_id, room = inv.id, room - pay.amount_sdg
            audit(db, user, "payment.apply", inv.patient_id, payment_id=pay.id, invoice_id=inv.id)


@router.post("/patients/{patient_id:int}/checkout", status_code=201)
async def checkout(patient_id: int, data: str = Form(..., max_length=50_000), receipt: UploadFile | None = File(None),
                   user: User = Depends(current_user), db: Session = Depends(get_db)):
    """End-of-visit in one step: the invoice for what was done (issued even if nothing is paid now) and, when the
    patient pays, the payment on it. All or nothing."""
    require_permission(db, user, "finance.bill")
    try:
        body = Checkout.model_validate_json(data)
    except ValueError:
        raise HTTPException(422, {"code": "invalid"})
    body.patient_id, body.issue = patient_id, True
    credit = -Decimal(patient_balance(db, user.tenant_id, [patient_id])[patient_id]["due"])
    inv = make_invoice(db, user, body)
    apply_credit(db, user, inv, credit)
    pay = None
    if body.payment and body.payment.amount > 0:
        pay = take_payment(db, user, get_patient(db, user, patient_id), method_id=body.payment.method_id,
                           amount=body.payment.amount, currency=body.payment.currency, inv=inv, reference=body.payment.reference,
                           note=body.payment.note, confirm_duplicate=body.payment.confirm_duplicate, data=await read_receipt(receipt))
    db.commit()
    return {"invoice": invoice_view(db, inv), "payment": payment_view(pay, {pay.method_id: pay._method_name}) if pay else None,
            "balance": patient_balance(db, user.tenant_id, [patient_id])[patient_id]}


class Verify(BaseModel):
    decision: str            # confirm | reject
    reason: str = Field(default="", max_length=300)


@router.post("/payments/{payment_id:int}/verify")
def verify_payment(payment_id: int, data: Verify, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.verify")
    pay = get_in_tenant(db, Payment, payment_id, user)
    if pay.status != "pending":
        raise HTTPException(409, {"code": "not_pending"})
    if data.decision == "confirm":
        pay.status = "confirmed"
    elif data.decision == "reject":
        pay.status, pay.reject_reason = "rejected", check_reason(data.reason)
    else:
        raise HTTPException(422, {"code": "decision"})
    pay.verified_by, pay.verified_at = user.id, datetime.now(timezone.utc)
    audit(db, user, f"payment.{'confirm' if pay.status == 'confirmed' else 'reject'}", pay.patient_id, payment_id=pay.id,
          reason=pay.reject_reason)
    db.commit()
    return payment_view(pay)


@router.post("/payments/{payment_id:int}/void")
def void_payment(payment_id: int, data: ReasonInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.verify")
    pay = get_in_tenant(db, Payment, payment_id, user)
    if pay.status not in ("pending", "confirmed"):
        raise HTTPException(409, {"code": "not_active"})
    pay.status, pay.voided_by, pay.voided_at, pay.void_reason = "void", user.id, datetime.now(timezone.utc), check_reason(data.reason)
    audit(db, user, "payment.void", pay.patient_id, payment_id=pay.id, reason=pay.void_reason, amount_sdg=s(pay.amount_sdg))
    db.commit()
    return payment_view(pay)


@router.get("/payments/{payment_id:int}/receipt")
def payment_receipt(payment_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.view")
    pay = get_in_tenant(db, Payment, payment_id, user)
    blob = db.get(PaymentReceipt, pay.id)
    if not blob:
        raise HTTPException(404, "Record not found")
    audit(db, user, "payment.receipt_view", pay.patient_id, payment_id=pay.id)
    db.commit()
    return Response(blob.data, media_type=blob.content_type, headers={
        "Content-Disposition": "inline", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})


@router.get("/payments")
def list_payments(status: str = "", date_from: date | None = None, date_to: date | None = None, method_id: int | None = None,
                  user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.view")
    query = select(Payment).where(Payment.tenant_id == user.tenant_id)
    if user.role == DOCTOR:
        from app.routers.patients import visible_patients
        query = query.where(Payment.patient_id.in_(visible_patients(user).with_only_columns(Patient.id)))
    if status:
        query = query.where(Payment.status.in_(status.split(",")))
    if method_id:
        query = query.where(Payment.method_id == method_id)
    if date_from or date_to:
        a, b = day_bounds(db, user, date_from or date(2000, 1, 1), date_to or date(2100, 1, 1))
        query = query.where(Payment.created_at >= a, Payment.created_at < b)
    rows = list(db.scalars(query.order_by(Payment.id.desc()).limit(300)))
    methods = dict(db.execute(select(PaymentMethod.id, PaymentMethod.name).where(PaymentMethod.tenant_id == user.tenant_id)).all())
    pn = names(db, Patient, {r.patient_id for r in rows})
    staff = names(db, User, {r.created_by for r in rows})
    return [payment_view(r, methods) | {"patient_name": pn.get(r.patient_id, ""), "by": staff.get(r.created_by, "")} for r in rows]


# ---- quotes, online signature, instalments -------------------------------------------------------------

class QuoteInput(BaseModel):
    patient_id: int
    plan_id: int | None = None
    title: str = Field(default="", max_length=200)
    lines: list[LineInput] = Field(default_factory=list, max_length=100)
    discount: Decimal = Field(default=Decimal(0), ge=0, max_digits=14, decimal_places=2)
    valid_days: int = Field(default=30, ge=1, le=365)
    down_payment: Decimal = Field(default=Decimal(0), ge=0, max_digits=14, decimal_places=2)
    installments: int = Field(default=0, ge=0, le=36)
    interval_days: int = Field(default=30, ge=7, le=120)
    first_due: date | None = None


def schedule(q: Quote) -> list[dict]:
    """Down payment (today) + equal instalments; the last one absorbs rounding so the sum is exact."""
    out, rest = [], q.total - q.down_payment
    if q.down_payment > 0:
        out.append({"seq": 0, "due_date": None, "amount": s(q.down_payment)})
    if q.installments:
        each = money(rest / q.installments)
        first = q.first_due or ((q.signed_at.date() if q.signed_at else date.today()) + timedelta(days=q.interval_days))
        for i in range(q.installments):
            amt = each if i < q.installments - 1 else rest - each * (q.installments - 1)
            out.append({"seq": i + 1, "due_date": (first + timedelta(days=q.interval_days * i)).isoformat(), "amount": s(amt)})
    return out


def quote_body(q: Quote) -> str:
    return json.dumps({"title": q.title, "lines": json.loads(q.lines), "subtotal": s(q.subtotal), "discount": s(q.discount),
                       **({"tax": s(q.tax_amount), "tax_rate": str(q.tax_rate)} if q.tax_amount else {}),
                       "total": s(q.total), "valid_until": q.valid_until.isoformat() if q.valid_until else None,
                       "down_payment": s(q.down_payment), "installments": q.installments, "interval_days": q.interval_days,
                       "first_due": q.first_due.isoformat() if q.first_due else None}, ensure_ascii=False, sort_keys=True)


def quote_view(q: Quote, with_signature: bool = False) -> dict:
    return {"id": q.id, "number": q.number, "code": f"QT-{q.number:06d}", "patient_id": q.patient_id, "plan_id": q.plan_id,
            "title": q.title, "lines": json.loads(q.lines), "subtotal": s(q.subtotal), "discount": s(q.discount),
            "tax_rate": str(q.tax_rate), "tax_amount": s(q.tax_amount), "total": s(q.total), "usd_rate": str(q.usd_rate) if q.usd_rate else None,
            "valid_until": q.valid_until.isoformat() if q.valid_until else None, "down_payment": s(q.down_payment),
            "installments": q.installments, "interval_days": q.interval_days,
            "first_due": q.first_due.isoformat() if q.first_due else None, "schedule": schedule(q), "status": q.status,
            "link_active": bool(q.link_hash), "sent_at": iso(q.sent_at), "signer_name": q.signer_name,
            "signed_at": iso(q.signed_at), "signed_via": q.signed_via, "decline_reason": q.decline_reason,
            "void_reason": q.void_reason, "body_hash": q.body_hash, "created_at": iso(q.created_at),
            **({"signature": q.signature} if with_signature else {})}


@router.post("/quotes", status_code=201)
def create_quote(data: QuoteInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.bill")
    p = get_patient(db, user, data.patient_id)
    rate = clinic_rate(db, user)
    lines = []
    plan = None
    if data.plan_id:
        plan = get_in_tenant(db, TreatmentPlan, data.plan_id, user)
        if plan.patient_id != p.id:
            raise HTTPException(422, {"code": "bad_reference"})
        for it in db.scalars(select(TreatmentItem).where(TreatmentItem.plan_id == plan.id, TreatmentItem.status != "cancelled")
                             .order_by(TreatmentItem.phase, TreatmentItem.id)):
            unit = to_sdg(it.price, it.currency, rate)
            lines.append({"description": it.name, "tooth": it.tooth, "qty": 1, "currency": it.currency,
                          "orig_price": s(it.price), "unit_price": s(unit), "amount": s(unit), "phase": it.phase})
    for ln in data.lines:
        svc = service_of(db, user, ln.service_id)
        orig, cur = (svc.price, svc.currency) if svc else (ln.price, ln.currency)
        desc = ln.description.strip() or (svc.name if svc else "")
        if orig is None or not desc:
            raise HTTPException(422, {"code": "line_incomplete"})
        unit = to_sdg(orig, cur, rate)
        lines.append({"description": desc, "tooth": ln.tooth, "qty": ln.qty, "currency": cur, "orig_price": s(orig),
                      "unit_price": s(unit), "amount": s(unit * ln.qty)})
    if not lines:
        raise HTTPException(422, {"code": "no_lines"})
    subtotal = money(sum(Decimal(x["amount"]) for x in lines))
    if money(data.discount) > subtotal:
        raise HTTPException(422, {"code": "discount_too_big"})
    tax_rate, tax = tax_of(db, user, subtotal - money(data.discount))
    total = subtotal - money(data.discount) + tax
    if data.down_payment > total or (data.down_payment < total and data.installments == 0 and data.down_payment > 0):
        raise HTTPException(422, {"code": "schedule_invalid"})
    q = Quote(tenant_id=user.tenant_id, number=next_number(db, user, Quote), patient_id=p.id, plan_id=plan.id if plan else None,
              title=data.title.strip() or (plan.title if plan else ""), lines=json.dumps(lines, ensure_ascii=False),
              usd_rate=rate if any(x["currency"] == "USD" for x in lines) else None, subtotal=subtotal,
              discount=money(data.discount), tax_rate=tax_rate, tax_amount=tax, total=total, valid_until=today_of(db, user) + timedelta(days=data.valid_days),
              down_payment=money(data.down_payment), installments=data.installments, interval_days=data.interval_days,
              first_due=data.first_due, created_by=user.id)
    db.add(q)
    db.flush()
    audit(db, user, "quote.create", p.id, quote_id=q.id, total=s(total))
    db.commit()
    return quote_view(q)


def get_quote(db: Session, user: User, quote_id: int) -> Quote:
    q = get_in_tenant(db, Quote, quote_id, user)
    get_patient(db, user, q.patient_id)
    return q


@router.get("/quotes/{quote_id:int}")
def read_quote(quote_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.view")
    q = get_quote(db, user, quote_id)
    p = db.get(Patient, q.patient_id)
    return quote_view(q, with_signature=True) | {"patient_name": p.name}


@router.post("/quotes/{quote_id:int}/send")
def send_quote(quote_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Freezes the quote and makes a new private signing link (an older link stops working). The token is shown once."""
    require_permission(db, user, "finance.bill")
    q = get_quote(db, user, quote_id)
    if q.status not in ("draft", "sent"):
        raise HTTPException(409, {"code": "not_open"})
    token = secrets.token_urlsafe(24)
    q.status, q.sent_at, q.link_hash = "sent", datetime.now(timezone.utc), token_digest(token)
    q.body_hash = hashlib.sha256(quote_body(q).encode()).hexdigest()
    audit(db, user, "quote.send", q.patient_id, quote_id=q.id)
    db.commit()
    return quote_view(q) | {"token": token}


@router.post("/quotes/{quote_id:int}/unlink")
def unlink_quote(quote_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.bill")
    q = get_quote(db, user, quote_id)
    q.link_hash = None
    audit(db, user, "quote.unlink", q.patient_id, quote_id=q.id)
    db.commit()
    return quote_view(q)


class QuoteSigning(BaseModel):
    signer_name: str = Field(min_length=2, max_length=150)
    signature: str = Field(max_length=MAX_SIGNATURE * 2)


def check_signature(sig: str) -> None:
    prefix = "data:image/png;base64,"
    if not sig.startswith(prefix):
        raise HTTPException(422, {"code": "signature_needed"})
    try:
        raw = base64.b64decode(sig[len(prefix):], validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, {"code": "signature_needed"})
    if not raw.startswith(b"\x89PNG") or len(raw) > MAX_SIGNATURE or len(raw) < 100:
        raise HTTPException(422, {"code": "signature_needed"})


def sign(db: Session, q: Quote, data: QuoteSigning, via: str, today: date) -> None:
    if q.status not in ("draft", "sent"):
        raise HTTPException(409, {"code": "not_open"})
    if q.valid_until and q.valid_until < today:
        raise HTTPException(409, {"code": "expired"})
    if q.body_hash and hashlib.sha256(quote_body(q).encode()).hexdigest() != q.body_hash:
        raise HTTPException(409, {"code": "changed"})  # never sign different content from what was sent
    check_signature(data.signature)
    q.body_hash = q.body_hash or hashlib.sha256(quote_body(q).encode()).hexdigest()
    q.status, q.signer_name, q.signature = "signed", data.signer_name.strip(), data.signature
    q.signed_at, q.signed_via, q.link_hash = datetime.now(timezone.utc), via, None
    for row in schedule(q):
        db.add(Installment(tenant_id=q.tenant_id, patient_id=q.patient_id, quote_id=q.id, seq=row["seq"],
                           due_date=date.fromisoformat(row["due_date"]) if row["due_date"] else today, amount=Decimal(row["amount"])))


@router.post("/quotes/{quote_id:int}/sign")
def sign_in_clinic(quote_id: int, data: QuoteSigning, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.bill")
    q = get_quote(db, user, quote_id)
    sign(db, q, data, "clinic", today_of(db, user))
    audit(db, user, "quote.sign", q.patient_id, quote_id=q.id, signer=q.signer_name)
    db.commit()
    return quote_view(q)


@router.post("/quotes/{quote_id:int}/decline")
def decline_quote(quote_id: int, data: ReasonInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.bill")
    q = get_quote(db, user, quote_id)
    if q.status not in ("draft", "sent"):
        raise HTTPException(409, {"code": "not_open"})
    q.status, q.decline_reason, q.link_hash = "declined", check_reason(data.reason), None
    audit(db, user, "quote.decline", q.patient_id, quote_id=q.id, reason=q.decline_reason)
    db.commit()
    return quote_view(q)


@router.post("/quotes/{quote_id:int}/void")
def void_quote(quote_id: int, data: ReasonInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """A signed quote can be voided (with reason) by finance.verify; its unpaid instalments are cancelled."""
    require_permission(db, user, "finance.verify" if get_in_tenant(db, Quote, quote_id, user).status == "signed" else "finance.bill")
    q = get_quote(db, user, quote_id)
    if q.status == "void":
        raise HTTPException(409, {"code": "not_open"})
    q.status, q.voided_by, q.voided_at, q.void_reason, q.link_hash = "void", user.id, datetime.now(timezone.utc), check_reason(data.reason), None
    for inst in db.scalars(select(Installment).where(Installment.quote_id == q.id)):
        inst.cancelled = True
    audit(db, user, "quote.void", q.patient_id, quote_id=q.id, reason=q.void_reason)
    db.commit()
    return quote_view(q)


def quote_for_link(db: Session, token: str) -> Quote:
    if not token or len(token) > 100:
        raise HTTPException(404, "Record not found")
    with across_clinics(db):  # the private link is what tells us the clinic
        q = db.scalar(select(Quote).where(Quote.link_hash == token_digest(token)))
    if not q:
        raise HTTPException(404, "Record not found")
    scope(db, q.tenant_id)
    return q


def public_view(db: Session, q: Quote) -> dict:
    clinic = db.get(Tenant, q.tenant_id)
    p = db.get(Patient, q.patient_id)
    v = quote_view(q)
    return {k: v[k] for k in ("code", "title", "lines", "subtotal", "discount", "tax_rate", "tax_amount", "total", "valid_until", "down_payment",
                              "installments", "interval_days", "schedule", "status", "signed_at", "signer_name")} | {
        "clinic": clinic.name, "clinic_phone": clinic.phone, "clinic_address": clinic.address,
        "has_logo": bool(clinic.logo), "patient_name": p.name.split()[0] if p.name else "", "currency": clinic.base_currency}


@router.get("/public/quote/{token}")
def public_quote(token: str, db: Session = Depends(get_db)):
    """No sign-in: the private link the clinic sent. Shows only the quote (no medical data, first name only)."""
    q = quote_for_link(db, token)
    return public_view(db, q)


@router.post("/public/quote/{token}/sign")
def public_sign(token: str, data: QuoteSigning, request: Request, db: Session = Depends(get_db)):
    q = quote_for_link(db, token)
    from app.models import AuditLog
    from app.subscription import clinic_today
    sign(db, q, data, "link", clinic_today(db.get(Tenant, q.tenant_id)))
    # Signed by the patient, not staff: logged under the person who prepared the quote, marked as "via link".
    db.add(AuditLog(tenant_id=q.tenant_id, user_id=q.created_by, action="quote.sign_link", record_id=q.patient_id,
                    details=json.dumps({"quote_id": q.id, "signer": q.signer_name, "via": "link"}, ensure_ascii=False)))
    db.commit()
    return public_view(db, q)


def installments_view(db: Session, tenant_id: int, rows: list[Installment], today: date) -> list[dict]:
    paid = dict(db.execute(select(Payment.installment_id, func.sum(Payment.amount_sdg)).where(
        Payment.tenant_id == tenant_id, Payment.installment_id.in_([r.id for r in rows] or [0]),
        Payment.status == "confirmed", Payment.kind == "payment").group_by(Payment.installment_id)).all())
    out = []
    for r in rows:
        got = paid.get(r.id) or Decimal(0)
        state = "cancelled" if r.cancelled else "paid" if got >= r.amount else "overdue" if r.due_date < today else "due"
        out.append({"id": r.id, "quote_id": r.quote_id, "patient_id": r.patient_id, "seq": r.seq, "due_date": r.due_date.isoformat(),
                    "amount": s(r.amount), "paid": s(got), "state": state})
    return out


@router.get("/installments")
def list_installments(state: str = "overdue", user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.view")
    today = today_of(db, user)
    rows = list(db.scalars(select(Installment).where(Installment.tenant_id == user.tenant_id, Installment.cancelled.is_(False),
                                                     Installment.due_date <= today + timedelta(days=7)).order_by(Installment.due_date)))
    view = [x for x in installments_view(db, user.tenant_id, rows, today) if not state or x["state"] in state.split(",")]
    pn = names(db, Patient, {x["patient_id"] for x in view})
    return [x | {"patient_name": pn.get(x["patient_id"], "")} for x in view]


# ---- patient account ----------------------------------------------------------------------------------

@router.get("/patients/{patient_id:int}/account")
def patient_account(patient_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.view")
    p = get_patient(db, user, patient_id)
    t = user.tenant_id
    invs = list(db.scalars(select(Invoice).where(Invoice.tenant_id == t, Invoice.patient_id == p.id).order_by(Invoice.id.desc())))
    paid = paid_on_invoices(db, t, [i.id for i in invs])
    pays = list(db.scalars(select(Payment).where(Payment.tenant_id == t, Payment.patient_id == p.id).order_by(Payment.id.desc())))
    methods = dict(db.execute(select(PaymentMethod.id, PaymentMethod.name).where(PaymentMethod.tenant_id == t)).all())
    quotes = list(db.scalars(select(Quote).where(Quote.tenant_id == t, Quote.patient_id == p.id).order_by(Quote.id.desc())))
    inst = list(db.scalars(select(Installment).where(Installment.tenant_id == t, Installment.patient_id == p.id)
                           .order_by(Installment.due_date, Installment.seq)))
    unbilled = db.execute(select(TreatmentItem, TreatmentPlan.title).join(TreatmentPlan, TreatmentPlan.id == TreatmentItem.plan_id).where(
        TreatmentItem.tenant_id == t, TreatmentPlan.patient_id == p.id, TreatmentItem.status == "completed",
        TreatmentItem.billed.is_(False))).all()
    rate = clinic_rate(db, user)
    clinic = db.get(Tenant, t)
    return {"patient_id": p.id, "patient_name": p.name, "balance": patient_balance(db, t, [p.id])[p.id],
            "usd_rate": str(rate) if rate else None, "tax_rate": str(clinic.tax_rate) if clinic.tax_enabled else "0",
            "invoices": [invoice_view(db, i, paid=paid.get(i.id, Decimal(0))) for i in invs],
            "payments": [payment_view(x, methods) for x in pays],
            "quotes": [quote_view(q) for q in quotes],
            "installments": installments_view(db, t, inst, today_of(db, user)),
            "plans": [{"id": pid, "title": title, "status": st} for pid, title, st in db.execute(select(TreatmentPlan.id, TreatmentPlan.title, TreatmentPlan.status).where(
                TreatmentPlan.tenant_id == t, TreatmentPlan.patient_id == p.id, TreatmentPlan.status.in_(("proposed", "accepted"))))],
            "unbilled": [{"id": it.id, "name": it.name, "tooth": it.tooth, "price": s(it.price), "currency": it.currency,
                          "plan": title, "completed_at": iso(it.completed_at)} for it, title in unbilled]}


# ---- expenses -----------------------------------------------------------------------------------------

class ExpenseInput(BaseModel):
    spent_on: date | None = None
    category: str
    description: str = Field(default="", max_length=250)
    amount: Decimal = Field(gt=0, max_digits=14, decimal_places=2)
    currency: str = "SDG"
    method_id: int | None = None


def expense_view(e: Expense) -> dict:
    return {"id": e.id, "spent_on": e.spent_on.isoformat(), "category": e.category, "description": e.description,
            "amount": s(e.amount), "method_id": e.method_id, "created_by": e.created_by, "created_at": iso(e.created_at),
            "void": e.voided_at is not None, "void_reason": e.void_reason}


@router.post("/expenses", status_code=201)
def add_expense(data: ExpenseInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.expenses")
    if data.category not in EXPENSE_CATEGORIES:
        raise HTTPException(422, {"code": "category"})
    if data.method_id:
        get_in_tenant(db, PaymentMethod, data.method_id, user)
    today = today_of(db, user)
    day = data.spent_on or today
    if day > today:
        raise HTTPException(422, {"code": "future"})
    e = Expense(tenant_id=user.tenant_id, spent_on=day, category=data.category, description=data.description.strip(),
                amount=to_sdg(data.amount, data.currency, clinic_rate(db, user)), method_id=data.method_id, created_by=user.id)
    db.add(e)
    db.flush()
    audit(db, user, "expense.add", e.id, amount=s(e.amount), category=e.category)
    db.commit()
    return expense_view(e)


@router.post("/expenses/{expense_id:int}/void")
def void_expense(expense_id: int, data: ReasonInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    require_permission(db, user, "finance.expenses")
    e = get_in_tenant(db, Expense, expense_id, user)
    if e.voided_at:
        raise HTTPException(409, {"code": "not_active"})
    e.voided_by, e.voided_at, e.void_reason = user.id, datetime.now(timezone.utc), check_reason(data.reason)
    audit(db, user, "expense.void", e.id, reason=e.void_reason)
    db.commit()
    return expense_view(e)


@router.get("/expenses")
def list_expenses(date_from: date | None = None, date_to: date | None = None, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    require_permission(db, user, "finance.expenses")
    today = today_of(db, user)
    a, b = date_from or today.replace(day=1), date_to or today
    rows = db.scalars(select(Expense).where(Expense.tenant_id == user.tenant_id, Expense.spent_on >= a, Expense.spent_on <= b)
                      .order_by(Expense.spent_on.desc(), Expense.id.desc()).limit(500))
    return [expense_view(e) for e in rows]


# ---- reports ------------------------------------------------------------------------------------------

def period(db: Session, user: User, date_from: date | None, date_to: date | None) -> tuple[date, date]:
    today = today_of(db, user)
    a, b = date_from or today.replace(day=1), date_to or today
    if b < a or (b - a).days > 400:
        raise HTTPException(422, {"code": "period"})
    return a, b


@router.get("/finance/daily")
def daily_close(day: date | None = None, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """End-of-day cash-up: confirmed money in and out per payment method and per person who received it."""
    require_permission(db, user, "finance.reports")
    d = day or today_of(db, user)
    a, b = day_bounds(db, user, d, d)
    t = user.tenant_id
    methods = dict(db.execute(select(PaymentMethod.id, PaymentMethod.name).where(PaymentMethod.tenant_id == t)).all())
    pays = list(db.scalars(select(Payment).where(Payment.tenant_id == t, Payment.created_at >= a, Payment.created_at < b)))
    by_method: dict[int, dict] = {}
    by_person: dict[int, Decimal] = {}
    for x in pays:
        row = by_method.setdefault(x.method_id, {"method_id": x.method_id, "method": methods.get(x.method_id, ""),
                                                 "in": Decimal(0), "out": Decimal(0), "expenses": Decimal(0), "pending": Decimal(0), "count": 0})
        if x.status == "confirmed":
            row["in" if x.kind == "payment" else "out"] += x.amount_sdg
            row["count"] += 1
            by_person[x.created_by] = by_person.get(x.created_by, Decimal(0)) + (x.amount_sdg if x.kind == "payment" else -x.amount_sdg)
        elif x.status == "pending":
            row["pending"] += x.amount_sdg
    for e in db.scalars(select(Expense).where(Expense.tenant_id == t, Expense.spent_on == d, Expense.voided_at.is_(None))):
        key = e.method_id or 0
        row = by_method.setdefault(key, {"method_id": e.method_id, "method": methods.get(e.method_id, ""), "in": Decimal(0),
                                         "out": Decimal(0), "expenses": Decimal(0), "pending": Decimal(0), "count": 0})
        row["expenses"] += e.amount
    people = names(db, User, by_person.keys())
    rows = [{**r, "in": s(r["in"]), "out": s(r["out"]), "expenses": s(r["expenses"]), "pending": s(r["pending"]),
             "net": s(r["in"] - r["out"] - r["expenses"])} for r in by_method.values()]
    return {"day": d.isoformat(), "methods": rows,
            "people": [{"user_id": k, "name": people.get(k, ""), "net": s(v)} for k, v in by_person.items()],
            "totals": {k: s(sum(Decimal(r[k]) for r in rows)) for k in ("in", "out", "expenses", "pending", "net")},
            "invoices_issued": db.scalar(select(func.count(Invoice.id)).where(Invoice.tenant_id == t, Invoice.issued_at >= a,
                                                                              Invoice.issued_at < b, Invoice.status != "draft")) or 0}


@router.get("/finance/summary")
def summary(date_from: date | None = None, date_to: date | None = None, user: User = Depends(current_user),
            db: Session = Depends(get_db)):
    require_permission(db, user, "finance.reports")
    d1, d2 = period(db, user, date_from, date_to)
    a, b = day_bounds(db, user, d1, d2)
    t = user.tenant_id
    tz = ZoneInfo(db.get(Tenant, t).timezone)
    invs = list(db.scalars(select(Invoice).where(Invoice.tenant_id == t, Invoice.status == "issued",
                                                 Invoice.issued_at >= a, Invoice.issued_at < b)))
    pays = list(db.scalars(select(Payment).where(Payment.tenant_id == t, Payment.status == "confirmed",
                                                 Payment.created_at >= a, Payment.created_at < b)))
    exps = list(db.scalars(select(Expense).where(Expense.tenant_id == t, Expense.voided_at.is_(None),
                                                 Expense.spent_on >= d1, Expense.spent_on <= d2)))
    days: dict[str, dict] = {}
    blank = lambda: {"invoiced": Decimal(0), "collected": Decimal(0), "expenses": Decimal(0)}  # noqa: E731
    for i in invs:
        days.setdefault(as_utc(i.issued_at).astimezone(tz).date().isoformat(), blank())["invoiced"] += i.total
    for x in pays:
        days.setdefault(as_utc(x.created_at).astimezone(tz).date().isoformat(), blank())["collected"] += x.amount_sdg if x.kind == "payment" else -x.amount_sdg
    for e in exps:
        days.setdefault(e.spent_on.isoformat(), blank())["expenses"] += e.amount
    methods = dict(db.execute(select(PaymentMethod.id, PaymentMethod.name).where(PaymentMethod.tenant_id == t)).all())
    by_method: dict[str, Decimal] = {}
    for x in pays:
        by_method[methods.get(x.method_id, "")] = by_method.get(methods.get(x.method_id, ""), Decimal(0)) + (x.amount_sdg if x.kind == "payment" else -x.amount_sdg)
    by_cat: dict[str, Decimal] = {}
    for e in exps:
        by_cat[e.category] = by_cat.get(e.category, Decimal(0)) + e.amount
    # services ranking from issued invoice lines in the period
    svc: dict[str, list] = {}
    if invs:
        for ln in db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id.in_([i.id for i in invs]))):
            row = svc.setdefault(ln.description, [0, Decimal(0)])
            row[0] += ln.qty
            row[1] += ln.amount
    # who owes money now (all time)
    owed = db.execute(select(Invoice.patient_id).where(Invoice.tenant_id == t, Invoice.status == "issued").distinct()).scalars().all()
    bal = patient_balance(db, t, owed)
    debtors = sorted(((p, Decimal(b["due"])) for p, b in bal.items() if Decimal(b["due"]) > 0), key=lambda x: -x[1])
    pn = names(db, Patient, [p for p, _ in debtors[:30]])
    collected = sum((x.amount_sdg if x.kind == "payment" else -x.amount_sdg) for x in pays)
    spent = sum(e.amount for e in exps)
    lab = db.scalar(select(func.count(Payment.id)).where(Payment.tenant_id == t, Payment.status == "pending")) or 0
    return {"from": d1.isoformat(), "to": d2.isoformat(),
            "totals": {"invoiced": s(sum(i.total for i in invs)), "discounts": s(sum(i.discount for i in invs)),
                       "tax": s(sum(i.tax_amount for i in invs)),
                       "collected": s(collected), "expenses": s(spent), "net": s(collected - spent),
                       "outstanding": s(sum(v for _, v in debtors)), "pending_count": lab, "invoices": len(invs)},
            "days": [{"day": k, **{kk: s(vv) for kk, vv in v.items()}} for k, v in sorted(days.items())],
            "methods": [{"method": k, "amount": s(v)} for k, v in sorted(by_method.items(), key=lambda x: -x[1])],
            "expense_categories": [{"category": k, "amount": s(v)} for k, v in sorted(by_cat.items(), key=lambda x: -x[1])],
            "services": [{"name": k, "count": v[0], "amount": s(v[1])} for k, v in sorted(svc.items(), key=lambda x: -x[1][1])[:15]],
            "debtors": [{"patient_id": p, "patient_name": pn.get(p, ""), "due": s(v)} for p, v in debtors[:30]]}


def rule_at(rules: list[CommissionRule], doctor_id: int, service_id: int | None, when: datetime) -> CommissionRule | None:
    """The rule valid at `when`: the newest service override (unless it was removed), else the doctor's general rule."""
    def newest(sid):
        found = None
        for r in rules:
            if r.doctor_id == doctor_id and r.service_id == sid and as_utc(r.effective_from) <= as_utc(when):
                found = r
        return found
    if service_id is not None:
        o = newest(service_id)
        if o and not o.removed:
            return o
    g = newest(None)
    return g if g and not g.removed else None


@router.get("/finance/doctor-shares")
def doctor_shares(date_from: date | None = None, date_to: date | None = None, user: User = Depends(current_user),
                  db: Session = Depends(get_db)):
    """Doctor shares by the clinic's chosen basis: 'invoiced' (issued in the period) or 'collected' (confirmed payments in
    the period, spread over the invoice's lines in proportion). Discounts are shared in proportion; lab/material cost is
    deducted first when the clinic chose so. The rule used is the one valid on the invoice's issue date.
    Doctors see only their own figures (with finance.reports)."""
    if user.role != DOCTOR:
        require_permission(db, user, "finance.reports")
    elif "finance.reports" not in user_permissions(db, user):
        raise HTTPException(403, "Permission denied")
    d1, d2 = period(db, user, date_from, date_to)
    a, b = day_bounds(db, user, d1, d2)
    t = db.get(Tenant, user.tenant_id)
    rules = list(db.scalars(select(CommissionRule).where(CommissionRule.tenant_id == t.id)
                            .order_by(CommissionRule.effective_from, CommissionRule.id)))
    # (invoice, fraction of the invoice that counts in this period)
    if t.commission_basis == "invoiced":
        parts = [(i, Decimal(1)) for i in db.scalars(select(Invoice).where(
            Invoice.tenant_id == t.id, Invoice.status == "issued", Invoice.issued_at >= a, Invoice.issued_at < b))]
    else:
        got: dict[int, Decimal] = {}
        for x in db.scalars(select(Payment).where(Payment.tenant_id == t.id, Payment.status == "confirmed",
                                                  Payment.invoice_id.is_not(None), Payment.created_at >= a, Payment.created_at < b)):
            got[x.invoice_id] = got.get(x.invoice_id, Decimal(0)) + (x.amount_sdg if x.kind == "payment" else -x.amount_sdg)
        parts = []
        for inv in db.scalars(select(Invoice).where(Invoice.id.in_(list(got) or [0]), Invoice.status == "issued")):
            if inv.total > 0:
                parts.append((inv, min(got[inv.id] / inv.total, Decimal(1))))
    docs: dict[int, dict] = {}
    for inv, frac in parts:
        ratio = ((inv.subtotal - inv.discount) / inv.subtotal) if inv.subtotal else Decimal(0)   # discount spread; tax excluded
        for ln in db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == inv.id)):
            doc = ln.doctor_id or inv.doctor_id
            if not doc or (user.role == DOCTOR and doc != user.id):
                continue
            base = ln.amount * ratio * frac
            cost = ln.cost * frac if t.commission_deduct_costs else Decimal(0)
            rule = rule_at(rules, doc, ln.service_id, inv.issued_at)
            if not rule:
                share = Decimal(0)
            elif rule.kind == "percent":
                share = max(base - cost, Decimal(0)) * rule.value / 100
            else:
                share = to_sdg(rule.value, rule.currency, inv.usd_rate or t.usd_rate) * ln.qty * frac
            row = docs.setdefault(doc, {"doctor_id": doc, "base": Decimal(0), "costs": Decimal(0), "share": Decimal(0),
                                        "lines": 0, "no_rule": 0, "items": []})
            row["base"] += base
            row["costs"] += cost
            row["share"] += share
            row["lines"] += 1
            row["no_rule"] += 0 if rule else 1
            if len(row["items"]) < 200:
                row["items"].append({"invoice": f"INV-{inv.number:06d}", "invoice_id": inv.id, "description": ln.description,
                                     "base": s(base), "share": s(share),
                                     "rule": f"{rule.value}%" if rule and rule.kind == "percent" else (f"{rule.value} {rule.currency}" if rule else "")})
    dn = names(db, User, docs.keys())
    return {"from": d1.isoformat(), "to": d2.isoformat(), "basis": t.commission_basis, "deduct_costs": t.commission_deduct_costs,
            "doctors": [{**r, "name": dn.get(k, ""), "base": s(r["base"]), "costs": s(r["costs"]), "share": s(r["share"])}
                        for k, r in docs.items()]}


@router.get("/public/quote/{token}/logo")
def public_quote_logo(token: str, db: Session = Depends(get_db)):
    q = quote_for_link(db, token)
    clinic = db.get(Tenant, q.tenant_id)
    if not clinic.logo:
        raise HTTPException(404, "Record not found")
    return Response(clinic.logo, media_type=clinic.logo_type or "image/png", headers={"X-Content-Type-Options": "nosniff"})


class TaxInput(BaseModel):
    enabled: bool
    rate: Decimal = Field(default=Decimal(0), ge=0, le=100, max_digits=5, decimal_places=2)
    name: str = Field(default="", max_length=40)
    number: str = Field(default="", max_length=60)


def tax_view(t: Tenant) -> dict:
    return {"enabled": t.tax_enabled, "rate": str(t.tax_rate), "name": t.tax_name, "number": t.tax_number}


@router.get("/clinic/tax")
def get_tax(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return tax_view(db.get(Tenant, user.tenant_id))


@router.post("/clinic/tax")
def set_tax(data: TaxInput, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Owner only. Applies to invoices and quotes made from now on; old ones keep the rate they used."""
    if user.role != OWNER:
        raise HTTPException(403, "Permission denied")
    t = db.get(Tenant, user.tenant_id)
    before = tax_view(t)
    t.tax_enabled, t.tax_rate, t.tax_name, t.tax_number = data.enabled, data.rate, data.name.strip(), data.number.strip()
    audit(db, user, "clinic.tax", None, before=before, after=tax_view(t))
    db.commit()
    return tax_view(t)


@router.get("/patients/{patient_id:int}/statement")
def statement(patient_id: int, date_from: date | None = None, date_to: date | None = None, user: User = Depends(current_user),
              db: Session = Depends(get_db)):
    """Patient statement: every issued invoice (+), confirmed payment (−) and refund (+) in order with a running
    balance. Voided documents are listed for the record but do not move the balance."""
    require_permission(db, user, "finance.view")
    p = get_patient(db, user, patient_id)
    t = user.tenant_id
    tz = ZoneInfo(db.get(Tenant, t).timezone)
    rows = []
    for i in db.scalars(select(Invoice).where(Invoice.tenant_id == t, Invoice.patient_id == p.id, Invoice.status != "draft")):
        rows.append({"at": i.issued_at, "kind": "invoice", "code": f"INV-{i.number:06d}", "amount": i.total,
                     "counts": i.status == "issued", "note": i.void_reason})
    methods = dict(db.execute(select(PaymentMethod.id, PaymentMethod.name).where(PaymentMethod.tenant_id == t)).all())
    for x in db.scalars(select(Payment).where(Payment.tenant_id == t, Payment.patient_id == p.id)):
        rows.append({"at": x.created_at, "kind": x.kind, "code": f"RCT-{x.number:06d}", "amount": x.amount_sdg,
                     "counts": x.status == "confirmed", "note": methods.get(x.method_id, "") if x.status in ("confirmed", "pending") else x.void_reason or x.reject_reason,
                     "status": x.status})
    rows.sort(key=lambda r: as_utc(r["at"]))
    balance, opening, out = Decimal(0), None, []
    for r in rows:
        day = as_utc(r["at"]).astimezone(tz).date()
        delta = (r["amount"] if r["kind"] in ("invoice", "refund") else -r["amount"]) if r["counts"] else Decimal(0)
        if date_from and day < date_from:
            balance += delta
            continue
        if date_to and day > date_to:
            continue
        if opening is None:
            opening = balance
        balance += delta
        out.append({"day": day.isoformat(), "kind": r["kind"], "code": r["code"], "amount": s(r["amount"]),
                    "counts": r["counts"], "status": r.get("status", "issued" if r["counts"] else "void"), "note": r["note"],
                    "balance": s(balance)})
    clinic = db.get(Tenant, t)
    return {"patient_name": p.name, "patient_phone": p.phone, "opening": s(opening if opening is not None else balance),
            "closing": s(balance), "rows": out, "from": date_from.isoformat() if date_from else None,
            "to": date_to.isoformat() if date_to else None, "tax_number": clinic.tax_number}


@router.get("/finance/performance")
def performance(date_from: date | None = None, date_to: date | None = None, user: User = Depends(current_user),
                db: Session = Depends(get_db)):
    """Doctor performance and attendance in a period: visits completed, no-shows, cancellations, revenue invoiced
    (lines done by the doctor, after discount, without tax) and the clinic's no-show rate. Counts only, no patient data."""
    require_permission(db, user, "finance.reports")
    from app.models import Appointment
    d1, d2 = period(db, user, date_from, date_to)
    a, b = day_bounds(db, user, d1, d2)
    t = user.tenant_id
    visits = db.execute(select(Appointment.doctor_id, Appointment.status, func.count(Appointment.id)).where(
        Appointment.tenant_id == t, Appointment.start >= a, Appointment.start < b).group_by(Appointment.doctor_id, Appointment.status)).all()
    docs: dict[int, dict] = {}
    for doc, status, n in visits:
        row = docs.setdefault(doc, {"completed": 0, "no_show": 0, "cancelled": 0, "booked": 0, "revenue": Decimal(0)})
        row["booked"] += n
        if status in ("completed", "no_show", "cancelled"):
            row[status] += n
    invs = list(db.scalars(select(Invoice).where(Invoice.tenant_id == t, Invoice.status == "issued", Invoice.issued_at >= a,
                                                 Invoice.issued_at < b)))
    for inv in invs:
        ratio = ((inv.subtotal - inv.discount) / inv.subtotal) if inv.subtotal else Decimal(0)
        for ln in db.scalars(select(InvoiceLine).where(InvoiceLine.invoice_id == inv.id)):
            doc = ln.doctor_id or inv.doctor_id
            if doc:
                docs.setdefault(doc, {"completed": 0, "no_show": 0, "cancelled": 0, "booked": 0, "revenue": Decimal(0)})["revenue"] += ln.amount * ratio
    dn = names(db, User, docs.keys())
    total = {k: sum(r[k] for r in docs.values()) for k in ("completed", "no_show", "cancelled", "booked")}
    finished = total["completed"] + total["no_show"]
    return {"from": d1.isoformat(), "to": d2.isoformat(), "totals": total,
            "no_show_rate": round(100 * total["no_show"] / finished, 1) if finished else None,
            "doctors": sorted(({"doctor_id": k, "name": dn.get(k, ""), **{x: r[x] for x in ("completed", "no_show", "cancelled", "booked")},
                                "revenue": s(r["revenue"]),
                                "no_show_rate": round(100 * r["no_show"] / (r["completed"] + r["no_show"]), 1) if r["completed"] + r["no_show"] else None}
                               for k, r in docs.items() if k), key=lambda r: -Decimal(r["revenue"]))}

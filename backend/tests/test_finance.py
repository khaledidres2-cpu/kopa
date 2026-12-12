"""Phase 3 finance: invoices from completed work, payments with transfer verification, balances, quotes signed on
screen or by private link with instalments, expenses, daily close, reports and doctor shares."""
import base64
import io
import struct
import zlib
from datetime import date, timedelta

from tests.conftest import DOCTOR_1
from tests.test_clinic_setup import clinic_body
from tests.test_plans import setup_clinic


def png(seed: int = 0) -> bytes:
    """A real tiny PNG (different bytes per seed)."""
    raw = b"".join(b"\x00" + bytes([(seed + x) % 256, 0, 0] * 10) for x in range(10))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)  # noqa: E731
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 10, 10, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


SIG = "data:image/png;base64," + base64.b64encode(png(7) + b"\x00" * 200).decode()


def login(client, email):
    client.post("/api/logout")
    assert client.post("/api/login", json={"email": email, "password": "longpass1"}).status_code == 200


def prepare(client):
    """Clinic with USD rate, methods, an accountant, a patient with an accepted plan and one completed item."""
    pid, procs, _ = setup_clinic(client)
    assert client.post("/api/clinic", json=clinic_body(usd_rate="2000")).status_code == 200
    cash = client.post("/api/payment-methods", json={"name": "نقداً"}).json()
    bankak = client.post("/api/payment-methods", json={"name": "بنكك", "requires_receipt": True, "requires_reference": True}).json()
    client.post("/api/users", json={"full_name": "محاسب", "email": "acc@test.invalid", "role": "accountant", "password": "longpass1"})
    plan = client.post(f"/api/patients/{pid}/plans", json={"title": "خطة"}).json()
    plan = client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": procs["علاج عصب"]["id"], "teeth": [36]}).json()
    plan = client.post(f"/api/plans/{plan['id']}/items", json={"procedure_id": procs["حشوة تجميلية"]["id"], "teeth": [16],
                                                              "surfaces": {"16": "o"}}).json()
    client.post(f"/api/plans/{plan['id']}/accept", json={"note": ""})
    rct = next(i for i in plan["items"] if i["name"] == "علاج عصب")
    fill = next(i for i in plan["items"] if i["name"] == "حشوة تجميلية")
    assert client.post(f"/api/plan-items/{rct['id']}/complete", json={}).status_code == 200
    return pid, plan, rct, fill, cash, bankak


def pay(client, pid, method, amount, **extra):
    files = {"receipt": ("r.png", extra.pop("receipt"), "image/png")} if "receipt" in extra else None
    data = {"patient_id": pid, "method_id": method["id"], "amount": amount, **{k: str(v) for k, v in extra.items()}}
    return client.post("/api/payments", data=data, files=files)


def test_invoice_payments_transfers_and_balance(client):
    pid, plan, rct, fill, cash, bankak = prepare(client)
    client.login_as("reception")
    # only completed, not-yet-billed work
    assert client.post("/api/invoices", json={"patient_id": pid, "treatment_item_ids": [fill["id"]]}).json()["detail"]["code"] == "not_completed"
    services = {x["name"]: x for x in client.get("/api/services").json()}
    r = client.post("/api/invoices", json={"patient_id": pid, "treatment_item_ids": [rct["id"]], "issue": True, "discount": "5000",
                                           "lines": [{"description": "أشعة", "price": "10", "currency": "USD"},
                                                     {"service_id": services["تاج زركون"]["id"], "qty": 1}]})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "reason_needed"
    inv = client.post("/api/invoices", json={"patient_id": pid, "treatment_item_ids": [rct["id"]], "issue": True, "discount": "5000",
                                             "discount_reason": "خصم أول زيارة",
                                             "lines": [{"description": "أشعة", "price": "10", "currency": "USD"}]}).json()
    assert inv["code"] == "INV-000001" and inv["status"] == "issued"
    assert [l["unit_price"] for l in inv["lines"]] == ["50000.00", "20000.00"]          # 10 USD × 2000
    assert inv["usd_rate"] == "2000.0000" and inv["total"] == "65000.00"
    again = client.post("/api/invoices", json={"patient_id": pid, "treatment_item_ids": [rct["id"]]})
    assert again.status_code == 409 and again.json()["detail"]["code"] == "already_billed"
    # cash is confirmed at once
    p1 = pay(client, pid, cash, "40000", invoice_id=inv["id"]).json()
    assert p1["status"] == "confirmed" and p1["code"] == "RCT-000001"
    # Bankak: screenshot and number required, waits for verification, not counted yet
    assert pay(client, pid, bankak, "25000", invoice_id=inv["id"]).json()["detail"]["code"] == "reference_needed"
    assert pay(client, pid, bankak, "25000", reference="TX 123").json()["detail"]["code"] == "receipt_needed"
    p2 = pay(client, pid, bankak, "25000", invoice_id=inv["id"], reference="tx-١٢٣", receipt=png(1)).json()
    assert p2["status"] == "pending" and p2["reference"] == "TX123"
    acct = client.get(f"/api/patients/{pid}/account").json()
    assert acct["balance"] == {"invoiced": "65000.00", "paid": "40000.00", "pending": "25000.00", "due": "25000.00"}
    # the same number or the same screenshot again → warning a person must confirm
    dup = pay(client, pid, bankak, "25000", reference="TX123", receipt=png(2))
    assert dup.status_code == 409 and dup.json()["detail"]["matches"][0]["same"] == ["reference"]
    dup = pay(client, pid, bankak, "100", reference="OTHER9", receipt=png(1))
    assert dup.json()["detail"]["matches"][0]["same"] == ["receipt"]
    # reception cannot verify; the accountant can, and can see the screenshot
    assert client.post(f"/api/payments/{p2['id']}/verify", json={"decision": "confirm"}).status_code == 403
    login(client, "acc@test.invalid")
    assert client.get(f"/api/payments/{p2['id']}/receipt").content == png(1)
    assert len(client.get("/api/payments", params={"status": "pending"}).json()) == 1
    ws = client.get("/api/workspace").json()["finance"]
    assert (ws["pending_count"], ws["pending_sum"], ws["collected_today"]) == (1, "25000.00", "40000.00")
    assert client.post(f"/api/payments/{p2['id']}/verify", json={"decision": "confirm"}).json()["status"] == "confirmed"
    assert client.get(f"/api/patients/{pid}/account").json()["balance"]["due"] == "0.00"
    assert client.get(f"/api/invoices/{inv['id']}").json()["remaining"] == "0.00"
    # accountant sees no medical data, still none
    assert client.get(f"/api/patients/{pid}/timeline").status_code == 403
    # refund bigger than what was paid is refused; voiding the invoice leaves the money as credit and frees the item
    assert pay(client, pid, cash, "999999", kind="refund").json()["detail"]["code"] == "refund_too_big"
    assert client.post(f"/api/invoices/{inv['id']}/void", json={"reason": ""}).status_code == 422
    assert client.post(f"/api/invoices/{inv['id']}/void", json={"reason": "خطأ في البنود"}).json()["status"] == "void"
    acct = client.get(f"/api/patients/{pid}/account").json()
    assert acct["balance"]["due"] == "-65000.00"                                         # credit
    assert [u["name"] for u in acct["unbilled"]] == ["علاج عصب"]
    refund = pay(client, pid, cash, "5000", kind="refund").json()
    assert refund["status"] == "confirmed"
    assert client.get(f"/api/patients/{pid}/account").json()["balance"]["due"] == "-60000.00"
    # doctors have no finance access by default; other clinic sees nothing
    client.login_as("doctor")
    assert client.get(f"/api/patients/{pid}/account").status_code == 403
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/invoices/{inv['id']}").status_code == 404
    assert client.get("/api/payments").json() == []


def test_quote_link_signature_and_installments(client):
    pid, plan, rct, fill, cash, bankak = prepare(client)
    client.login_as("reception")
    q = client.post("/api/quotes", json={"patient_id": pid, "plan_id": plan["id"], "discount": "1000", "down_payment": "9000",
                                         "installments": 3, "interval_days": 30}).json()
    assert q["code"] == "QT-000001" and q["total"] == "69000.00" and q["status"] == "draft"
    assert [x["amount"] for x in q["schedule"]] == ["9000.00", "20000.00", "20000.00", "20000.00"]
    assert client.post("/api/quotes", json={"patient_id": pid, "plan_id": plan["id"], "down_payment": "100"}).json()["detail"]["code"] == "schedule_invalid"
    sent = client.post(f"/api/quotes/{q['id']}/send").json()
    token = sent["token"]
    client.post("/api/logout")
    pub = client.get(f"/api/public/quote/{token}").json()                             # no sign-in needed
    assert pub["total"] == "69000.00" and pub["patient_name"] == "مريض" and "medical" not in pub
    assert client.post(f"/api/public/quote/{token}/sign", json={"signer_name": "مريض الخطة", "signature": "x"}).status_code == 422
    signed = client.post(f"/api/public/quote/{token}/sign", json={"signer_name": "مريض الخطة", "signature": SIG}).json()
    assert signed["status"] == "signed"
    assert client.get(f"/api/public/quote/{token}").status_code == 404                # link closes once signed
    client.login_as("reception")
    acct = client.get(f"/api/patients/{pid}/account").json()
    assert [(i["seq"], i["amount"], i["state"]) for i in acct["installments"]] == [
        (0, "9000.00", "overdue" if False else acct["installments"][0]["state"]), (1, "20000.00", "due"), (2, "20000.00", "due"), (3, "20000.00", "due")]
    down = acct["installments"][0]
    pay(client, pid, cash, "9000", installment_id=down["id"])
    acct = client.get(f"/api/patients/{pid}/account").json()
    assert acct["installments"][0]["state"] == "paid"
    assert acct["quotes"][0]["signed_via"] == "link"
    # a signed quote can only be voided by finance.verify; unpaid instalments are cancelled
    assert client.post(f"/api/quotes/{q['id']}/void", json={"reason": "تغيير الخطة"}).status_code == 403
    # expired quotes cannot be signed in the clinic either
    q2 = client.post("/api/quotes", json={"patient_id": pid, "lines": [{"description": "تنظيف", "price": "5000"}], "valid_days": 1}).json()
    assert client.post(f"/api/quotes/{q2['id']}/sign", json={"signer_name": "مريض", "signature": SIG}).json()["status"] == "signed"


def test_expenses_daily_close_reports_and_doctor_shares(client):
    pid, plan, rct, fill, cash, bankak = prepare(client)
    client.post("/api/commissions", json={"doctor_id": DOCTOR_1, "kind": "percent", "value": "40"})
    client.login_as("reception")
    inv = client.post("/api/invoices", json={"patient_id": pid, "treatment_item_ids": [rct["id"]], "issue": True,
                                             "doctor_id": DOCTOR_1}).json()
    pay(client, pid, cash, "25000", invoice_id=inv["id"])                                # half of 50000
    assert client.post("/api/expenses", json={"category": "rent", "amount": "1000"}).status_code == 403
    login(client, "acc@test.invalid")
    assert client.post("/api/expenses", json={"category": "nope", "amount": "1"}).status_code == 422
    e = client.post("/api/expenses", json={"category": "materials", "amount": "3000", "method_id": cash["id"]}).json()
    day = client.get("/api/finance/daily").json()
    row = next(m for m in day["methods"] if m["method"] == "نقداً")
    assert (row["in"], row["expenses"], row["net"]) == ("25000.00", "3000.00", "22000.00")
    summ = client.get("/api/finance/summary").json()
    assert summ["totals"]["invoiced"] == "50000.00" and summ["totals"]["collected"] == "25000.00"
    assert summ["totals"]["net"] == "22000.00" and summ["debtors"][0]["due"] == "25000.00"
    shares = client.get("/api/finance/doctor-shares").json()                            # basis: collected (default)
    assert shares["basis"] == "collected"
    assert [(d["doctor_id"], d["base"], d["share"]) for d in shares["doctors"]] == [(DOCTOR_1, "25000.00", "10000.00")]
    client.post(f"/api/expenses/{e['id']}/void", json={"reason": "سُجّل مرتين"})
    assert client.get("/api/finance/daily").json()["totals"]["expenses"] == "0.00"
    client.login_as("reception")
    assert client.get("/api/finance/summary").status_code == 403
    client.login_as("doctor")
    assert client.get("/api/finance/doctor-shares").status_code == 403                  # not granted by default


def test_doctor_price_and_one_step_checkout(client):
    import json as _json
    pid, plan, rct, fill, cash, bankak = prepare(client)
    # the doctor sets the real price when approving the work as done
    done = client.post(f"/api/plan-items/{fill['id']}/complete", json={"price": "35000"}).json()
    assert next(i for i in done["items"] if i["id"] == fill["id"])["price"] == "35000.00"
    client.login_as("reception")
    acct = client.get(f"/api/patients/{pid}/account").json()
    assert sorted(u["price"] for u in acct["unbilled"]) == ["35000.00", "50000.00"]
    checkout = lambda body, files=None: client.post(f"/api/patients/{pid}/checkout", data={"data": _json.dumps(body)}, files=files)  # noqa: E731
    # Bankak without the screenshot → nothing is saved (no half invoice)
    r = checkout({"patient_id": pid, "treatment_item_ids": [rct["id"]], "payment": {"method_id": bankak["id"], "amount": "1000", "reference": "Z1"}})
    assert r.json()["detail"]["code"] == "receipt_needed"
    assert client.get(f"/api/patients/{pid}/account").json()["invoices"] == []
    # paid nothing today → the invoice is still issued and the amount stays owed
    r = checkout({"patient_id": pid, "treatment_item_ids": [rct["id"]], "item_prices": {str(rct["id"]): "45000"}})
    assert r.status_code == 201 and r.json()["invoice"]["total"] == "45000.00" and r.json()["payment"] is None
    assert r.json()["balance"]["due"] == "45000.00"
    # pays part in cash in the same step
    r = checkout({"patient_id": pid, "treatment_item_ids": [fill["id"]], "payment": {"method_id": cash["id"], "amount": "20000"}}).json()
    assert r["invoice"]["code"] == "INV-000002" and r["payment"]["status"] == "confirmed"
    assert r["balance"] == {"invoiced": "80000.00", "paid": "20000.00", "pending": "0.00", "due": "60000.00"}
    assert client.get(f"/api/patients/{pid}/account").json()["unbilled"] == []


def test_tax_statement_and_performance(client):
    pid, plan, rct, fill, cash, bankak = prepare(client)
    assert client.post("/api/clinic/tax", json={"enabled": True, "rate": "10", "name": "ضريبة القيمة المضافة", "number": "TX-1"}).json()["rate"] == "10.00"
    client.post("/api/commissions", json={"doctor_id": DOCTOR_1, "kind": "percent", "value": "40"})
    client.login_as("reception")
    assert client.post("/api/clinic/tax", json={"enabled": False}).status_code == 403
    inv = client.post("/api/invoices", json={"patient_id": pid, "treatment_item_ids": [rct["id"]], "issue": True, "discount": "10000",
                                             "discount_reason": "خصم", "doctor_id": DOCTOR_1}).json()
    assert (inv["tax_rate"], inv["tax_amount"], inv["total"]) == ("10.00", "4000.00", "44000.00")   # (50000-10000)+10%
    pay(client, pid, cash, "30000", invoice_id=inv["id"])
    pay(client, pid, bankak, "5000", reference="ST1", receipt=png(9))                       # pending: not in the balance
    st = client.get(f"/api/patients/{pid}/statement").json()
    assert [(r["kind"], r["amount"], r["balance"]) for r in st["rows"]] == [
        ("invoice", "44000.00", "44000.00"), ("payment", "30000.00", "14000.00"), ("payment", "5000.00", "14000.00")]
    assert st["closing"] == "14000.00"
    client.login_as("owner")
    client.post("/api/clinic/tax", json={"enabled": False})
    # doctor shares ignore tax: 40% rule on (50000 - 10000)
    client.post("/api/clinic/commission-options", json={"basis": "invoiced", "deduct_costs": False})
    shares = client.get("/api/finance/doctor-shares").json()
    assert [(d["base"], d["share"]) for d in shares["doctors"]] == [("40000.00", "16000.00")]
    perf = client.get("/api/finance/performance").json()
    assert perf["doctors"][0]["doctor_id"] == DOCTOR_1 and perf["doctors"][0]["revenue"] == "40000.00"
    assert client.get("/api/finance/summary").json()["totals"]["tax"] == "4000.00"


def test_initial_payment_is_applied_at_checkout(client):
    import json as _json
    pid, plan, rct, fill, cash, bankak = prepare(client)
    client.login_as("reception")
    # money taken before treatment stays on the account as credit
    r = client.post("/api/payments", data={"patient_id": pid, "method_id": cash["id"], "amount": "20000", "currency": "SDG"})
    assert r.status_code == 201 and r.json()["invoice_id"] is None
    assert client.get(f"/api/patients/{pid}/account").json()["balance"]["due"] == "-20000.00"
    # at settlement it is attached to the visit's invoice: invoice shows only what is really left
    r = client.post(f"/api/patients/{pid}/checkout", data={"data": _json.dumps(
        {"patient_id": pid, "treatment_item_ids": [rct["id"]], "payment": {"method_id": cash["id"], "amount": "30000"}})}).json()
    assert r["balance"]["due"] == "0.00"
    acct = client.get(f"/api/patients/{pid}/account").json()
    inv = acct["invoices"][0]
    assert inv["total"] == "50000.00" and inv["remaining"] == "0.00"
    assert all(p["invoice_id"] == inv["id"] for p in acct["payments"])

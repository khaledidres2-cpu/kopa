"""Setup wizard data: clinic profile, logo, payment methods, services (with Excel), doctor shares."""
import base64
import io

from openpyxl import Workbook, load_workbook

from tests.conftest import DOCTOR_1, DOCTOR_B_1

HOURS = {d: ["09:00", "17:00"] for d in ("sat", "sun", "mon", "tue", "wed", "thu")} | {"fri": None}
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def clinic_body(**extra):
    return {"name": "عيادة كوبا", "address": "الخرطوم", "phone": "0912345678", "working_hours": HOURS,
            "usd_enabled": True, "usd_rate": "2500.5", **extra}


def xlsx(rows):
    wb = Workbook()
    for row in rows:
        wb.active.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return base64.b64encode(buf.getvalue()).decode()


def test_clinic_profile_owner_only(client):
    client.login_as("owner")
    assert client.get("/api/me").json()["setup_completed"] is False
    r = client.post("/api/clinic", json=clinic_body())
    assert r.status_code == 200 and r.json()["usd_rate"] == "2500.5000" and r.json()["working_hours"]["fri"] is None
    assert client.post("/api/clinic", json=clinic_body(usd_rate=None)).status_code == 422          # rate needed for USD
    assert client.post("/api/clinic", json=clinic_body(usd_enabled=False, usd_rate=None)).status_code == 200
    bad = dict(HOURS, sat=["17:00", "09:00"])
    assert client.post("/api/clinic", json=clinic_body(working_hours=bad)).status_code == 422
    assert client.post("/api/clinic/setup-complete").status_code == 200
    assert client.get("/api/me").json()["setup_completed"] is True
    client.login_as("reception")
    assert client.get("/api/clinic").json()["name"] == "عيادة كوبا"                              # staff can read
    assert client.post("/api/clinic", json=clinic_body()).status_code == 403
    client.login_as("owner", clinic=2)
    assert client.get("/api/clinic").json()["name"] == "Clinic 2"


def test_logo_checks_real_file_type(client):
    client.login_as("owner")
    good = "data:image/png;base64," + base64.b64encode(PNG).decode()
    fake = "data:image/png;base64," + base64.b64encode(b"<script>alert(1)</script>").decode()
    assert client.post("/api/clinic/logo", json={"data_url": fake}).status_code == 422
    assert client.post("/api/clinic/logo", json={"data_url": good}).status_code == 200
    r = client.get("/api/clinic/logo")
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content == PNG
    client.login_as("owner", clinic=2)
    assert client.get("/api/clinic/logo").status_code == 404                                     # not shared


def test_payment_methods(client):
    client.login_as("owner")
    m = client.post("/api/payment-methods", json={"name": "بنكك"})
    assert m.status_code == 201
    assert client.post("/api/payment-methods", json={"name": "بنكك"}).status_code == 409
    assert client.post(f"/api/payment-methods/{m.json()['id']}", json={"name": "بنكك", "active": False}).json()["active"] is False
    client.login_as("reception")
    assert len(client.get("/api/payment-methods").json()) == 1
    assert client.post("/api/payment-methods", json={"name": "x"}).status_code == 403
    client.login_as("owner", clinic=2)
    assert client.get("/api/payment-methods").json() == []
    assert client.post(f"/api/payment-methods/{m.json()['id']}", json={"name": "hack"}).status_code == 404


def test_services_manual(client):
    client.login_as("owner")
    s = client.post("/api/services", json={"name": "حشوة", "price": "15000", "currency": "SDG", "cost": "2000"})
    assert s.status_code == 201 and s.json()["price"] == "15000.00"
    assert client.post("/api/services", json={"name": "حشوة", "price": "1"}).status_code == 409
    assert client.post("/api/services", json={"name": "x", "price": "-5"}).status_code == 422
    assert client.post("/api/services", json={"name": "x", "price": "5", "currency": "EUR"}).status_code == 422
    sid = s.json()["id"]
    assert client.post(f"/api/services/{sid}", json={"name": "حشوة تجميلية", "price": "18000"}).json()["name"] == "حشوة تجميلية"
    client.login_as("doctor")
    assert [x["name"] for x in client.get("/api/services").json()] == ["حشوة تجميلية"]
    assert client.post(f"/api/services/{sid}", json={"name": "x", "price": "1"}).status_code == 403
    client.login_as("owner", clinic=2)
    assert client.get("/api/services").json() == []
    assert client.post(f"/api/services/{sid}", json={"name": "x", "price": "1"}).status_code == 404


def test_services_excel_import(client):
    client.login_as("owner")
    template = client.get("/api/services/template")
    assert template.status_code == 200
    header = [c.value for c in next(load_workbook(io.BytesIO(template.content)).active.iter_rows(max_row=1))]
    assert header[0] == "الخدمة"
    # the template itself imports cleanly
    assert client.post("/api/services/import", json={"file_base64": base64.b64encode(template.content).decode()}).json() == {"created": 2, "updated": 0}

    # a file with problems saves nothing and lists every problem by row
    bad = xlsx([["الخدمة", "السعر", "العملة"], ["تنظيف", "abc", "SDG"], ["خلع", 5000, "EUR"], ["خلع", 5000, "SDG"], ["تقويم", 900, "USD"]])
    r = client.post("/api/services/import", json={"file_base64": bad})
    assert r.status_code == 422
    assert [(e["row"], e["problem"]) for e in r.json()["detail"]["errors"]] == [(2, "price"), (3, "currency")]
    assert len(client.get("/api/services").json()) == 2

    # English headers, update of an existing service by name
    good = xlsx([["Service", "Price", "Currency"], ["تاج زيركون", "200", "USD"], ["تنظيف", "8,000", ""]])
    assert client.post("/api/services/import", json={"file_base64": good}).json() == {"created": 1, "updated": 1}
    prices = {s["name"]: (s["price"], s["currency"]) for s in client.get("/api/services").json()}
    assert prices["تاج زيركون"] == ("200.00", "USD") and prices["تنظيف"] == ("8000.00", "SDG")

    assert client.post("/api/services/import", json={"file_base64": base64.b64encode(b"not excel").decode()}).status_code == 422
    assert client.post("/api/services/import", json={"file_base64": xlsx([["Name only"], ["x"]])}).json()["detail"]["code"] == "missing_columns"
    client.login_as("reception")
    assert client.post("/api/services/import", json={"file_base64": good}).status_code == 403


def test_doctor_shares_history_and_rules(client):
    client.login_as("owner")
    sid = client.post("/api/services", json={"name": "زراعة", "price": "500", "currency": "USD"}).json()["id"]
    assert client.post("/api/commissions", json={"doctor_id": DOCTOR_1, "kind": "percent", "value": "30"}).status_code == 201
    assert client.post("/api/commissions", json={"doctor_id": DOCTOR_1, "kind": "percent", "value": "35"}).status_code == 201
    assert client.post("/api/commissions", json={"doctor_id": DOCTOR_1, "service_id": sid, "kind": "fixed",
                                                 "value": "100", "currency": "USD"}).status_code == 201
    assert client.post("/api/commissions", json={"doctor_id": DOCTOR_B_1, "kind": "percent", "value": "120"}).status_code == 422
    assert client.post("/api/commissions", json={"doctor_id": 112, "kind": "percent", "value": "10"}).status_code == 422  # reception

    current = {(r["doctor_id"], r["service_id"]): r for r in client.get("/api/commissions").json()}
    assert current[(DOCTOR_1, None)]["value"] == "35.00" and current[(DOCTOR_1, sid)]["kind"] == "fixed"
    assert len(client.get("/api/commissions/history").json()) == 3          # old 30% kept in history

    assert client.post("/api/commissions/remove-override", json={"doctor_id": DOCTOR_1, "service_id": sid}).status_code == 200
    assert (DOCTOR_1, sid) not in {(r["doctor_id"], r["service_id"]) for r in client.get("/api/commissions").json()}

    r = client.post("/api/clinic/commission-options", json={"basis": "invoiced", "deduct_costs": True})
    assert r.json()["commission_basis"] == "invoiced" and r.json()["commission_deduct_costs"] is True
    assert client.post("/api/clinic/commission-options", json={"basis": "whatever", "deduct_costs": True}).status_code == 422
    assert any(a["action"] == "commission.set" for a in client.get("/api/audit").json())

    client.login_as("doctor")
    assert client.get("/api/commissions").status_code == 403               # doctors don't edit shares
    client.login_as("owner", clinic=2)
    assert client.get("/api/commissions").json() == []
    assert client.post("/api/commissions", json={"doctor_id": DOCTOR_1, "kind": "percent", "value": "1"}).status_code == 404


def test_transfer_methods_can_require_notice_and_number(client, app):
    from sqlalchemy.orm import Session
    from app.routers.clinic import create_default_payment_methods
    with Session(app.state.engine, info={"bypass_tenant": True}) as db:
        create_default_payment_methods(db, 1)
        db.commit()
    client.login_as("owner")
    methods = {m["name"]: m for m in client.get("/api/payment-methods").json()}
    assert methods["بنكك"]["requires_receipt"] and methods["بنكك"]["requires_reference"]
    assert not methods["نقداً"]["requires_receipt"]
    m = client.post("/api/payment-methods", json={"name": "فوري", "requires_receipt": True}).json()
    assert m["requires_receipt"] is True and m["requires_reference"] is False
    upd = client.post(f"/api/payment-methods/{m['id']}", json={"name": "فوري", "requires_receipt": True, "requires_reference": True}).json()
    assert upd["requires_reference"] is True


def test_services_bilingual_names(client):
    """'عربي | English' in one cell (as in the clinic's real price list) is split; tatweel removed; manual entry too."""
    client.login_as("owner")
    f = xlsx([["الخدمة", "التصنيف", "السعر", "العملة", "تكلفة المعمل والمواد"],
              ["تبطيـن طقم لين | Soft denture reline", "التركيبات | Prosthodontics", 115, "USD", 0],
              ["فحص أولي", "الفحص", 30, "USD", 0]])
    assert client.post("/api/services/import", json={"file_base64": f}).json() == {"created": 2, "updated": 0}
    s = {x["name"]: x for x in client.get("/api/services").json()}
    assert s["تبطين طقم لين"]["name_en"] == "Soft denture reline" and s["تبطين طقم لين"]["category_en"] == "Prosthodontics"
    assert s["تبطين طقم لين"]["category"] == "التركيبات" and s["فحص أولي"]["name_en"] == ""
    # re-import keeps the Arabic name as the key (price updated, no duplicate)
    f2 = xlsx([["الخدمة", "السعر", "العملة"], ["تبطين طقم لين | Soft denture reline", 120, "USD"]])
    assert client.post("/api/services/import", json={"file_base64": f2}).json() == {"created": 0, "updated": 1}
    r = client.post("/api/services", json={"name": "خلع", "name_en": "Extraction", "price": "50", "currency": "USD"})
    assert r.status_code == 201 and r.json()["name_en"] == "Extraction"

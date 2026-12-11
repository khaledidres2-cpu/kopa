"""Timeline (sources merged, corrections attached), notes corrected not edited, consents frozen + signed + locked."""
import base64
import struct
import zlib

from tests.conftest import DOCTOR_1, ROOM_1


def png(w=60, h=30):
    raw = b"".join(b"\x00" + bytes([0, 0, 0, 255]) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))  # noqa: E731
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 0)) + chunk(b"IEND", b"")
    return "data:image/png;base64," + base64.b64encode(data).decode()


def setup(client):
    client.login_as("owner")
    client.post("/api/library/starter")
    pid = client.post("/api/patients", json={"name": "مريض السجل", "confirm_not_duplicate": True}).json()["id"]
    client.post("/api/appointments", json={"patient_id": pid, "room_id": ROOM_1, "doctor_id": DOCTOR_1,
                                           "start": "2027-01-01T09:00", "allow_overlap": True})
    return pid


def test_notes_corrections_and_timeline(client):
    pid = setup(client)
    client.login_as("doctor")
    n = client.post(f"/api/patients/{pid}/notes", json={"body": "ألم على ٣٦", "tooth": 36, "client_key": "n1"}).json()
    assert client.post(f"/api/patients/{pid}/notes", json={"body": "ألم على ٣٦", "client_key": "n1"}).json()["id"] == n["id"]
    assert client.post(f"/api/notes/{n['id']}/correct", json={"body": "ألم على ٤٦", "reason": ""}).status_code == 422
    fixed = client.post(f"/api/notes/{n['id']}/correct", json={"body": "ألم على ٤٦", "reason": "خطأ في رقم السن"}).json()
    assert fixed["corrects_id"] == n["id"]
    notes = client.get(f"/api/patients/{pid}/notes").json()
    assert [(x["status"], x["body"]) for x in notes] == [("current", "ألم على ٤٦"), ("corrected", "ألم على ٣٦")]
    assert client.post(f"/api/notes/{n['id']}/correct", json={"body": "x", "reason": "مرة أخرى"}).status_code == 409
    client.post(f"/api/patients/{pid}/chart", json={"add": [{"tooth": 46, "code": "caries", "surfaces": "O", "status": "diagnosed"}]})
    client.post(f"/api/patients/{pid}/prescriptions", json={"items": [{"drug": "باراسيتامول", "dose": "عند الألم"}]})
    tl = client.get(f"/api/patients/{pid}/timeline").json()
    kinds = {e["kind"] for e in tl}
    assert {"note", "chart", "rx"} <= kinds
    corr = next(e for e in tl if e["kind"] == "note" and e["action"] == "correction")
    assert corr["reason"] == "خطأ في رقم السن" and corr["by_name"]
    assert {e["kind"] for e in client.get(f"/api/patients/{pid}/timeline", params={"kinds": "rx"}).json()} == {"rx"}
    client.login_as("doctor-b")                                         # another doctor's patient: nothing
    assert client.get(f"/api/patients/{pid}/timeline").status_code == 404
    client.login_as("owner")                                            # owner may correct; others only their own
    assert client.post(f"/api/notes/{fixed['id']}/void", json={"reason": "مكررة"}).json()["status"] == "voided"


def test_consent_prepare_sign_lock(client):
    pid = setup(client)
    consents = {i["name"]: i for i in client.get("/api/library", params={"kind": "consent"}).json()}
    tpl = consents["موافقة على الخلع"]
    client.login_as("reception")
    c = client.post(f"/api/patients/{pid}/consents", json={"template_id": tpl["id"], "procedure": "خلع ٣٨", "doctor_id": DOCTOR_1}).json()
    assert "مريض السجل" in c["body"] and "خلع ٣٨" in c["body"] and "{" not in c["body"] and len(c["body_hash"]) == 64
    bad = {"signer_name": "مريض السجل", "signature": "data:image/png;base64,AAAA", "body_hash": c["body_hash"]}
    assert client.post(f"/api/consents/{c['id']}/sign", json=bad).status_code == 422
    assert client.post(f"/api/consents/{c['id']}/sign", json={**bad, "signature": png(), "body_hash": "0" * 64}).status_code == 409
    assert client.post(f"/api/consents/{c['id']}/sign", json={**bad, "signature": png(), "signer_role": "guardian"}).status_code == 422
    s = client.post(f"/api/consents/{c['id']}/sign", json={**bad, "signature": png()}).json()
    assert s["status"] == "signed" and s["witness_name"] and s["signed_at"]
    assert client.post(f"/api/consents/{c['id']}/sign", json={**bad, "signature": png()}).status_code == 409
    assert client.post(f"/api/consents/{c['id']}/void", json={"reason": "سحب الموافقة"}).status_code == 403
    client.login_as("doctor")
    assert client.post(f"/api/consents/{c['id']}/void", json={"reason": "المريض سحب موافقته"}).json()["status"] == "voided"
    tl = client.get(f"/api/patients/{pid}/timeline", params={"kinds": "consent"}).json()
    assert tl[0]["correction"]["reason"] == "المريض سحب موافقته"
    r = client.post(f"/api/patients/{pid}/consents", json={"template_id": tpl["id"]}).json()
    assert client.post(f"/api/consents/{r['id']}/refuse", json={"reason": "يريد التفكير"}).json()["status"] == "refused"
    client.login_as("owner", clinic=2)
    assert client.get(f"/api/patients/{pid}/consents").status_code == 404

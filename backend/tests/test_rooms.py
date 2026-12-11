def test_owner_adds_room_without_code_change(client):
    client.login_as("owner")
    assert [r["name"] for r in client.get("/api/rooms").json()] == ["Room"]
    assert client.post("/api/rooms", json={"name": "  غرفة   4 "}).status_code == 201
    assert client.post("/api/rooms", json={"name": "غرفة 4"}).status_code == 409
    assert [r["name"] for r in client.get("/api/rooms").json()] == ["Room", "غرفة 4"]


def test_only_owner_adds_rooms(client):
    for role in ("doctor", "reception"):
        client.login_as(role)
        assert client.post("/api/rooms", json={"name": "Denied"}).status_code == 403

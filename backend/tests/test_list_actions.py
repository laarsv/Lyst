from conftest import make_user, sign_in
from app.services import category_service
from app.services.ollama import OllamaError


async def shopping(client):
    res = await client.post("/api/lists", json={"title": "Test", "type": "SHOPPING"})
    path = "/api/lists/" + str(res.json()["data"]["id"])
    await client.patch(path, json={"categorization_mode": "AUTO"})
    return path


async def test_categories_and_clear(client, outbox, monkeypatch):
    await make_user()
    await sign_in(client, outbox)
    calls = []

    async def predict(text, **options):
        assert options["think"] is False
        assert "Backwaren" in options["format_schema"]["properties"]["category"]["enum"]
        calls.append(text)
        if text == "Fehler":
            raise OllamaError(504, "offline")
        return {"category": "Backwaren"}

    monkeypatch.setattr(category_service, "call_text_json", predict)
    path = await shopping(client)
    url = path + "/items"
    other = await shopping(client) + "/items"

    async def add(endpoint, text):
        return (await client.post(endpoint, json={"text": text})).json()["data"]["id"]

    async def rows():
        return (await client.get(url)).json()["data"]

    first = await add(url, "Brot")
    assert (await rows())[0]["category"] == "Backwaren"
    await client.patch(f"{url}/{first}", json={"category": "Tiefkühl", "is_checked": True})
    second = await add(url, "Fehler")
    assert (await client.post(f"{url}/{second}/categorize")).status_code == 503
    assert (await client.post(f"{url}/{first}/categorize")).json()["data"]["category"] == "Tiefkühl"
    foreign = await add(other, "Brot")
    assert (await rows())[1]["category"] is None
    data = {"ids": [first, second, foreign], "checked_only": True}
    assert (await client.post(url + "/clear", json=data)).json()["data"] == [first]
    data["checked_only"] = False
    assert (await client.post(url + "/clear", json=data)).json()["data"] == [second]
    assert not await rows()
    assert len((await client.get(other)).json()["data"]) == 1
    await add(url, "brot")
    assert (await rows())[0]["category"] == "Tiefkühl"
    assert calls == ["Brot", "Fehler", "Fehler", "Brot"]
    await make_user("other@example.org")
    await sign_in(client, outbox, "other@example.org")
    assert (await client.post(url + "/clear", json=data)).status_code in (403, 404)

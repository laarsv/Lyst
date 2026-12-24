from conftest import make_user, sign_in
from app.core.database import AsyncSessionLocal
from app.models.collaborator import ListCollaborator, CollaboratorPermission


async def test_overview_previews(client, outbox):
    await make_user()
    reader = await make_user("reader@example.org")
    await sign_in(client, outbox)
    base = "/api/lists"
    async def create(title):
        res = await client.post(base, json={"title": title, "type": "CHECKLIST"})
        return res.json()["data"]["id"]

    shared = await create("Shared")
    private = await create("Private")
    url = f"{base}/{shared}"
    for i in range(5):
        await client.post(url + "/items", json={"text": str(i), "quantity": i, "unit": "kg",
                                               "is_checked": i == 0})
    await client.post(url + "/duplicate", json={"as_template": True, "template_name": "Test"})
    assert all("preview" not in row for row in (await client.get(base)).json()["data"])
    rows = (await client.get(base + "?preview=true")).json()["data"]
    cards = {row["id"]: row for row in rows}
    assert cards[private]["preview"] == []
    first = cards[shared]["preview"][0]
    assert first["quantity"] == 1 and first["unit"] == "kg"
    assert [r["text"] for r in cards[shared]["preview"]] == ["1", "2", "3"]
    templates = (await client.get(base + "/templates?preview=true")).json()["data"]
    assert len(templates) == 1 and len(templates[0]["preview"]) == 3
    patch = f"{url}/items/{first['id']}"
    assert (await client.patch(patch, json={"is_checked": True})).status_code == 200
    async with AsyncSessionLocal() as db:
        db.add(ListCollaborator(list_id=shared, user_id=reader.id, permission=CollaboratorPermission.VIEW))
        await db.commit()
    await sign_in(client, outbox, "reader@example.org")
    rows = (await client.get(base + "?preview=true")).json()["data"]
    assert len(rows) == 1 and rows[0]["id"] == shared
    assert [r["text"] for r in rows[0]["preview"]] == ["2", "3", "4"]
    assert not (await client.get(base + "/templates?preview=true")).json()["data"]
    assert (await client.patch(patch, json={"is_checked": False})).status_code == 403

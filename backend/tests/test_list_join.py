from datetime import datetime, timedelta, timezone

import pytest

from app.core.database import AsyncSessionLocal
from app.models.list import List
from tests.conftest import make_user, new_client, sign_in


@pytest.mark.parametrize("permission", ["VIEW", "EDIT"])
async def test_list_link(client, outbox, permission):
    await make_user()
    bob = await make_user("bob@example.org", "Bob")
    await sign_in(client, outbox)
    other = new_client()
    await sign_in(other, outbox, bob.email, ip="198.51.100.9")
    res = await client.post("/api/lists", json={"title": "Trip", "type": "CHECKLIST"})
    lid = res.json()["data"]["id"]
    url = f"/api/lists/{lid}"
    link = url + "/join-link"
    join = "/api/lists/join/accept"
    assert (await client.get(link)).json()["data"] is None
    invite = (await client.post(link, json={"permission": permission})).json()["data"]
    assert (await client.get(link)).json()["data"] == invite
    body = {"token": invite["token"]}
    assert (await new_client().post(join, json=body)).status_code == 401
    assert (await other.post("/api/lists/join/preview", json=body)).json()["data"]["title"] == "Trip"
    assert (await other.get(url)).status_code == 404
    assert (await client.post(join, json=body)).status_code == 200
    assert (await client.get(url + "/collaborators")).json()["data"] == []
    for _ in range(2):
        assert (await other.post(join, json=body)).status_code == 200
    detail = (await other.get(url)).json()["data"]
    assert detail["permission"] == permission and invite["token"] not in str(detail)
    assert (await other.get(link)).status_code == 404
    assert (await other.post(link, json={"permission": "EDIT"})).status_code == 404
    assert (await other.delete(link)).status_code == 404
    next_link = (await client.post(link, json={"permission": "EDIT"})).json()["data"]
    assert (await other.post(join, json=body)).status_code == 404
    body = {"token": next_link["token"]}
    assert (await other.post(join, json=body)).status_code == 200
    assert (await other.get(url)).json()["data"]["permission"] == permission
    assert (await client.delete(link)).status_code == 200
    assert (await other.post(join, json=body)).status_code == 404
    assert (await other.get(url)).status_code == 200
    expired = (await client.post(link, json={"permission": "VIEW"})).json()["data"]
    async with AsyncSessionLocal() as db:
        lst = await db.get(List, lid)
        lst.join_expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db.commit()
    assert (await other.post(join, json={"token": expired["token"]})).status_code == 404

import secrets
from datetime import timedelta

import pytest
from sqlalchemy import insert, update

from app.core.database import AsyncSessionLocal
from app.models.base import utcnow
from app.models.login import PasskeyChallenge
from app.models.user import User
from app.routers.passkeys import MAX_OPEN_LOGINS
from tests.conftest import ORIGIN, make_user, new_client, sign_in
from tests.soft_passkey import SoftPasskey


@pytest.fixture
def device() -> SoftPasskey:
    return SoftPasskey("localhost", ORIGIN)


async def add(client, device, **kwargs):
    offer = (await client.post("/api/passkeys/register/options")).json()["data"]
    body = {"challenge_id": offer["challenge_id"], "credential": device.create(offer["options"], **kwargs)}
    return await client.post("/api/passkeys/register", json=body)


async def attempt(client, device, **kwargs) -> dict:
    r = await client.post("/api/passkeys/login/options")
    assert r.status_code == 200, r.text
    offer = r.json()["data"]
    return {"challenge_id": offer["challenge_id"], "credential": device.get(offer["options"], **kwargs)}


async def test_set_up_and_sign_in_without_an_address(client, outbox, device):
    anna = await make_user()
    await sign_in(client, outbox)
    offer = (await client.post("/api/passkeys/register/options")).json()["data"]["options"]
    assert offer["authenticatorSelection"]["residentKey"] == "required"
    assert offer["authenticatorSelection"]["userVerification"] == "required"
    assert offer["rp"]["id"] == "localhost"
    assert (await add(client, device)).status_code == 201
    assert (await client.get("/api/passkeys")).json()["data"][0]["last_used_at"] is None

    guest = new_client()
    r = await guest.post("/api/passkeys/login", json=await attempt(guest, device))
    assert r.status_code == 200, r.text
    assert r.json()["data"]["user_id"] == anna.id
    assert "lyst_refresh" in guest.cookies
    guest.headers["Authorization"] = f"Bearer {r.json()['data']['access_token']}"
    assert (await guest.get("/api/me")).status_code == 200
    assert (await client.get("/api/passkeys")).json()["data"][0]["last_used_at"] is not None


async def test_user_verification_is_required(client, outbox, device):
    await make_user()
    await sign_in(client, outbox)
    assert (await add(client, device, verified=False)).status_code == 400
    assert (await add(client, device)).status_code == 201
    guest = new_client()
    r = await guest.post("/api/passkeys/login", json=await attempt(guest, device, verified=False))
    assert r.status_code == 400


async def test_challenge_works_once_and_briefly(client, outbox, device):
    await make_user()
    await sign_in(client, outbox)
    await add(client, device)
    guest = new_client()
    body = await attempt(guest, device)
    assert (await guest.post("/api/passkeys/login", json=body)).status_code == 200
    assert (await guest.post("/api/passkeys/login", json=body)).status_code == 400
    late = await attempt(guest, device)
    async with AsyncSessionLocal() as db:
        await db.execute(
            update(PasskeyChallenge)
            .where(PasskeyChallenge.id == late["challenge_id"])
            .values(expires_at=utcnow() - timedelta(seconds=1))
        )
        await db.commit()
    assert (await guest.post("/api/passkeys/login", json=late)).status_code == 400


async def test_wrong_origin_fails(client, outbox):
    await make_user()
    await sign_in(client, outbox)
    phishing = SoftPasskey("localhost", "https://evil.example")
    assert (await add(client, phishing)).status_code == 400


async def test_deactivated_account_cannot_use_its_passkey(client, outbox, device):
    anna = await make_user()
    await sign_in(client, outbox)
    await add(client, device)
    async with AsyncSessionLocal() as db:
        await db.execute(update(User).where(User.id == anna.id).values(is_active=False))
        await db.commit()
    guest = new_client()
    assert (await guest.post("/api/passkeys/login", json=await attempt(guest, device))).status_code == 400


async def test_cannot_delete_someone_elses_passkey(client, outbox, device):
    await make_user()
    await make_user("ben@example.org", "Ben")
    await sign_in(client, outbox)
    await add(client, device)
    passkey_id = (await client.get("/api/passkeys")).json()["data"][0]["id"]
    ben = new_client()
    await sign_in(ben, outbox, "ben@example.org", ip="198.51.100.8")
    assert (await ben.get("/api/passkeys")).json()["data"] == []
    assert (await ben.delete(f"/api/passkeys/{passkey_id}")).status_code == 404
    assert (await client.delete(f"/api/passkeys/{passkey_id}")).status_code == 200


async def test_management_needs_a_session(client):
    assert (await client.get("/api/passkeys")).status_code == 401
    assert (await client.post("/api/passkeys/register/options")).status_code == 401


async def test_open_sign_ins_are_capped_but_set_up_still_works(client, outbox, device):
    await make_user()
    await sign_in(client, outbox)
    expires = utcnow() + timedelta(minutes=5)
    async with AsyncSessionLocal() as db:
        await db.execute(
            insert(PasskeyChallenge),
            [
                {"id": secrets.token_urlsafe(24), "challenge": b"x", "user_id": None, "expires_at": expires}
                for _ in range(MAX_OPEN_LOGINS)
            ],
        )
        await db.commit()
    guest = new_client()
    r = await guest.post("/api/passkeys/login/options")
    assert r.status_code == 429
    assert "Code per Mail" in r.json()["detail"]
    assert (await add(client, device)).status_code == 201  # setting one up is never capped

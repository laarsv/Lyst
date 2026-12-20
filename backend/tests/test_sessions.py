"""Session cut-off: deactivation and "log out on all other devices" end old sessions for good."""
from datetime import datetime, timedelta, timezone

from jose import jwt
from sqlalchemy import update

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.core.security import create_access_token, create_refresh_token
from app.models.user import User, UserRole
from tests.conftest import make_user, new_client, sign_in


async def set_active(client_admin, user_id: int, active: bool):
    r = await client_admin.patch(f"/api/admin/users/{user_id}", json={"is_active": active})
    assert r.status_code == 200, r.text


async def test_deactivate_and_reactivate_does_not_revive_old_sessions(client, outbox):
    anna = await make_user()
    await make_user("admin@example.org", "Admin", role=UserRole.ADMIN)
    old_device = await sign_in(client, outbox)
    admin = new_client()
    await sign_in(admin, outbox, "admin@example.org", ip="198.51.100.9")

    await set_active(admin, anna.id, False)
    assert (await client.get("/api/me")).status_code in (401, 403)
    assert (await client.post("/api/auth/refresh")).status_code == 401

    await set_active(admin, anna.id, True)
    # the old access token and the old refresh cookie stay dead after re-activation
    old = new_client()
    old.headers["Authorization"] = f"Bearer {old_device['access_token']}"
    assert (await old.get("/api/me")).status_code == 401
    assert (await client.post("/api/auth/refresh")).status_code == 401
    # a fresh sign-in works again
    fresh = new_client()
    await sign_in(fresh, outbox, ip="198.51.100.10")
    assert (await fresh.get("/api/me")).status_code == 200


async def test_deactivation_also_closes_the_websocket_door(client, outbox):
    """ws.py uses the same token_still_valid check; covered here at the function level."""
    from app.core.security import decode_token, token_still_valid

    anna = await make_user()
    token = create_access_token(str(anna.id), "user")
    async with AsyncSessionLocal() as db:
        user = await db.get(User, anna.id)
        assert token_still_valid(decode_token(token), user)
        user.sessions_valid_after = datetime.now(timezone.utc) + timedelta(milliseconds=5)
        await db.commit()
        assert not token_still_valid(decode_token(token), user)


async def test_log_out_all_other_devices(client, outbox):
    await make_user()
    await sign_in(client, outbox)
    phone = new_client()
    await sign_in(phone, outbox, ip="198.51.100.11")
    assert (await phone.get("/api/me")).status_code == 200

    r = await client.post("/api/auth/logout-others")
    assert r.status_code == 200
    client.headers["Authorization"] = f"Bearer {r.json()['data']['access_token']}"

    # the other device: access token and refresh cookie both refused
    assert (await phone.get("/api/me")).status_code == 401
    assert (await phone.post("/api/auth/refresh")).status_code == 401
    # this device keeps going, with the new access token and the new refresh cookie
    assert (await client.get("/api/me")).status_code == 200
    assert (await client.post("/api/auth/refresh")).status_code == 200


async def test_log_out_others_needs_a_session(client):
    assert (await client.post("/api/auth/logout-others")).status_code == 401


async def test_tokens_from_before_the_switch_keep_working(client):
    """Old tokens carry no "sat": nobody is logged out by the deploy itself."""
    anna = await make_user()
    now = datetime.now(timezone.utc)
    legacy = jwt.encode(
        {"sub": str(anna.id), "role": "user", "type": "access", "iat": now, "exp": now + timedelta(minutes=5)},
        settings.SECRET_KEY,
        algorithm=settings.ALGORITHM,
    )
    client.headers["Authorization"] = f"Bearer {legacy}"
    assert (await client.get("/api/me")).status_code == 200
    # …until the first cut-off for that account
    async with AsyncSessionLocal() as db:
        await db.execute(update(User).where(User.id == anna.id).values(sessions_valid_after=now))
        await db.commit()
    assert (await client.get("/api/me")).status_code == 401


async def test_refresh_cookie_from_before_cut_off_is_cleared(client):
    anna = await make_user()
    client.cookies.set("lyst_refresh", create_refresh_token(str(anna.id)), path="/api/auth")
    async with AsyncSessionLocal() as db:
        await db.execute(
            update(User)
            .where(User.id == anna.id)
            .values(sessions_valid_after=datetime.now(timezone.utc) + timedelta(seconds=1))
        )
        await db.commit()
    r = await client.post("/api/auth/refresh")
    assert r.status_code == 401
    assert 'lyst_refresh=""' in r.headers.get("set-cookie", "")


async def test_password_routes_are_gone(client):
    assert (await client.post("/api/auth/login", json={"email": "a@b.de", "password": "x"})).status_code in (404, 405)
    assert (await client.post("/api/auth/reset-password/request", json={"email": "a@b.de"})).status_code in (404, 405)

"""Registration link and invite without passwords; admin-created accounts sign in by code."""
import pytest
from sqlalchemy import select

from app.core.database import AsyncSessionLocal
from app.core.security import create_invite_token
from app.email.templates import login_code_email
from app.models.registration_link import RegistrationLink
from app.models.user import User, UserRole
from tests.conftest import code_from, make_user, new_client, sign_in


async def make_link(client, outbox) -> str:
    await make_user("admin@example.org", "Admin", role=UserRole.ADMIN)
    await sign_in(client, outbox, "admin@example.org")
    r = await client.post("/api/admin/registration-links", json={"max_uses": 2})
    return r.json()["data"]["token"]


async def test_sign_up_through_link_proves_the_address_with_a_code(client, outbox):
    token = await make_link(client, outbox)
    guest = new_client()
    r = await guest.post("/api/auth/code/request", json={"email": "neu@example.org", "registration_token": token})
    assert r.status_code == 200 and outbox[-1]["to"] == "neu@example.org"
    r = await guest.post(
        "/api/auth/register",
        json={"token": token, "name": "Neu", "code_id": r.json()["data"]["code_id"], "code": code_from(outbox[-1])},
    )
    assert r.status_code == 202 and r.json()["data"] == {"pending": True}
    assert "lyst_refresh" not in guest.cookies
    assert outbox[-1]["to"] == "admin@example.org"
    assert "/admin#request-1-approve" in outbox[-1]["html"]
    async with AsyncSessionLocal() as db:
        assert not await db.scalar(select(User).where(User.email == "neu@example.org"))
    review = "/api/admin/registration-requests/1/approve"
    assert (await guest.post(review)).status_code == 401
    assert (await client.post(review)).json()["data"]["mailed"]
    assert outbox[-1]["to"] == "neu@example.org"
    assert (await client.post(review)).status_code == 409
    await sign_in(guest, outbox, "neu@example.org")
    async with AsyncSessionLocal() as db:
        link = (await db.scalars(select(RegistrationLink))).one()
        user = (await db.scalars(select(User).where(User.email == "neu@example.org"))).one()
    assert link.used_count == 1 and user.role == UserRole.USER and user.email_verified


async def test_wrong_code_creates_no_account_and_uses_nothing(client, outbox):
    token = await make_link(client, outbox)
    guest = new_client()
    r = await guest.post("/api/auth/code/request", json={"email": "neu@example.org", "registration_token": token})
    r = await guest.post(
        "/api/auth/register",
        json={"token": token, "name": "Neu", "code_id": r.json()["data"]["code_id"], "code": "999999x"},
    )
    assert r.status_code == 400
    async with AsyncSessionLocal() as db:
        assert (await db.scalars(select(RegistrationLink))).one().used_count == 0


async def test_new_address_without_link_gets_no_mail(client, outbox):
    r = await client.post("/api/auth/code/request", json={"email": "neu@example.org", "registration_token": "kaputt"})
    assert r.status_code == 200 and outbox == []


async def test_invite_signs_in_without_password(client, outbox):
    await make_user("eingeladen@example.org", "?", active=False)
    async with AsyncSessionLocal() as db:
        u = (await db.scalars(select(User).where(User.email == "eingeladen@example.org"))).one()
        u.email_verified = False
        await db.commit()
    r = await client.post("/api/auth/accept-invite", json={"token": create_invite_token("eingeladen@example.org"), "name": "Eva"})
    assert r.status_code == 200, r.text
    assert r.json()["data"]["name"] == "Eva" and "lyst_refresh" in client.cookies


async def test_old_invite_cannot_reactivate_a_blocked_account(client, outbox):
    await make_user("gesperrt@example.org", "G", active=False)  # verified + inactive = blocked by admin
    r = await client.post("/api/auth/accept-invite", json={"token": create_invite_token("gesperrt@example.org"), "name": "G"})
    assert r.status_code == 400


async def test_admin_creates_account_without_password(client, outbox):
    await make_user("admin@example.org", "Admin", role=UserRole.ADMIN)
    await sign_in(client, outbox, "admin@example.org")
    r = await client.post("/api/admin/users", json={"email": "Neu@Example.org", "name": "Neu", "role": "user"})
    assert r.status_code == 201, r.text
    assert "temp_password" not in r.json()["data"]
    other = new_client()
    body = await sign_in(other, outbox, "neu@example.org", ip="198.51.100.20")
    assert body["email"] == "neu@example.org"


def test_code_mail_layout():
    subject, html, text = login_code_email("123456", 10)
    assert subject == "Dein Code für lyst"
    preview = html.split('<div style="display:none;max-height:0;overflow:hidden;">')[1].split("</div>")[0]
    assert preview.startswith("123456")
    assert "prefers-color-scheme: dark" in html and "<img" not in html
    assert "123456" in text and "10 Minuten" in text


async def request_access(guest, outbox, join_token=None):
    r = await guest.post("/api/auth/code/request", json={"email": "new@example.org", "request_access": True})
    return await guest.post("/api/auth/register", json={
        "code_id": r.json()["data"]["code_id"], "code": code_from(outbox[-1]),
        "name": "<Test>", "join_token": join_token,
    })


async def test_requests_deduplicate_and_rejection_blocks_access(client, outbox):
    await make_link(client, outbox)
    guest = new_client()
    for _ in range(2):
        assert (await request_access(guest, outbox)).status_code == 202
    alerts = [m for m in outbox if "Registrierungsanfrage" in m["subject"]]
    assert len(alerts) == 1 and "&lt;Test&gt;" in alerts[0]["html"]
    url = "/api/admin/registration-requests"
    rows = (await client.get(url)).json()["data"]
    assert len(rows) == 1
    assert (await client.post(url + "/1/reject")).status_code == 200
    assert (await client.post(url + "/1/approve")).status_code == 409
    assert (await request_access(guest, outbox)).status_code == 400
    assert not (await client.get(url)).json()["data"]
    n = len(outbox)
    await guest.post("/api/auth/code/request", json={"email": "new@example.org"})
    assert len(outbox) == n


@pytest.mark.parametrize("rotate", [True, False])
async def test_access_from_list_invite(client, outbox, rotate):
    await make_link(client, outbox)
    await make_user()
    owner = new_client()
    await sign_in(owner, outbox)
    lid = (await owner.post("/api/lists", json={"title": "Trip", "type": "CHECKLIST"})).json()["data"]["id"]
    link = f"/api/lists/{lid}/join-link"
    token = (await owner.post(link, json={"permission": "VIEW"})).json()["data"]["token"]
    guest = new_client()
    assert (await request_access(guest, outbox, token)).status_code == 202
    assert "Trip" in outbox[-1]["html"] and token not in outbox[-1]["html"]
    url = "/api/admin/registration-requests"
    assert (await owner.get(url)).status_code == 403
    assert (await owner.post(url + "/1/approve")).status_code == 403
    if rotate:
        await owner.post(link, json={"permission": "EDIT"})
    assert (await client.post(url + "/1/approve")).status_code == 200
    assert outbox[-1]["to"] == "new@example.org"
    if rotate:
        assert "/join-list" not in outbox[-1]["html"]
    else:
        assert f"/join-list#{token}" in outbox[-1]["html"]
    await sign_in(guest, outbox, "new@example.org")
    assert (await guest.get(f"/api/lists/{lid}")).status_code == 404
    if not rotate:
        assert (await guest.post("/api/lists/join/accept", json={"token": token})).status_code == 200


async def test_mail_failure_does_not_lose_request_or_approval(client, outbox, monkeypatch):
    async def unavailable(*args):
        return False

    await make_link(client, outbox)
    monkeypatch.setattr("app.services.registration_service.send_email", unavailable)
    guest = new_client()
    assert (await request_access(guest, outbox)).status_code == 202
    url = "/api/admin/registration-requests"
    rows = (await client.get(url)).json()["data"]
    assert rows[0]["email"] == "new@example.org"
    decision = await client.post(url + "/1/approve")
    assert decision.json()["data"] == {"mailed": False}
    assert (await client.get(url)).json()["data"] == []
    await sign_in(guest, outbox, "new@example.org")


async def test_access_code_alone_cannot_sign_in_or_unblock(client, outbox):
    await make_user("blocked@example.org", active=False)
    for email in ["blocked@example.org", "new@example.org"]:
        r = await client.post("/api/auth/code/request", json={"email": email, "request_access": True})
        if email.startswith("blocked"):
            assert not outbox
            continue
        result = await client.post("/api/auth/code/verify", json={
            "code_id": r.json()["data"]["code_id"], "code": code_from(outbox[-1]),
        })
        assert result.status_code == 400
        assert "lyst_refresh" not in client.cookies

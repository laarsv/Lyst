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
    assert r.status_code == 201, r.text
    assert r.json()["data"]["email"] == "neu@example.org"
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

"""Access that ends must end everywhere, and nothing changes hands without proof."""
import asyncio

import pytest

from app.core.config import settings
from app.core.security import create_invite_token
from app.email import templates
from app.models.user import User, UserRole
from app.core.database import AsyncSessionLocal
from app.routers import integration, me as me_router
from app.services.note_mention_service import _note_deeplink
from app.services.task_notification_service import _link_for_list_item, _link_for_note_task
from app.services.user_ws_manager import user_manager
from app.services.ws_manager import manager
from tests.conftest import code_from, make_user, new_client, sign_in


class FakeSocket:
    def __init__(self):
        self.sent, self.closed = [], False

    async def accept(self):
        pass

    async def send_text(self, text):
        self.sent.append(text)

    async def close(self, code=1000):
        self.closed = True


async def open_sockets(list_id: int, user_id: int) -> tuple[FakeSocket, FakeSocket]:
    on_list, own = FakeSocket(), FakeSocket()
    await manager.connect(list_id, on_list, None, user_id)
    await user_manager.connect(user_id, own, None)
    return on_list, own


@pytest.fixture(autouse=True)
def _empty_registries():
    yield
    for conns in (manager._conns, manager._users, user_manager._conns):
        conns.clear()


async def shared_list(client, outbox):
    anna, bob = await make_user(), await make_user("bob@example.org", "Bob")
    await sign_in(client, outbox)
    list_id = (await client.post("/api/lists", json={"title": "L", "type": "CHECKLIST"})).json()["data"]["id"]
    r = await client.post(f"/api/lists/{list_id}/collaborators", json={"email": bob.email, "permission": "VIEW"})
    assert r.status_code == 201, r.text
    return anna, bob, list_id


async def test_removed_collaborator_is_cut_off_the_list_only(client, outbox):
    anna, bob, list_id = await shared_list(client, outbox)
    bobs, bobs_own = await open_sockets(list_id, bob.id)
    annas, _ = await open_sockets(list_id, anna.id)
    assert (await client.delete(f"/api/lists/{list_id}/collaborators/{bob.id}")).status_code == 200
    assert (await client.post(f"/api/lists/{list_id}/items", json={"text": "geheim"})).status_code == 201
    await asyncio.sleep(0)
    assert bobs.closed and not any("geheim" in m for m in bobs.sent)
    assert not annas.closed and any("geheim" in m for m in annas.sent)
    assert not bobs_own.closed


async def test_collaborator_leaves_list(client, outbox):
    _, bob, list_id = await shared_list(client, outbox)
    url = f"/api/lists/{list_id}"
    assert (await client.delete(f"{url}/collaborators/me")).status_code == 404  # the owner cannot leave
    bobs = new_client()
    await sign_in(bobs, outbox, bob.email, ip="198.51.100.9")
    r = await bobs.post(f"{url}/reminders", json={"remind_at": "2099-01-01T00:00:00Z"})
    assert r.status_code == 201, r.text
    sockets = await open_sockets(list_id, bob.id)
    assert (await bobs.delete(url)).status_code == 403
    assert (await bobs.delete(f"{url}/collaborators/me")).status_code == 200
    await asyncio.sleep(0)
    assert sockets[0].closed
    assert (await bobs.get(url)).status_code == 404
    assert (await bobs.get("/api/lists")).json()["data"] == []
    assert (await client.get(url)).status_code == 200
    assert (await client.get(f"{url}/reminders")).json()["data"] == []


@pytest.mark.parametrize("how", ["deactivate", "delete"])
async def test_blocked_account_loses_its_connections(client, outbox, how):
    _, bob, list_id = await shared_list(client, outbox)
    await make_user("admin@example.org", "Admin", role=UserRole.ADMIN)
    admin = new_client()
    await sign_in(admin, outbox, "admin@example.org", ip="198.51.100.9")
    sockets = await open_sockets(list_id, bob.id)
    if how == "delete":
        r = await admin.delete(f"/api/admin/users/{bob.id}")
    else:
        r = await admin.patch(f"/api/admin/users/{bob.id}", json={"is_active": False})
    assert r.status_code == 200, r.text
    await asyncio.sleep(0)
    assert all(s.closed for s in sockets) and bob.id not in user_manager._conns


async def test_logout_others_cuts_connections(client, outbox):
    anna, _, list_id = await shared_list(client, outbox)
    sockets = await open_sockets(list_id, anna.id)
    assert (await client.post("/api/auth/logout-others")).status_code == 200
    await asyncio.sleep(0)
    assert all(s.closed for s in sockets)


async def test_new_address_needs_the_code_sent_to_it(client, outbox, monkeypatch):
    async def fake_send(to, subject, html, text=None):
        outbox.append({"to": to, "subject": subject, "html": html, "text": text})
        return True

    monkeypatch.setattr(me_router, "send_email", fake_send)
    anna = await make_user()
    await sign_in(client, outbox)
    r = await client.patch("/api/me", json={"email": "neu@example.org"})
    assert r.json()["data"]["email"] == "anna@example.org"

    r = await client.post("/api/me/email/request", json={"email": " Neu@Example.org "})
    assert r.status_code == 200 and outbox[-1]["to"] == "neu@example.org"
    assert "unter Konto" in outbox[-1]["html"]
    code_id, code = r.json()["data"]["code_id"], code_from(outbox[-1])
    r = await client.post("/api/me/email", json={"code_id": code_id, "code": "000000" if code != "000000" else "1"})
    assert r.status_code == 400
    r = await client.post("/api/me/email", json={"code_id": code_id, "code": code})
    assert r.status_code == 200 and r.json()["data"]["email"] == "neu@example.org"
    assert outbox[-1]["to"] == "anna@example.org" and "neu@example.org" in outbox[-1]["html"]
    async with AsyncSessionLocal() as db:
        assert (await db.get(User, anna.id)).email == "neu@example.org"


async def test_address_of_another_account_is_refused(client, outbox):
    await make_user()
    await make_user("bob@example.org", "Bob")
    await sign_in(client, outbox)
    r = await client.post("/api/me/email/request", json={"email": "bob@example.org"})
    r = await client.post("/api/me/email", json={"code_id": r.json()["data"]["code_id"], "code": code_from(outbox[-1])})
    assert r.status_code == 409


async def test_invite_works_once(client, outbox):
    user = await make_user("eva@example.org", "?", active=False)
    async with AsyncSessionLocal() as db:
        (await db.get(User, user.id)).email_verified = False
        await db.commit()
    token = create_invite_token("eva@example.org")
    assert (await client.post("/api/auth/accept-invite", json={"token": token, "name": "Eva"})).status_code == 200
    again = new_client()
    r = await again.post("/api/auth/accept-invite", json={"token": token, "name": "Mallory"})
    assert r.status_code == 400 and "schon benutzt" in r.json()["detail"]
    assert "lyst_refresh" not in again.cookies


async def test_source_url_must_be_a_web_address(client, outbox):
    await make_user()
    await sign_in(client, outbox)
    for bad in ("javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,x", "www.example.org"):
        assert (await client.post("/api/recipes", json={"title": "x", "source_url": bad})).status_code == 422
    r = await client.post("/api/recipes", json={"title": "x", "source_url": "https://example.org/r"})
    assert r.status_code == 201, r.text
    recipe = f"/api/recipes/{r.json()['data']['id']}"
    assert (await client.patch(recipe, json={"source_url": "javascript:alert(1)"})).status_code == 422
    r = await client.patch(recipe, json={"source_url": ""})
    assert r.status_code == 200 and r.json()["data"]["source_url"] is None


EVIL = '</p><a href="https://evil.example">x</a>'


@pytest.mark.parametrize(
    "mail",
    [
        templates.invite_email(EVIL, "https://l"),
        templates.reminder_email(EVIL, EVIL, "https://l"),
        templates.plant_care_reminder_email(EVIL, "water", EVIL, "https://l"),
        templates.welcome_email(EVIL, "https://l"),
        templates.test_email(EVIL, EVIL),
        templates.recipe_share_email(EVIL, EVIL, "https://l"),
        templates.recipe_book_share_email(EVIL, "https://l"),
        templates.task_assigned_email(EVIL, EVIL, "list", EVIL, "https://l"),
        templates.task_reminder_email(EVIL, "note", EVIL, "https://l"),
        templates.note_mention_email(EVIL, EVIL, "https://l"),
        templates.note_share_email(EVIL, EVIL, "https://l"),
        templates.email_changed_email(EVIL, EVIL),
    ],
)
def test_mails_show_user_text_as_text(mail):
    assert "evil.example" in mail[1] and '<a href="https://evil.example"' not in mail[1]


async def test_wrong_keys_do_not_use_up_the_integration_limit(client, monkeypatch):
    monkeypatch.setattr(settings, "INTEGRATION_API_KEY", "right")
    integration._calls.clear()
    for _ in range(40):
        assert (await client.post("/api/recipes/import-eml", headers={"X-API-Key": "wrong"})).status_code == 401
    r = await client.post("/api/recipes/import-eml", headers={"X-API-Key": "right"})
    assert r.status_code not in (401, 429)


def test_mail_links_point_to_the_app():
    assert _note_deeplink(3) == f"{settings.FRONTEND_URL}/notes?focus=3"
    assert _link_for_list_item(1, 2).startswith(settings.FRONTEND_URL)
    assert _link_for_note_task(1, 2).startswith(settings.FRONTEND_URL)

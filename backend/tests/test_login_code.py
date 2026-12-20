import asyncio
import logging
import smtplib

import pytest
from sqlalchemy import select, update

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.login import LoginCode
from app.routers import auth as auth_router
from app.routers.auth import client_ip
from app.services import login_code_service as codes
from app.services.login_code_service import clean_email, network
from tests.conftest import code_from, mail_on, make_user, new_client, sign_in

IP = {"x-forwarded-for": "198.51.100.7"}


async def request_code(client, email="anna@example.org", headers=IP, **extra):
    return await client.post("/api/auth/code/request", json={"email": email, **extra}, headers=headers)


async def verify(client, code_id, code):
    return await client.post("/api/auth/code/verify", json={"code_id": code_id, "code": code})


# ---------------------------------------------------------------- address check


@pytest.mark.parametrize(
    "raw",
    [
        "=?utf-8?q?fremd=40evil.de?=@example.org",  # encoded address → two recipients
        "fremd@evil.de,anna@example.org",
        "fremd%evil.de@example.org",
        "anna@example.org\nBcc: x@evil.de",
        "anna(x)@example.org",
        "anna@@example.org",
        "änna@example.org",
        "anna@localhost",
        "",
    ],
)
def test_rejects_everything_but_one_plain_address(raw):
    assert clean_email(raw) is None


def test_normalises_a_plain_address():
    assert clean_email("  Anna.B+lyst@Example.ORG ") == "anna.b+lyst@example.org"


async def test_encoded_address_is_refused_by_the_route(client, outbox):
    r = await request_code(client, "=?utf-8?q?fremd=40evil.de?=@example.org")
    assert r.status_code == 400
    assert outbox == []


# ---------------------------------------------------------------- happy path


async def test_code_signs_in_existing_account_and_keeps_its_data(client, outbox):
    anna = await make_user()
    body = await sign_in(client, outbox)
    assert body["user_id"] == anna.id and body["email"] == "anna@example.org"
    assert "lyst_refresh" in client.cookies
    r = await client.get("/api/me")
    assert r.status_code == 200 and r.json()["data"]["id"] == anna.id


async def test_only_hmacs_are_stored(client, outbox):
    await make_user()
    r = await request_code(client)
    code = code_from(outbox[-1])
    async with AsyncSessionLocal() as db:
        row = await db.get(LoginCode, r.json()["data"]["code_id"])
    assert code not in row.code_hmac and len(row.code_hmac) == 64
    assert "198.51.100.7" not in row.ip_hmac


async def test_code_works_once(client, outbox):
    await make_user()
    r = await request_code(client)
    code_id, code = r.json()["data"]["code_id"], code_from(outbox[-1])
    assert (await verify(client, code_id, code)).status_code == 200
    assert (await verify(client, code_id, code)).status_code == 400


async def test_code_only_with_its_own_id(client, outbox):
    await make_user()
    await request_code(client)
    first = code_from(outbox[-1])
    r = await request_code(client)
    assert (await verify(client, r.json()["data"]["code_id"], first)).status_code == 400
    assert (await verify(client, "not-an-id", first)).status_code == 400


async def test_spaces_in_a_pasted_code_are_fine(client, outbox):
    await make_user()
    r = await request_code(client)
    code = code_from(outbox[-1])
    assert (await verify(client, r.json()["data"]["code_id"], f"{code[:3]} {code[3:]}")).status_code == 200


async def test_expired_code_fails(client, outbox):
    await make_user()
    r = await request_code(client)
    code_id = r.json()["data"]["code_id"]
    async with AsyncSessionLocal() as db:
        await db.execute(update(LoginCode).where(LoginCode.id == code_id).values(expires_at=codes.utcnow()))
        await db.commit()
    assert (await verify(client, code_id, code_from(outbox[-1]))).status_code == 400


# ---------------------------------------------------------------- attempts


async def test_five_attempts_then_even_the_right_code_fails(client, outbox):
    await make_user()
    r = await request_code(client)
    code_id, code = r.json()["data"]["code_id"], code_from(outbox[-1])
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(5):
        assert (await verify(client, code_id, wrong)).status_code == 400
    assert (await verify(client, code_id, code)).status_code == 400


async def test_parallel_guesses_cannot_exceed_five_attempts(client, outbox):
    await make_user()
    r = await request_code(client)
    code_id, code = r.json()["data"]["code_id"], code_from(outbox[-1])
    wrong = "000000" if code != "000000" else "111111"
    results = await asyncio.gather(*(verify(new_client(), code_id, wrong) for _ in range(12)))
    assert all(x.status_code == 400 for x in results)
    async with AsyncSessionLocal() as db:
        row = await db.get(LoginCode, code_id)
    assert row.attempts == 5
    assert (await verify(client, code_id, code)).status_code == 400


async def test_parallel_right_answers_sign_in_only_once(client, outbox):
    await make_user()
    r = await request_code(client)
    code_id, code = r.json()["data"]["code_id"], code_from(outbox[-1])
    results = await asyncio.gather(*(verify(new_client(), code_id, code) for _ in range(6)))
    assert sorted(x.status_code for x in results) == [200, 400, 400, 400, 400, 400]


# ---------------------------------------------------------------- limits


async def test_five_codes_per_address_and_hour(client, outbox):
    await make_user()
    for i in range(5):
        assert (await request_code(client, headers={"x-forwarded-for": f"198.51.100.{i}"})).status_code == 200
    r = await request_code(client, headers={"x-forwarded-for": "198.51.100.99"})
    assert r.status_code == 429 and "Passkey" in r.json()["detail"]


async def test_parallel_requests_cannot_exceed_the_address_limit(client, outbox):
    await make_user()
    results = await asyncio.gather(
        *(request_code(new_client(), headers={"x-forwarded-for": f"203.0.113.{i}"}) for i in range(12))
    )
    assert sorted(x.status_code for x in results) == [200] * 5 + [429] * 7


async def test_twenty_codes_per_ip_and_hour(client, outbox):
    for i in range(20):
        assert (await request_code(client, f"p{i}@example.org")).status_code == 200
    assert (await request_code(client, "p99@example.org")).status_code == 429


async def test_ipv6_counts_per_64(client, outbox):
    for i in range(20):
        r = await request_code(client, f"v{i}@example.org", headers={"x-forwarded-for": f"2001:db8:1:2::{i + 1}"})
        assert r.status_code == 200
    r = await request_code(client, "v99@example.org", headers={"x-forwarded-for": "2001:db8:1:2:ffff::1"})
    assert r.status_code == 429
    r = await request_code(client, "v99@example.org", headers={"x-forwarded-for": "2001:db8:1:3::1"})
    assert r.status_code == 200


async def test_hundred_per_hour_in_total_with_a_warning(client, outbox, caplog):
    for i in range(100):
        r = await request_code(client, f"t{i}@example.org", headers={"x-forwarded-for": f"10.0.{i // 20}.{i}"})
        assert r.status_code == 200
    with caplog.at_level(logging.WARNING, logger=codes.__name__):
        r = await request_code(client, "t100@example.org", headers={"x-forwarded-for": "10.9.9.9"})
    assert r.status_code == 429
    assert "in total reached" in caplog.text


async def test_forged_forwarded_for_entries_do_not_help(client, outbox):
    for i in range(20):
        headers = {"x-forwarded-for": f"1.2.3.{i}, 198.51.100.7"}  # left part invented by the caller
        assert (await request_code(client, f"f{i}@example.org", headers=headers)).status_code == 200
    r = await request_code(client, "f99@example.org", headers={"x-forwarded-for": "9.9.9.9, 198.51.100.7"})
    assert r.status_code == 429


def test_client_ip_counts_trusted_hops_from_the_end(monkeypatch):
    class Req:
        def __init__(self, xff):
            self.headers = {"x-forwarded-for": xff}
            self.client = None

    assert client_ip(Req("6.6.6.6, 203.0.113.5")) == "203.0.113.5"
    monkeypatch.setattr(settings, "TRUSTED_PROXY_HOPS", 2)
    assert client_ip(Req("6.6.6.6, 203.0.113.5, 172.18.0.3")) == "203.0.113.5"
    assert network("2001:db8:a:b:1:2:3:4") == "2001:db8:a:b::/64"
    assert network("::ffff:192.0.2.1") == "192.0.2.1"


# ---------------------------------------------------------------- who gets a mail


async def test_unknown_address_gets_same_answer_but_no_mail(client, outbox):
    r = await request_code(client, "nobody@example.org")
    assert r.status_code == 200 and "code_id" in r.json()["data"]
    assert outbox == []


async def test_deactivated_account_gets_no_mail(client, outbox):
    await make_user(active=False)
    r = await request_code(client)
    assert r.status_code == 200 and outbox == []


async def test_deactivated_between_request_and_verify(client, outbox):
    anna = await make_user()
    r = await request_code(client)
    async with AsyncSessionLocal() as db:
        user = await db.get(type(anna), anna.id)
        user.is_active = False
        await db.commit()
    assert (await verify(client, r.json()["data"]["code_id"], code_from(outbox[-1]))).status_code == 400


async def test_other_account_sees_nothing(client, outbox):
    await make_user()
    await make_user("ben@example.org", "Ben")
    await sign_in(client, outbox)
    r = await client.post("/api/lists", json={"title": "Annas Liste", "type": "SHOPPING"})
    assert r.status_code == 201, r.text
    list_id = r.json()["data"]["id"]
    ben = new_client()
    await sign_in(ben, outbox, "ben@example.org", ip="198.51.100.8")
    assert (await ben.get(f"/api/lists/{list_id}")).status_code == 404
    assert all(item["id"] != list_id for item in (await ben.get("/api/lists")).json()["data"])


# ---------------------------------------------------------------- sending


async def test_failed_send_is_502_and_does_not_count_for_the_address(client, monkeypatch):
    await make_user()
    mail_on(monkeypatch)

    async def broken(*args, **kwargs):
        return False

    monkeypatch.setattr(auth_router, "send_email", broken)
    for _ in range(6):
        r = await request_code(client, headers=IP)
        assert r.status_code == 502 and "Passkey" in r.json()["detail"]
    async with AsyncSessionLocal() as db:
        rows = (await db.scalars(select(LoginCode))).all()
    assert len(rows) == 6 and all(r.undelivered for r in rows)
    # still counts for the IP: 14 more from the same one, then the IP limit
    for i in range(14):
        assert (await request_code(client, headers=IP)).status_code == 502
    assert (await request_code(client, headers=IP)).status_code == 429


class _FakeSMTP:
    """Stands in for smtplib.SMTP: records the conversation instead of opening a connection.
    Everything above it (address check, message building, STARTTLS, login, recipients) is the
    real sender code. Delivery to a real mail server is not covered here."""

    sent: list = []
    calls: list = []
    fail: Exception | None = None

    def __init__(self, host, port, timeout=None, context=None):
        type(self).calls.append(f"connect:{host}:{port}")

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def ehlo(self):
        pass

    def starttls(self, context=None):
        type(self).calls.append("starttls")

    def login(self, user, password):
        type(self).calls.append(f"login:{user}")

    def send_message(self, msg, from_addr, to_addrs):
        if type(self).fail:
            raise type(self).fail
        type(self).sent.append({"msg": msg, "from": from_addr, "to": to_addrs})


@pytest.fixture
def fake_smtp(monkeypatch):
    from app.email import sender

    _FakeSMTP.sent, _FakeSMTP.calls, _FakeSMTP.fail = [], [], None
    monkeypatch.setattr(sender.smtplib, "SMTP", _FakeSMTP)
    mail_on(monkeypatch)
    monkeypatch.setattr(settings, "SMTP_PORT", 587)
    monkeypatch.setattr(settings, "SMTP_SECURITY", "auto")
    return _FakeSMTP


async def test_real_send_over_smtp(client, fake_smtp):
    await make_user()
    r = await request_code(client, "Anna@Example.org")
    assert r.status_code == 200
    [mail] = fake_smtp.sent
    assert mail["to"] == ["anna@example.org"]  # exactly one recipient, set explicitly
    assert fake_smtp.calls == ["connect:smtp.example.test:587", "starttls", "login:login@example.test"]
    msg = mail["msg"]
    assert msg["To"] == "anna@example.org" and msg["Subject"] == "Dein Code für lyst"
    text = msg.get_body(("plain",)).get_content()
    html = msg.get_body(("html",)).get_content()
    code = code_from({"text": text})
    assert code in html
    assert (await verify(client, r.json()["data"]["code_id"], code)).status_code == 200


async def test_smtp_down_gives_a_clear_message(client, fake_smtp):
    await make_user()
    fake_smtp.fail = smtplib.SMTPServerDisconnected("gone")
    r = await request_code(client)
    assert r.status_code == 502 and "Passkey" in r.json()["detail"]


async def test_log_never_contains_code_or_full_address(client, fake_smtp, caplog):
    await make_user()
    fake_smtp.fail = smtplib.SMTPRecipientsRefused({"anna@example.org": (550, b"no anna@example.org")})
    with caplog.at_level(logging.INFO):
        await request_code(client)
    assert "anna@example.org" not in caplog.text.replace("a***@example.org", "")


# ---------------------------------------------------------------- without mail


async def test_without_mail_the_operator_script_hands_out_the_code(client, monkeypatch, capsys):
    await make_user("admin@lyst.local", "Admin")
    monkeypatch.setattr(settings, "SMTP_HOST", "")
    r = await request_code(client, "admin@lyst.local")
    assert r.status_code == 200
    from scripts.login_code import main

    assert await main("admin@lyst.local") == 0
    code = capsys.readouterr().out.split(": ")[1][:6]
    assert (await verify(client, r.json()["data"]["code_id"], code)).status_code == 200
    assert await main("admin@lyst.local") == 1  # nothing open any more

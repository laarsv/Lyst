"""Test setup: a throwaway PostgreSQL (DATABASE_URL), migrated with `alembic upgrade head`
before pytest starts (see tests/run.sh). Every test starts with empty auth tables and users.

The app's pooled engine is swapped for one without a pool: asyncpg connections are bound to
the event loop that opened them, and every test gets its own loop.
"""
import os

os.environ.setdefault("FRONTEND_URL", "http://localhost:5173")
os.environ.setdefault("SECRET_KEY", "test-secret-key-not-for-production")

import pytest  # noqa: E402
import pytest_asyncio  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from pydantic import SecretStr  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.ext.asyncio import create_async_engine  # noqa: E402
from sqlalchemy.pool import NullPool  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.core.database import AsyncSessionLocal  # noqa: E402
from app.core.limiter import limiter  # noqa: E402
from app.core.security import unusable_password_hash  # noqa: E402
from app.main import app  # noqa: E402
from app.models.user import User, UserRole  # noqa: E402
from app.routers import auth as auth_router  # noqa: E402

AsyncSessionLocal.configure(bind=create_async_engine(settings.DATABASE_URL, poolclass=NullPool))

ORIGIN = "http://localhost:5173"
_HASH = unusable_password_hash()  # bcrypt is slow; one hash for every test user


@pytest.fixture(autouse=True)
def _no_slowapi():
    limiter.enabled = False  # the per-route slowapi limits are not what these tests are about
    yield
    limiter.enabled = True


@pytest_asyncio.fixture(autouse=True)
async def clean_db():
    async with AsyncSessionLocal() as db:
        await db.execute(
            text(
                "TRUNCATE login_codes, passkey_challenges, passkeys, registration_links, registration_requests, users "
                "RESTART IDENTITY CASCADE"
            )
        )
        await db.commit()
    yield


def mail_on(monkeypatch) -> None:
    """SMTP counts as configured (host, user and password set)."""
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.test")
    monkeypatch.setattr(settings, "SMTP_USER", "login@example.test")
    monkeypatch.setattr(settings, "SMTP_PASSWORD", SecretStr("test-password"))


@pytest.fixture
def outbox(monkeypatch):
    """Mail is "configured" and every sent mail lands here instead of the SMTP server."""
    sent: list[dict] = []

    async def fake_send(to, subject, html, text=None):
        sent.append({"to": to, "subject": subject, "html": html, "text": text})
        return True

    mail_on(monkeypatch)
    monkeypatch.setattr(auth_router, "send_email", fake_send)
    monkeypatch.setattr("app.services.registration_service.send_email", fake_send)
    return sent


@pytest_asyncio.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


def new_client() -> AsyncClient:
    """A second device: own cookie jar."""
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


async def make_user(
    email: str = "anna@example.org",
    name: str = "Anna",
    role: UserRole = UserRole.USER,
    active: bool = True,
) -> User:
    async with AsyncSessionLocal() as db:
        user = User(
            email=email, name=name, hashed_password=_HASH, role=role, is_active=active,
            email_verified=True,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)
        return user


def code_from(mail: dict) -> str:
    import re

    return re.search(r"Dein Code für lyst: (\d{6})", mail["text"]).group(1)


async def sign_in(client: AsyncClient, outbox: list, email: str = "anna@example.org", ip: str = "198.51.100.7") -> dict:
    """Full code sign-in; returns the token body and sets the bearer header on the client."""
    r = await client.post("/api/auth/code/request", json={"email": email}, headers={"x-forwarded-for": ip})
    assert r.status_code == 200, r.text
    code_id = r.json()["data"]["code_id"]
    r = await client.post("/api/auth/code/verify", json={"code_id": code_id, "code": code_from(outbox[-1])})
    assert r.status_code == 200, r.text
    body = r.json()["data"]
    client.headers["Authorization"] = f"Bearer {body['access_token']}"
    return body

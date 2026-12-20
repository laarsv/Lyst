"""Sign-in without a password: 6-digit codes by mail (table login_codes).

- A code only works together with the random id the requesting browser received: 10 minutes,
  once, at most 5 attempts. Only HMACs of code and IP are stored (key derived from SECRET_KEY).
- Limits per hour: per address, per connection (IPv6 cut to /64) and in total, counted in the
  database. Counting and inserting run under a transaction-scoped advisory lock: a plain
  PostgreSQL transaction would let two parallel requests both see "4 of 5" and both insert.
- Redeeming counts the attempt first and compares afterwards, in one UPDATE … RETURNING. The
  row lock of that UPDATE serialises parallel guesses, so they cannot slip past the 5 attempts.
- Who may sign in and who gets a mail is decided in routers/auth.py, not here.
"""
import hashlib
import hmac
import ipaddress
import logging
import re
import secrets
from datetime import timedelta

from sqlalchemy import case, delete, func, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.email.sender import mask_email  # noqa: F401  (re-exported for routers/auth.py)
from app.models.base import utcnow
from app.models.login import LoginCode

VALID_FOR = timedelta(minutes=10)
MAX_ATTEMPTS = 5
WINDOW = timedelta(hours=1)
MAX_PER_EMAIL = 5
MAX_PER_IP = 20
MAX_TOTAL = 100
KEEP_FOR = timedelta(hours=24)
# Any constant works; it only has to be the same for every request issuing a code.
_ADVISORY_LOCK_KEY = 0x4C595354  # "LYST"

logger = logging.getLogger(__name__)

# Exactly one address, allowed characters only. No "=", "?", "%", comma, brackets or line
# breaks: an encoded address (=?utf-8?q?…?=) or "a@x.de,b@y.de" would otherwise turn into two
# recipients when the mail is sent.
_EMAIL = re.compile(r"[a-z0-9.!#$&'*+/^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+")


class TooManyCodes(Exception):
    """One of the hourly limits is reached."""


def clean_email(raw: str) -> str | None:
    """Trimmed and lower-cased, None for anything that is not exactly one plain address."""
    email = (raw or "").strip().lower()
    if len(email) > 254 or not email.isascii() or not _EMAIL.fullmatch(email):
        return None
    return email


def _key() -> bytes:
    # Separate from the JWT signing use of SECRET_KEY.
    return hashlib.sha256(f"lyst-login-code:{settings.SECRET_KEY}".encode()).digest()


def _hmac(value: str) -> str:
    return hmac.new(_key(), value.encode(), hashlib.sha256).hexdigest()


def _code_hmac(code_id: str, code: str) -> str:
    return _hmac(f"login-code:{code_id}:{code}")


def network(ip: str) -> str:
    """IPv6 cut to the /64: one connection owns the whole net and would otherwise have endless
    addresses."""
    try:
        address = ipaddress.ip_address(ip)
    except ValueError:
        return ip
    if address.version == 4:
        return str(address)
    if address.ipv4_mapped:
        return str(address.ipv4_mapped)
    return str(ipaddress.ip_network((int(address), 64), strict=False))


def new_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


async def issue(db: AsyncSession, email: str, ip: str) -> tuple[str, str]:
    """New code for the address: (code_id, code). Raises TooManyCodes. Commits."""
    now = utcnow()
    code_id = secrets.token_urlsafe(24)
    code = new_code()
    ip_hmac = _hmac(f"login-ip:{network(ip)}")
    for_email = (LoginCode.email == email) & LoginCode.undelivered.is_(False)
    try:
        await db.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": _ADVISORY_LOCK_KEY})
        await db.execute(delete(LoginCode).where(LoginCode.created_at < now - KEEP_FOR))
        total, per_email, per_ip = (
            await db.execute(
                select(
                    func.count(),
                    func.coalesce(func.sum(case((for_email, 1), else_=0)), 0),
                    func.coalesce(func.sum(case((LoginCode.ip_hmac == ip_hmac, 1), else_=0)), 0),
                ).where(LoginCode.created_at > now - WINDOW)
            )
        ).one()
        if total >= MAX_TOTAL:
            logger.warning("Login codes: limit of %s per hour in total reached", MAX_TOTAL)
        if total >= MAX_TOTAL or per_email >= MAX_PER_EMAIL or per_ip >= MAX_PER_IP:
            raise TooManyCodes
        db.add(
            LoginCode(
                id=code_id,
                email=email,
                code_hmac=_code_hmac(code_id, code),
                ip_hmac=ip_hmac,
                expires_at=now + VALID_FOR,
                created_at=now,
            )
        )
        await db.commit()  # releases the advisory lock
    except BaseException:
        await db.rollback()
        raise
    return code_id, code


async def discard(db: AsyncSession, code_id: str) -> None:
    """The mail never left: the code is void and does not count for the address. It still
    counts for IP and total, or anyone could trigger endless calls to the mail provider."""
    await db.execute(
        update(LoginCode)
        .where(LoginCode.id == code_id)
        .values(undelivered=True, expires_at=utcnow())
    )
    await db.commit()


async def redeem(db: AsyncSession, code_id: str, code: str) -> str | None:
    """The address for a matching code, else None. Commits (the attempt always counts)."""
    digits = re.sub(r"[^0-9]", "", code or "")
    now = utcnow()
    try:
        row = (
            await db.execute(
                update(LoginCode)
                .where(
                    LoginCode.id == code_id,
                    LoginCode.redeemed_at.is_(None),
                    LoginCode.attempts < MAX_ATTEMPTS,
                    LoginCode.expires_at > now,
                )
                .values(attempts=LoginCode.attempts + 1)
                .returning(LoginCode.email, LoginCode.code_hmac)
            )
        ).one_or_none()
        match = row is not None and hmac.compare_digest(_code_hmac(code_id, digits), row.code_hmac)
        if match:
            await db.execute(
                update(LoginCode).where(LoginCode.id == code_id).values(redeemed_at=now)
            )
        await db.commit()
    except BaseException:
        await db.rollback()
        raise
    return row.email if match else None


async def replace_open_code(db: AsyncSession, email: str) -> str | None:
    """For an operator without mail (scripts/login_code.py): give the newest open request for
    this address a fresh code and return it, so the browser that asked can use it. Attempts start
    over. None if that address has no open request. Commits."""
    now = utcnow()
    row = (
        await db.execute(
            select(LoginCode)
            .where(
                LoginCode.email == email,
                LoginCode.redeemed_at.is_(None),
                LoginCode.undelivered.is_(False),
                LoginCode.expires_at > now,
            )
            .order_by(LoginCode.created_at.desc())
            .limit(1)
            .with_for_update()
        )
    ).scalar_one_or_none()
    if row is None:
        await db.rollback()
        return None
    code = new_code()
    row.code_hmac = _code_hmac(row.id, code)
    row.attempts = 0
    row.expires_at = now + VALID_FOR
    await db.commit()
    return code

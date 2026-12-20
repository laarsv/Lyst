import logging

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.email.sender import send_email
from app.email.templates import welcome_email
from app.models.base import utcnow
from app.models.user import User

logger = logging.getLogger(__name__)


async def get_active_user_by_email(db: AsyncSession, email: str) -> User | None:
    """Who may sign in: an existing, active account with exactly this address. Lyst has no
    open sign-up — accounts come from the admin, an invite or a registration link."""
    result = await db.execute(select(User).where(User.email == email.lower()))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        return None
    return user


def end_sessions(user: User) -> None:
    """Every access/refresh token issued before now stops working (security.token_still_valid).
    The caller commits."""
    user.sessions_valid_after = utcnow()


async def mark_signed_in(db: AsyncSession, user: User) -> None:
    user.last_login = utcnow()
    await db.commit()
    await db.refresh(user)


async def accept_invite(db: AsyncSession, email: str, name: str) -> User:
    """The invite link came by mail to exactly this address, so following it proves the
    address: activate and sign in, no password and no extra code."""
    result = await db.execute(select(User).where(User.email == email.lower()))
    user = result.scalar_one_or_none()
    if not user:
        raise ValueError("Invite invalid")
    if not user.is_active and user.email_verified:
        # Already accepted once and later deactivated by an admin: the old invite link must
        # not switch the account back on.
        raise ValueError("Invite invalid")
    user.name = name
    user.email_verified = True
    user.is_active = True
    await db.commit()
    await db.refresh(user)
    subject, html = welcome_email(user.name, settings.FRONTEND_URL)
    await send_email(user.email, subject, html)
    return user

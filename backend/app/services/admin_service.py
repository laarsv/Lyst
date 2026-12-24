import logging

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import create_invite_token, unusable_password_hash
from app.email.sender import mail_enabled, send_email
from app.email.templates import invite_email
from app.models.list import List as ListModel
from app.models.user import User, UserRole
from app.services.auth_service import close_connections, end_sessions

logger = logging.getLogger(__name__)


async def list_users(db: AsyncSession, q: str | None = None) -> list[tuple[User, int]]:
    stmt = (
        select(User, func.count(ListModel.id))
        .outerjoin(ListModel, ListModel.owner_id == User.id)
        .group_by(User.id)
        .order_by(User.created_at.desc())
    )
    if q:
        like = f"%{q.lower()}%"
        stmt = stmt.where((func.lower(User.email).like(like)) | (func.lower(User.name).like(like)))
    result = await db.execute(stmt)
    return [(u, c) for u, c in result.all()]


async def create_user(
    db: AsyncSession, email: str, name: str, role: UserRole
) -> User:
    """No password: the person signs in with a code sent to this address."""
    existing = await db.execute(select(User).where(User.email == email.lower()))
    if existing.scalar_one_or_none():
        raise ValueError("Email already registered")
    user = User(
        email=email.lower(),
        name=name,
        hashed_password=unusable_password_hash(),
        role=role,
        is_active=True,
        email_verified=False,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


class MailDeliveryError(RuntimeError):
    """Raised when an outbound transactional email could not be sent.
    Callers translate this to HTTP 502 so the admin sees a clear failure
    instead of a silently broken invite/reset."""


async def invite_user(
    db: AsyncSession, email: str, name: str, role: UserRole
) -> tuple[User, bool]:
    """Returns (user, mailed). `mailed` is False when mail is switched off —
    the invite link is then only in the backend log."""
    existing = await db.execute(select(User).where(User.email == email.lower()))
    if existing.scalar_one_or_none():
        raise ValueError("Email already registered")

    # Stub user that will be activated when the invite is accepted. We commit
    # it *before* sending so the JWT can resolve to a user row when clicked,
    # but we roll it back if the mail server rejects the send — otherwise we'd leave a
    # dead inactive account that the admin thinks they invited.
    user = User(
        email=email.lower(),
        name=name,
        hashed_password=unusable_password_hash(),
        role=role,
        is_active=False,
        email_verified=False,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)

    token = create_invite_token(email.lower())
    invite_url = f"{settings.FRONTEND_URL}/accept-invite?token={token}"

    # Mail switched off: keep the account and log the link, so an air-gapped
    # instance can still onboard people out-of-band (docs/EMAIL.md). Refusing
    # here used to make inviting impossible without a mail setup.
    if not mail_enabled():
        logger.warning("Email disabled — invite link for %s: %s", email, invite_url)
        return user, False

    subject, html = invite_email(name, invite_url)
    sent = await send_email(email, subject, html)
    if not sent:
        await db.delete(user)
        await db.commit()
        raise MailDeliveryError(
            "Der SMTP-Server hat den Versand abgelehnt oder war nicht erreichbar — Backend-Log prüfen. Einladung wurde nicht gespeichert."
        )
    return user, True


async def update_user(
    db: AsyncSession,
    user_id: int,
    *,
    name: str | None = None,
    email: str | None = None,
    is_active: bool | None = None,
    role: UserRole | None = None,
) -> User:
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise ValueError("User not found")
    if name is not None:
        user.name = name
    if email is not None:
        user.email = email.lower()
    if is_active is not None:
        if user.is_active and not is_active:
            # Ends every running session now; tokens from before stay invalid even if the
            # account is switched on again later.
            end_sessions(user)
        user.is_active = is_active
    if role is not None:
        user.role = role
    await db.commit()
    await db.refresh(user)
    if not user.is_active:
        close_connections(user.id)
    return user


async def delete_user(db: AsyncSession, user_id: int) -> None:
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user:
        raise ValueError("User not found")
    await db.delete(user)
    await db.commit()
    close_connections(user_id)

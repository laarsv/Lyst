"""Only verified requests reach the administrator. Approval creates the account."""
import hashlib
import logging
import secrets
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import unusable_password_hash
from app.models.base import utcnow
from app.email.sender import send_email
from app.email.templates import registration_approved_email, registration_request_email
from app.models.list import List as ListModel
from app.models.registration_link import RegistrationLink, RegistrationRequest
from app.models.user import User, UserRole

INVALID_LINK = "Der Registrierungslink ist ungültig, abgelaufen oder aufgebraucht."
EMAIL_TAKEN = "Diese E-Mail-Adresse ist bereits registriert."


async def create_link(
    db: AsyncSession, created_by_id: int, *, expires_in_days: int, max_uses: int
) -> RegistrationLink:
    link = RegistrationLink(
        token=secrets.token_urlsafe(32),
        max_uses=max_uses,
        used_count=0,
        expires_at=utcnow() + timedelta(days=expires_in_days),
        created_by_id=created_by_id,
    )
    db.add(link)
    await db.commit()
    await db.refresh(link)
    return link


async def list_links(db: AsyncSession) -> list[RegistrationLink]:
    result = await db.execute(
        select(RegistrationLink).order_by(RegistrationLink.created_at.desc())
    )
    return list(result.scalars().all())


async def delete_link(db: AsyncSession, link_id: int) -> bool:
    link = await db.get(RegistrationLink, link_id)
    if link is None:
        return False
    await db.delete(link)
    await db.commit()
    return True


async def is_link_usable(db: AsyncSession, token: str) -> bool:
    result = await db.execute(
        select(RegistrationLink.id).where(
            RegistrationLink.token == token,
            RegistrationLink.expires_at > utcnow(),
            RegistrationLink.used_count < RegistrationLink.max_uses,
        )
    )
    return result.first() is not None


async def submit_request(db: AsyncSession, email: str, name: str, token: str | None,
                         join_token: str | None) -> None:
    if await db.scalar(select(User.id).where(User.email == email)):
        raise ValueError(EMAIL_TAKEN)
    existing = await db.scalar(select(RegistrationRequest).where(RegistrationRequest.email == email))
    if existing:
        if existing.rejected:
            raise ValueError("Deine Anfrage wurde abgelehnt. Bitte wende dich an den Administrator.")
        return

    invite = None
    if join_token:
        invite = await db.scalar(select(ListModel).where(
            ListModel.join_token == join_token, ListModel.join_expires_at > utcnow(),
            ListModel.is_template.is_(False),
        ))
        if not invite:
            raise ValueError("Der Einladungslink ist ungültig oder abgelaufen.")
    if token:
        # A link use and the pending request are committed together.
        claimed = await db.scalar(
            update(RegistrationLink).where(
                RegistrationLink.token == token, RegistrationLink.expires_at > utcnow(),
                RegistrationLink.used_count < RegistrationLink.max_uses,
            ).values(used_count=RegistrationLink.used_count + 1).returning(RegistrationLink.id)
        )
        if not claimed:
            raise ValueError(INVALID_LINK)

    entry = RegistrationRequest(
        email=email, name=name, list_id=invite.id if invite else None,
        link_digest=hashlib.sha256(join_token.encode()).hexdigest() if join_token else None,
    )
    db.add(entry)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        if await db.scalar(select(RegistrationRequest.id).where(RegistrationRequest.email == email)):
            return
        raise

    url = f"{settings.FRONTEND_URL.rstrip('/')}/admin#request-{entry.id}"
    message = registration_request_email(name, email, invite.title if invite else None, url)
    admins = (await db.scalars(select(User.email).where(
        User.role == UserRole.ADMIN, User.is_active.is_(True)
    ))).all()
    for address in admins:
        if not await send_email(address, *message):
            logging.getLogger(__name__).error("Admin notification failed for request %s", entry.id)


async def pending_requests(db: AsyncSession):
    rows = await db.execute(select(
        RegistrationRequest.id, RegistrationRequest.email, RegistrationRequest.name,
        RegistrationRequest.created_at, ListModel.title.label("list_title"),
    ).outerjoin(ListModel, ListModel.id == RegistrationRequest.list_id)
      .where(RegistrationRequest.rejected.is_(False)).order_by(RegistrationRequest.id))
    return [dict(row) for row in rows.mappings()]


async def decide_request(db: AsyncSession, request_id: int, approve: bool) -> bool:
    entry = await db.scalar(select(RegistrationRequest).where(
        RegistrationRequest.id == request_id, RegistrationRequest.rejected.is_(False),
    ).with_for_update())
    if not entry:
        raise ValueError("Diese Anfrage ist nicht mehr offen.")
    if not approve:
        entry.rejected = True
        entry.name = ""
        entry.list_id = entry.link_digest = None
        await db.commit()
        return False

    email = entry.email
    db.add(User(email=email, name=entry.name, hashed_password=unusable_password_hash(),
                role=UserRole.USER, is_active=True, email_verified=True))
    # Never substitute a newer invitation after revocation or rotation.
    link = None
    if entry.list_id:
        link = await db.scalar(select(ListModel.join_token).where(
            ListModel.id == entry.list_id, ListModel.join_expires_at > utcnow(),
            ListModel.is_template.is_(False),
        ))
        if link and hashlib.sha256(link.encode()).hexdigest() != entry.link_digest:
            link = None
    await db.delete(entry)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise ValueError(EMAIL_TAKEN)
    path = f"/join-list#{link}" if link else "/login"
    url = settings.FRONTEND_URL.rstrip("/") + path
    return await send_email(email, *registration_approved_email(url, bool(link)))

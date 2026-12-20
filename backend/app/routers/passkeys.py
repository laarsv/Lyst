"""Passkeys (WebAuthn): sign in with fingerprint, face or device PIN, without typing an address.

Verification is done by py_webauthn. The passkey is the only factor, so user verification is
required and the passkey is discoverable (resident key). Challenges live in the database: valid
5 minutes, usable once, and a public sign-in may not have more than MAX_OPEN_LOGINS open at a
time (starting one needs no account). Setting one up needs a session and is never capped by that.
The RP ID is the host of FRONTEND_URL: changing the domain makes every passkey unusable.
"""
import hashlib
import json
import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers import base64url_to_bytes, bytes_to_base64url
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from app.core.config import settings
from app.core.database import get_db
from app.core.dependencies import get_current_user
from app.core.limiter import limiter
from app.core.responses import ok
from app.models.base import utcnow
from app.models.login import Passkey, PasskeyChallenge
from app.models.user import User
from app.routers.auth import start_session

router = APIRouter(prefix="/passkeys", tags=["passkeys"])

MAX_PASSKEYS = 10
CHALLENGE_LIFETIME = timedelta(minutes=5)
MAX_OPEN_LOGINS = 1000
EXPIRED = "Die Anfrage ist abgelaufen. Bitte noch einmal versuchen."
FAILED = "Anmeldung mit Passkey fehlgeschlagen."


async def _put_challenge(db: AsyncSession, challenge: bytes, user_id: int | None) -> str:
    now = utcnow()
    await db.execute(delete(PasskeyChallenge).where(PasskeyChallenge.expires_at < now))
    if user_id is None:
        open_logins = await db.scalar(
            select(func.count()).select_from(PasskeyChallenge).where(PasskeyChallenge.user_id.is_(None))
        )
        if open_logins >= MAX_OPEN_LOGINS:
            await db.commit()
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS,
                "Gerade sind zu viele Passkey-Anmeldungen offen. Bitte gleich noch einmal "
                "versuchen oder mit einem Code per Mail anmelden.",
            )
    key = secrets.token_urlsafe(24)
    db.add(PasskeyChallenge(id=key, challenge=challenge, user_id=user_id, expires_at=now + CHALLENGE_LIFETIME))
    await db.commit()
    return key


async def _take_challenge(db: AsyncSession, key: str, user_id: int | None) -> bytes:
    """Exactly once (DELETE … RETURNING). For set-up it must belong to the signed-in account."""
    row = (
        await db.execute(
            delete(PasskeyChallenge)
            .where(PasskeyChallenge.id == key)
            .returning(PasskeyChallenge.challenge, PasskeyChallenge.user_id, PasskeyChallenge.expires_at)
        )
    ).one_or_none()
    await db.commit()
    if row is None or row.expires_at < utcnow() or row.user_id != user_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, EXPIRED)
    return row.challenge


def _out(row: Passkey) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "created_at": row.created_at.isoformat(),
        "last_used_at": row.last_used_at.isoformat() if row.last_used_at else None,
    }


class CredentialIn(BaseModel):
    challenge_id: str = Field(max_length=100)
    credential: dict


class RegisterIn(CredentialIn):
    name: str = Field(default="", max_length=60)


# ---------------------------------------------------------------- manage (signed in)


@router.get("")
async def list_passkeys(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = await db.scalars(
        select(Passkey).where(Passkey.user_id == user.id).order_by(Passkey.created_at, Passkey.id)
    )
    return ok([_out(r) for r in rows])


@router.post("/register/options")
async def register_options(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    known = (await db.scalars(select(Passkey.credential_id).where(Passkey.user_id == user.id))).all()
    if len(known) >= MAX_PASSKEYS:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Mehr als {MAX_PASSKEYS} Passkeys sind nicht möglich. Entferne zuerst einen.",
        )
    options = generate_registration_options(
        rp_id=settings.passkey_rp_id,
        rp_name="lyst",
        # Stable per account, without revealing the address or the numeric id.
        user_id=hashlib.sha256(f"lyst:{settings.SECRET_KEY}:{user.id}".encode()).digest(),
        user_name=user.email,
        user_display_name=user.name or user.email,
        exclude_credentials=[PublicKeyCredentialDescriptor(id=base64url_to_bytes(c)) for c in known],
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED,  # discoverable: no address needed to sign in
            user_verification=UserVerificationRequirement.REQUIRED,
        ),
    )
    return ok(
        {
            "challenge_id": await _put_challenge(db, options.challenge, user.id),
            "options": json.loads(options_to_json(options)),
        }
    )


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(
    body: RegisterIn, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    challenge = await _take_challenge(db, body.challenge_id, user.id)
    try:
        verified = verify_registration_response(
            credential=body.credential,
            expected_challenge=challenge,
            expected_rp_id=settings.passkey_rp_id,
            expected_origin=settings.passkey_origin,
            require_user_verification=True,
        )
    except Exception:  # any failure, broken JSON/base64 included: same answer, no details
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Der Passkey konnte nicht bestätigt werden.")
    count = await db.scalar(select(func.count()).select_from(Passkey).where(Passkey.user_id == user.id))
    if count >= MAX_PASSKEYS:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Mehr als {MAX_PASSKEYS} Passkeys sind nicht möglich. Entferne zuerst einen.",
        )
    row = Passkey(
        user_id=user.id,
        name=body.name.strip() or f"Passkey {count + 1}",
        credential_id=bytes_to_base64url(verified.credential_id),
        public_key=verified.credential_public_key,
        sign_count=verified.sign_count,
    )
    db.add(row)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Dieser Passkey ist schon hinterlegt.")
    await db.refresh(row)
    return ok(_out(row))


@router.delete("/{passkey_id}")
async def delete_passkey(
    passkey_id: int, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
):
    row = await db.get(Passkey, passkey_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Passkey nicht gefunden.")
    await db.delete(row)
    await db.commit()
    return ok({"message": "Deleted"})


# ---------------------------------------------------------------- sign in (public)


@router.post("/login/options")
@limiter.limit("30/minute")
async def login_options(request: Request, db: AsyncSession = Depends(get_db)):
    options = generate_authentication_options(
        rp_id=settings.passkey_rp_id, user_verification=UserVerificationRequirement.REQUIRED
    )
    return ok(
        {
            "challenge_id": await _put_challenge(db, options.challenge, None),
            "options": json.loads(options_to_json(options)),
        }
    )


@router.post("/login")
@limiter.limit("30/minute")
async def login(request: Request, response: Response, body: CredentialIn, db: AsyncSession = Depends(get_db)):
    challenge = await _take_challenge(db, body.challenge_id, None)
    credential_id = body.credential.get("id")
    row = (
        await db.scalar(select(Passkey).where(Passkey.credential_id == credential_id))
        if isinstance(credential_id, str)
        else None
    )
    user = await db.get(User, row.user_id) if row else None
    # Same rule as the mail code: a deactivated account does not get in with a passkey either.
    if row is None or user is None or not user.is_active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, FAILED)
    try:
        verified = verify_authentication_response(
            credential=body.credential,
            expected_challenge=challenge,
            expected_rp_id=settings.passkey_rp_id,
            expected_origin=settings.passkey_origin,
            credential_public_key=row.public_key,
            credential_current_sign_count=row.sign_count,
            require_user_verification=True,
        )
    except Exception:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, FAILED)
    row.sign_count = verified.new_sign_count
    row.last_used_at = utcnow()
    return ok(await start_session(db, response, user))

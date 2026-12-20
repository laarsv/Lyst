"""Sign-in by 6-digit mail code (and passkeys, routers/passkeys.py) — no passwords.

The session model is unchanged: a short-lived access token for the client's memory plus the
long-lived HttpOnly refresh cookie `lyst_refresh`. Both carry their issue time; tokens from
before `users.sessions_valid_after` are refused (deactivation, "log out on all other devices").
"""
import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.dependencies import get_current_user
from app.core.limiter import limiter
from app.core.responses import ok
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    token_still_valid,
)
from app.email.sender import mail_enabled, send_email
from app.email.templates import login_code_email
from app.models.user import User
from app.schemas.auth import AcceptInviteRequest, TokenResponse
from app.schemas.registration import RegisterRequest
from app.services import login_code_service as codes
from app.services.auth_service import (
    accept_invite,
    end_sessions,
    get_active_user_by_email,
    mark_signed_in,
)
from app.services.registration_service import is_link_usable, register_with_link

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)

REFRESH_COOKIE = "lyst_refresh"
WRONG_CODE = "Der Code ist falsch oder abgelaufen. Es gilt immer der neueste."


def _set_refresh_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        REFRESH_COOKIE,
        token,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
        httponly=True,
        samesite="lax",
        secure=settings.FRONTEND_URL.startswith("https://"),
        path="/api/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth")


async def start_session(db: AsyncSession, response: Response, user: User) -> dict:
    """Signs `user` in on this device: refresh cookie + the access token in the body."""
    await mark_signed_in(db, user)
    _set_refresh_cookie(response, create_refresh_token(str(user.id)))
    return TokenResponse(
        access_token=create_access_token(str(user.id), user.role.value),
        role=user.role.value,
        user_id=user.id,
        name=user.name,
        email=user.email,
    ).model_dump()


def client_ip(request: Request) -> str:
    """The caller's address. Each trusted proxy appends what it saw to X-Forwarded-For, so the
    entry TRUSTED_PROXY_HOPS from the end is the client; anything further left can be forged."""
    hops = [h.strip() for h in request.headers.get("x-forwarded-for", "").split(",") if h.strip()]
    n = max(settings.TRUSTED_PROXY_HOPS, 1)
    if len(hops) >= n:
        return hops[-n]
    if hops:
        return hops[0]
    return request.client.host if request.client else ""


@router.get("/methods")
async def methods():
    """What the sign-in page offers. `mail` false = this server sends no mail; codes are then
    fetched by the operator (scripts/login_code.py)."""
    return ok({"code": True, "mail": mail_enabled(), "passkey": True})


class CodeRequest(BaseModel):
    email: str = Field(max_length=300)
    # Sign-up through an admin-made link: a new address may then get a code too.
    registration_token: str | None = Field(default=None, max_length=64)


class CodeVerify(BaseModel):
    code_id: str = Field(max_length=100)
    code: str = Field(max_length=40)


async def _may_get_code(db: AsyncSession, email: str, registration_token: str | None) -> bool:
    if await get_active_user_by_email(db, email) is not None:
        return True
    if registration_token is None:
        return False
    # A new address only with a usable link; an existing but deactivated account never.
    taken = await db.execute(select(User.id).where(User.email == email))
    return taken.first() is None and await is_link_usable(db, registration_token)


@router.post("/code/request")
async def code_request(request: Request, payload: CodeRequest, db: AsyncSession = Depends(get_db)):
    """Same answer whether the address may sign in or not — only the mail stays away."""
    email = codes.clean_email(payload.email)
    if email is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Bitte eine gültige E-Mail-Adresse angeben.")
    try:
        code_id, code = await codes.issue(db, email, client_ip(request))
    except codes.TooManyCodes:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Zu viele Codes angefordert. Bitte später noch einmal versuchen oder mit Passkey anmelden.",
        )
    if await _may_get_code(db, email, payload.registration_token):
        if not mail_enabled():
            # Never the code in the log. The operator fetches it with the script.
            logger.warning(
                "Mail is off — sign-in code for %s: run `python -m scripts.login_code <address>`",
                codes.mask_email(email),
            )
        else:
            subject, html, text = login_code_email(code, int(codes.VALID_FOR.total_seconds() // 60))
            if not await send_email(email, subject, html, text):
                await codes.discard(db, code_id)
                logger.error("Sign-in code to %s was NOT sent", codes.mask_email(email))
                raise HTTPException(
                    status.HTTP_502_BAD_GATEWAY,
                    "Die Mail konnte nicht gesendet werden. Bitte später noch einmal versuchen "
                    "oder mit Passkey anmelden.",
                )
    return ok({"code_id": code_id, "valid_seconds": int(codes.VALID_FOR.total_seconds())})


@router.post("/code/verify")
async def code_verify(response: Response, payload: CodeVerify, db: AsyncSession = Depends(get_db)):
    email = await codes.redeem(db, payload.code_id, payload.code)
    user = await get_active_user_by_email(db, email) if email else None
    if user is None:  # checked again here: deactivated since the code was requested
        raise HTTPException(status.HTTP_400_BAD_REQUEST, WRONG_CODE)
    if not user.email_verified:
        user.email_verified = True  # the code proved the address
    return ok(await start_session(db, response, user))


@router.post("/refresh")
async def refresh_token(
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="No refresh token")
    try:
        payload = decode_token(token, expected_type="refresh")
        user_id = int(payload["sub"])
    except (ValueError, KeyError, TypeError):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")
    # Refresh tokens don't carry a role claim — look up the current role so the
    # new access token reflects any admin promotion/demotion since last login.
    user = await db.get(User, user_id)
    if not user or not user.is_active or not token_still_valid(payload, user):
        # A raised HTTPException would drop the cookie header, so answer directly.
        refused = JSONResponse({"detail": "User not available"}, status_code=status.HTTP_401_UNAUTHORIZED)
        _clear_refresh_cookie(refused)
        return refused
    access = create_access_token(str(user.id), user.role.value)
    # Sliding session: re-issue the refresh cookie with a fresh expiry on every
    # successful refresh so an active user's window rolls forward and never hits
    # a hard cap N days after login. Idle past REFRESH_TOKEN_EXPIRE_DAYS (the
    # cookie's max-age) still expires and logs the user out.
    _set_refresh_cookie(response, create_refresh_token(str(user.id)))
    return ok({"access_token": access, "token_type": "bearer"})


@router.post("/logout")
async def logout(response: Response):
    _clear_refresh_cookie(response)
    return ok({"message": "Logged out"})


@router.post("/logout-others")
async def logout_others(
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """"Auf allen anderen Geräten abmelden": cut off every token issued so far, then sign
    this device in again with fresh ones."""
    end_sessions(user)
    await db.commit()
    return ok(await start_session(db, response, user))


@router.post("/accept-invite")
@limiter.limit("10/minute")
async def accept_invite_route(
    request: Request,
    response: Response,
    payload: AcceptInviteRequest,
    db: AsyncSession = Depends(get_db),
):
    try:
        decoded = decode_token(payload.token, expected_type="invite")
        email = decoded["sub"]
    except (ValueError, KeyError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired invite")
    try:
        user = await accept_invite(db, email, payload.name)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return ok(await start_session(db, response, user))


@router.get("/registration/{token}")
@limiter.limit("30/minute")
async def registration_link_check(
    request: Request,
    token: str,
    db: AsyncSession = Depends(get_db),
):
    """Lets the sign-up page say "link invalid" before the person fills in the form."""
    return ok({"valid": await is_link_usable(db, token)})


@router.post("/register", status_code=status.HTTP_201_CREATED)
@limiter.limit("10/minute")
async def register_route(
    request: Request,
    response: Response,
    payload: RegisterRequest,
    db: AsyncSession = Depends(get_db),
):
    """Second step of a sign-up through a registration link: the mail code proves the address,
    then the account is created (one use of the link) and signed in. An address that already
    has an account is simply signed in, without using up the link."""
    email = await codes.redeem(db, payload.code_id, payload.code)
    if email is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, WRONG_CODE)
    user = await get_active_user_by_email(db, email)
    if user is None:
        try:
            user = await register_with_link(db, payload.token, email, payload.name)
        except ValueError as e:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return ok(await start_session(db, response, user))

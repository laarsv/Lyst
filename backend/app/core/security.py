import secrets
from datetime import datetime, timedelta, timezone
from typing import TYPE_CHECKING, Any

from jose import JWTError, jwt
from passlib.context import CryptContext

from app.core.config import settings

if TYPE_CHECKING:
    from app.models.user import User

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def unusable_password_hash() -> str:
    """Accounts no longer have a password. The column stays NOT NULL (old hashes are the way
    back for four weeks), so new accounts get the hash of a random value nobody ever sees: the
    previous release would still answer such a login with a clean 401."""
    return hash_password(secrets.token_urlsafe(32))


def _create_token(data: dict[str, Any], expires_delta: timedelta, token_type: str) -> str:
    to_encode = data.copy()
    now = datetime.now(timezone.utc)
    # "sat" = issue time in milliseconds. JWT's own "iat" has whole seconds only, too coarse to
    # tell a token issued just before "log out everywhere" from the fresh one issued just after.
    to_encode.update(
        {"exp": now + expires_delta, "iat": now, "sat": int(now.timestamp() * 1000), "type": token_type}
    )
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def token_still_valid(payload: dict[str, Any], user: "User") -> bool:
    """False for a token issued before user.sessions_valid_after (deactivation, "log out on
    all other devices"). Tokens from before this feature carry no "sat" and count as issued
    at 0 — they keep working until the first cut-off is set for that account."""
    if user.sessions_valid_after is None:
        return True
    issued_ms = payload.get("sat")
    if not isinstance(issued_ms, int):
        issued_ms = 0
    return issued_ms >= int(user.sessions_valid_after.timestamp() * 1000)


def create_access_token(subject: str, role: str) -> str:
    return _create_token(
        {"sub": subject, "role": role},
        timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
        "access",
    )


def create_refresh_token(subject: str) -> str:
    return _create_token(
        {"sub": subject},
        timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
        "refresh",
    )


def create_invite_token(email: str) -> str:
    return _create_token(
        {"sub": email},
        timedelta(hours=settings.INVITE_TOKEN_EXPIRE_HOURS),
        "invite",
    )


def decode_token(token: str, expected_type: str | None = None) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    except JWTError as e:
        raise ValueError(f"Invalid token: {e}") from e
    if expected_type and payload.get("type") != expected_type:
        raise ValueError(f"Wrong token type: expected {expected_type}, got {payload.get('type')}")
    return payload

from fastapi import Request
from slowapi import Limiter

from app.core.config import settings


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


limiter = Limiter(key_func=client_ip, default_limits=[])

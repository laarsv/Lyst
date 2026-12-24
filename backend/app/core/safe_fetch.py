"""HTTP GET for addresses that come from users or from imported pages (recipe import).

The backend sits inside the home network, so such a URL must never reach the router, other
containers or services on the host. The check sits where the connection is opened: it covers
every redirect, and the address that was checked is the one connected to (no DNS rebinding).
"""
from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urlsplit

import httpcore
import httpx

from app.core.config import settings


async def _resolve(host: str) -> list[str]:
    # IPv4 only: devices at home usually have public IPv6 addresses, so "public" would not
    # mean "outside" there.
    infos = await asyncio.get_running_loop().getaddrinfo(
        host, None, family=socket.AF_INET, type=socket.SOCK_STREAM
    )
    return list(dict.fromkeys(info[4][0] for info in infos))


async def _own_addresses() -> set[str]:
    """This server's own public address. A reverse proxy there may serve home-only sites to
    callers from the home network, which is what a request from here looks like."""
    try:
        return set(await _resolve(urlsplit(settings.FRONTEND_URL).hostname or ""))
    except OSError:
        return set()


async def public_addresses(host: str) -> list[str]:
    try:
        found = await _resolve(host)
    except (OSError, UnicodeError) as e:
        raise httpcore.ConnectError(f"cannot resolve {host}") from e
    own = await _own_addresses()
    for raw in found:
        ip = ipaddress.ip_address(raw)
        if not ip.is_global or ip.is_multicast or raw in own:
            raise httpcore.ConnectError(f"{host} is not a public address")
    return found


class _PublicOnlyBackend(httpcore.AsyncNetworkBackend):
    def __init__(self) -> None:
        self._inner = httpcore.AnyIOBackend()

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        if port not in (80, 443):
            raise httpcore.ConnectError(f"port {port} is not allowed")
        error: Exception = httpcore.ConnectError(f"cannot connect to {host}")
        for ip in await public_addresses(host):
            try:
                return await self._inner.connect_tcp(
                    ip, port, timeout=timeout, local_address=local_address, socket_options=socket_options
                )
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as e:
                error = e
        raise error

    async def connect_unix_socket(self, path, timeout=None, socket_options=None):
        raise httpcore.ConnectError("unix sockets are not allowed")

    async def sleep(self, seconds: float) -> None:
        await self._inner.sleep(seconds)


def _transport() -> httpx.AsyncHTTPTransport:
    transport = httpx.AsyncHTTPTransport()
    # httpx has no public option for this; tests/test_safe_fetch.py fails if it stops working.
    transport._pool._network_backend = _PublicOnlyBackend()
    return transport


async def fetch_public(
    url: str, *, max_bytes: int, headers: dict[str, str]
) -> tuple[bytes, httpx.Response]:
    """(body, response). Raises httpx.HTTPError for anything not public, an error status or a
    body over max_bytes; the download stops there."""
    async with httpx.AsyncClient(
        transport=_transport(), trust_env=False, timeout=15.0, follow_redirects=True, headers=headers
    ) as client:
        async with client.stream("GET", url) as r:
            r.raise_for_status()
            body = bytearray()
            async for chunk in r.aiter_bytes():
                body += chunk
                if len(body) > max_bytes:
                    raise httpx.HTTPError(f"response larger than {max_bytes} bytes")
            return bytes(body), r

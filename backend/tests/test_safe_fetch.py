"""Recipe import must not reach anything inside the home network (app/core/safe_fetch.py)."""
import asyncio
import socket

import httpcore
import httpx
import pytest

from app.core import safe_fetch
from app.core.config import settings
from app.services.import_service import RecipeImportError, _fetch_html
from app.services.picnic_import_service import _download_image as picnic_image
from app.services.recipe_image_extractor import _download_image as recipe_image


@pytest.fixture
def dns(monkeypatch):
    """Host name -> address, without real DNS. IP literals resolve to themselves."""
    names: dict[str, str] = {"localhost": "127.0.0.1"}

    async def resolve(host):
        if host in names:
            return [names[host]]
        try:
            return [socket.inet_ntoa(socket.inet_aton(host))]
        except OSError as e:
            raise socket.gaierror(host) from e

    monkeypatch.setattr(safe_fetch, "_resolve", resolve)
    return names


@pytest.fixture
def web(monkeypatch):
    """Answers instead of the internet; records which addresses were really connected to."""
    connected: list[str] = []
    answers: list[bytes] = []

    async def connect(self, host, port, **kwargs):
        connected.append(host)
        return httpcore.AsyncMockStream([answers.pop(0)])

    monkeypatch.setattr(httpcore.AnyIOBackend, "connect_tcp", connect)
    return connected, answers


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/", "http://2130706433/", "http://0.0.0.0/", "http://10.0.0.5/", "http://172.18.0.4/",
        "http://192.168.178.1/", "http://169.254.169.254/latest/", "http://100.64.0.1/", "http://224.0.0.1/",
        "http://[::1]/", "http://[::ffff:192.168.178.1]/", "http://picnic-sidecar/", "http://example.org:8091/",
        "http://home.example.org/", "file:///etc/passwd", "ftp://example.org/", "http://",
    ],
)
async def test_internal_addresses_are_refused(url, dns, web):
    dns.update({"picnic-sidecar": "172.18.0.4", "example.org": "93.184.215.14", "home.example.org": "192.168.178.6"})
    with pytest.raises(RecipeImportError):
        await _fetch_html(url)
    assert await recipe_image(url) is None and await picnic_image(url) is None
    assert web[0] == []


async def test_own_public_address_is_refused(dns, web, monkeypatch):
    monkeypatch.setattr(settings, "FRONTEND_URL", "https://lyst.example.org")
    dns.update({"lyst.example.org": "93.184.215.20", "router.example.org": "93.184.215.20"})
    with pytest.raises(RecipeImportError):
        await _fetch_html("http://router.example.org/")
    assert web[0] == []


async def test_public_page_works_and_the_checked_address_is_used(dns, web):
    connected, answers = web
    dns["example.org"] = "93.184.215.14"
    answers.append(b"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=iso-8859-1\r\nContent-Length: 5\r\n\r\nK\xe4se!")
    assert await _fetch_html("http://example.org/") == "Käse!"
    assert connected == ["93.184.215.14"]


async def test_redirect_to_the_inside_is_refused(dns, web):
    connected, answers = web
    dns["example.org"] = "93.184.215.14"
    answers.append(b"HTTP/1.1 302 Found\r\nLocation: http://192.168.178.1/\r\nContent-Length: 0\r\n\r\n")
    with pytest.raises(RecipeImportError):
        await _fetch_html("http://example.org/")
    assert connected == ["93.184.215.14"]


async def test_too_large_answer_is_cut_off(dns, web):
    dns["example.org"] = "93.184.215.14"
    web[1].append(b"HTTP/1.1 200 OK\r\nContent-Length: 2000\r\n\r\n" + b"x" * 2000)
    with pytest.raises(httpx.HTTPError):
        await safe_fetch.fetch_public("http://example.org/", max_bytes=1000, headers={})


async def test_real_resolver_refuses_localhost():
    with pytest.raises(httpcore.ConnectError):
        await asyncio.wait_for(safe_fetch.public_addresses("localhost"), 5)

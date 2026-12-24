import logging

import httpx
from uvicorn.logging import AccessFormatter

import app.main  # noqa: F401 — installs the filters
from app.core.config import settings
from app.services import nutrition_lookup_service as nutrition


def _emit(name, msg, *args):
    logger = logging.getLogger(name)
    record = logger.makeRecord(name, logging.INFO, "", 0, msg, args, None)
    assert logger.filter(record)
    return record


def test_token_is_redacted_in_uvicorn_logs():
    ws = _emit("uvicorn.error", '%s - "WebSocket %s" [accepted]', ("1.2.3.4", 0),
               "/ws/user?token=geheim&client_id=abc")
    assert "geheim" not in ws.getMessage()
    assert "token=***&client_id=abc" in ws.getMessage()

    access = _emit("uvicorn.access", '%s - "%s %s HTTP/%s" %d', "1.2.3.4:0", "GET",
                   "/ws/lists/8?client_id=abc&token=geheim", "1.1", 403)
    line = AccessFormatter('%(client_addr)s "%(request_line)s" %(status_code)s', use_colors=False).format(access)
    assert "geheim" not in line and "client_id=abc&token=***" in line and "403" in line


async def test_usda_key_is_sent_as_header_and_not_logged(monkeypatch, caplog):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(400)

    real = httpx.AsyncClient
    monkeypatch.setattr(settings, "FDC_API_KEY", "geheim")
    monkeypatch.setattr(nutrition.httpx, "AsyncClient",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    with caplog.at_level(logging.INFO):
        assert await nutrition._fetch_usda("onion") == ([], True)
    assert seen[0].headers["X-Api-Key"] == "geheim"
    assert "USDA search failed" in caplog.text
    assert "geheim" not in caplog.text

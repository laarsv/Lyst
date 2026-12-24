"""Keep `?token=…` out of uvicorn's logs.

The WebSocket routes carry the access token in the query string (browsers can't
send headers there), and uvicorn logs the full path of every request.
"""
import logging
import re

_TOKEN_RE = re.compile(r"([?&]token=)[^&\s\"]+")


class TokenRedactionFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            # Per argument: uvicorn's access formatter unpacks record.args itself.
            record.args = tuple(
                _TOKEN_RE.sub(r"\1***", a) if isinstance(a, str) else a for a in record.args
            )
        return True


def install_token_redaction() -> None:
    for name in ("uvicorn.access", "uvicorn.error"):  # WebSocket lines go to uvicorn.error
        logging.getLogger(name).addFilter(TokenRedactionFilter())

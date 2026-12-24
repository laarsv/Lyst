"""In-memory WebSocket connection registry for real-time list collaboration.

One process, one registry — no Redis fan-out. That's intentional for the
home-server use case; if Lyst ever scales to multiple backend replicas
we'd need to swap this for a Redis pub/sub layer.
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger(__name__)

_closing: set[asyncio.Task] = set()


def close_in_background(ws: WebSocket) -> None:
    """Closing waits for the other side's answer, which a sleeping phone never sends. The
    socket is already off the registry, so nothing is sent to it any more."""

    async def close() -> None:
        try:
            await ws.close(code=4401)
        except Exception as e:
            logger.debug("ws close failed: %s", e)

    task = asyncio.create_task(close())
    _closing.add(task)
    task.add_done_callback(_closing.discard)


class ConnectionManager:
    def __init__(self) -> None:
        # list_id → { websocket: client_id-or-None }
        self._conns: dict[int, dict[WebSocket, str | None]] = {}
        self._users: dict[WebSocket, int] = {}

    async def connect(self, list_id: int, websocket: WebSocket, client_id: str | None, user_id: int) -> None:
        await websocket.accept()
        self._users[websocket] = user_id
        self._conns.setdefault(list_id, {})[websocket] = client_id
        logger.debug(
            "ws connect list_id=%s client_id=%s peers=%d",
            list_id, client_id, len(self._conns[list_id]),
        )

    def disconnect(self, list_id: int, websocket: WebSocket) -> None:
        self._users.pop(websocket, None)
        peers = self._conns.get(list_id)
        if not peers:
            return
        peers.pop(websocket, None)
        if not peers:
            self._conns.pop(list_id, None)

    def close_user(self, user_id: int, list_id: int | None = None) -> None:
        """The user lost access: cut their connections to this list, or to every list."""
        for lid in [list_id] if list_id is not None else list(self._conns):
            for ws in [w for w in self._conns.get(lid, {}) if self._users.get(w) == user_id]:
                self.disconnect(lid, ws)
                close_in_background(ws)

    async def broadcast(
        self,
        list_id: int,
        message: dict[str, Any],
        *,
        exclude_client_id: str | None = None,
    ) -> None:
        peers = self._conns.get(list_id)
        if not peers:
            return
        text = json.dumps(message, default=str)
        dead: list[WebSocket] = []
        # Snapshot first — we mutate `peers` from `disconnect()` on errors.
        for ws, cid in list(peers.items()):
            if exclude_client_id and cid == exclude_client_id:
                continue
            try:
                await ws.send_text(text)
            except Exception as e:
                logger.debug("ws send failed list_id=%s err=%s", list_id, e)
                dead.append(ws)
        for ws in dead:
            self.disconnect(list_id, ws)


manager = ConnectionManager()

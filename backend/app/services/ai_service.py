"""One runtime provider for all Lyst inference. No cross-provider fallback."""
from __future__ import annotations

import json
from typing import Any

import anthropic
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.services import ollama
from app.services.settings_service import (
    get_anthropic_api_key, get_anthropic_model, get_llm_provider,
    get_ollama_model, get_ollama_vision_model,
)

parse_llm_json = ollama.extract_json
AIError = ollama.OllamaError  # same status/message contract for both providers


async def _target(db: AsyncSession | None, vision: bool) -> tuple[str, str, str]:
    if db is None:
        # Standalone lookups (e.g. concurrent nutrition translations).
        async with AsyncSessionLocal() as session:
            return await _target(session, vision)
    provider = await get_llm_provider(db)
    if provider == "anthropic":
        key = await get_anthropic_api_key(db)
        if not key:
            raise AIError(503, "Anthropic-API-Key fehlt. Bitte in den Einstellungen hinterlegen.")
        return provider, await get_anthropic_model(db), key
    model = await get_ollama_vision_model(db) if vision else await get_ollama_model(db)
    return provider, model, ""


def _image_type(data: str) -> str:
    if data.startswith("/9j/"):
        return "image/jpeg"
    if data.startswith("iVBORw0KGgo"):
        return "image/png"
    if data.startswith("UklGR"):
        return "image/webp"
    raise AIError(422, "Bitte ein JPEG-, PNG- oder WebP-Bild verwenden.")


async def _invoke(prompt: str, *, db: AsyncSession | None = None,
                  image: str | None = None, structured: bool = False,
                  system: str | None = None, temperature: float = 0.1,
                  max_tokens: int | None = None, timeout: float | None = None,
                  format_schema: dict | None = None, think: bool | None = None) -> Any:
    provider, model, key = await _target(db, image is not None)
    if provider == "ollama":
        options = dict(model=model, system=system, temperature=temperature,
                       max_tokens=max_tokens, timeout=timeout)
        if image is not None:
            vision_fn = ollama.call_vision_json if structured else ollama.call_vision
            return await vision_fn(prompt, image, **options)
        text_fn = ollama.call_text_json if structured else ollama.call_text
        return await text_fn(prompt, format_schema=format_schema, think=think, **options)

    content = []
    if image is not None:
        content.append({"type": "image", "source": {
            "type": "base64", "media_type": _image_type(image), "data": image,
        }})
    content.append({"type": "text", "text": prompt})
    instruction = system or ""
    if structured:
        instruction += "\nAntworte nur mit gültigem JSON ohne Markdown."
        if format_schema:
            instruction += "\nJSON-Schema: " + json.dumps(format_schema, ensure_ascii=False)

    # Claude uses a different token budget (including reasoning). Do not send
    # local-only sampling or thinking flags to the Messages API.
    try:
        async with anthropic.AsyncAnthropic(
            api_key=key, timeout=timeout or settings.ANTHROPIC_TIMEOUT_SECONDS, max_retries=0,
        ) as client:
            response = await client.messages.create(
                model=model, max_tokens=max(1024, max_tokens or 8192),
                system=instruction, messages=[{"role": "user", "content": content}],
            )
    except anthropic.APITimeoutError as e:
        raise AIError(504, "Claude hat zu lange gebraucht.") from e
    except anthropic.RateLimitError as e:
        raise AIError(429, "Anthropic-Anfragelimit erreicht.") from e
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as e:
        raise AIError(502, "Bitte den Anthropic-API-Key und die Berechtigungen prüfen.") from e
    except anthropic.NotFoundError as e:
        raise AIError(502, "Das ausgewählte Claude-Modell ist nicht verfügbar.") from e
    except anthropic.APIError as e:
        raise AIError(502, "Claude konnte die Anfrage nicht verarbeiten.") from e
    if response.stop_reason == "refusal":
        raise AIError(422, "Claude hat die Anfrage abgelehnt.")
    if response.stop_reason == "max_tokens":
        raise AIError(502, "Claude-Antwort wurde abgeschnitten.")
    raw = "".join(b.text for b in response.content if b.type == "text")
    if not raw.strip():
        raise AIError(502, "Claude hat keine Antwort geliefert.")
    if not structured:
        return raw
    try:
        return parse_llm_json(raw)
    except json.JSONDecodeError as e:
        raise AIError(502, "Die KI-Antwort konnte nicht verarbeitet werden.") from e


async def call_text(prompt: str, **kwargs) -> str:
    return await _invoke(prompt, **kwargs)


async def call_text_json(prompt: str, **kwargs) -> Any:
    return await _invoke(prompt, structured=True, **kwargs)


async def call_vision(prompt: str, image_base64: str, **kwargs) -> str:
    return await _invoke(prompt, image=image_base64, **kwargs)


async def call_vision_json(prompt: str, image_base64: str, **kwargs) -> Any:
    return await _invoke(prompt, image=image_base64, structured=True, **kwargs)

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.core.database import AsyncSessionLocal
from app.services import ai_service as ai, settings_service as conf
from app.services.category_service import categorize_item


async def test_runtime_provider_switch(monkeypatch):
    create = AsyncMock()
    fake = AsyncMock()
    fake.__aenter__.return_value = SimpleNamespace(messages=SimpleNamespace(create=create))
    monkeypatch.setattr(ai.anthropic, "AsyncAnthropic", lambda **kw: fake)
    local = AsyncMock(return_value={"category": "Backwaren"})
    monkeypatch.setattr(ai.ollama, "call_text_json", local)
    image = AsyncMock(return_value="Foto")
    monkeypatch.setattr(ai.ollama, "call_vision", image)
    async with AsyncSessionLocal() as db:
        try:
            await conf.set_setting(db, conf.KEY_LLM_PROVIDER, "anthropic")
            await conf.set_setting(db, conf.KEY_ANTHROPIC_MODEL, "test-model")
            await conf.set_anthropic_api_key(db, "test")
            block = SimpleNamespace(type="text", text='{"category":"Backwaren"}')
            create.return_value = SimpleNamespace(stop_reason="end_turn", content=[block])
            assert await categorize_item(db, "Brot") == "Backwaren"
            assert create.call_args.kwargs["model"] == "test-model"
            assert "temperature" not in create.call_args.kwargs
            assert "Backwaren" in create.call_args.kwargs["system"]
            await ai.call_vision_json("Test", "iVBORw0KGgoAAA", db=db)
            assert create.call_args.kwargs["messages"][0]["content"][0]["source"]["media_type"] == "image/png"
            block.text = "Titel"
            assert await ai.call_text("Notiz") == "Titel"
            assert await ai.call_vision("OCR", "/9j/AAAA") == "Titel"
            with pytest.raises(ai.AIError):
                await ai.call_text_json("Ungültiges JSON")
            local.assert_not_called()
            image.assert_not_called()
            await conf.set_setting(db, conf.KEY_LLM_PROVIDER, "ollama")
            await conf.set_setting(db, conf.KEY_OLLAMA_MODEL, "test-local")
            await conf.set_setting(db, conf.KEY_OLLAMA_VISION_MODEL, "test-vision")
            assert await categorize_item(db, "Brot") == "Backwaren"
            assert local.call_args.kwargs["model"] == "test-local"
            assert local.call_args.kwargs["think"] is False
            assert await ai.call_vision("OCR", "/9j/AAAA", db=db) == "Foto"
            assert image.call_args.kwargs["model"] == "test-vision"
        finally:
            for setting in (conf.KEY_LLM_PROVIDER, conf.KEY_ANTHROPIC_MODEL,
                            conf.KEY_ANTHROPIC_API_KEY, conf.KEY_OLLAMA_MODEL, conf.KEY_OLLAMA_VISION_MODEL):
                await conf.set_setting(db, setting, None)


async def test_bad_recipe_response(monkeypatch):
    from app.services import import_service
    monkeypatch.setattr(import_service, "call_text_json", AsyncMock(return_value={"title": []}))
    async with AsyncSessionLocal() as db:
        with pytest.raises(import_service.RecipeImportError):
            await import_service.import_recipe_from_text("Testrezept mit Zutaten und Anleitung", db)

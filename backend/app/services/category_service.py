"""Ollama-powered list-item categorizer.

The category set and prompt branch on the list's `ListType`. SHOPPING and
PACKING each carry their own fixed taxonomy + system prompt; CHECKLIST
and CUSTOM lists deliberately return None — the AI list generator
pre-fills CHECKLIST categories at creation time and CUSTOM lists have
no categorization by spec.

Output contract: the model returns `{"category": "<one of CATEGORIES>"}`.
The JSON schema restricts output to the allowed names for this list type.
"""
from __future__ import annotations

import logging

from sqlalchemy.dialects.postgresql import insert
from app.models.list_item import ListCategoryMemory
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.list import ListType
from app.services.ollama import OllamaError, call_text_json
from app.services.settings_service import get_ollama_model

logger = logging.getLogger(__name__)


# Shopping: groceries, drugstore goods, household basics. Order is the
# display order in the grouped view.
CATEGORIES_SHOPPING: list[str] = [
    "Obst & Gemüse",
    "Milchprodukte",
    "Tiefkühl",
    "Backwaren",
    "Fleisch & Fisch",
    "Getränke",
    "Trockenwaren",
    "Süßes",
    "Hygiene",
    "Sonstiges",
]

# Packing: travel + outdoor staples. Granularity tuned so a typical pack
# list (hiking trip, weekend away) yields multiple non-empty buckets
# instead of dumping everything into "Sonstiges".
CATEGORIES_PACKING: list[str] = [
    "Kleidung",
    "Schuhe",
    "Hygiene & Pflege",
    "Elektronik",
    "Dokumente",
    "Medikamente",
    "Sport & Freizeit",
    "Reiseausstattung",
    "Sonstiges",
]

DEFAULT_CATEGORY = "Sonstiges"


# Legacy export: some call sites still import the bare `CATEGORIES`. Keep
# it pointing at the shopping set so old code keeps working — it's now
# an alias rather than the source of truth.
CATEGORIES = CATEGORIES_SHOPPING


def categories_for_type(list_type: ListType | None) -> list[str] | None:
    """Return the fixed category set for the given list type, or None if
    the type has no categorization (CHECKLIST: dynamic via AI generator;
    CUSTOM: no categories at all)."""
    if list_type == ListType.SHOPPING:
        return CATEGORIES_SHOPPING
    if list_type == ListType.PACKING:
        return CATEGORIES_PACKING
    return None


def _system_prompt(list_type: ListType, categories: list[str]) -> str:
    if list_type == ListType.PACKING:
        return (
            "Du ordnest einen Eintrag auf einer Pack- oder Reiseliste einer "
            "von festen Kategorien zu. Antworte AUSSCHLIESSLICH mit einem "
            'JSON-Objekt: {"category": "<eine Kategorie>"}. '
            "Erlaubte Kategorien (genau so geschrieben): "
            + ", ".join(categories)
            + ". Hinweise: Kleidungsstücke (T-Shirt, Pulli, Hose) gehören "
            "in 'Kleidung'; Sneaker/Wanderschuhe in 'Schuhe'; Zahnbürste, "
            "Shampoo, Sonnencreme in 'Hygiene & Pflege'; Ladekabel, "
            "Handy, Powerbank in 'Elektronik'; Pass, Tickets, Versicherung "
            "in 'Dokumente'; Tabletten in 'Medikamente'; Wanderstöcke, "
            "Badeanzug, Buch in 'Sport & Freizeit'; Rucksack, Adapter, "
            "Schlafsack in 'Reiseausstattung'."
        )
    # Default: shopping copy (unchanged wording).
    return (
        "Du ordnest ein Einkaufs-Item einer von 10 festen Kategorien zu. "
        "Antworte AUSSCHLIESSLICH mit einem JSON-Objekt: "
        '{"category": "<eine Kategorie>"}. '
        "Erlaubte Kategorien (genau so geschrieben): "
        + ", ".join(categories)
    )


async def categorize_item(
    db: AsyncSession,
    text: str,
    list_type: ListType | None = None,
) -> str | None:
    """Return one of the type-appropriate categories, or None if:
       - Ollama is unreachable
       - the list type has no fixed category set (CHECKLIST, CUSTOM)
       - the model's reply couldn't be parsed after one retry

    The caller leaves item.category as null when None is returned; the UI
    offers manual assignment and retry.

    `list_type` defaults to SHOPPING for backwards compatibility with any
    older call sites that haven't been updated yet — but new code should
    pass it explicitly.
    """
    effective_type = list_type if list_type is not None else ListType.SHOPPING
    categories = categories_for_type(effective_type)
    if categories is None:
        # CHECKLIST / CUSTOM: no fixed taxonomy. Skip the round-trip
        # entirely so the item stays uncategorized until the user picks
        # one manually (CHECKLIST) or never (CUSTOM).
        return None

    cleaned = (text or "").strip()
    if not cleaned:
        return DEFAULT_CATEGORY

    model = await get_ollama_model(db)
    system_prompt = _system_prompt(effective_type, categories)
    try:
        # Short timeout — we don't want a slow Ollama to block the worker
        # for minutes per item; 30 s is plenty for a one-word response on
        # an already-loaded model (which it is, thanks to keep_alive=-1).
        parsed = await call_text_json(
            cleaned,
            system=system_prompt,
            model=model,
            temperature=0.0,
            # qwen3 otherwise uses the entire short budget for reasoning.
            think=False,
            format_schema={
                "type": "object",
                "properties": {"category": {"type": "string", "enum": categories}},
                "required": ["category"],
            },
            max_tokens=64,
            timeout=30.0,
        )
    except OllamaError as e:
        logger.info(
            "Ollama categorization failed (type=%s): %s",
            effective_type.value,
            e.message,
        )
        return None

    value = parsed.get("category") if isinstance(parsed, dict) else None
    return value if value in categories else None


def memory_key(list_id: int, kind: ListType, text: str) -> dict:
    return {"list_id": list_id, "kind": kind.value, "name": " ".join(text.lower().split())}


async def remember(db: AsyncSession, key: dict, category: str, *, replace: bool) -> None:
    stmt = insert(ListCategoryMemory).values(**key, category=category)
    if replace:
        stmt = stmt.on_conflict_do_update(
            index_elements=["list_id", "kind", "name"], set_={"category": category}
        )
    else:
        stmt = stmt.on_conflict_do_nothing()
    await db.execute(stmt)

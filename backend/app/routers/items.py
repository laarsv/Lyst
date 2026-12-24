import logging

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy import select, delete
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

from app.core.database import AsyncSessionLocal, get_db
from app.core.dependencies import get_client_id, require_user
from app.core.responses import ok
from app.models.list import CategorizationMode, List as ListModel, ListType
from app.models.list_item import ListItem, ListCategoryMemory
from app.models.user import User
from app.schemas.list_item import (
    BulkItemsCreate,
    ListItemCreate,
    ListItemOut,
    ListItemUpdate,
    ReorderRequest,
)
from app.services.category_service import categorize_item, categories_for_type, memory_key, remember
from app.services.item_service import (
    bulk_create_items,
    create_item,
    delete_item,
    get_item,
    list_items,
    reorder_items,
    update_item,
)
from app.services.list_service import get_list_for_user
from app.services.realtime_events import emit_list_event, emit_list_item_event
from app.services.task_service import apply_task_fields, list_assignable_user_ids
from app.services.task_notification_service import notify_task_assigned_list_item
from app.services.ws_manager import manager as ws_manager

router = APIRouter(prefix="/lists/{list_id}/items", tags=["items"])


def _item_out(it) -> dict:
    """Serialise a ListItem to the wire format. Surfaces assignee_name
    when the relationship is loaded — callers that didn't selectinload
    `assignee` will see `None` regardless of whether the column is set.
    Detail-page reads always load the relationship; the categorize
    background task reuses this function but doesn't need the name."""
    payload = ListItemOut.model_validate(it).model_dump(mode="json")
    try:
        # `assignee` is a relationship; touching it lazily would emit
        # a sync query inside an async context. We probe via __dict__
        # so unloaded relationships don't trigger a lazy load.
        loaded = it.__dict__.get("assignee")
        if loaded is not None and getattr(loaded, "name", None):
            payload["assignee_name"] = loaded.name
    except Exception:
        pass
    return payload


async def _ensure_edit(db: AsyncSession, list_id: int, user_id: int) -> None:
    try:
        await get_list_for_user(db, list_id, user_id, require_edit=True)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except PermissionError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))


async def _list_mode(db: AsyncSession, list_id: int) -> tuple[ListType | None, CategorizationMode]:
    result = await db.execute(
        select(ListModel.type, ListModel.categorization_mode).where(ListModel.id == list_id)
    )
    row = result.one_or_none()
    if row is None:
        return None, CategorizationMode.OFF
    return row[0], row[1]


async def _categorize_in_background(
    list_id: int, item_id: int, list_type: ListType, force: bool = False
) -> bool:
    categories = categories_for_type(list_type)
    if not categories:
        return False
    async with AsyncSessionLocal() as db:
        item = await get_item(db, list_id, item_id)
        if not item or (not force and (item.category or item.category_locked)):
            return False
        key = memory_key(list_id, list_type, item.text)
        hit = None if force else await db.get(ListCategoryMemory, key)
        if hit and hit.category in categories:
            category = hit.category
        else:
            category = await categorize_item(db, item.text, list_type)
            if category is None:
                return False
        # Never overwrite edits made while waiting for the model.
        current = await db.scalar(
            select(ListItem).where(ListItem.id == item_id, ListItem.list_id == list_id,
                                   ListItem.updated_at == item.updated_at).with_for_update()
        )
        if not current or (await _list_mode(db, list_id))[0] != list_type:
            return False
        item.category = category
        item.category_locked = False
        if not hit:
            await remember(db, key, category, replace=force)
        await db.commit()
        await db.refresh(item)
        if item.assignee_id:
            await db.refresh(item, attribute_names=["assignee"])
        await ws_manager.broadcast(list_id, {"type": "item_updated", "payload": _item_out(item)})
        return True


async def _categorize_set_in_background(
    list_id: int, item_ids: list[int], force: bool, list_type: ListType
) -> None:
    try:
        for iid in item_ids:
            await _categorize_in_background(list_id, iid, list_type, force)
    finally:
        await ws_manager.broadcast(list_id, {"type": "categorization_finished", "payload": {}})


@router.post("/{item_id}/categorize")
async def retry_category(
    list_id: int, item_id: int, user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    await _ensure_edit(db, list_id, user.id)
    kind, mode = await _list_mode(db, list_id)
    if not kind or mode == CategorizationMode.OFF or not categories_for_type(kind):
        raise HTTPException(400, "Kategorisierung ist ausgeschaltet.")
    if not await get_item(db, list_id, item_id):
        raise HTTPException(404, "Eintrag nicht gefunden.")
    await db.rollback()  # Release the request connection while the model runs.
    await _categorize_in_background(list_id, item_id, kind)
    item = await get_item(db, list_id, item_id)
    if not item or not item.category:
        raise HTTPException(503, "Keine Zuordnung möglich. Bitte wähle eine Kategorie.")
    return ok(_item_out(item))


class ClearItems(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=10000)
    checked_only: bool


@router.post("/clear")
async def clear_items(
    list_id: int, payload: ClearItems, user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db), client_id: str | None = Depends(get_client_id),
):
    await _ensure_edit(db, list_id, user.id)
    # Only remove the rows the user confirmed, never concurrent additions.
    stmt = delete(ListItem).where(ListItem.list_id == list_id, ListItem.id.in_(payload.ids))
    if payload.checked_only:
        stmt = stmt.where(ListItem.is_checked.is_(True))
    ids = list((await db.scalars(stmt.returning(ListItem.id))).all())
    await db.commit()
    await ws_manager.broadcast(list_id, {"type": "items_removed", "payload": ids})
    await emit_list_event(db, list_id, "list.updated", actor_id=user.id, client_id=client_id)
    return ok(ids)


@router.get("")
async def get_items(
    list_id: int,
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        await get_list_for_user(db, list_id, user.id)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    items = await list_items(db, list_id)
    return ok([_item_out(it) for it in items])


@router.post("", status_code=status.HTTP_201_CREATED)
async def post_item(
    list_id: int,
    payload: ListItemCreate,
    background: BackgroundTasks,
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
    client_id: str | None = Depends(get_client_id),
):
    await _ensure_edit(db, list_id, user.id)
    item = await create_item(db, list_id, **payload.model_dump())
    out = _item_out(item)
    await ws_manager.broadcast(
        list_id, {"type": "item_created", "payload": out}, exclude_client_id=client_id
    )
    # Parallel user-channel event for cross-device cache invalidation
    # when the list isn't the user's currently-active page. The per-
    # list broadcast above stays for now — same iteration, same data,
    # different transport.
    await emit_list_item_event(
        db,
        list_id,
        item.id,
        "list.item.created",
        actor_id=user.id,
        client_id=client_id,
        payload=out,
    )
    # Fire-and-forget categorization only when the list is in AUTO mode.
    # MANUAL leaves it null until the user hits "Jetzt kategorisieren".
    list_type, mode = await _list_mode(db, list_id)
    if mode == CategorizationMode.AUTO and list_type is not None:
        background.add_task(_categorize_in_background, list_id, item.id, list_type)
    return ok(out)


@router.post("/bulk", status_code=status.HTTP_201_CREATED)
async def post_bulk(
    list_id: int,
    payload: BulkItemsCreate,
    background: BackgroundTasks,
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
    client_id: str | None = Depends(get_client_id),
):
    await _ensure_edit(db, list_id, user.id)
    items = await bulk_create_items(
        db,
        list_id,
        lines=payload.lines,
        items=[i.model_dump() for i in payload.items] if payload.items else None,
    )
    out = [_item_out(it) for it in items]
    for o in out:
        await ws_manager.broadcast(
            list_id, {"type": "item_created", "payload": o}, exclude_client_id=client_id
        )
    list_type, mode = await _list_mode(db, list_id)
    if mode == CategorizationMode.AUTO and list_type is not None:
        for it in items:
            background.add_task(_categorize_in_background, list_id, it.id, list_type)
    return ok(out)


@router.patch("/reorder")
async def patch_reorder(
    list_id: int,
    payload: ReorderRequest,
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
    client_id: str | None = Depends(get_client_id),
):
    await _ensure_edit(db, list_id, user.id)
    positions = [(i.id, i.position) for i in payload.items]
    await reorder_items(db, list_id, positions)
    await ws_manager.broadcast(
        list_id,
        {
            "type": "item_reordered",
            "payload": [{"id": i, "position": p} for i, p in positions],
        },
        exclude_client_id=client_id,
    )
    # User-channel fan-out — reorder is per-list, so the overview
    # doesn't care; only currently-mounted detail pages of users with
    # access do. Send one event for the whole batch with the
    # positions payload; resource_id is the FIRST item id just to
    # have a value (the receiving frontend keys on parent_id).
    await emit_list_item_event(
        db,
        list_id,
        positions[0][0] if positions else 0,
        "list.item.reordered",
        actor_id=user.id,
        client_id=client_id,
        payload={"positions": [{"id": i, "position": p} for i, p in positions]},
    )
    return ok({"message": "Reordered"})


@router.patch("/{item_id}")
async def patch_item(
    list_id: int,
    item_id: int,
    payload: ListItemUpdate,
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
    client_id: str | None = Depends(get_client_id),
):
    await _ensure_edit(db, list_id, user.id)
    item = await get_item(db, list_id, item_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found")
    patch = payload.model_dump(exclude_unset=True)
    # Treat any user-driven category change as a lock so the auto-categorizer
    # leaves it alone. Setting category=null also clears the lock.
    if "category" in patch:
        kind, _ = await _list_mode(db, list_id)
        categories = categories_for_type(kind)
        if categories:
            key = memory_key(list_id, kind, patch.get("text") or item.text)
            if patch["category"] is None:
                await db.execute(delete(ListCategoryMemory).filter_by(**key))
            elif patch["category"] in categories:
                await remember(db, key, patch["category"], replace=True)
            else:
                raise HTTPException(422, "Unbekannte Kategorie")
        patch["category_locked"] = patch["category"] is not None
        # Apply the category fields inline so explicit nulls (clearing) stick;
        # update_item() filters out None values for backwards compatibility.
        item.category = patch.pop("category")
        item.category_locked = patch.pop("category_locked")
    # Task fields (assignee/due/reminder). Validate assignee against
    # the parent list's access set; reject otherwise so a client can't
    # quietly assign tasks to users who don't see the list. Cleared
    # values (explicit null) pass through unchanged because they're
    # always permitted.
    if "assignee_id" in patch and patch["assignee_id"] is not None:
        allowed = await list_assignable_user_ids(db, list_id)
        if patch["assignee_id"] not in allowed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Diese Person hat keinen Zugriff auf diese Liste.",
            )
    new_assignee = apply_task_fields(item, patch)
    item = await update_item(db, item, **patch) if patch else item
    if not patch:
        await db.commit()
        await db.refresh(item)
    # Eagerly load the assignee relationship so the response payload
    # carries assignee_name without a lazy-load round-trip.
    if item.assignee_id is not None:
        await db.refresh(item, attribute_names=["assignee"])
    out = _item_out(item)
    await ws_manager.broadcast(
        list_id, {"type": "item_updated", "payload": out}, exclude_client_id=client_id
    )
    await emit_list_item_event(
        db,
        list_id,
        item.id,
        "list.item.updated",
        actor_id=user.id,
        client_id=client_id,
        payload=out,
    )
    # Best-effort assignment email — fires AFTER the commit so the
    # recipient clicking the email link sees the new assignment.
    if new_assignee is not None:
        try:
            await notify_task_assigned_list_item(db, item, user, new_assignee)
        except Exception:  # pragma: no cover
            logger.warning(
                "Assignment notification failed for list_item=%s assignee=%s",
                item.id, new_assignee.id, exc_info=True,
            )
    return ok(out)


@router.delete("/{item_id}")
async def del_item(
    list_id: int,
    item_id: int,
    user: User = Depends(require_user),
    db: AsyncSession = Depends(get_db),
    client_id: str | None = Depends(get_client_id),
):
    await _ensure_edit(db, list_id, user.id)
    item = await get_item(db, list_id, item_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Item not found")
    await delete_item(db, item)
    await ws_manager.broadcast(
        list_id,
        {"type": "item_deleted", "payload": {"id": item_id}},
        exclude_client_id=client_id,
    )
    await emit_list_item_event(
        db,
        list_id,
        item_id,
        "list.item.deleted",
        actor_id=user.id,
        client_id=client_id,
    )
    return ok({"message": "Deleted"})

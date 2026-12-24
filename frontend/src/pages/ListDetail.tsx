import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { AiListsApi, ItemsApi, ListsApi, PicnicApi, ShareApi } from '@/api/endpoints';
import { useAuthStore } from '@/store/auth';
import type { ListItem, ListSummary, ListType } from '@/types';
import { SortableItem } from '@/components/lists/SortableItem';
import { ListSettingsPanel } from '@/components/lists/ListSettingsPanel';
import { Modal } from '@/components/Modal';
import { toast } from '@/components/Toast';
import { getApiError } from '@/api/client';
import { enqueue, nextTempItemId } from '@/offline/syncQueue';
import { useListWebSocket } from '@/hooks/useListWebSocket';
import { LiveIndicator } from '@/components/LiveIndicator';
import { useConfirm, usePrompt } from '@/components/Dialogs';
import { BackLink } from '@/components/BackLink';
import { ActionMenu, type ActionMenuItem } from '@/components/ActionMenu';
import { useListFocus } from '@/components/lists/useListFocus';
import { SaveIndicator, useSaveIndicator } from '@/components/SaveIndicator';
import { invalidateOverview, useResourceQuery } from '@/hooks/useOverviewQuery';
import { formatPreview, hasParse, parseItem } from '@/utils/parseItemInput';
import {
  ChevronRight,
  ListPlus,
  Pin,
  PinOff,
  RotateCcw,
  BookmarkPlus,
  Brush, Plus, CircleHelp, Minimize2, ListChecks,
  Settings,
  Sparkles,
  MoreHorizontal,
  Loader2,
  ChevronDown,
  ShoppingCart,
} from 'lucide-react';
import { AiSuggestionModal } from '@/components/AiSuggestionModal';
import { MergeDuplicatesModal } from '@/components/lists/MergeDuplicatesModal';
import { PicnicCartModal } from '@/components/lists/PicnicCartModal';
import { Combine } from 'lucide-react';
import { categoryIconMapForType } from '@/data/listCategories';

const PENDING_LABEL = 'Ohne Kategorie';

export function ListDetailPage() {
  return <ListDetail key={useParams().id} />;
}

function ListDetail() {
  const [focusMode, setFocusMode] = useListFocus();
  const [clearing, setClearing] = useState<Set<number>>(new Set());
  const { id } = useParams();
  const listId = Number(id);
  const nav = useNavigate();

  const [list, setList] = useState<ListSummary | null>(null);
  const [allItems, setItems] = useState<ListItem[]>([]);
  const items = useMemo(() => allItems.filter((i) => !clearing.has(i.id)), [allItems, clearing]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [bulkOpen, setBulkOpen] = useState(false);
  // Settings panel open-state mirrored to ?settings=1 so it survives reloads
  // and back/forward navigation.
  const [params, setParams] = useSearchParams();
  const settingsOpen = params.get('settings') === '1';
  const setSettingsOpen = (open: boolean) => {
    if (open) params.set('settings', '1');
    else params.delete('settings');
    setParams(params, { replace: true });
  };
  const confirmDialog = useConfirm();
  const promptDialog = usePrompt();
  const save = useSaveIndicator();
  const [missingOpen, setMissingOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  // Optional Picnic integration: the button only exists when the backend has it configured.
  const [picnicOpen, setPicnicOpen] = useState(false);
  const [picnicConfigured, setPicnicConfigured] = useState(false);
  const isShopping = list?.type === 'SHOPPING';
  useEffect(() => {
    if (!isShopping) return;
    let cancelled = false;
    PicnicApi.status()
      .then((s) => !cancelled && setPicnicConfigured(s.configured))
      .catch(() => !cancelled && setPicnicConfigured(false));
    return () => {
      cancelled = true;
    };
  }, [isShopping]);

  const canEdit = useMemo(
    () => !!list && (list.is_owner || list.permission === 'EDIT'),
    [list],
  );

  // "Erledigte ausblenden" — hide checked items from the list body.
  // Persisted per-list to localStorage (same pattern as the collapsed
  // category sections) so the choice survives navigation + reload.
  const hideStorageKey = `lyst:list:${listId}:hide-checked`;
  const [hideChecked, setHideChecked] = useState<boolean>(() => {
    try {
      return localStorage.getItem(hideStorageKey) !== '0';
    } catch {
      return true;
    }
  });
  const toggleHideChecked = () => {
    setHideChecked((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(hideStorageKey, next ? '1' : '0');
      } catch {
        // localStorage disabled — toggle stays ephemeral this session.
      }
      return next;
    });
  };
  // Items actually rendered. Reordering still runs against the full
  // `items` array (onDragEnd looks items up by id), so hiding checked
  // rows never disturbs positions.
  const visibleItems = useMemo(
    () => items.filter((i) => !i.is_checked),
    [items],
  );

  // Users we can assign a task to (owner + collaborators). Loaded
  // alongside list/items so the per-item task popover doesn't have to
  // fire its own request when opened.
  const [assignableUsers, setAssignableUsers] = useState<{ id: number; name: string }[]>([]);

  const refresh = useCallback(async () => {
    try {
      const [l, it] = await Promise.all([ListsApi.get(listId), ItemsApi.list(listId)]);
      setList(l);
      setItems(it);
      // Fetch collaborators lazily — only when the list is owned by
      // the current user OR they're an EDIT collaborator (only those
      // see the task UI). Endpoint returns owner + every collaborator.
      try {
        const collabs = await ShareApi.collaborators(listId);
        const me = useAuthStore.getState();
        // Build the assignable set: owner + every collaborator + self.
        // We display "Eigentümer" for the parent owner when the
        // viewer isn't them (the API doesn't ship owner_name on the
        // list summary — picking up a real name would require an
        // extra round-trip we don't need today). For the common
        // owner-viewing-their-own-list case the owner IS in the auth
        // store, so the label is right.
        const out: { id: number; name: string }[] = [];
        if (l.is_owner && me.userId) {
          out.push({ id: me.userId, name: me.name ?? 'Ich' });
        } else {
          out.push({ id: l.owner_id, name: 'Eigentümer' });
          if (me.userId) {
            out.push({ id: me.userId, name: me.name ?? 'Ich' });
          }
        }
        for (const c of collabs) {
          out.push({ id: c.user_id, name: c.name });
        }
        const seen = new Set<number>();
        setAssignableUsers(
          out.filter((u) => (seen.has(u.id) ? false : (seen.add(u.id), true))),
        );
      } catch {
        setAssignableUsers([]);
      }
    } catch (e) {
      toast.error(getApiError(e));
      nav('/');
    } finally {
      setLoading(false);
    }
  }, [listId, nav]);

  // Network-first detail fetch: runs on mount, on focus/visibility
  // return, and whenever a list-detail invalidation fires (e.g. a
  // sibling tab adds an item and the user-WS dispatch pings
  // `list-detail:${listId}`). Without this, the SW's previous SWR
  // strategy fed React a stale snapshot on cold mount and the list
  // appeared empty until the user navigated away and back.
  useResourceQuery(`list-detail:${listId}`, refresh);

  // Deep-link from /tasks: /lists/<id>?task=<item_id> scrolls the matching
  // SortableItem into view and adds a .task-pulse ring for 1.5s.
  // Fires once when both `?task=` and the items state line up; clears
  // the search param so a re-render doesn't re-pulse, and re-runs when
  // items become available (the highlight might land before the first
  // refresh completes if the user deep-links into an unvisited list).
  useEffect(() => {
    const taskId = params.get('task');
    if (!taskId || items.length === 0) return;
    const id = Number(taskId);
    if (!Number.isFinite(id)) return;
    if (hideChecked && items.some(i => i.id === id && i.is_checked)) { setHideChecked(false); return; }
    const node = document.querySelector<HTMLElement>(
      `[data-list-item-id="${id}"]`,
    );
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.classList.add('task-pulse');
    const t = window.setTimeout(() => node.classList.remove('task-pulse'), 1600);
    // Drop the ?task=… so back-nav / re-render doesn't re-pulse.
    params.delete('task');
    setParams(params, { replace: true });
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.length, hideChecked, params.get('task')]);

  // Live collab — receive remote changes (skipped for messages we caused
  // ourselves: backend filters by X-Client-Id header). Polling fallback
  // simply re-fetches items if the WS stays down.
  const refreshItems = useCallback(async () => {
    try {
      setItems(await ItemsApi.list(listId));
    } catch {
      /* swallow — refresh is best-effort while polling */
    }
  }, [listId]);

  const [catTotal, setCatTotal] = useState(0);
  const onCategorizationStarted = (queued: number) => setCatTotal(queued);
  const retryCategories = async () => {
    try {
      const result = await ListsApi.categorize(listId);
      if (result.queued) onCategorizationStarted(result.queued);
      else await refreshItems();
    } catch (e) {
      toast.error(getApiError(e));
    }
  };
  useEffect(() => {
    if (!catTotal) return;
    // A client may miss the completion event during a reconnect.
    const timer = window.setTimeout(() => {
      setCatTotal(0);
      void refreshItems();
    }, 35000);
    return () => window.clearTimeout(timer);
  }, [catTotal, refreshItems]);

  const wsConnected = useListWebSocket(listId, {
    onMessage: (msg) => {
      switch (msg.type) {
        case 'item_created':
          setItems((cur) =>
            cur.some((i) => i.id === msg.payload.id) ? cur : [...cur, msg.payload],
          );
          break;
        case 'item_updated':
          setItems((cur) => cur.map((i) => i.id === msg.payload.id ? msg.payload : i));
          break;
        case 'categorization_finished':
          setCatTotal(0);
          void refreshItems();
          break;
        case 'items_removed': {
          const removed = new Set(msg.payload);
          setItems((cur) => cur.filter((i) => !removed.has(i.id)));
          break;
        }
        case 'item_deleted':
          setItems((cur) => cur.filter((i) => i.id !== msg.payload.id));
          break;
        case 'item_reordered': {
          const map = new Map(msg.payload.map((p) => [p.id, p.position]));
          setItems((cur) =>
            [...cur]
              .map((i) => (map.has(i.id) ? { ...i, position: map.get(i.id)! } : i))
              .sort((a, b) => a.position - b.position),
          );
          break;
        }
        case 'list_reset':
          setItems((cur) => cur.map((i) => ({ ...i, is_checked: false })));
          break;
      }
    },
    onPollWhileDisconnected: refreshItems,
  });

  const addItem = async (e?: FormEvent) => {
    e?.preventDefault();
    const raw = text.trim();
    if (!raw || !canEdit) return;
    // Client-side split: "200g Käse" → { quantity: 200, unit: "g", text: "Käse" }.
    // If the parser didn't recognize a structure, `text` is the whole input.
    const parsed = parseItem(raw);
    const itemText = parsed.text || raw;
    const extras = {
      quantity: parsed.quantity ?? undefined,
      unit: parsed.unit ?? undefined,
    } as { quantity?: number; unit?: string };
    try {
      const it = await ItemsApi.create(listId, itemText, extras);
      setItems((cur) => cur.some(i => i.id === it.id) ? cur : [...cur, it]);
      setText('');
      save.signalSaved();
    } catch (err) {
      // Queue offline + place an optimistic placeholder so the UI updates
      // immediately. The placeholder uses a negative id so it can't collide
      // with anything from the server.
      if (!navigator.onLine) {
        const placeholder: ListItem = {
          id: nextTempItemId(),
          list_id: listId,
          text: itemText,
          is_checked: false,
          quantity: parsed.quantity,
          unit: parsed.unit,
          position: items.length,
          category: null,
          category_locked: false,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          // Task fields default to null on offline-queued placeholders —
          // the user can still upgrade to a task once the row syncs.
          assignee_id: null,
          assignee_name: null,
          due_at: null,
          reminder_at: null,
          reminder_sent: false,
        };
        setItems((cur) => [...cur, placeholder]);
        setText('');
        await enqueue({
          kind: 'item_create',
          list_id: listId,
          item_id: placeholder.id,
          payload: { text: itemText, ...extras },
        });
        toast.info('Offline – wird synchronisiert sobald du wieder online bist.');
      } else {
        toast.error(getApiError(err));
      }
    }
  };

  const toggle = async (item: ListItem) => {
    const prev = item.is_checked;
    setItems((cur) => cur.map((i) => (i.id === item.id ? { ...i, is_checked: !prev } : i)));
    try {
      await ItemsApi.update(listId, item.id, { is_checked: !prev });
      save.signalSaved();
    } catch {
      if (!navigator.onLine) {
        await enqueue({
          kind: 'item_update',
          list_id: listId,
          item_id: item.id,
          payload: { is_checked: !prev },
        });
      } else {
        setItems((cur) => cur.map((i) => (i.id === item.id ? { ...i, is_checked: prev } : i)));
        save.signalError(() => toggle(item));
        toast.error('Konnte nicht speichern');
      }
    }
  };

  const update = async (item: ListItem, patch: Partial<ListItem>) => {
    setItems((cur) => cur.map((i) => (i.id === item.id ? { ...i, ...patch } : i)));
    try {
      await ItemsApi.update(listId, item.id, patch as any);
      save.signalSaved();
    } catch (e) {
      if (!navigator.onLine) {
        await enqueue({
          kind: 'item_update',
          list_id: listId,
          item_id: item.id,
          payload: patch as any,
        });
      } else {
        void refreshItems();
        save.signalError(() => update(item, patch));
        toast.error(getApiError(e));
      }
    }
  };

  const del = async (item: ListItem) => {
    setItems((cur) => cur.filter((i) => i.id !== item.id));
    try {
      await ItemsApi.remove(listId, item.id);
      save.signalSaved();
    } catch (e) {
      if (!navigator.onLine) {
        // If the item was itself only a queued placeholder (negative id),
        // we can short-circuit by removing the matching create op so we
        // never round-trip a doomed pair.
        if (item.id < 0) {
          // Best-effort — finding the matching op is up to the queue.
          await enqueue({
            kind: 'item_delete',
            list_id: listId,
            item_id: item.id,
            payload: {},
          });
        } else {
          await enqueue({
            kind: 'item_delete',
            list_id: listId,
            item_id: item.id,
            payload: {},
          });
        }
      } else {
        toast.error(getApiError(e));
        void refresh();
      }
    }
  };

  // Swipe-driven delete: optimistic-hide + 5s "Rückgängig" undo window.
  // Triggered by SortableItem when the touch swipe commits. If the user
  // taps undo, we restore the item at its original index and skip the
  // API call entirely; otherwise after 5s the regular `del` flow runs
  // (which is what handles the offline-queue branch). Each pending
  // delete keeps its own timer so multiple swipes can stack independently.
  const pendingUndo = useRef(new Map<number, { timer: number; original: ListItem }>());
  const softDelete = (item: ListItem) => {
    const original = items.find((i) => i.id === item.id);
    if (!original) return;
    const originalIndex = items.findIndex((i) => i.id === item.id);
    setItems((cur) => cur.filter((i) => i.id !== item.id));
    let undone = false;
    const timer = window.setTimeout(() => {
      pendingUndo.current.delete(item.id);
      if (undone) return;
      void del(original);
    }, 5000);
    pendingUndo.current.set(item.id, { timer, original });
    toast.action('Eintrag gelöscht', 'Rückgängig', () => {
      undone = true;
      window.clearTimeout(timer);
      pendingUndo.current.delete(item.id);
      setItems((cur) => {
        if (cur.some((i) => i.id === original.id)) return cur;
        const idx = Math.min(originalIndex, cur.length);
        return [...cur.slice(0, idx), original, ...cur.slice(idx)];
      });
    });
  };

  // On unmount, flush any still-pending deletes — otherwise a "swipe
  // then navigate away" in < 5s would lose the API call. Fire each
  // pending delete immediately and clear its timer.
  useEffect(
    () => () => {
      for (const [, { timer, original }] of pendingUndo.current) {
        window.clearTimeout(timer);
        void del(original);
      }
      pendingUndo.current.clear();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const onDragEnd = async (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = items.findIndex((i) => i.id === active.id);
    const newIdx = items.findIndex((i) => i.id === over.id);
    const reordered = arrayMove(items, oldIdx, newIdx);
    setItems(reordered);
    try {
      await ItemsApi.reorder(
        listId,
        reordered.map((it, i) => ({ id: it.id, position: i })),
      );
      save.signalSaved();
    } catch (err) {
      save.signalError(() => onDragEnd(e));
      toast.error(getApiError(err));
    }
  };

  const reset = async () => {
    if (
      !(await confirmDialog({
        title: 'Alle Häkchen entfernen?',
        message: 'Der aktuelle Stand wird vorher als Snapshot gesichert.',
        confirmLabel: 'Zurücksetzen',
      }))
    )
      return;
    try {
      await ListsApi.reset(listId);
      setItems((cur) => cur.map((i) => ({ ...i, is_checked: false })));
      save.signalSaved();
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  const togglePin = async () => {
    if (!list) return;
    const next = !list.is_pinned;
    // Optimistisch: der Pin ist reine Ansichtssache, ein Roundtrip-Flackern
    // waere hier auffaelliger als der seltene Fehlerfall.
    setList({ ...list, is_pinned: next });
    try {
      await (next ? ListsApi.pin(list.id) : ListsApi.unpin(list.id));
      invalidateOverview('dashboard');
      invalidateOverview('lists');
      toast.success(next ? 'Auf „Heute" angeheftet' : 'Von „Heute" gelöst');
    } catch (e) {
      setList({ ...list, is_pinned: !next });
      toast.error(getApiError(e));
    }
  };

  const saveAsTemplate = async () => {
    const name = await promptDialog({
      title: 'Vorlage speichern',
      message: 'Wie soll die Vorlage heißen?',
      defaultValue: list?.title ?? '',
      confirmLabel: 'Speichern',
    });
    if (!name) return;
    try {
      await ListsApi.duplicate(listId, { as_template: true, template_name: name, title: list?.title });
      // Dashboard's templates segment subscribes under 'templates:on' /
      // 'templates:off' — the prefix-match in invalidateOverview catches
      // both, so opening the segment shows the new template immediately.
      invalidateOverview('templates');
      toast.success('Als Vorlage gespeichert');
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  const removeList = async () => {
    if (
      !(await confirmDialog({
        title: 'Liste löschen?',
        message: 'Diese Aktion kann nicht rückgängig gemacht werden.',
        confirmLabel: 'Löschen',
        variant: 'danger',
      }))
    )
      return;
    try {
      await ListsApi.remove(listId);
      // Ping the dashboard's lists subscriber so when its mount fetch runs
      // on the next render of /, the deleted list is already gone (even
      // if Dashboard somehow stays mounted across the route change).
      invalidateOverview('lists');
      nav('/');
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  const clearItems = async (checkedOnly: boolean) => {
    const ids = items.filter(i => !checkedOnly || i.is_checked).map(i => i.id);
    if (!navigator.onLine || ids.some(id => id < 0)) {
      toast.info('Bitte warte, bis die Liste wieder synchronisiert ist.');
      return;
    }
    const label = checkedOnly ? 'Erledigte entfernen' : 'Liste leeren';
    if (!ids.length || clearing.size || !(await confirmDialog({
      title: label + '?',
      message: checkedOnly
        ? `${ids.length} erledigte Einträge werden für alle entfernt. Offene Einträge bleiben erhalten.`
        : `Alle ${ids.length} Einträge aus „${list?.title}“ werden für alle entfernt. Die Liste und ihre Freigaben bleiben erhalten.`,
      variant: 'danger', confirmLabel: label,
    }))) return;
    // Like swipe deletion, keep the originals intact during the undo window.
    // The timer survives navigation. A refresh warns before dropping the request.
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    setClearing(new Set(ids));
    const timer = window.setTimeout(async () => {
      try {
        const removed = new Set(await ItemsApi.clear(listId, ids, checkedOnly));
        setItems(cur => cur.filter(it => !removed.has(it.id)));
        invalidateOverview('lists');
        invalidateOverview('dashboard');
        invalidateOverview('tasks');
      } catch (e) {
        toast.error(getApiError(e));
      } finally {
        window.removeEventListener('beforeunload', warn);
        setClearing(new Set());
        invalidateOverview(`list-detail:${listId}`);
      }
    }, 6000);
    toast.action(checkedOnly ? 'Erledigte entfernt' : 'Liste geleert', 'Rückgängig', () => {
      window.clearTimeout(timer);
      window.removeEventListener('beforeunload', warn);
      setClearing(new Set());
    }, { durationMs: 5800 });
  };

  if (loading || !list) return <div className="text-muted/70">Lade…</div>;

  const checked = items.filter(i => i.is_checked);
  const checkedCount = checked.length;
  const pct = items.length ? Math.round((checkedCount / items.length) * 100) : 0;
  const group = isShopping ? 'Einkauf' : 'Einträge';
  const actions: ActionMenuItem[] = [];
  if (canEdit && (isShopping || list.type === 'PACKING'))
    actions.push({ group, label: 'Fehlt was?', icon: Sparkles, run: () => setMissingOpen(true) });
  if (canEdit && items.length >= 2)
    actions.push({ group, label: 'Doppelte zusammenfassen', icon: Combine, run: () => setMergeOpen(true) });
  if (isShopping && picnicConfigured)
    actions.push({ group, label: 'Zu Picnic', icon: ShoppingCart, run: () => setPicnicOpen(true) });
  if (canEdit && checkedCount)
    actions.push({ group: 'Aufräumen', label: 'Alle Häkchen entfernen', icon: RotateCcw, run: reset });
  if (canEdit && items.length && !clearing.size)
    actions.push({ group: 'Aufräumen', label: 'Liste leeren …', icon: Brush, danger: true, run: () => clearItems(false) });
  actions.push({ group: 'Liste', label: list.is_pinned ? 'Von „Heute“ lösen' : 'Auf „Heute“ anheften',
    icon: list.is_pinned ? PinOff : Pin, run: togglePin });
  if (list.is_owner) actions.push(
    { group: 'Liste', label: 'Als Vorlage speichern', icon: BookmarkPlus, run: saveAsTemplate },
    { group: 'Liste', label: 'Listeneinstellungen', icon: Settings, run: () => setSettingsOpen(true) },
  );
  const showBasket = isShopping && (!list.icon || ['🛒', '🛍️'].includes(list.icon));
  const FocusIcon = focusMode ? Minimize2 : isShopping ? ShoppingCart : ListChecks;

  return (
    <div className={focusMode ? 'max-w-[680px] mx-auto list-focus' : 'max-w-[888px] mx-auto'}>
      {!focusMode && <div className="flex items-center justify-between mb-3">
        <BackLink to="/" label="zu Listen" />
        <div className="flex gap-2"><SaveIndicator state={save.state} onRetry={save.retry} />
          <LiveIndicator connected={wsConnected} /></div>
      </div>}
      <div className={`flex items-center gap-3 sm:gap-4 ${focusMode ? 'sticky top-0 z-20 py-3 bg-page mb-2' : 'flex-wrap mb-5'}`}>
        {!focusMode && (showBasket
          ? <img src="/list-basket.svg" alt="" className="w-16 sm:w-28 -rotate-6" />
          : <span className="text-4xl sm:text-6xl">{list.icon || (list.type === 'PACKING' ? '🧳' : '📋')}</span>)}
        <div className="min-w-0 flex-1">
          <h1 className={`font-bold tracking-[-0.045em] break-words leading-tight ${focusMode ? 'text-xl sm:text-2xl' : 'text-2xl sm:text-4xl'}`}>{list.title}</h1>
          <div className="flex items-center gap-2 sm:gap-3 mt-2 text-xs sm:text-sm text-muted flex-wrap">
            <strong className="text-brand">{visibleItems.length ? visibleItems.length + ' offen' : items.length ? 'Alles erledigt' : 'Liste leer'}</strong>
            <div className="w-14 sm:w-28 h-1.5 rounded-full bg-line overflow-hidden">
              <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%`, backgroundColor: list.color || undefined }} />
            </div>
            <span>{checkedCount} von {items.length} erledigt</span>
          </div>
          {!focusMode && !list.is_owner && <div className="text-xs text-muted mt-1">Geteilt · {canEdit ? 'Bearbeiten erlaubt' : 'Nur Lesen'}</div>}
          {!focusMode && list.description && <div className="text-sm text-muted mt-1 break-words">{list.description}</div>}
        </div>
        <div className={`flex items-center gap-2 ${!focusMode && canEdit ? 'w-full sm:w-auto' : ''}`}>
          {canEdit && <button className="btn-primary min-h-11 flex-1 text-sm !rounded-xl" onClick={() => {
            setFocusMode(!focusMode);
            window.scrollTo(0, 0);
          }}><FocusIcon size={18} />{focusMode ? 'Fertig' : isShopping ? 'Einkaufen' : 'Abhaken'}</button>}
          {!focusMode && <div className="bg-surface rounded-ctl"><ActionMenu label="Listenmenü" items={actions} /></div>}
        </div>
      </div>

      {canEdit && !focusMode && (
        <form onSubmit={addItem} className="space-y-1 mb-4 sm:mb-5">
          <div className="card !rounded-2xl flex items-center gap-2 p-1.5 pl-4 focus-within:border-brand">
            <input
              className="flex-1 min-w-0 bg-transparent outline-none text-base placeholder:text-muted"
              aria-label="Eintrag hinzufügen"
              placeholder={addItemPlaceholder(list.type)}
              value={text}
              onChange={(e) => setText(e.target.value)}
              // Mobile keyboards disable these by default on inputs that
              // look "structured" — explicitly turn them on so adding
              // "200g Käse" doesn't ship with a lower-case K.
              autoCapitalize="sentences"
              autoCorrect="on"
              spellCheck
              // enterKeyHint=done labels the mobile return key as
              // "Fertig" — matches the form-submit-on-Enter pattern
              // here (the form's onSubmit fires the add path and
              // clears the input; the user types the next item).
              inputMode="text"
              enterKeyHint="done"
            />
            {text.trim() ? (
              <button key="add" className="btn-primary text-sm" type="submit" aria-label="Hinzufügen">
                <Plus size={19} /><span className="hidden sm:inline">Hinzufügen</span>
              </button>
            ) : (
              <button key="bulk" className="btn bg-brand-50 text-brand text-sm min-h-10" type="button"
                aria-label="Mehrere hinzufügen" onClick={() => setBulkOpen(true)}>
                <ListPlus size={19} /><span className="hidden sm:inline">Mehrere</span>
              </button>
            )}
          </div>
          <ParsePreview raw={text} />
        </form>
      )}

      {catTotal > 0 && <div className="flex items-center gap-2 text-sm text-muted mb-3" role="status">
        <Loader2 className="animate-spin" size={16} />Kategorien werden zugeordnet …
      </div>}

      <div className="card !rounded-2xl px-3 sm:px-6 py-2">
        {items.length === 0 ? (
          <div className="text-center text-muted/70 py-8">Noch keine Einträge.</div>
        ) : visibleItems.length === 0 ? (
          // Every item is checked and the user has hidden the done ones.
          <div className="text-center text-muted/70 py-6">Alles erledigt 🎉</div>
        ) : list.categorization_mode !== 'OFF' && categoryIconMapForType(list.type) ? (
          // Auto-sorted: group by category, no DnD. Only shown when the
          // list type has a fixed taxonomy — CHECKLIST/CUSTOM fall
          // through to the plain DnD-ordered view even if the mode flag
          // got flipped (defensive: shouldn't normally happen because
          // the Settings UI hides the toggle for those types). Lists built
          // by the recipe merge / single-recipe copy are created with
          // categorization_mode=MANUAL, so their aisle sections render here.
          <CategoryGroupedList
            focusMode={focusMode}
            retry={catTotal ? undefined : retryCategories}
            items={visibleItems}
            canEdit={canEdit}
            listType={list.type}
            listId={list.id}
            onToggle={toggle}
            onUpdate={update}
            onDelete={del}
            onSwipeDelete={softDelete}
            assignableUsers={assignableUsers}
          />
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={visibleItems.map((i) => i.id)} strategy={verticalListSortingStrategy}>
              <div className="space-y-0">
                {visibleItems.map((it) => (
                  <SortableItem
                    key={it.id}
                    item={it}
                    focusMode={focusMode}
                    canEdit={canEdit}
                    listType={list.type}
                    onToggle={toggle}
                    onUpdate={update}
                    onDelete={del}
                    onSwipeDelete={softDelete}
                    assignableUsers={assignableUsers}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}

      </div>
      {checkedCount > 0 && (
        <>
          <div className="flex items-center justify-between text-muted text-sm py-2 flex-wrap">
            <button onClick={toggleHideChecked} aria-expanded={!hideChecked} className="flex gap-1 items-center min-h-11">
              {hideChecked ? <ChevronRight size={17} /> : <ChevronDown size={17} />} Erledigt ({checkedCount})
            </button>
            {canEdit && !focusMode && !clearing.size && (
              <button onClick={() => clearItems(true)} className="flex items-center gap-1 min-h-11 hover:text-danger">
                <Brush size={16} /> Erledigte entfernen
              </button>
            )}
          </div>
          {!hideChecked && <div className="card !rounded-2xl px-3 sm:px-6 py-2">
            {checked.map(it => <SortableItem key={it.id} item={it} grouped focusMode={focusMode}
              canEdit={canEdit} listType={list.type} onToggle={toggle} onUpdate={update}
              onDelete={del} onSwipeDelete={softDelete} assignableUsers={assignableUsers} />)}
          </div>}
        </>
      )}

      {list.is_owner && (
        <ListSettingsPanel
          open={settingsOpen}
          onRemove={() => { setSettingsOpen(false); void removeList(); }}
          list={list}
          onClose={() => setSettingsOpen(false)}
          onListUpdate={(p) => setList((cur) => (cur ? { ...cur, ...p } : cur))}
          onCategorizationStarted={onCategorizationStarted}
        />
      )}

      {/* Feature 5: duplicate merge review modal. */}
      <MergeDuplicatesModal
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        listId={listId}
        items={items}
        onMerged={refreshItems}
      />

      {isShopping && picnicConfigured && (
        <PicnicCartModal open={picnicOpen} onClose={() => setPicnicOpen(false)} listId={listId} />
      )}

      {/* Feature 2: AI "Fehlt was?" — auto-fetches on open since there's
          no prompt to type, then lets the user pick which suggestions to add. */}
      <AiSuggestionModal<{ text: string }>
        open={missingOpen}
        onClose={() => setMissingOpen(false)}
        title="Fehlt was?"
        description="Die KI schaut sich deine Liste an und schlägt häufig dazu passende Dinge vor."
        showPromptInput={false}
        confirmLabel="Hinzufügen"
        getKey={(it) => it.text}
        renderItem={(it) => <span>{it.text}</span>}
        fetchSuggestions={() => AiListsApi.missingItems(listId)}
        onApply={async (picked) => {
          try {
            const created = await ItemsApi.bulkStructured(
              listId,
              picked.map((p) => ({ text: p.text })),
            );
            setItems((cur) => [...cur, ...created.filter(it => !cur.some(i => i.id === it.id))]);
            setMissingOpen(false);
            toast.success(`${created.length} Vorschläge hinzugefügt`);
          } catch (e) {
            toast.error(getApiError(e));
          }
        }}
      />

      <BulkModal
        open={bulkOpen}
        listType={list.type}
        onClose={() => setBulkOpen(false)}
        onSubmit={async (lines) => {
          // Apply the same parser the single-item input uses, so "200g Käse"
          // bulk-pasted lands as quantity=200/unit=g/text=Käse, not as one
          // long text blob.
          const items = lines
            .map((l) => {
              const p = parseItem(l);
              return {
                text: p.text || l,
                quantity: p.quantity,
                unit: p.unit,
              };
            })
            .filter((i) => i.text);
          if (items.length === 0) return;
          try {
            const created = await ItemsApi.bulkStructured(listId, items);
            setItems((cur) => [...cur, ...created.filter(it => !cur.some(i => i.id === it.id))]);
            setBulkOpen(false);
          } catch (e) {
            toast.error(getApiError(e));
          }
        }}
      />
    </div>
  );
}

// Live preview for the single-item input. Renders only when the parser
// extracted at least quantity or unit — typing plain text stays clean.
function ParsePreview({ raw }: { raw: string }) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const p = parseItem(trimmed);
  if (!hasParse(p)) return null;
  return (
    <div className="text-xs text-muted/80 pl-1">
      → {formatPreview(p)}
    </div>
  );
}

// IconAction now lives in @/components/IconAction; both ListDetail and
// RecipeDetail import the same shared component so they don't drift.

// ---------- Category-grouped item list (read-only DnD, sort by category) ----------

function categoryTone(label: string) {
  switch (label) {
    case 'Obst & Gemüse': return 'bg-green-100 text-green-800';
    case 'Backwaren': case 'Trockenwaren': return 'bg-amber-100 text-amber-800';
    case 'Fleisch & Fisch': case 'Süßes': return 'bg-rose-100 text-rose-800';
    case 'Ohne Kategorie': case 'Sonstiges': return 'bg-page text-muted';
    default: return 'bg-brand-50 text-brand-700';
  }
}

function CategoryGroupedList({
  focusMode, retry,
  items,
  canEdit,
  listType,
  listId,
  onToggle,
  onUpdate,
  onDelete,
  onSwipeDelete,
  assignableUsers,
}: {
  focusMode: boolean;
  retry?: () => void;
  items: ListItem[];
  canEdit: boolean;
  listType: ListType;
  listId: number;
  onToggle: (i: ListItem) => void;
  onUpdate: (i: ListItem, patch: Partial<ListItem>) => void;
  onDelete: (i: ListItem) => void;
  onSwipeDelete: (i: ListItem) => void;
  assignableUsers: { id: number; name: string }[];
}) {
  // Pick the icon + order set for this list type. The caller already
  // ensures this is non-null before rendering the grouped view, but the
  // ?? fallback keeps TS happy and is a safe no-op (returns SHOPPING).
  const iconMap = categoryIconMapForType(listType) ?? {};
  const order = Object.keys(iconMap);
  // Bucket by category. Items whose category isn't in the type's set
  // (e.g. stale SHOPPING categories on a PACKING list pre-migration)
  // fall into the "pending" group so the user can re-categorize them
  // rather than rendering as orphaned headers.
  const buckets = new Map<string, ListItem[]>();
  const pending: ListItem[] = [];
  for (const it of items) {
    if (!it.category || !iconMap[it.category]) {
      pending.push(it);
    } else {
      const arr = buckets.get(it.category) ?? [];
      arr.push(it);
      buckets.set(it.category, arr);
    }
  }
  const sections: { label: string; items: ListItem[]; pending: boolean }[] = [];
  for (const cat of order) {
    const arr = buckets.get(cat);
    if (arr && arr.length) sections.push({ label: cat, items: arr, pending: false });
  }
  if (pending.length) sections.push({ label: PENDING_LABEL, items: pending, pending: true });

  // Per-list "which sections did the user collapse" set, persisted to
  // localStorage so collapse state survives navigation away + back.
  // Default = empty set (all expanded), per spec.
  const storageKey = `lyst:list:${listId}:collapsed-cats`;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
    } catch {
      return new Set();
    }
  });
  const toggleSection = (label: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      try {
        localStorage.setItem(storageKey, JSON.stringify(Array.from(next)));
      } catch {
        // localStorage full / disabled — collapse state is ephemeral
        // this session, not worth a toast.
      }
      return next;
    });
  };

  return (
    <div className="space-y-3">
      {sections.map((s) => {
        const Icon = s.pending ? CircleHelp : iconMap[s.label] ?? MoreHorizontal;
        const isCollapsed = collapsed.has(s.label);
        return (
          <div key={s.label}>
            <div className="flex items-center gap-2 pt-1 pb-1">
              <button type="button" onClick={() => toggleSection(s.label)}
                className="flex-1 flex items-center gap-2 sm:gap-3 min-h-11 font-semibold tracking-tight text-left"
                aria-expanded={!isCollapsed} aria-controls={`cat-${s.label}`}>
                <span className={`grid place-items-center size-9 rounded-xl shrink-0 ${categoryTone(s.label)}`}>
                  <Icon size={19} />
                </span>
                {s.label}
                <span className="text-muted font-normal text-sm tabular-nums">{s.items.length}</span>
                <ChevronRight size={17} className={`ml-auto text-muted transition-transform ${isCollapsed ? '' : 'rotate-90'}`} />
              </button>
              {s.pending && canEdit && !focusMode && retry &&
                <button className="text-brand text-sm min-h-11" onClick={retry}>Zuordnen</button>}
            </div>
            {!isCollapsed && (
              <div id={`cat-${s.label}`} className="space-y-0">
                {s.items.map((it) => (
                  <SortableItem
                    key={it.id}
                    item={it}
                    canEdit={canEdit}
                    listType={listType}
                    focusMode={focusMode}
                    grouped
                    onToggle={onToggle}
                    onUpdate={onUpdate}
                    onDelete={onDelete}
                    onSwipeDelete={onSwipeDelete}
                    assignableUsers={assignableUsers}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function BulkModal({
  open,
  listType,
  onClose,
  onSubmit,
}: {
  open: boolean;
  listType: ListType;
  onClose: () => void;
  onSubmit: (lines: string[]) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) setTimeout(() => ref.current?.focus(), 50);
    else setText('');
  }, [open]);
  return (
    <Modal open={open} onClose={onClose} title="Mehrere Einträge">
      <div className="space-y-3">
        <p className="text-sm text-muted">
          {bulkHelp(listType)}
        </p>
        <textarea
          ref={ref}
          className="input min-h-[180px] font-mono text-sm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={bulkPlaceholder(listType)}
          autoCapitalize="sentences"
          autoCorrect="on"
          spellCheck
        />
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Abbrechen</button>
          <button
            className="btn-primary"
            onClick={() =>
              onSubmit(text.split('\n').map((s) => s.trim()).filter(Boolean))
            }
          >
            Hinzufügen
          </button>
        </div>
      </div>
    </Modal>
  );
}

function addItemPlaceholder(t: ListType): string {
  switch (t) {
    case 'SHOPPING':
      return 'Artikel hinzufügen …';
    case 'PACKING':
      return 'Eintrag hinzufügen …';
    case 'CHECKLIST':
      return 'Aufgabe hinzufügen …';
    case 'CUSTOM':
    default:
      return 'Eintrag hinzufügen…';
  }
}

function bulkPlaceholder(t: ListType): string {
  switch (t) {
    case 'SHOPPING':
      return '200g Käse\n1,5 kg Mehl\n2 Pack Butter\nJoghurt';
    case 'PACKING':
      return 'Wanderschuhe\nRegenjacke\n2 T-Shirts\nZahnbürste';
    case 'CHECKLIST':
      return 'Tickets buchen\nKoffer packen\nNachbarn Bescheid sagen';
    case 'CUSTOM':
    default:
      return 'Eintrag\nWeiterer Eintrag\n…';
  }
}

function bulkHelp(t: ListType): string {
  if (t === 'SHOPPING' || t === 'PACKING') {
    return 'Eine Zeile = ein Eintrag. Menge und Einheit werden automatisch erkannt — z. B. „200g Käse", „2 Pack Butter" oder „3x Eier".';
  }
  return 'Eine Zeile = ein Eintrag.';
}


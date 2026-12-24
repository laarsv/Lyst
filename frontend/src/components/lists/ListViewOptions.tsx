import { useState } from 'react';
import { DndContext, closestCenter } from '@dnd-kit/core';
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowUp, GripVertical, SlidersHorizontal } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { toast } from '@/components/Toast';
import { useAuthStore } from '@/store/auth';
import type { ListSummary, ListType } from '@/types';

type Mode = 'lists' | 'templates';
export type Filter = ListType | 'ALL' | 'SHARED';
const sorts = {
  recent: 'Zuletzt geändert',
  name: 'Name (A–Z)',
  reverse: 'Name (Z–A)',
  count: 'Meiste offene Einträge',
  manual: 'Eigene Reihenfolge',
};
type Sort = keyof typeof sorts;
interface Order { sort: Sort; ids: number[] }
interface View { images: boolean; preview: boolean; lists: Order; templates: Order }

function readView(key: string): View {
  const fallback: Order = { sort: 'recent', ids: [] };
  const order = (value?: Order) => value && Object.hasOwn(sorts, value.sort) &&
    Array.isArray(value.ids) && value.ids.every(Number.isSafeInteger) ? value : fallback;
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}');
    return { images: saved.images !== false, preview: saved.preview !== false,
      lists: order(saved.lists), templates: order(saved.templates) };
  } catch {
    return { images: true, preview: true, lists: fallback, templates: fallback };
  }
}

export function useListView() {
  const id = useAuthStore(s => s.userId);
  const key = `lyst:list-view:${id}`;
  const [view, setView] = useState(() => readView(key));
  const save = (next: View) => {
    setView(next);
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { toast.info('Die Ansicht gilt nur für diese Sitzung.'); }
  };
  return { view, save };
}

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
const name = (l: ListSummary) => l.template_name || l.title;
const count = (l: ListSummary) => l.item_count - (l.is_template ? 0 : l.checked_count);

export function ordered(rows: ListSummary[], { sort, ids }: Order) {
  if (sort === 'recent') return rows;
  const rank = new Map(ids.map((id, i) => [id, i]));
  return [...rows].sort((a, b) => {
    if (sort === 'manual') return (rank.get(a.id) ?? ids.length) - (rank.get(b.id) ?? ids.length);
    if (sort === 'count') return count(b) - count(a);
    return collator.compare(name(a), name(b)) * (sort === 'reverse' ? -1 : 1);
  });
}

function SortRow({ list, first, last, move }: {
  list: ListSummary; first: boolean; last: boolean; move: (step: number) => void;
}) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: list.id });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center bg-surface border-b border-line text-sm ${isDragging ? 'relative z-10 shadow-md' : ''}`}>
      <button {...attributes} {...listeners} aria-label={`${name(list)} verschieben`}
        className="shrink-0 size-11 grid place-items-center text-muted cursor-grab touch-none"><GripVertical size={18} /></button>
      <span className="truncate flex-1">{name(list)}</span>
      <button disabled={first} aria-label={`${name(list)} nach oben`} onClick={() => move(-1)}
        className="grid place-items-center size-11 shrink-0 hover:text-brand disabled:opacity-25"><ArrowUp size={17} /></button>
      <button disabled={last} aria-label={`${name(list)} nach unten`} onClick={() => move(1)}
        className="grid place-items-center size-11 shrink-0 hover:text-brand disabled:opacity-25"><ArrowDown size={17} /></button>
    </div>
  );
}

interface Props {
  rows: ListSummary[];
  mode: Mode;
  view: View;
  save: (view: View) => void;
  filter: Filter;
  filters: { v: Filter; label: string }[];
  onFilter: (filter: Filter) => void;
}

export function ListViewOptions({ rows, mode, view, save, filter, filters, onFilter }: Props) {
  const [open, setOpen] = useState(false);
  const order = view[mode];
  const ids = rows.map(l => l.id);
  const move = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= ids.length || from === to) return;
    save({ ...view, [mode]: { sort: 'manual', ids: arrayMove(ids, from, to) } });
  };
  return (
    <>
      <button className={`tile-control ${filter !== 'ALL' ? '!text-brand !border-brand !bg-brand-50' : ''}`}
        aria-label="Ansicht" title="Ansicht, Sortierung und Filter" onClick={() => setOpen(true)}>
        <SlidersHorizontal size={18} /><span className="hidden md:inline">Ansicht</span>
      </button>
      <Modal open={open} title="Ansicht" onClose={() => setOpen(false)} className="max-h-[90dvh] overflow-auto !p-5">
        <div className="text-sm space-y-4">
          <div className="border-y border-line py-1">
            <label className="flex items-center justify-between min-h-11 cursor-pointer">Bilder anzeigen
              <input type="checkbox" className="size-5 accent-brand" checked={view.images}
                onChange={e => save({ ...view, images: e.target.checked })} />
            </label>
            <label className="flex items-center justify-between min-h-11 cursor-pointer">Einträge anzeigen
              <input type="checkbox" className="size-5 accent-brand" checked={view.preview}
                onChange={e => save({ ...view, preview: e.target.checked })} />
            </label>
          </div>
          <label className="block font-medium">Filtern
            <select className="input mt-1.5 font-normal" value={filter} onChange={e => onFilter(e.target.value as Filter)}>
              {filters.map(f => <option key={f.v} value={f.v}>{f.label}</option>)}
            </select>
          </label>
          <label className="block font-medium">Sortieren
            <select className="input mt-1.5 font-normal" value={order.sort} onChange={e => {
              const sort = e.target.value as Sort;
              save({ ...view, [mode]: { sort, ids: sort === 'manual' && !order.ids.length ? ids : order.ids } });
            }}>
              {Object.entries(sorts).map(([v, label]) =>
                <option key={v} value={v}>{v === 'count' && mode === 'templates' ? 'Meiste Einträge' : label}</option>)}
            </select>
          </label>
          {order.sort === 'manual' && rows.length > 0 && (
            <DndContext collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
              if (over) move(ids.indexOf(Number(active.id)), ids.indexOf(Number(over.id)));
            }}>
              <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                <div>{rows.map((list, i) => <SortRow key={list.id} list={list} first={i === 0}
                  last={i === rows.length - 1} move={step => move(i, i + step)} />)}</div>
              </SortableContext>
            </DndContext>
          )}
          <button className="btn-primary w-full min-h-11 sticky bottom-0" onClick={() => setOpen(false)}>Fertig</button>
        </div>
      </Modal>
    </>
  );
}

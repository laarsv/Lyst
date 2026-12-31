import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookmarkPlus, CheckCheck, ChevronRight, Copy, LogOut, Pencil, Pin, PinOff, Plus, Settings, Trash2, Users } from 'lucide-react';
import { ItemsApi, ListsApi } from '@/api/endpoints';
import { getApiError } from '@/api/client';
import { ActionMenu, type ActionMenuItem } from '@/components/ActionMenu';
import { usePrompt } from '@/components/Dialogs';
import { SharedChip } from '@/components/SharedChip';
import { toast } from '@/components/Toast';
import { imageForIcon, listImage, listImageUrl } from '@/data/listImages';
import { DEFAULT_PRESET_FOR_TYPE } from '@/data/presets';
import { invalidateOverview } from '@/hooks/useOverviewQuery';
import type { ListSummary } from '@/types';

const labels = { SHOPPING: 'Einkauf', PACKING: 'Packliste', CHECKLIST: 'Checkliste', CUSTOM: 'Eigene Liste' };
const tones = { SHOPPING: 'bg-emerald-500', PACKING: 'bg-indigo-500', CHECKLIST: 'bg-amber-400', CUSTOM: 'bg-purple-400' };

export function isShared(list: ListSummary) {
  return !list.is_owner || !!list.share_state?.internal_count || !!list.share_state?.public;
}

interface Props {
  list: ListSummary;
  limit: number;
  images: boolean;
  onAdd: () => void;
  onSettings: () => void;
  onUse: () => void;
  onPreview: () => void;
  onDelete: () => void;
  onLeave: () => void;
}

export function ListCard({ list, limit, images, onAdd, onSettings, onUse, onPreview, onDelete, onLeave }: Props) {
  const prompt = usePrompt();
  const [busy, setBusy] = useState(false);
  const template = list.is_template;
  const title = (template && list.template_name) || list.title;
  const canEdit = !template && (list.is_owner || list.permission === 'EDIT');
  const open = list.item_count - list.checked_count;
  const pct = list.item_count ? (list.checked_count / list.item_count) * 100 : 0;
  const rows = list.preview?.slice(0, limit) ?? [];
  const preset = DEFAULT_PRESET_FOR_TYPE[list.type];
  const customColor = list.color && list.color.toLowerCase() !== preset.color ? list.color : undefined;
  const url = `/lists/${list.id}`;

  async function mutate(fn: () => Promise<unknown>, message?: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      invalidateOverview(template ? 'templates' : 'lists');
      if (message) toast.success(message);
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setBusy(false);
    }
  }

  async function nameList(saveTemplate: boolean) {
    const name = (await prompt({
      title: saveTemplate ? 'Als Vorlage speichern' : 'Umbenennen',
      message: saveTemplate || template ? 'Name der Vorlage' : 'Name der Liste',
      defaultValue: title, confirmLabel: 'Speichern',
    }))?.trim();
    if (!name) return;
    if (saveTemplate) {
      await mutate(async () => {
        await ListsApi.duplicate(list.id, { as_template: true, template_name: name, title: name });
        invalidateOverview('templates');
      }, 'Vorlage gespeichert');
    } else {
      await mutate(() => ListsApi.update(list.id, template ? { template_name: name, title: name } : { title: name }));
    }
  }

  function check(id: number) {
    void mutate(async () => {
      await ItemsApi.update(list.id, id, { is_checked: true });
      invalidateOverview('tasks');
      toast.action('Abgehakt', 'Rückgängig', async () => {
        try {
          await ItemsApi.update(list.id, id, { is_checked: false });
          invalidateOverview('lists');
          invalidateOverview('tasks');
          invalidateOverview(`list-detail:${list.id}`);
        } catch (e) { toast.error(getApiError(e)); }
      });
    });
  }

  const actions: ActionMenuItem[] = [];
  if (list.is_owner) actions.push({ label: 'Umbenennen', icon: Pencil, run: () => nameList(false) });
  if (template) {
    actions.push({ label: 'Vorlage verwenden', icon: Copy, run: onUse });
    if (list.is_owner) actions.push({ label: 'Vorlage löschen', icon: Trash2, danger: true, run: onDelete });
  } else {
    actions.push({
      label: list.is_pinned ? 'Von „Heute“ lösen' : 'Auf „Heute“ anheften',
      icon: list.is_pinned ? PinOff : Pin,
      run: () => mutate(() => list.is_pinned ? ListsApi.unpin(list.id) : ListsApi.pin(list.id),
        list.is_pinned ? 'Von „Heute“ gelöst' : 'Auf „Heute“ angeheftet'),
    });
    if (list.is_owner) actions.push(
      { label: 'Als Vorlage speichern', icon: BookmarkPlus, run: () => nameList(true) },
      { label: 'Listeneinstellungen', icon: Settings, run: onSettings },
      { label: 'Liste löschen', icon: Trash2, danger: true, run: onDelete },
    );
    else actions.push({ label: 'Liste verlassen', icon: LogOut, danger: true, run: onLeave });
  }

  const titleContent = <>
    <span>{title}</span>
    {!images && (list.is_pinned || isShared(list)) && (
      <span className="flex items-center gap-1 text-muted md:hidden shrink-0 text-xs font-normal tracking-normal">
        {list.is_pinned && <Pin size={14} className="text-brand" aria-label="Auf Heute angeheftet" />}
        {isShared(list) && (canEdit || list.is_owner ? <Users size={15} aria-label="Geteilt" /> : 'Nur Lesen')}
      </span>
    )}
    <ChevronRight size={18} className="shrink-0 text-muted hidden md:block" />
  </>;
  return (
    <article className={`list-tile card ${images ? '' : 'compact-tile'}`} aria-label={title}>
      {images && <div className="tile-image">
        <img src={listImageUrl(listImage(list.icon, list.type))} alt="" />
        {list.is_pinned && <span title="Auf „Heute“ angeheftet" className="tile-pin"><Pin size={15} /></span>}
      </div>}
      <div className="tile-menu">
        <ActionMenu items={actions} label={`Menü ${title}`}
          triggerClassName="size-10 md:size-9 rounded-full inline-flex items-center justify-center md:bg-white/90 md:text-slate-800 hover:bg-page md:hover:bg-white" />
      </div>
      <div className="tile-info">
        <div className="flex items-center flex-wrap gap-1.5 text-muted text-xs md:text-[13px] pr-6 md:pr-0">
          {!images && list.is_pinned && <Pin size={14} className="text-brand rotate-[25deg]" aria-label="Auf Heute angeheftet" />}
          {list.icon && list.icon !== preset.emoji && (!images || !imageForIcon(list.icon)) && <span>{list.icon}</span>}
          {labels[list.type]}
          {isShared(list) && <> · {list.is_owner ? <SharedChip state={list.share_state} className="[&>span]:hidden [&>svg]:size-3.5" /> : <Users size={14} />}
            {list.is_owner || canEdit ? 'Geteilt' : 'Nur Lesen'}</>}
        </div>
        {template ? <button className="tile-title" onClick={onPreview}>{titleContent}</button>
          : <Link className="tile-title" to={url}>{titleContent}</Link>}
        {template ? <div className="mt-2 text-sm text-muted">{list.item_count} {list.item_count === 1 ? 'Eintrag' : 'Einträge'}</div> :
          <>
            <div className="tile-stats">
              <strong className="text-ink font-semibold">{open ? `${open} offen` : list.item_count ? 'Alles erledigt' : 'Liste leer'}</strong>
              <span>{list.checked_count} von {list.item_count} erledigt</span>
            </div>
            <div className="h-1.5 rounded-full bg-line/75 overflow-hidden">
              <div className={`h-full rounded-full transition-all ${tones[list.type]}`}
                style={{ width: `${pct}%`, backgroundColor: customColor }} />
            </div>
          </>}
      </div>
      {limit > 0 && <div className="tile-preview">
        {rows.map(item => {
          const content = <>
            <i aria-hidden className="size-[19px] shrink-0 rounded-md border border-muted/50" />
            <span className="truncate">{item.text}</span>
            <span className="ml-auto text-muted text-[13px] max-w-[35%] truncate shrink-0">{[item.quantity?.toLocaleString('de-DE'), item.unit].filter(Boolean).join(' ')}</span>
          </>;
          return canEdit ? (
            <button key={item.id} className="tile-row" title={item.text} disabled={busy}
              aria-label={`${item.text} abhaken`} onClick={() => check(item.id)}>{content}</button>
          ) : <div key={item.id} className="tile-row">{content}</div>;
        })}
        {!rows.length && <div className="py-3 text-sm text-muted flex items-center gap-2">
          {!list.item_count ? 'Noch keine Einträge' : open === 0 && !template ? <><CheckCheck size={18} /> Alles abgehakt</> : 'Vorschau nicht verfügbar'}
        </div>}
      </div>}
      <div className="tile-footer">
        {template ? <button onClick={onUse}><Copy size={16} /> Vorlage verwenden</button> :
          <>
            <Link to={url}>{open > rows.length && rows.length ? `+ ${open - rows.length} weitere` : 'Liste öffnen'}</Link>
            {canEdit && <button onClick={onAdd}><Plus size={16} /> Eintrag</button>}
          </>}
      </div>
    </article>
  );
}

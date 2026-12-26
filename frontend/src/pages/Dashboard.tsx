import { useEffect, useRef, useState, useId} from 'react';
import { AiListsApi, ItemsApi, ListsApi, ShareApi } from '@/api/endpoints';
import { useOverviewQuery } from '@/hooks/useOverviewQuery';
import type { ListItem, ListSummary, ListType } from '@/types';
import { Modal } from '@/components/Modal';
import { ListViewOptions, ordered, useListView, type Filter } from '@/components/lists/ListViewOptions';
import { isShared, ListCard } from '@/components/lists/ListCard';
import { toast } from '@/components/Toast';
import { getApiError } from '@/api/client';
import { useNavigate } from 'react-router-dom';
import { DEFAULT_PRESET_FOR_TYPE, LIST_TYPES as TYPES } from '@/data/presets';
import { CreateListModal } from '@/components/lists/CreateListModal';
import { CardGridSkeleton, LoadingAnnouncement } from '@/components/Skeleton';
import { useConfirm } from '@/components/Dialogs';
import { ActionMenu } from '@/components/ActionMenu';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { parseItem } from '@/utils/parseItemInput';
import '@/styles/listOverview.css';
import { Loader2, Sparkles, Plus, FilePlus2, LayoutTemplate, Search, X } from 'lucide-react';
import type { AiGeneratedList } from '@/types';

type Mode = 'lists' | 'templates';


function useCards(mode: Mode) {
  const [rows, setRows] = useState<ListSummary[] | null>(null);
  const [error, setError] = useState('');
  const version = useRef(0);
  const refresh = useOverviewQuery(mode, async () => {
    const request = ++version.current;
    try {
      const result = await ListsApi.overview(mode === 'templates');
      if (request === version.current) {
        setRows(result);
        setError('');
      }
    } catch (e) {
      if (request === version.current) setError(getApiError(e));
    }
  });
  return { rows, refresh, error };
}

export function DashboardPage() {
  const lists = useCards('lists');
  const templates = useCards('templates');
  const [mode, setMode] = useState<Mode>('lists');
  const [q, setQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [aiGenOpen, setAiGenOpen] = useState(false);
  const [preview, setPreview] = useState<ListSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState<ListSummary | null>(null);
  const mobile = useMediaQuery('(max-width: 767.98px)');
  const nav = useNavigate();
  const confirmDialog = useConfirm();
  const current = mode === 'lists' ? lists : templates;
  const needle = q.trim().toLowerCase();
  const { view, save } = useListView();
  const sorted = current.rows && ordered(current.rows, view[mode]);
  const filtered = sorted?.filter(l =>
    (filter === 'ALL' || (filter === 'SHARED' ? isShared(l) : filter === l.type)) &&
    (l.template_name || l.title).toLowerCase().includes(needle)
  );
  const filters: { v: Filter; label: string }[] = [
    { v: 'ALL', label: 'Alle' }, ...TYPES,
    ...(mode === 'lists' ? [{ v: 'SHARED' as const, label: 'Geteilt' }] : []),
  ];
  const changeMode = (next: Mode) => {
    setMode(next);
    setFilter('ALL');
    setQ('');
    setSearchOpen(false);
  };

  const createFromTemplate = async (t: ListSummary) => {
    if (creating) return;
    setCreating(true);
    try {
      const newList = await ListsApi.duplicate(t.id, { title: t.template_name || t.title });
      toast.success('Liste aus Vorlage erstellt');
      nav(`/lists/${newList.id}`);
    } catch (e) {
      setPreview(null);
      toast.error(getApiError(e));
    } finally {
      setCreating(false);
    }
  };

  const deleteList = async (l: ListSummary) => {
    if (
      !(await confirmDialog({
        title: `${l.is_template ? 'Vorlage' : 'Liste'} „${(l.is_template && l.template_name) || l.title}“ löschen?`,
        message: `${isShared(l) ? 'Sie verschwindet auch für alle, mit denen du sie teilst. ' : ''}Diese Aktion kann nicht rückgängig gemacht werden.`,
        confirmLabel: 'Löschen',
        variant: 'danger',
      }))
    )
      return;
    try {
      await ListsApi.remove(l.id);
      (l.is_template ? templates : lists).refresh();
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  const leaveList = async (l: ListSummary) => {
    if (
      !(await confirmDialog({
        title: `Liste „${l.title}“ verlassen?`,
        message: 'Sie verschwindet nur bei dir. Der Besitzer kann sie dir erneut freigeben.',
        confirmLabel: 'Verlassen',
        variant: 'danger',
      }))
    )
      return;
    try {
      await ShareApi.leaveList(l.id);
      lists.refresh();
      toast.success('Liste verlassen');
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  return (
    <div className="list-overview">
      <div className="flex items-center justify-between gap-1 mt-2 md:mt-4 mb-4 md:mb-6">
        <h1 className="font-bold text-[clamp(23px,7vw,28px)] md:text-4xl tracking-[-0.05em]">Meine Listen</h1>
        <ActionMenu triggerIcon={Plus} triggerLabel="Neue Liste"
          triggerClassName="btn-primary !rounded-xl min-h-[42px] md:min-h-[45px] text-sm !px-3 md:!px-4 !font-semibold"
          items={[
            { label: 'Leere Liste', icon: FilePlus2, run: () => setCreateOpen(true) },
            { label: 'Aus Vorlage', icon: LayoutTemplate, run: () => changeMode('templates') },
            { label: 'Mit KI erstellen', icon: Sparkles, run: () => setAiGenOpen(true) },
          ]} />
      </div>
      <div className="flex items-center gap-2 mb-4 md:mb-6">
        {(!mobile || !searchOpen) && <>
          <div className="flex rounded-[14px] p-[3px] md:p-1 bg-surface border border-line gap-0.5">
            {(['lists', 'templates'] as const).map(key => (
              <button key={key} aria-pressed={mode === key} onClick={() => changeMode(key)}
                className={`min-h-[35px] px-2 md:px-3 rounded-[10px] text-[13px] md:text-sm font-medium ${mode === key ? 'bg-brand-50 text-brand-700' : 'text-muted hover:text-ink'}`}>
                {key === 'lists' ? 'Listen' : 'Vorlagen'}
                <span className="ml-1.5 text-xs opacity-80 max-[370px]:hidden">{(key === 'lists' ? lists : templates).rows?.length}</span>
              </button>
            ))}
          </div>
          <div className="flex-1" />
        </>}
        {(!mobile || searchOpen) && (
          <label className="flex items-center gap-2 bg-surface border border-line rounded-xl h-11 px-3 text-muted focus-within:border-brand flex-1 md:flex-none min-w-0">
            <Search size={18} className="shrink-0" />
            <input type="search" autoFocus={mobile} aria-label="Suche" value={q}
              placeholder={mode === 'lists' ? 'Listen suchen …' : 'Vorlagen suchen …'}
              onChange={e => setQ(e.target.value)}
              className="min-w-0 w-full md:w-40 text-base md:text-sm text-ink bg-transparent outline-none" />
          </label>
        )}
        {mobile && <button className="tile-control" aria-label={searchOpen ? 'Suche schließen' : 'Suche öffnen'}
          onClick={() => { setQ(''); setSearchOpen(!searchOpen); }}>
          {searchOpen ? <X size={19} /> : <Search size={19} />}
        </button>}
        <ListViewOptions rows={sorted ?? []} mode={mode} view={view} save={save}
          filter={filter} filters={filters} onFilter={setFilter} />
      </div>
      {current.error && <div role="alert" className="text-sm text-danger mb-3">{current.error}
        <button className="btn-ghost" onClick={current.refresh}>Erneut versuchen</button>
      </div>}
      {!filtered ? !current.error && <><CardGridSkeleton /><LoadingAnnouncement /></> :
        filtered.length === 0 ? (
          <div className="card text-center text-muted p-8">
            {current.rows?.length ? <>Keine Treffer. <button className="text-brand" onClick={() => changeMode(mode)}>Filter zurücksetzen</button></>
              : mode === 'lists' ? <button className="btn-primary" onClick={() => setCreateOpen(true)}>Erste Liste erstellen</button>
              : 'Noch keine Vorlagen. Öffne das Menü einer Liste und wähle „Als Vorlage speichern“.'}
          </div>
        ) : (
          <div className="grid gap-4 md:gap-3 lg:gap-5 grid-cols-1 md:grid-cols-2 min-[930px]:grid-cols-3">
            {filtered.map(l => <ListCard key={l.id} list={l} images={view.images} limit={view.preview ? (mobile ? 2 : 3) : 0}
              onAdd={() => setAdding(l)} onSettings={() => nav(`/lists/${l.id}?settings=1`)}
              onPreview={() => setPreview(l)} onUse={() => createFromTemplate(l)} onDelete={() => deleteList(l)}
              onLeave={() => leaveList(l)} />)}
          </div>
        )}
      {preview && <TemplatePreview list={preview} busy={creating} onClose={() => setPreview(null)}
        onUse={() => createFromTemplate(preview)} />}
      {adding && <QuickAdd list={adding} onClose={() => setAdding(null)} refresh={lists.refresh} />}
      <CreateListModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => setCreateOpen(false)} />
      <AiGenerateListModal open={aiGenOpen} onClose={() => setAiGenOpen(false)}
        onCreated={(l) => { setAiGenOpen(false); nav(`/lists/${l.id}`); }} />
    </div>
  );
}

function TemplatePreview({ list, busy, onClose, onUse }: {
  list: ListSummary; busy: boolean; onClose: () => void; onUse: () => void;
}) {
  const [items, setItems] = useState<ListItem[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    ItemsApi.list(list.id).then(rows => {
      if (!cancelled) setItems(rows);
    }).catch(e => { if (!cancelled) setError(getApiError(e)); });
    return () => { cancelled = true; };
  }, [list.id]);
  return (
    <Modal open onClose={onClose} title={list.template_name || list.title} className="break-words">
      <div className="max-h-[50dvh] overflow-y-auto text-sm">
        {error || (!items ? 'Lade …' : !items.length ? 'Noch keine Einträge' : items.map(item =>
          <div className="flex items-center justify-between gap-2 min-h-11 border-b border-dashed border-line" key={item.id}>
            <span className="min-w-0">{item.text}</span>
            <span className="text-muted">{item.quantity?.toLocaleString('de-DE')} {item.unit}</span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap justify-end gap-2 mt-4 text-sm">
        <button className="btn-ghost" onClick={onClose}>Schließen</button>
        <button className="btn-primary" disabled={busy} onClick={onUse}>Vorlage verwenden</button>
      </div>
    </Modal>
  );
}

function QuickAdd({ list, onClose, refresh }: { list: ListSummary; onClose: () => void; refresh: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <Modal open onClose={() => { if (!busy) onClose(); }} title="Eintrag hinzufügen">
    <form className="space-y-4" onSubmit={async e => {
      e.preventDefault();
      if (busy || !text.trim()) return;
      setBusy(true);
      const parsed = parseItem(text);
      try {
        await ItemsApi.create(list.id, parsed.text || text.trim(), {
          quantity: parsed.quantity, unit: parsed.unit,
        });
        refresh();
        toast.success(`„${text.trim()}“ hinzugefügt`);
        onClose();
      } catch (e) {
        setError(getApiError(e));
        setBusy(false);
      }
    }}>
      <label className="block text-muted break-words">{list.title}
        <input autoFocus required maxLength={500} disabled={busy} className="input mt-2 text-base" value={text}
          placeholder={list.type === 'SHOPPING' ? 'z. B. 200 g Käse' : 'Neuer Eintrag …'} onChange={e => setText(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2 justify-end">
        <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>Abbrechen</button>
        <button type="submit" className="btn-primary" disabled={busy || !text.trim()}>Hinzufügen</button>
      </div>
    </form>
  </Modal>;
}

/** Feature 4: Generate a list from a goal.
 *
 *  Picks a list type, takes a free-text goal, asks the selected provider for an item set,
 *  shows the preview, then on confirm: creates the list (with title + the
 *  default preset for the type) and bulk-inserts the items. For CHECKLIST
 *  the AI also returns category labels per item; we set those via PATCH on
 *  each item after creation. */
function AiGenerateListModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (l: ListSummary) => void;
}) {
  const fid = useId();
  const [type, setType] = useState<ListType>('PACKING');
  const [goal, setGoal] = useState('');
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<AiGeneratedList | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!open) {
      setGoal('');
      setPreview(null);
      setLoading(false);
      setConfirming(false);
    }
  }, [open]);

  const generate = async () => {
    if (!goal.trim()) return;
    setLoading(true);
    setPreview(null);
    try {
      const r = await AiListsApi.generate(type, goal.trim());
      setPreview(r);
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  const confirm = async () => {
    if (!preview) return;
    setConfirming(true);
    try {
      const def = DEFAULT_PRESET_FOR_TYPE[type] ?? DEFAULT_PRESET_FOR_TYPE.CUSTOM;
      // Step 1: create the list shell.
      const list = await ListsApi.create({
        title: preview.title,
        type,
        icon: def.emoji,
        color: def.color,
      });
      // Step 2: bulk-add items. Categories (if any) are PATCHed in step 3.
      const created = await ItemsApi.bulkStructured(
        list.id,
        preview.items.map((i) => ({ text: i.text })),
      );
      // Step 3: apply categories from the AI for CHECKLIST type. PATCHed in
      // a Promise.all so this stays under a second even on long lists.
      if (type === 'CHECKLIST') {
        await Promise.all(
          created.map((it, i) => {
            const cat = preview.items[i]?.category;
            if (!cat) return Promise.resolve();
            return ItemsApi.update(list.id, it.id, { category: cat });
          }),
        );
      }
      toast.success(`Liste „${list.title}" mit ${created.length} Einträgen angelegt`);
      onCreated(list);
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setConfirming(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Liste mit KI generieren" className="max-w-lg">
      <div className="space-y-3">
        {!preview && (
          <>
            <div>
              <div className="label">Typ</div>
              <div role="group" aria-label="Typ" className="grid grid-cols-2 gap-2">
                {TYPES.map((t) => (
                  <button
                    type="button"
                    key={t.v}
                    onClick={() => setType(t.v)}
                    className={`p-2 rounded-xl border text-sm transition flex items-center gap-2 ${
                      type === t.v ? 'border-brand bg-brand-50' : 'border-line hover:bg-page'
                    }`}
                  >
                    <span className="text-lg">{t.icon}</span>
                    <span className="font-medium">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="label" htmlFor={`${fid}-ziel`}>Ziel</label>
              <textarea
                id={`${fid}-ziel`}
                className="input min-h-[72px] text-sm"
                placeholder='z. B. "3 Tage Wandern im Herbst" oder "Umzug in neue Wohnung"'
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                disabled={loading}
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn-secondary" onClick={onClose}>
                Abbrechen
              </button>
              <button
                type="button"
                className="btn-primary inline-flex items-center gap-2"
                disabled={!goal.trim() || loading}
                onClick={generate}
              >
                {loading ? (
                  <>
                    <Loader2 size={14} className="animate-spin" /> Generiere…
                  </>
                ) : (
                  <>
                    <Sparkles size={14} /> Vorschlag erzeugen
                  </>
                )}
              </button>
            </div>
          </>
        )}

        {preview && (
          <>
            <div className="rounded-ctl border border-line p-3 max-h-72 overflow-auto">
              <div className="font-semibold mb-1">{preview.title}</div>
              <div className="text-xs text-muted mb-2">
                {preview.items.length} Einträge
              </div>
              <ul className="text-sm space-y-0.5">
                {preview.items.map((it, idx) => (
                  <li key={idx} className="flex items-baseline gap-2">
                    <span className="text-muted">•</span>
                    <span className="flex-1">{it.text}</span>
                    {it.category && (
                      <span className="text-[10px] text-muted bg-page px-1.5 py-0.5 rounded-full">
                        {it.category}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex justify-between items-center gap-2">
              <button
                type="button"
                className="text-xs text-muted hover:text-ink"
                onClick={() => setPreview(null)}
              >
                ← Anderes Ziel
              </button>
              <div className="flex gap-2">
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Verwerfen
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={confirming || preview.items.length === 0}
                  onClick={confirm}
                >
                  {confirming ? 'Lege an…' : 'Liste erstellen'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, Heart, Plus, Share2, ShoppingCart, Sparkles, Search, SlidersHorizontal, X } from 'lucide-react';
import { RecipesApi } from '@/api/endpoints';
import type { RecipeSummary } from '@/types';
import { RecipeCard } from '@/components/recipes/RecipeCard';
import { ImportRecipeModal } from '@/components/recipes/ImportRecipeModal';
import { SuggestRecipesModal } from '@/components/recipes/SuggestRecipesModal';
import { ShareRecipeBookPanel } from '@/components/recipes/ShareRecipeBookPanel';
import { MergeToListModal } from '@/components/recipes/MergeToListModal';
import { ActionMenu, type ActionMenuItem } from '@/components/ActionMenu';
import { BottomSheet } from '@/components/BottomSheet';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useOverviewQuery } from '@/hooks/useOverviewQuery';
import { toast } from '@/components/Toast';
import { CardGridSkeleton, LoadingAnnouncement } from '@/components/Skeleton';
import { getApiError } from '@/api/client';
import { MEAL_TYPE_TAGS } from '@/data/recipeTags';

/** Filter state — kept as a plain string so the chip bar can show
 *  user-defined tags too. 'ALL' is the sentinel for "no tag filter".
 *  'SHARED' is a client-side filter that only shows recipes someone
 *  else shared with the current user (share_source != null). */
type Filter = 'ALL' | 'SHARED' | 'FAVORITES' | string;

/** Client-side sort over the loaded summaries (the payload already carries
 *  rating / is_favorite / cooked_count / last_cooked_at). 'recent' mirrors
 *  the server's default updated_at-desc order. */
type SortKey = 'recent' | 'alpha' | 'rating' | 'favorites' | 'cooked' | 'frequency';

const sortLabels: Record<SortKey, string> = {
  recent: 'Neueste', alpha: 'A–Z', rating: 'Bewertung', favorites: 'Favoriten zuerst',
  cooked: 'Zuletzt gekocht', frequency: 'Häufigkeit',
};

export function RecipesPage() {
  const mobile = useMediaQuery('(max-width: 767.98px)');
  const [searchOpen, setSearchOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const nav = useNavigate();
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [sort, setSort] = useState<SortKey>('recent');
  const [importOpen, setImportOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [bookShareOpen, setBookShareOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      // Keep all accessible summaries so search and tag choices stay stable.
      setRecipes(await RecipesApi.list());
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  useOverviewQuery('recipes', load);

  // Filter chips: meal-type tags first (matching the old fixed enum's UX),
  // then any other tags actually in use across the user's recipes —
  // deduped and sorted by frequency. We compute this from the FULL recipe
  // list (not the filtered one) so the bar stays stable as the user clicks.
  const filterChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of recipes) {
      for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    // Retain a selected tag if its last recipe disappears on another device.
    if (filter.startsWith('tag:') && !counts.has(filter.slice(4))) counts.set(filter.slice(4), 0);
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const t of MEAL_TYPE_TAGS) {
      if (counts.has(t)) {
        ordered.push(t);
        seen.add(t);
      }
    }
    // Then anything else, sorted by usage descending then alpha.
    const others = [...counts.entries()]
      .filter(([t]) => !seen.has(t))
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .map(([t]) => t);
    return [...ordered, ...others];
  }, [recipes, filter]);

  const visible = useMemo(() => {
    let rows = recipes;
    if (filter === 'SHARED') rows = rows.filter((r) => r.share_source !== null);
    if (filter === 'FAVORITES') rows = rows.filter((r) => r.is_favorite);
    if (filter === 'ORIGINALS') rows = rows.filter((r) => r.source !== 'ai_variant');
    if (filter === 'AI_ONLY')
      rows = rows.filter((r) => r.origin === 'ai_variant' || r.origin === 'ai_import');
    if (filter === 'DIRECT_ONLY') rows = rows.filter((r) => r.origin === 'structured_import');
    if (filter.startsWith('tag:')) rows = rows.filter(r => r.tags.includes(filter.slice(4)));
    if (q) {
      const needle = q.toLowerCase();
      rows = rows.filter(
        (r) =>
          r.title.toLowerCase().includes(needle) ||
          r.tags.some((t) => t.toLowerCase().includes(needle)),
      );
    }
    const recent = (a: RecipeSummary, b: RecipeSummary) =>
      new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    const cookedAt = (r: RecipeSummary) =>
      r.last_cooked_at ? new Date(r.last_cooked_at).getTime() : -Infinity;
    const sorted = [...rows];
    switch (sort) {
      case 'alpha':
        sorted.sort((a, b) => a.title.localeCompare(b.title, 'de'));
        break;
      case 'rating':
        sorted.sort((a, b) => b.rating - a.rating || recent(a, b));
        break;
      case 'favorites':
        sorted.sort((a, b) => Number(b.is_favorite) - Number(a.is_favorite) || recent(a, b));
        break;
      case 'cooked':
        sorted.sort((a, b) => cookedAt(b) - cookedAt(a) || recent(a, b));
        break;
      case 'frequency':
        sorted.sort((a, b) => b.cooked_count - a.cooked_count || recent(a, b));
        break;
      case 'recent':
      default:
        sorted.sort(recent);
    }
    return sorted;
  }, [recipes, q, filter, sort]);

  const filters = [
    { key: 'ALL', label: 'Alle', show: true },
    { key: 'SHARED', label: 'Mit mir geteilt', show: recipes.some(r => r.share_source != null) },
    { key: 'FAVORITES', label: 'Favoriten', show: recipes.some(r => r.is_favorite) },
    { key: 'ORIGINALS', label: 'Nur Originale', show: recipes.some(r => r.source === 'ai_variant') },
    { key: 'AI_ONLY', label: 'Nur KI', show: recipes.some(r => r.origin === 'ai_variant' || r.origin === 'ai_import') },
    { key: 'DIRECT_ONLY', label: 'Nur Direktimport', show: recipes.some(r => r.origin === 'structured_import') },
  ].filter(f => f.show || f.key === filter);
  const more: ActionMenuItem[] = [
    { label: 'Einkaufsliste aus Rezepten', icon: ShoppingCart, run: () => setMergeOpen(true) },
    { label: 'Rezeptbuch teilen', icon: Share2, run: () => setBookShareOpen(true) },
    { label: 'Was kann ich kochen? (KI)', icon: Sparkles, run: () => setSuggestOpen(true) },
  ];
  const active = sort !== 'recent' || filter !== 'ALL';
  const reset = () => { setSort('recent'); setFilter('ALL'); };
  const closeSearch = () => { setQ(''); setSearchOpen(false); };
  const search = (
    <input type="search" aria-label="Rezepte durchsuchen" autoFocus={mobile}
      className="input flex-1 min-w-0 md:min-w-[200px]" placeholder="Rezept oder Tag suchen …"
      value={q} onChange={e => setQ(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') closeSearch();
      }} />
  );
  const sorting = (
    <select className="input md:w-auto" value={sort} aria-label="Sortierung"
      onChange={e => setSort(e.target.value as SortKey)}>
      {Object.entries(sortLabels).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
  );
  const choices = [
    ...filters,
    ...filterChips.map(tag => ({ key: 'tag:' + tag, label: tag })),
  ];
  const chips = choices.map(({ key, label }) => (
    <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm transition whitespace-nowrap ${
        filter === key ? 'bg-brand-50 text-brand-700 font-medium' : 'text-muted hover:bg-page'
      }`}>
      {key === 'FAVORITES' && <Heart size={13} className={filter === key ? 'fill-danger text-danger' : ''} />}
      {label}
    </button>
  ));

  return (
    <div>
      {mobile ? (
        <div className="flex gap-1 items-center mb-3">
          <h1 className={searchOpen || q ? 'sr-only' : 'text-2xl font-semibold mr-auto tracking-tight'}>Rezepte</h1>
          {searchOpen || q ? (
            <>
              {search}
              <button className="size-11 grid place-items-center" aria-label="Suche schließen" onClick={closeSearch}><X size={20} /></button>
            </>
          ) : (
            <button className="size-11 grid place-items-center" aria-label="Rezepte suchen" onClick={() => setSearchOpen(true)}>
              <Search size={20} />
            </button>
          )}
          <button type="button" aria-label="Filtern und sortieren" aria-expanded={optionsOpen}
            className={`relative size-11 grid place-items-center rounded-xl ${active ? 'bg-brand-50 text-brand' : ''}`}
            onClick={() => setOptionsOpen(true)}>
            <SlidersHorizontal size={20} />
            {active && <span className="absolute top-1 right-1 size-2 bg-brand rounded-full" />}
          </button>
          {!searchOpen && !q && <ActionMenu label="Rezeptaktionen" triggerIcon={Plus}
            triggerClassName="btn-primary !p-0 !rounded-xl size-11 ml-1"
            items={[
              { label: 'Neues Rezept', icon: Plus, run: () => nav('/recipes/new'), group: 'Hinzufügen' },
              { label: 'Importieren', icon: Download, run: () => setImportOpen(true) },
              ...more.map((item, index) => ({ ...item, group: index === 0 ? 'Weitere Aktionen' : undefined })),
            ]} />}
          <BottomSheet open={optionsOpen} onClose={() => setOptionsOpen(false)} ariaLabel="Filtern und sortieren" maxHeightClass="max-h-[85dvh]">
            <div className="px-5 pb-3 space-y-4 overflow-auto">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-lg">Filtern und sortieren</h2>
                <button aria-label="Ansicht schließen" className="size-10 grid place-items-center" onClick={() => setOptionsOpen(false)}><X size={18} /></button>
              </div>
              <label className="block"><span className="label">Sortierung</span>{sorting}</label>
              <label className="block"><span className="label">Rezepte und Tags</span>
                <select className="input" value={filter} onChange={e => setFilter(e.target.value)}>
                  {filters.map(f => <option value={f.key} key={f.key}>{f.label}</option>)}
                  {filterChips.length > 0 && <optgroup label="Tags">
                    {filterChips.map(tag => <option key={tag} value={'tag:' + tag}>#{tag}</option>)}
                  </optgroup>}
                </select>
              </label>
              <div className="flex items-center gap-2 justify-end flex-wrap">
                <button className="btn-ghost text-sm" disabled={!active} onClick={reset}>Zurücksetzen</button>
                <button className="btn-primary text-sm min-h-11" onClick={() => setOptionsOpen(false)}>
                  {visible.length} {visible.length === 1 ? 'Rezept' : 'Rezepte'} anzeigen
                </button>
              </div>
            </div>
          </BottomSheet>
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3 mb-4">
            <h1 className="text-2xl font-semibold">Rezepte</h1>
            <div className="flex gap-2 items-center">
              <ActionMenu label="Weitere Aktionen" items={more} />
              <button type="button" className="btn-secondary" onClick={() => setImportOpen(true)}>
                <Download size={18} /> Importieren
              </button>
              <button type="button" className="btn-primary" onClick={() => nav('/recipes/new')}>
                <Plus size={18} /> Neues Rezept
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 mb-6">
            {search}
            {sorting}
            <div className="flex gap-1 bg-surface border border-line rounded-xl p-1 overflow-x-auto">{chips}</div>
          </div>
        </>
      )}
      {loading ? (
        <>
          <CardGridSkeleton />
          <LoadingAnnouncement />
        </>
      ) : visible.length === 0 && (q || filter !== 'ALL') ? (
        <div className="card p-6 text-center text-muted">
          Keine passenden Rezepte.
          <button className="btn-ghost text-brand" onClick={() => { reset(); closeSearch(); }}>Alle anzeigen</button>
        </div>
      ) : visible.length === 0 ? (
        <div className="card p-12 text-center text-muted">
          Noch keine Rezepte.{' '}
          <Link to="/recipes/new" className="text-brand hover:underline">Erstes Rezept anlegen</Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map((r) => (
            <RecipeCard key={r.id} recipe={r} />
          ))}
        </div>
      )}
      <ImportRecipeModal open={importOpen} onClose={() => setImportOpen(false)} />
      <SuggestRecipesModal open={suggestOpen} onClose={() => setSuggestOpen(false)} />
      <ShareRecipeBookPanel open={bookShareOpen} onClose={() => setBookShareOpen(false)} />
      <MergeToListModal open={mergeOpen} onClose={() => setMergeOpen(false)} />
    </div>
  );
}

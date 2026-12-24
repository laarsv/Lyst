import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, Menu, Search, X } from 'lucide-react';
import { useAuthStore } from '@/store/auth';
import { AuthApi } from '@/api/endpoints';
import { SearchModal } from '@/components/SearchModal';
import { SyncStatusBadge } from '@/components/SyncStatusBadge';
import { NotificationBell } from '@/components/NotificationBell';
import { AccountMenu } from '@/components/AccountMenu';
import { NavMoreMenu } from '@/components/NavMoreMenu';
import { PasskeyPrompt } from '@/components/PasskeyPrompt';
import { splitNav, useNavPrefs } from '@/store/navPrefs';
import { useOverviewRouteRefresh } from '@/hooks/useOverviewQuery';
import { useUserWebSocket } from '@/hooks/useUserWebSocket';
import { useConfirm } from '@/components/Dialogs';
import { clearCachedData } from '@/lib/localData';
import { discardAll, listQueue } from '@/offline/syncQueue';
import clsx from 'clsx';

// The content destinations live in store/navPrefs (NAV_ITEMS) — the user
// decides there which of them ride in the main nav and which move under
// "Mehr". "Konto" is intentionally not among them: it lives only in
// AccountMenu (avatar). The /settings route still exists; AccountMenu's
// "Konto" row navigates to it.

const ADMIN_LINKS: readonly (readonly [string, string])[] = [
  ['/admin', 'Benutzer'],
  ['/admin/settings', 'Einstellungen'],
];

export function AppShell() {
  const { name, role, clear } = useAuthStore();
  const nav = useNavigate();
  const confirmDialog = useConfirm();
  const loc = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  // Close the mobile menu whenever the route changes (e.g. user picks a link)
  useEffect(() => {
    setMenuOpen(false);
  }, [loc.pathname]);

  // Belt-and-suspenders for cache invalidation: when the user navigates
  // onto an overview route (/, /notes, /recipes, /meal-planner) we ping
  // every subscriber under the matching key. The overview's own mount-
  // fetch covers the common case; this guards future refactors that
  // might keep an overview mounted across route changes.
  useOverviewRouteRefresh(loc.pathname);

  // One WebSocket per session — receives every mutation that touches a
  // resource this user can see and invalidates the matching overview cache.
  // We no longer render its connection state (SyncStatusBadge owns the
  // offline signal); the call stays purely for those sync side-effects.
  // Disconnects automatically when AppShell unmounts (logout).
  useUserWebSocket();

  // Cmd/Ctrl+K → open global search; Esc handled inside the modal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen]);

  const onLogout = async () => {
    const unsent = (await listQueue().catch(() => [])).length;
    if (
      unsent > 0 &&
      !(await confirmDialog({
        title: 'Trotzdem abmelden?',
        message: `${unsent === 1 ? 'Eine Änderung ist' : `${unsent} Änderungen sind`} noch nicht übertragen. Beim Abmelden ${unsent === 1 ? 'geht sie' : 'gehen sie'} verloren.`,
        confirmLabel: 'Abmelden',
        variant: 'danger',
      }))
    )
      return;
    try {
      await AuthApi.logout();
    } finally {
      clear();
      nav('/login');
      await Promise.allSettled([clearCachedData(), discardAll()]);
    }
  };

  const hiddenNav = useNavPrefs((s) => s.hidden);
  const { visible, overflow } = useMemo(() => splitNav(hiddenNav), [hiddenNav]);
  const isAdmin = role === 'admin';
  const links = isAdmin ? ADMIN_LINKS : visible;
  const more = isAdmin ? [] : overflow;
  const linkEnd = (to: string) => to === '/' || to === '/admin';

  // "Mehr" oeffnet eingeklappt — ausser die Seite, auf der man steht, liegt
  // selbst darin: dann waere sonst nicht zu sehen, wo man gerade ist.
  useEffect(() => {
    if (!menuOpen) return;
    setMoreOpen(
      more.some(([to]) => (linkEnd(to) ? loc.pathname === to : loc.pathname.startsWith(to))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuOpen]);

  return (
    <div className="min-h-full flex flex-col">
      <header className="sticky top-0 z-30 bg-surface/90 backdrop-blur border-b border-line">
        <div className="max-w-5xl mx-auto px-4 py-2.5 flex items-center gap-3">
          {/* Burger — only visible on small screens */}
          <button
            type="button"
            className="lg:hidden -ml-2 size-10 inline-flex items-center justify-center rounded-lg hover:bg-page active:bg-line"
            aria-label={menuOpen ? 'Menü schließen' : 'Menü öffnen'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>

          <Link
            to={role === 'admin' ? '/admin' : '/'}
            className="flex items-center gap-2"
          >
            <img
              src="/logo.png"
              alt=""
              width="36"
              height="36"
              className="size-9"
            />
            <span className="wordmark text-xl">lyst</span>
          </Link>

          {/* Desktop nav */}
          <nav className="hidden lg:flex gap-1 ml-4">
            {links.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                end={linkEnd(to)}
                className={({ isActive }) =>
                  clsx(
                    'px-3 py-1.5 rounded-lg text-sm font-medium',
                    isActive ? 'bg-brand-50 text-brand-700' : 'text-muted hover:bg-page',
                  )
                }
              >
                {label}
              </NavLink>
            ))}
            <NavMoreMenu items={more} linkEnd={linkEnd} />
          </nav>

          <div className="flex items-center gap-2 ml-auto">
            {/* SyncStatusBadge is the single offline/sync signal — silent when
                online+clean, "Offline" when offline. (The old "Live" indicator
                was removed; the WebSocket still runs for cache invalidation.) */}
            <SyncStatusBadge />
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Suchen"
              title="Suchen (Cmd+K)"
              className="size-10 inline-flex items-center justify-center rounded-lg text-muted hover:bg-page hover:text-ink transition"
            >
              <Search size={18} />
            </button>
            <NotificationBell />
            <AccountMenu name={name} onLogout={onLogout} />
          </div>
        </div>

        {/* Mobile dropdown */}
        {menuOpen && (
          <div className="lg:hidden border-t border-line bg-surface">
            <nav className="max-w-5xl mx-auto px-2 py-2 flex flex-col">
              {links.map(([to, label]) => (
                <NavLink
                  key={to}
                  to={to}
                  end={linkEnd(to)}
                  className={({ isActive }) =>
                    clsx(
                      'px-3 py-3 rounded-lg text-base font-medium',
                      isActive
                        ? 'bg-brand-50 text-brand-700'
                        : 'text-ink active:bg-page',
                    )
                  }
                >
                  {label}
                </NavLink>
              ))}
              {more.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setMoreOpen((v) => !v)}
                    aria-expanded={moreOpen}
                    className="mt-1 px-3 py-3 rounded-lg flex items-center justify-between gap-2 text-left text-base font-medium text-muted active:bg-page"
                  >
                    Mehr
                    <ChevronDown
                      size={18}
                      aria-hidden
                      className={clsx('shrink-0 transition', moreOpen && 'rotate-180')}
                    />
                  </button>
                  {/* Bedingt gerendert statt `hidden`: Tailwinds
                      [hidden]-Regel und .flex haben dieselbe Spezifitaet, und
                      .flex steht spaeter im Bundle — das Attribut allein
                      wuerde die Gruppe nicht verstecken. */}
                  {moreOpen && (
                    <div className="flex flex-col">
                      {more.map(([to, label]) => (
                        <NavLink
                          key={to}
                          to={to}
                          end={linkEnd(to)}
                          className={({ isActive }) =>
                            clsx(
                              'px-3 py-3 rounded-lg text-base font-medium',
                              isActive ? 'bg-brand-50 text-brand-700' : 'text-ink active:bg-page',
                            )
                          }
                        >
                          {label}
                        </NavLink>
                      ))}
                    </div>
                  )}
                </>
              )}
            </nav>
          </div>
        )}
      </header>

      {/* Backdrop closes the menu */}
      {menuOpen && (
        <button
          type="button"
          aria-hidden
          tabIndex={-1}
          className="lg:hidden fixed inset-0 top-[60px] z-20 bg-ink/20"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <main className="flex-1">
        <div className="max-w-5xl mx-auto px-4 py-4 sm:py-6">
          <Outlet />
        </div>
      </main>

      <SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
      <PasskeyPrompt />
    </div>
  );
}

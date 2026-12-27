import { useLocation } from 'react-router-dom';
import { useEffect, useMemo, useState, useId} from 'react';
import { AdminApi, type AccessRequest } from '@/api/endpoints';
import type { AdminUser } from '@/types';
import { Modal } from '@/components/Modal';
import { toast } from '@/components/Toast';
import { useConfirm } from '@/components/Dialogs';
import { getApiError } from '@/api/client';
import { useAuthStore } from '@/store/auth';
import { RegistrationLinksModal } from '@/components/RegistrationLinksModal';

export function AdminUsersPage() {
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const myId = useAuthStore((s) => s.userId);
  const confirmDialog = useConfirm();

  const loadRequests = async () => {
    try {
      setRequests(await AdminApi.accessRequests());
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  useEffect(() => {
    void loadRequests();
    window.addEventListener('focus', loadRequests);
    return () => window.removeEventListener('focus', loadRequests);
  }, []);

  const refresh = async () => {
    setLoading(true);
    try {
      setUsers(await AdminApi.listUsers(q || undefined));
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => users, [users]);

  const review = async (entry: AccessRequest, decision: 'approve' | 'reject') => {
    const approve = decision === 'approve';
    if (!await confirmDialog({
      title: approve ? 'Zugang freigeben?' : 'Anfrage ablehnen?',
      message: `${entry.name} (${entry.email}) ${approve
        ? 'erhält ein Nutzerkonto und eine Bestätigung per E-Mail.'
        : 'erhält keinen Zugang. Weitere Anfragen mit dieser Adresse werden blockiert.'}`,
      confirmLabel: approve ? 'Freigeben' : 'Ablehnen',
      variant: approve ? 'primary' : 'danger',
    })) return;
    try {
      const result = await AdminApi.decideAccess(entry.id, decision);
      if (approve && !result.mailed) toast.error('Konto freigegeben, aber die Bestätigungsmail konnte nicht versendet werden.');
      else toast.success(approve ? 'Zugang freigegeben und Bestätigung verschickt' : 'Anfrage abgelehnt');
      if (approve) void refresh();
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      void loadRequests();
    }
  };

  const onToggleActive = async (u: AdminUser) => {
    try {
      const upd = await AdminApi.updateUser(u.id, { is_active: !u.is_active });
      setUsers((cur) => cur.map((x) => (x.id === upd.id ? { ...x, is_active: upd.is_active } : x)));
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  const onDelete = async (u: AdminUser) => {
    if (
      !(await confirmDialog({
        title: `Benutzer ${u.email} löschen?`,
        message: 'Alle Listen, Notizen und Rezepte dieses Kontos werden ebenfalls entfernt. Kann nicht rückgängig gemacht werden.',
        confirmLabel: 'Löschen',
        variant: 'danger',
      }))
    )
      return;
    try {
      await AdminApi.deleteUser(u.id);
      setUsers((cur) => cur.filter((x) => x.id !== u.id));
      toast.success('Benutzer gelöscht');
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-semibold">Benutzerverwaltung</h1>
          <p className="text-sm text-muted">Verwalte Konten und lade Personen ein. Angemeldet wird mit einem Code per Mail oder einem Passkey.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary" onClick={() => setLinksOpen(true)}>Registrierungslink</button>
          <button className="btn-secondary" onClick={() => setInviteOpen(true)}>Einladen</button>
          <button className="btn-primary" onClick={() => setCreateOpen(true)}>Anlegen</button>
        </div>
      </div>

      {requests && <RequestList requests={requests} review={review} />}

      <div className="flex gap-2 mb-4">
        <input
          aria-label="Benutzer durchsuchen"
          className="input flex-1"
          placeholder="Suche nach Name oder E-Mail"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && refresh()}
        />
        <button className="btn-secondary" onClick={refresh}>Suchen</button>
      </div>

      {/* Mobile: card list */}
      <div className="md:hidden space-y-3">
        {loading && <div className="card p-6 text-center text-muted/70">Lade…</div>}
        {!loading && filtered.length === 0 && (
          <div className="card p-6 text-center text-muted/70">Keine Benutzer.</div>
        )}
        {filtered.map((u) => (
          <div key={u.id} className="card p-4">
            <div className="flex items-start justify-between gap-3 mb-2">
              <div className="min-w-0">
                <div className="font-medium truncate">{u.name}</div>
                <div className="text-xs text-muted truncate">{u.email}</div>
              </div>
              <div className="flex flex-col items-end gap-1 shrink-0">
                <span className={`text-xs px-2 py-0.5 rounded font-medium ${u.role === 'admin' ? 'bg-brand-50 text-brand-700' : 'bg-page text-muted'}`}>
                  {u.role === 'admin' ? 'Admin' : 'Nutzer'}
                </span>
                <span className={`text-xs px-2 py-0.5 rounded font-medium ${u.is_active ? 'bg-brand-50 text-brand-700' : 'bg-page text-muted'}`}>
                  {u.is_active ? 'Aktiv' : 'Deaktiviert'}
                </span>
              </div>
            </div>
            <div className="text-xs text-muted mb-3 flex flex-wrap gap-x-3 gap-y-1">
              <span>{u.list_count} Listen</span>
              <span>
                Login: {u.last_login ? new Date(u.last_login).toLocaleString('de-DE') : '—'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1 -mx-1">
              <button className="btn-ghost text-xs" onClick={() => onToggleActive(u)}>
                {u.is_active ? 'Deaktivieren' : 'Aktivieren'}
              </button>
              {u.id !== myId && (
                <button className="btn-ghost text-xs text-danger" onClick={() => onDelete(u)}>
                  Löschen
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Desktop: table */}
      <div className="card overflow-hidden hidden md:block">
        <table className="w-full text-sm">
          <thead className="bg-page text-muted">
            <tr>
              <th className="text-left px-4 py-3 font-medium">Name</th>
              <th className="text-left px-4 py-3 font-medium">E-Mail</th>
              <th className="text-left px-4 py-3 font-medium">Rolle</th>
              <th className="text-left px-4 py-3 font-medium">Listen</th>
              <th className="text-left px-4 py-3 font-medium">Letzter Login</th>
              <th className="text-left px-4 py-3 font-medium">Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading && (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-muted/70">Lade…</td></tr>
            )}
            {!loading && filtered.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-6 text-center text-muted/70">Keine Benutzer.</td></tr>
            )}
            {filtered.map((u) => (
              <tr key={u.id} className="hover:bg-page">
                <td className="px-4 py-3 font-medium">{u.name}</td>
                <td className="px-4 py-3 text-muted">{u.email}</td>
                <td className="px-4 py-3">
                  <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${u.role === 'admin' ? 'bg-brand-50 text-brand-700' : 'bg-page text-muted'}`}>
                    {u.role === 'admin' ? 'Admin' : 'Nutzer'}
                  </span>
                </td>
                <td className="px-4 py-3 text-muted">{u.list_count}</td>
                <td className="px-4 py-3 text-muted">
                  {u.last_login ? new Date(u.last_login).toLocaleString('de-DE') : '—'}
                </td>
                <td className="px-4 py-3">
                  <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${u.is_active ? 'bg-brand-50 text-brand-700' : 'bg-page text-muted'}`}>
                    {u.is_active ? 'Aktiv' : 'Deaktiviert'}
                  </span>
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button className="btn-ghost text-xs" onClick={() => onToggleActive(u)}>
                    {u.is_active ? 'Deaktivieren' : 'Aktivieren'}
                  </button>
                  {u.id !== myId && (
                    <button className="btn-ghost text-xs text-danger" onClick={() => onDelete(u)}>Löschen</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <CreateUserModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(u) => {
          setUsers((cur) => [{ ...u, list_count: 0 } as AdminUser, ...cur]);
          setCreateOpen(false);
          toast.success(`Konto für ${u.email} angelegt. Die Person meldet sich mit einem Code per Mail an.`);
        }}
      />
      <InviteUserModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        onInvited={(u) => {
          setUsers((cur) => [{ ...u, list_count: 0 } as AdminUser, ...cur]);
          setInviteOpen(false);
          toast.success(`Einladung an ${u.email} gesendet.`);
        }}
      />
      <RegistrationLinksModal open={linksOpen} onClose={() => setLinksOpen(false)} />
    </div>
  );
}

function CreateUserModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (u: AdminUser) => void;
}) {
  const fid = useId();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<'admin' | 'user'>('user');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    setLoading(true);
    try {
      const u = await AdminApi.createUser({ email, name, role });
      onCreated(u as AdminUser);
      setEmail(''); setName(''); setRole('user');
    } catch (e) {
      setError(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Benutzer anlegen">
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor={`${fid}-name`}>Name</label>
          <input id={`${fid}-name`} className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${fid}-e-mail`}>E-Mail</label>
          <input id={`${fid}-e-mail`} type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${fid}-rolle`}>Rolle</label>
          <select id={`${fid}-rolle`} className="input" value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'user')}>
            <option value="user">Nutzer</option>
            <option value="admin">Admin</option>
          </select>
        </div>
        {error && <div className="text-sm text-danger">{error}</div>}
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Abbrechen</button>
          <button className="btn-primary" disabled={loading} onClick={submit}>
            {loading ? 'Anlegen…' : 'Anlegen'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function InviteUserModal({
  open,
  onClose,
  onInvited,
}: {
  open: boolean;
  onClose: () => void;
  onInvited: (u: AdminUser) => void;
}) {
  const fid = useId();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<'admin' | 'user'>('user');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    setLoading(true);
    try {
      const { mailed, ...u } = await AdminApi.inviteUser({ email, name, role });
      // Frisch eingeladen heisst: noch keine Listen — das explizit setzen
      // statt den Typ zu casten.
      onInvited({ ...u, list_count: 0 });
      if (mailed) toast.success(`Einladung an ${email} gesendet.`);
      else
        toast.error(
          'Konto angelegt, aber E-Mail ist deaktiviert — der Einladungslink steht im Backend-Log.',
        );
      setEmail(''); setName(''); setRole('user');
    } catch (e) {
      setError(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Einladung senden">
      <div className="space-y-3">
        <div>
          <label className="label" htmlFor={`${fid}-name-2`}>Name</label>
          <input id={`${fid}-name-2`} className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${fid}-e-mail-2`}>E-Mail</label>
          <input id={`${fid}-e-mail-2`} type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${fid}-rolle-2`}>Rolle</label>
          <select id={`${fid}-rolle-2`} className="input" value={role} onChange={(e) => setRole(e.target.value as 'admin' | 'user')}>
            <option value="user">Nutzer</option>
            <option value="admin">Admin</option>
          </select>
        </div>
        {error && <div className="text-sm text-danger">{error}</div>}
        <p className="text-xs text-muted">Die eingeladene Person erhält eine E-Mail mit Link (gültig 48h).</p>
        <div className="flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose}>Abbrechen</button>
          <button className="btn-primary" disabled={loading} onClick={submit}>
            {loading ? 'Senden…' : 'Einladen'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function RequestList({ requests, review }: {
  requests: AccessRequest[];
  review: (entry: AccessRequest, decision: 'approve' | 'reject') => Promise<void>;
}) {
  const match = /^#request-(\d+)-(approve|reject)$/.exec(useLocation().hash);
  const target = requests.find(r => r.id === Number(match?.[1]));
  const action = match?.[2];
  const targetId = target?.id;
  useEffect(() => {
    if (targetId) document.getElementById(`request-${targetId}-${action}`)?.focus();
  }, [targetId, action]);

  if (!requests.length && !match) return null;
  return (
    <section className="card mb-6 p-4">
      <h2 className="font-semibold">Offene Registrierungsanfragen ({requests.length})</h2>
      {match && !target && <p className="text-sm text-muted mt-2">Die verlinkte Anfrage ist nicht mehr offen.</p>}
      <ul className="divide-y divide-line">
        {requests.map(entry => (
          <li key={entry.id} className={`mt-2 flex flex-wrap items-center justify-between gap-3 py-3 ${target === entry ? 'bg-brand-50 rounded-xl px-3' : ''}`}>
            <div className="min-w-0 break-words">
              <div className="font-medium">{entry.name}</div>
              <div className="text-sm">{entry.email}</div>
              <div className="text-xs text-muted">E-Mail bestätigt · {new Date(entry.created_at).toLocaleString('de-DE')}</div>
              {entry.list_title && <div className="text-sm mt-1">Einladung zur Liste „{entry.list_title}“</div>}
            </div>
            <div className="flex gap-2 flex-wrap">
              <button id={`request-${entry.id}-approve`} className="btn-primary text-sm" onClick={() => review(entry, 'approve')}>Freigeben</button>
              <button id={`request-${entry.id}-reject`} className="btn-secondary text-danger text-sm" onClick={() => review(entry, 'reject')}>Ablehnen</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

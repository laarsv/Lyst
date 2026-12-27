import { useEffect, useState } from 'react';
import { ShareApi, type ListJoinLink } from '@/api/endpoints';
import type { Collaborator, CollaboratorPermission } from '@/types';
import { toast } from '@/components/Toast';
import { getApiError } from '@/api/client';

export function CollaboratorsPanel({ listId }: { listId: number }) {
  const [items, setItems] = useState<Collaborator[]>([]);
  const [email, setEmail] = useState('');
  const [perm, setPerm] = useState<CollaboratorPermission>('VIEW');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        setItems(await ShareApi.collaborators(listId));
      } catch (e) {
        toast.error(getApiError(e));
      }
    })();
  }, [listId]);

  const add = async () => {
    if (!email) return;
    setLoading(true);
    try {
      const c = await ShareApi.addCollaborator(listId, email, perm);
      setItems((cur) => {
        const without = cur.filter((x) => x.user_id !== c.user_id);
        return [...without, c];
      });
      setEmail('');
      toast.success(`${c.email} hinzugefügt`);
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  const remove = async (c: Collaborator) => {
    try {
      await ShareApi.removeCollaborator(listId, c.user_id);
      setItems((cur) => cur.filter((x) => x.user_id !== c.user_id));
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  return (
    <div className="card p-5">
      <h3 className="font-semibold mb-3">Mitnutzer</h3>
      <div className="flex flex-wrap gap-2 mb-4">
        <input
          aria-label="E-Mail-Adresse"
          type="email"
          className="input flex-1 min-w-[150px]"
          placeholder="email@beispiel.de"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <select className="input w-32" value={perm} onChange={(e) => setPerm(e.target.value as CollaboratorPermission)}>
          <option value="VIEW">Lesen</option>
          <option value="EDIT">Bearbeiten</option>
        </select>
        <button className="btn-primary text-sm" disabled={loading || !email} onClick={add}>
          Hinzufügen
        </button>
      </div>
      <JoinLink key={listId} listId={listId} />
      {items.length === 0 ? (
        <div className="text-sm text-muted">Noch keine Mitnutzer.</div>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((c) => (
            <li key={c.user_id} className="py-2 flex items-center justify-between">
              <div className="min-w-0">
                <div className="font-medium truncate">{c.name}</div>
                <div className="text-xs text-muted truncate">{c.email}</div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-xs px-2 py-0.5 rounded ${c.permission === 'EDIT' ? 'bg-brand-50 text-brand-700' : 'bg-page text-muted'}`}>
                  {c.permission === 'EDIT' ? 'Bearbeiten' : 'Lesen'}
                </span>
                <button className="text-xs text-danger hover:underline" onClick={() => remove(c)}>
                  Entfernen
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function JoinLink({ listId }: { listId: number }) {
  const [link, setLink] = useState<ListJoinLink | null>(null);
  const [permission, setPermission] = useState<CollaboratorPermission>('VIEW');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const url = link ? `${window.location.origin}/join-list#${link.token}` : '';

  useEffect(() => {
    ShareApi.joinLink(listId).then(setLink).catch(e => setError(getApiError(e)))
      .finally(() => setBusy(false));
  }, [listId]);

  async function toggleLink() {
    setBusy(true);
    try {
      if (link) {
        await ShareApi.revokeJoinLink(listId);
        setLink(null);
        toast.success('Einladungslink deaktiviert');
      } else {
        setLink(await ShareApi.createJoinLink(listId, permission));
      }
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Einladungslink kopiert');
    } catch {
      toast.error('Bitte den Link im Feld markieren und kopieren.');
    }
  }

  return (
    <div className="border-y border-line py-4 mb-3 space-y-2">
      <h4 className="text-sm font-semibold">Einladungslink</h4>
      {error ? <p className="text-sm text-danger">{error}</p> : link ? (
        <>
          <p className="text-xs text-muted">
            {link.permission === 'EDIT' ? 'Bearbeiten' : 'Lesen'} · Beitritt bis {new Date(link.expires_at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })} Uhr
          </p>
          <div className="flex gap-2">
            <input aria-label="Einladungslink" className="input min-w-0 flex-1 text-sm" readOnly value={url} onFocus={e => e.target.select()} />
            <button className="btn-secondary text-sm" onClick={copy}>Kopieren</button>
          </div>
          <button className="text-sm text-danger py-1" disabled={busy} onClick={toggleLink}>Link deaktivieren</button>
          <p className="text-xs text-muted">Bereits beigetretene Mitnutzer behalten ihren Zugriff.</p>
        </>
      ) : (
        <>
          <p className="text-xs text-muted">Alle mit Link und Lyst-Konto können 7 Tage lang beitreten.</p>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Rechte für den Einladungslink" className="input flex-1 min-w-[145px]" value={permission}
              onChange={e => setPermission(e.target.value as CollaboratorPermission)}>
              <option value="VIEW">Lesen</option>
              <option value="EDIT">Bearbeiten</option>
            </select>
            <button className="btn-primary text-sm" disabled={busy} onClick={toggleLink}>Link erstellen</button>
          </div>
        </>
      )}
    </div>
  );
}

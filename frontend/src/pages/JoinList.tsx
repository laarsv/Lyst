import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ShareApi, type ListInvitation } from '@/api/endpoints';
import { getApiError } from '@/api/client';
import { invalidateOverview } from '@/hooks/useOverviewQuery';

export function JoinListPage() {
  const token = useLocation().hash.slice(1);
  return <Invitation key={token} token={token} />;
}

function Invitation({ token }: { token: string }) {
  const nav = useNavigate();
  const [invite, setInvite] = useState<ListInvitation | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    ShareApi.joinList(token, 'preview').then(setInvite).catch(e => setError(getApiError(e)));
  }, [token]);

  async function accept() {
    setBusy(true);
    try {
      const list = await ShareApi.joinList(token, 'accept');
      invalidateOverview('lists');
      nav(`/lists/${list.id}`, { replace: true });
    } catch (e) {
      setError(getApiError(e));
      setBusy(false);
    }
  }

  return (
    <div className="card mx-auto max-w-md p-5 space-y-4">
      <h1 className="text-xl font-semibold">Einladung zur Liste</h1>
      {error ? <p role="alert" className="text-danger">{error}</p> : invite ? (
        <>
          <p className="break-words">„{invite.title}“ · {invite.permission === 'EDIT' ? 'Bearbeiten' : 'Lesen'}</p>
          <p className="text-sm text-muted">Mit deinem Beitritt werden dein Name und deine E-Mail-Adresse für die anderen Mitnutzer sichtbar.</p>
          <button className="btn-primary w-full" disabled={busy} onClick={accept}>Liste beitreten</button>
        </>
      ) : <p>Einladung wird geprüft …</p>}
      <Link to="/" className="btn-secondary w-full">Zurück</Link>
    </div>
  );
}

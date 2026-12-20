import { useState, type FormEvent, useId } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthApi } from '@/api/endpoints';
import { getApiError } from '@/api/client';
import { useAuthStore } from '@/store/auth';
import { markPasskeyPrompt } from '@/lib/passkeyPrompt';

/** The invite link came by mail, so it already proves the address: name only, then signed in. */
export function AcceptInvitePage() {
  const fid = useId();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const setAuth = useAuthStore((s) => s.setAuth);
  const nav = useNavigate();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const r = await AuthApi.acceptInvite(token, name);
      setAuth({ accessToken: r.access_token, userId: r.user_id, email: r.email, name: r.name, role: r.role });
      markPasskeyPrompt();
      nav(r.role === 'admin' ? '/admin' : '/', { replace: true });
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-full flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md card p-8">
        <h1 className="text-2xl font-semibold mb-2">Willkommen bei Lyst</h1>
        <p className="text-muted mb-6 text-sm">
          Richte dein Konto ein. Ein Passwort brauchst du nicht: Später meldest du dich mit einem Code
          per Mail oder mit einem Passkey an.
        </p>
        {!token ? (
          <div className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-lg p-3">
            Ungültiger oder abgelaufener Einladungslink.
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <label className="label" htmlFor={`${fid}-dein-name`}>Dein Name</label>
              <input
                id={`${fid}-dein-name`}
                type="text"
                className="input"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            {error && (
              <div role="alert" className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-lg p-3">
                {error}
              </div>
            )}
            <button type="submit" className="btn-primary w-full" disabled={loading}>
              {loading ? 'Speichern…' : 'Konto aktivieren'}
            </button>
          </form>
        )}
        <div className="text-center text-sm mt-6">
          <Link to="/login" className="text-brand hover:underline">
            Zurück zur Anmeldung
          </Link>
        </div>
      </div>
    </div>
  );
}

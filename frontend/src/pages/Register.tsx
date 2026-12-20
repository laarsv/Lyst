import { useEffect, useState, type FormEvent, useId } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthApi } from '@/api/endpoints';
import { getApiError } from '@/api/client';
import { useAuthStore } from '@/store/auth';
import { CodeStep } from '@/components/CodeStep';
import { forgetCode, pendingCode, rememberCode, type PendingCode } from '@/lib/loginCode';
import { markPasskeyPrompt } from '@/lib/passkeyPrompt';

/** Self-registration through an admin-made registration link (`/register?token=…`).
 *  Name and address, then a mail code proves the address and the account is created. */
export function RegisterPage() {
  const fid = useId();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [linkValid, setLinkValid] = useState<boolean | null>(token ? null : false);
  const [pending, setPending] = useState<PendingCode | null>(() => {
    const p = pendingCode();
    return p?.registration?.token === token ? p : null;
  });
  const [name, setName] = useState(pending?.registration?.name ?? '');
  const [email, setEmail] = useState(pending?.email ?? '');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const setAuth = useAuthStore((s) => s.setAuth);
  const nav = useNavigate();

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    AuthApi.registrationLinkValid(token)
      .then((r) => !cancelled && setLinkValid(r.valid))
      .catch(() => !cancelled && setLinkValid(false));
    return () => {
      cancelled = true;
    };
  }, [token]);

  const sendCode = async (address: string, person: string) => {
    const r = await AuthApi.requestCode(address, token);
    const p = { email: address, codeId: r.code_id, registration: { token, name: person } };
    rememberCode(p, r.valid_seconds);
    setPending(p);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await sendCode(email.trim(), name.trim());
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
        <p className="text-muted mb-6 text-sm">Lege dein Konto an. Ein Passwort brauchst du nicht.</p>
        {linkValid === null ? (
          <div className="text-sm text-muted">Link wird geprüft…</div>
        ) : !linkValid ? (
          <div className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-lg p-3">
            Der Registrierungslink ist ungültig, abgelaufen oder aufgebraucht. Frag die Person, die
            ihn dir gegeben hat, nach einem neuen.
          </div>
        ) : pending ? (
          <CodeStep
            email={pending.email}
            verify={(code) =>
              AuthApi.register({ token, name: pending.registration?.name || name, code_id: pending.codeId, code })
            }
            resend={() => sendCode(pending.email, pending.registration?.name || name)}
            onBack={() => {
              forgetCode();
              setPending(null);
            }}
            onSignedIn={(r) => {
              setAuth({ accessToken: r.access_token, userId: r.user_id, email: r.email, name: r.name, role: r.role });
              markPasskeyPrompt();
              nav('/', { replace: true });
            }}
          />
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <div>
              <label className="label" htmlFor={`${fid}-name`}>Dein Name</label>
              <input
                id={`${fid}-name`}
                type="text"
                className="input"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor={`${fid}-e-mail`}>E-Mail</label>
              <input
                id={`${fid}-e-mail`}
                type="email"
                className="input"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <p className="text-xs text-muted mt-1">Dorthin schicken wir einen Code. Mit dieser Adresse meldest du dich später an.</p>
            </div>
            {error && (
              <div role="alert" className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-lg p-3">
                {error}
              </div>
            )}
            <button type="submit" className="btn-primary w-full" disabled={loading}>
              {loading ? 'Bitte warten…' : 'Code senden'}
            </button>
          </form>
        )}
        <div className="text-center text-sm mt-6">
          <Link to="/login" className="text-brand hover:underline">
            Schon ein Konto? Anmelden
          </Link>
        </div>
      </div>
    </div>
  );
}

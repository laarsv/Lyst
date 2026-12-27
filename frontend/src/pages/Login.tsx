import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { AuthApi } from '@/api/endpoints';
import { useAuthStore } from '@/store/auth';
import { getApiError } from '@/api/client';
import { CodeStep } from '@/components/CodeStep';
import { forgetCode, pendingCode, rememberCode, type PendingCode } from '@/lib/loginCode';
import { passkeyError, passkeySupported, signInWithPasskey } from '@/lib/passkey';
import { markPasskeyPrompt } from '@/lib/passkeyPrompt';
import type { AuthResponse } from '@/types';

export function LoginPage() {
  const fid = useId();
  const [pending, setPending] = useState<PendingCode | null>(() => {
    const p = pendingCode();
    return p && !p.registration ? p : null;
  });
  const [email, setEmail] = useState(pending?.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mailOn, setMailOn] = useState(true);
  const setAuth = useAuthStore((s) => s.setAuth);
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: { pathname?: string; hash?: string } } };

  useEffect(() => {
    AuthApi.methods()
      .then((m) => setMailOn(m.mail))
      .catch(() => {});
  }, []);

  const from = loc.state?.from;
  const joinHash = from?.pathname === '/join-list' ? from.hash ?? '' : '';

  const signedIn = (r: AuthResponse) => {
    setAuth({ accessToken: r.access_token, userId: r.user_id, email: r.email, name: r.name, role: r.role });
    const destination = from?.pathname === '/join-list' || from?.pathname === '/admin'
      ? from.pathname + (from.hash ?? '') : from?.pathname;
    nav(destination ?? (r.role === 'admin' ? '/admin' : '/'), { replace: true });
  };

  const sendCode = async (address: string) => {
    const r = await AuthApi.requestCode(address);
    const p = { email: address, codeId: r.code_id };
    rememberCode(p, r.valid_seconds);
    setPending(p);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await sendCode(email.trim());
    } catch (err) {
      setError(getApiError(err, 'Der Code konnte nicht gesendet werden.'));
    } finally {
      setBusy(false);
    }
  };

  const withPasskey = async () => {
    setError(null);
    setBusy(true);
    try {
      const r = await signInWithPasskey();
      if (r) signedIn(r);
    } catch (err) {
      const text = passkeyError(err);
      if (text !== null) setError(text ?? getApiError(err, 'Anmeldung mit Passkey fehlgeschlagen.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-full flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md card p-8">
        <div className="text-center mb-6">
          <img src="/logo.png" alt="" width="64" height="64" className="size-16 mx-auto rounded-xl" />
          <div className="wordmark text-2xl mt-3">lyst</div>
          <div className="text-muted mt-2">Bei deinem Konto anmelden</div>
        </div>

        {pending ? (
          <CodeStep
            email={pending.email}
            verify={(code) => AuthApi.verifyCode(pending.codeId, code)}
            resend={() => sendCode(pending.email)}
            onBack={() => {
              forgetCode();
              setPending(null);
            }}
            onDone={(r) => {
              markPasskeyPrompt();
              signedIn(r);
            }}
          />
        ) : (
          <div className="space-y-4">
            {passkeySupported() && (
              <button type="button" className="btn-secondary w-full gap-2" disabled={busy} onClick={withPasskey}>
                <KeyRound size={16} aria-hidden="true" /> Mit Passkey anmelden
              </button>
            )}
            <form onSubmit={onSubmit} className="space-y-4">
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
              </div>
              {error && (
                <div role="alert" className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-lg p-3">
                  {error}
                </div>
              )}
              <button type="submit" className="btn-primary w-full" disabled={busy}>
                {busy ? 'Bitte warten…' : 'Code senden'}
              </button>
            </form>
            <p className="text-sm text-muted">
              Du bekommst einen 6-stelligen Code per Mail, ein Passwort gibt es nicht mehr. Du hattest
              eins? Nimm einfach deine bisherige Adresse, deine Listen, Rezepte und Notizen sind alle noch da.
            </p>
            {!mailOn && (
              <p className="text-sm text-muted">
                Dieser Server verschickt keine Mails. Deinen Code bekommst du von der Person, die lyst
                betreibt.
              </p>
            )}
          </div>
        )}
        <div className="mt-5 border-t border-line pt-4 text-center">
          <p className="text-sm text-muted mb-2">{joinHash ? 'Neu bei Lyst? Für den Listenbeitritt brauchst du ein freigegebenes Konto.' : 'Noch kein Konto?'}</p>
          <Link className="btn-secondary w-full" to={`/register${joinHash}`}>Zugang beantragen</Link>
        </div>
      </div>
    </div>
  );
}

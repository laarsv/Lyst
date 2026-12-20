import { useEffect, useState, type FormEvent } from 'react';
import axios from 'axios';
import { Check } from 'lucide-react';
import { getApiError } from '@/api/client';
import { CodeInput, type CodeState } from '@/components/CodeInput';
import { CODE_LENGTH, forgetCode } from '@/lib/loginCode';
import type { AuthResponse } from '@/types';

// How long the code-field animations run (index.css). The wave runs at least briefly so a fast
// server does not make it flash.
const CHECK_MS = 400;
const SHAKE_MS = 450;
const DONE_MS = 900;
const RESEND_AFTER_S = 30;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Second step of every code sign-in (login and registration link): the six boxes, the last
 * digit submits exactly once. A rejected code (400) shakes and clears; no connection or a
 * server error keeps the code and offers "Noch einmal versuchen".
 */
export function CodeStep({
  email,
  verify,
  resend,
  onBack,
  onSignedIn,
}: {
  email: string;
  verify: (code: string) => Promise<AuthResponse>;
  resend: () => Promise<void>;
  onBack: () => void;
  onSignedIn: (r: AuthResponse) => void;
}) {
  const [code, setCode] = useState('');
  const [state, setState] = useState<CodeState>('typing');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [wait, setWait] = useState(RESEND_AFTER_S);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setNotice(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      const offline = axios.isAxiosError(e) && !e.response;
      setNotice({
        ok: false,
        text: offline ? 'Keine Verbindung. Versuch es gleich noch einmal.' : getApiError(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const submit = async (value: string) => {
    setState('checking');
    const [answer] = await Promise.allSettled([verify(value), pause(CHECK_MS)]);
    if (answer.status === 'rejected') {
      // Only a rejected code is cleared. Without a connection it stays, with a retry button.
      if (axios.isAxiosError(answer.reason) && answer.reason.response?.status === 400) {
        setState('wrong');
        await pause(SHAKE_MS);
        setCode('');
      }
      setState('typing');
      throw answer.reason;
    }
    forgetCode(); // right away, not after the animation
    setState('ok');
    await pause(DONE_MS);
    onSignedIn(answer.value);
  };

  const type = (value: string) => {
    const changed = value !== code;
    setCode(value);
    if (value.length === CODE_LENGTH && changed) void run(() => submit(value));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length === CODE_LENGTH) void run(() => submit(code));
  };

  const newCode = () =>
    run(async () => {
      await resend();
      setCode('');
      setWait(RESEND_AFTER_S);
      setNotice({ ok: true, text: 'Neuer Code ist unterwegs. Der vorige gilt hier nicht mehr.' });
    });

  const error = notice && !notice.ok;

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <h2 className="font-semibold">Code eingeben</h2>
        <p className="text-sm text-muted break-words mt-1">
          Gesendet an <strong className="text-ink">{email}</strong>. Schau auch im Spam-Ordner nach.
        </p>
      </div>
      {notice?.ok && (
        <div role="status" className="text-sm bg-brand-50 text-brand-700 rounded-ctl p-3">
          {notice.text}
        </div>
      )}
      <CodeInput value={code} state={state} onChange={type} />
      {error && (
        <div role="alert" className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-ctl p-3">
          {notice.text}
        </div>
      )}
      {!busy && state === 'typing' && code.length === CODE_LENGTH ? (
        <button type="submit" className="btn-primary w-full">
          Noch einmal versuchen
        </button>
      ) : (
        !error && (
          <p role="status" className="flex h-6 items-center justify-center gap-1.5 text-sm text-muted">
            {state === 'checking' && 'Code wird geprüft…'}
            {state === 'ok' && (
              <span className="code-done flex items-center gap-1.5 font-semibold text-brand">
                <Check size={16} aria-hidden="true" /> Angemeldet
              </span>
            )}
          </p>
        )
      )}
      <div className="flex justify-between gap-3 text-sm">
        <button
          type="button"
          className="text-muted hover:underline disabled:opacity-60"
          disabled={busy || state === 'ok'}
          onClick={onBack}
        >
          ← Andere Adresse
        </button>
        <button
          type="button"
          className="font-medium text-brand hover:underline disabled:text-muted disabled:no-underline"
          disabled={busy || state === 'ok' || wait > 0}
          onClick={newCode}
        >
          {wait > 0 ? `Neuen Code senden (${wait} s)` : 'Neuen Code senden'}
        </button>
      </div>
    </form>
  );
}

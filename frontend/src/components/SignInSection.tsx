import { useEffect, useState } from 'react';
import { KeyRound, Trash2 } from 'lucide-react';
import { AuthApi } from '@/api/endpoints';
import { getApiError } from '@/api/client';
import { toast } from '@/components/Toast';
import { useConfirm } from '@/components/Dialogs';
import { addPasskey, passkeyError, passkeySupported, PasskeyApi, type PasskeyInfo } from '@/lib/passkey';
import { useAuthStore } from '@/store/auth';

const date = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' });

/** Konto → Anmeldung: passkeys of this account and "log out on all other devices". */
export function SignInSection() {
  const [passkeys, setPasskeys] = useState<PasskeyInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const setAccessToken = useAuthStore((s) => s.setAccessToken);
  const confirmDialog = useConfirm();

  useEffect(() => {
    PasskeyApi.list()
      .then(setPasskeys)
      .catch((e) => toast.error(getApiError(e)));
  }, []);

  const add = async () => {
    setBusy(true);
    try {
      const saved = await addPasskey();
      if (saved) {
        setPasskeys((cur) => [...(cur ?? []), saved]);
        toast.success('Passkey gespeichert');
      }
    } catch (e) {
      const text = passkeyError(e);
      if (text !== null) toast.error(text ?? getApiError(e, 'Passkey konnte nicht angelegt werden.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (p: PasskeyInfo) => {
    if (
      !(await confirmDialog({
        title: `„${p.name}“ entfernen?`,
        message: 'Auf dem Gerät mit diesem Passkey meldest du dich danach wieder mit einem Code an.',
        confirmLabel: 'Entfernen',
        variant: 'danger',
      }))
    )
      return;
    try {
      await PasskeyApi.remove(p.id);
      setPasskeys((cur) => (cur ?? []).filter((x) => x.id !== p.id));
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  const logoutOthers = async () => {
    if (
      !(await confirmDialog({
        title: 'Auf allen anderen Geräten abmelden?',
        message: 'Überall sonst musst du dich danach neu anmelden. Dieses Gerät bleibt angemeldet.',
        confirmLabel: 'Abmelden',
      }))
    )
      return;
    try {
      const r = await AuthApi.logoutOthers();
      setAccessToken(r.access_token);
      toast.success('Alle anderen Geräte sind abgemeldet');
    } catch (e) {
      toast.error(getApiError(e));
    }
  };

  return (
    <section className="card p-6 space-y-4">
      <div>
        <h2 className="font-semibold">Anmeldung</h2>
        <p className="text-sm text-muted">
          Du meldest dich mit einem Code per Mail an die Adresse oben an. Mit einem Passkey reichen
          Fingerabdruck, Gesicht oder Geräte-PIN.
        </p>
      </div>
      {passkeys && passkeys.length > 0 && (
        <ul className="divide-y divide-line">
          {passkeys.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{p.name}</div>
                <div className="text-xs text-muted">
                  Angelegt {date(p.created_at)}
                  {p.last_used_at ? ` · zuletzt genutzt ${date(p.last_used_at)}` : ''}
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost text-sm shrink-0"
                aria-label={`${p.name} entfernen`}
                onClick={() => remove(p)}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2 justify-between">
        {passkeySupported() ? (
          <button type="button" className="btn-secondary gap-2" disabled={busy} onClick={add}>
            <KeyRound size={16} aria-hidden="true" /> {busy ? 'Wartet auf dein Gerät…' : 'Passkey hinzufügen'}
          </button>
        ) : (
          <span className="text-sm text-muted">Dieser Browser kann keine Passkeys.</span>
        )}
        <button type="button" className="btn-ghost text-sm" onClick={logoutOthers}>
          Auf allen anderen Geräten abmelden
        </button>
      </div>
    </section>
  );
}

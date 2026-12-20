import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { toast } from '@/components/Toast';
import { getApiError } from '@/api/client';
import { addPasskey, passkeyError } from '@/lib/passkey';
import { passkeyLater, passkeyPromptDone, shouldPromptPasskey } from '@/lib/passkeyPrompt';
import { useAuthStore } from '@/store/auth';

/** After a sign-in by mail code: offer a passkey once per account and device
 *  (lib/passkeyPrompt.ts). Not shown when the account already has one. */
export function PasskeyPrompt() {
  const email = useAuthStore((s) => s.email);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void shouldPromptPasskey(email).then((ask) => {
      if (cancelled) return;
      passkeyPromptDone();
      setOpen(ask);
    });
    return () => {
      cancelled = true;
    };
  }, [email]);

  const later = () => {
    if (email) passkeyLater(email);
    setOpen(false);
  };

  const setUp = async () => {
    setBusy(true);
    try {
      if (await addPasskey()) {
        toast.success('Passkey gespeichert. Nächstes Mal reicht „Mit Passkey anmelden“.');
        setOpen(false);
      }
    } catch (e) {
      const text = passkeyError(e); // null = cancelled on the device: the dialog stays open
      if (text !== null) toast.error(text ?? getApiError(e, 'Passkey konnte nicht angelegt werden.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={later} title="Nächstes Mal ohne Code anmelden?">
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Richte einen Passkey ein, dann reichen Fingerabdruck, Gesicht oder Geräte-PIN. Du kannst das
          auch später unter Konto tun.
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={later}>
            Später
          </button>
          <button type="button" className="btn-primary gap-2" disabled={busy} onClick={setUp}>
            <KeyRound size={16} aria-hidden="true" /> {busy ? 'Wartet auf dein Gerät…' : 'Einrichten'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

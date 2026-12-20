import { PasskeyApi, passkeySupported } from '@/lib/passkey';

// "Nächstes Mal ohne Code anmelden?" — only after a sign-in by mail code (Login marks it,
// AppShell asks). "Später" holds per account on this device; afterwards it is in Konto.
const MARKED = 'lyst_passkey_prompt';
const LATER = 'lyst_passkey_later:';

export function markPasskeyPrompt() {
  try {
    sessionStorage.setItem(MARKED, '1');
  } catch {
    /* no storage: then no question */
  }
}

export function passkeyPromptDone() {
  try {
    sessionStorage.removeItem(MARKED);
  } catch {
    /* ignore */
  }
}

export function passkeyLater(email: string) {
  try {
    localStorage.setItem(LATER + email, '1');
  } catch {
    /* ignore */
  }
}

export async function shouldPromptPasskey(email: string | null): Promise<boolean> {
  try {
    if (!email || sessionStorage.getItem(MARKED) !== '1' || !passkeySupported()) return false;
    if (localStorage.getItem(LATER + email)) return false;
    return (await PasskeyApi.list()).length === 0;
  } catch {
    return false;
  }
}

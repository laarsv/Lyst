// Open sign-in by mail code: address and request id are remembered until they expire. Switching
// to the mail app on a phone often reloads the installed app — the code field is then back.
// The code itself is never stored.
const KEY = 'lyst_login_code';

export interface PendingCode {
  email: string;
  codeId: string;
  /** Set when the request came from a registration link (`/register?token=…`). */
  registration?: { token: string; name: string };
}

export function rememberCode(p: PendingCode, validSeconds: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...p, until: Date.now() + validSeconds * 1000 }));
  } catch {
    /* no storage: sign-in still works, just without coming back to it */
  }
}

export function forgetCode() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export function pendingCode(): PendingCode | null {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (p?.email && p?.codeId && p.until > Date.now()) {
      return { email: p.email, codeId: p.codeId, registration: p.registration };
    }
  } catch {
    /* unreadable: same as none */
  }
  forgetCode();
  return null;
}

export const CODE_LENGTH = 6;

/** Digits only: a code copied from the mail brings spaces along. */
export function codeDigits(text: string) {
  return text.replace(/\D/g, '').slice(0, CODE_LENGTH);
}

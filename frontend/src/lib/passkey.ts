import { api } from '@/api/client';
import type { AuthResponse } from '@/types';

// Passkeys (WebAuthn) in the browser. Base64url by hand instead of parse…FromJSON/toJSON so it
// also works in older browsers. The server (routers/passkeys.py) checks everything.

export interface PasskeyInfo {
  id: number;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export const passkeySupported = () =>
  typeof window !== 'undefined' && Boolean(window.PublicKeyCredential) && Boolean(navigator.credentials);

const toBytes = (b64url: string) => {
  const s = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const toText = (buf: ArrayBuffer) => {
  const bin = String.fromCharCode(...new Uint8Array(buf));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Browser errors in plain words. null = the person cancelled on the device (not an error);
 *  undefined = show the server's message instead. */
export function passkeyError(e: unknown): string | null | undefined {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'AbortError') return null;
  if (name === 'InvalidStateError') return 'Dieses Gerät hat schon einen Passkey für dein Konto.';
  if (name === 'SecurityError') return 'Passkeys funktionieren nur über die echte Adresse (HTTPS).';
  return undefined;
}

export const PasskeyApi = {
  list: () => api.get<{ data: PasskeyInfo[] }>('/passkeys').then((r) => r.data.data),
  remove: (id: number) => api.delete(`/passkeys/${id}`),
};

export async function addPasskey(name = ''): Promise<PasskeyInfo | null> {
  const { data } = await api.post('/passkeys/register/options');
  const { challenge_id, options: o } = data.data;
  const cred = (await navigator.credentials.create({
    publicKey: {
      ...o,
      challenge: toBytes(o.challenge),
      user: { ...o.user, id: toBytes(o.user.id) },
      excludeCredentials: (o.excludeCredentials || []).map((c: { id: string }) => ({ ...c, id: toBytes(c.id) })),
    },
  })) as PublicKeyCredential | null;
  if (!cred) return null;
  const r = cred.response as AuthenticatorAttestationResponse;
  const saved = await api.post<{ data: PasskeyInfo }>('/passkeys/register', {
    challenge_id,
    name,
    credential: {
      id: cred.id,
      rawId: toText(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults?.() || {},
      response: {
        clientDataJSON: toText(r.clientDataJSON),
        attestationObject: toText(r.attestationObject),
        transports: r.getTransports?.() || [],
      },
    },
  });
  return saved.data.data;
}

export async function signInWithPasskey(): Promise<AuthResponse | null> {
  const { data } = await api.post('/passkeys/login/options');
  const { challenge_id, options: o } = data.data;
  const cred = (await navigator.credentials.get({
    publicKey: { ...o, challenge: toBytes(o.challenge), allowCredentials: [] },
  })) as PublicKeyCredential | null;
  if (!cred) return null;
  const r = cred.response as AuthenticatorAssertionResponse;
  const res = await api.post<{ data: AuthResponse }>('/passkeys/login', {
    challenge_id,
    credential: {
      id: cred.id,
      rawId: toText(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults?.() || {},
      response: {
        clientDataJSON: toText(r.clientDataJSON),
        authenticatorData: toText(r.authenticatorData),
        signature: toText(r.signature),
        userHandle: r.userHandle ? toText(r.userHandle) : undefined,
      },
    },
  });
  return res.data.data;
}

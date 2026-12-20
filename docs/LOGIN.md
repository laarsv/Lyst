# Sign-in: mail code + passkey

Lyst has no passwords. Sign-in and the house standard behind it (`vrwb-hub/konventionen/login.md`):

1. Enter your address, "Code senden".
2. Type the 6-digit code from the mail; the last digit submits.
3. Once per account and device Lyst asks "Nächstes Mal ohne Code anmelden?" → set up a passkey.
4. From then on "Mit Passkey anmelden" is enough, without typing an address. The code stays the way in on new devices.

Accounts still come only from the admin (create / invite) or a registration link — an unknown
address gets the same answer as a known one, but no mail. Existing accounts keep their address
and all their data; the old password hashes stay in `users.hashed_password` as a way back for
four weeks (then they can be dropped).

## Rules baked into the backend

- Code: `secrets.randbelow`, 10 minutes, once, max. 5 attempts, only together with the random id
  the requesting browser got. Stored only as HMAC (key from `SECRET_KEY`), as is the IP.
- Limits per hour, in the database: 5 per address, 20 per IP (IPv6 cut to /64), 100 in total
  (warning in the log). Counting and inserting run under a PostgreSQL advisory lock; redeeming
  counts the attempt before comparing, in one `UPDATE … RETURNING`.
- Address check by allow-list (exactly one address, no `= ? % , ( )` or line breaks); the mail
  goes to exactly that one recipient. A failed send does not count for the address, still for IP
  and total, and the page names the passkey as the other way in.
- Passkeys: py_webauthn, discoverable, user verification required, challenges in the database
  (5 minutes, once). At most 1000 open public passkey sign-ins, then 429 with a hint to the code.
  The RP ID is the host of `FRONTEND_URL` — **pick the domain before people set up passkeys**.
- Sessions stay as before (15-minute access token in memory, HttpOnly refresh cookie). Both carry
  their issue time; `users.sessions_valid_after` cuts off everything older. It is set when an
  admin deactivates an account (re-activating does not bring old sessions back) and by
  "Konto → Auf allen anderen Geräten abmelden".

## The client IP behind proxies

The per-IP limit takes the address `TRUSTED_PROXY_HOPS` entries from the end of
`X-Forwarded-For`; everything further left can be forged by the caller. Lyst's frontend nginx is
always one hop. Behind Nginx Proxy Manager / Caddy / Traefik set `TRUSTED_PROXY_HOPS=2`.

## Without mail

SMTP not configured (`SMTP_HOST`, `SMTP_USER` or `SMTP_PASSWORD` empty), or an address that cannot receive mail (e.g. `admin@lyst.local`): the
person clicks "Code senden", then on the server

```bash
docker compose exec backend python -m scripts.login_code person@example.org
```

prints a fresh code for that open request (10 minutes, only in that browser). The code is never
logged or stored in plain text.

## What is stored (for a privacy page)

Per requested code: the address, the time, an HMAC of the code and an HMAC of the IP; deleted
after 24 hours. Per passkey: name, public key, sign counter, created / last used.

## Tests

`./backend/tests/run.sh` — throwaway PostgreSQL in Docker, migrates up/down/up, then pytest
(codes, limits, parallel requests, encoded addresses, send failure against a fake mail API,
passkeys with a software authenticator, session cut-off, registration link, invite).

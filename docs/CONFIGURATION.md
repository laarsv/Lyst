# Configuration reference

Every Lyst setting is configured via environment variables in `.env`.
The full annotated template lives in [`.env.example`](../.env.example) at
the repo root — this page is the lookup reference for "what does this
variable do, do I need to set it, what's the default?".

Variables are grouped the same way as in `.env.example`: **Database**,
**Auth**, **App URLs**, **Email**, **Ollama**, **Anthropic**.

> ⚠️ Required variables (no safe default) make `docker compose up` hard-
> fail at startup with a clear error rather than silently launching with
> a blank value. That's intentional.

---

## Database

| Variable | Required | Default | Description |
|---|---|---|---|
| `POSTGRES_USER` | no | `lyst` | Postgres role for the bundled `db` service. |
| `POSTGRES_PASSWORD` | **yes** | — | Strong random password. Compose refuses to start without it. |
| `POSTGRES_DB` | no | `lyst` | Database name. |
| `DATABASE_URL` | no | derived from the three vars above | Async SQLAlchemy connection string. Override only when pointing at an external Postgres. Format: `postgresql+asyncpg://USER:PASSWORD@HOST:5432/DBNAME`. |

---

## Auth

| Variable | Required | Default | Description |
|---|---|---|---|
| `SECRET_KEY` | **yes** | — | Signs every JWT. Must be a long random string. Generate with `openssl rand -hex 32`. Rotating it logs everyone out. |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | no | `15` | Lifetime of the in-memory access token. |
| `REFRESH_TOKEN_EXPIRE_DAYS` | no | `7` | Lifetime of the httpOnly refresh-cookie. Sliding window — extended on every refresh. |
| `INITIAL_ADMIN_EMAIL` | no | `admin@lyst.local` | Email of the seed admin user. Created only if the database has no users. The admin signs in with a code sent to this address — see [LOGIN.md](LOGIN.md). |
| `INITIAL_ADMIN_NAME` | no | `Admin` | Display name of the seed admin user. |
| `TRUSTED_PROXY_HOPS` | no | `1` | Reverse proxies that append to `X-Forwarded-For`, counting Lyst's own nginx. `1` = port 8091 reached directly, `2` = one more proxy in front (NPM, Caddy, Traefik). Used for all per-IP limits. |

---

## App URLs

| Variable | Required | Default | Description |
|---|---|---|---|
| `LYST_LISTEN` | no | `8091` | Host port, optionally with an address. `127.0.0.1:8091` when the reverse proxy runs on the same machine: otherwise everyone in the LAN can go around it over plain HTTP and forge `X-Forwarded-For`. |
| `FRONTEND_URL` | no | `http://localhost:8091` | Public URL the browser uses. Used in invite emails and the QR-code share link, and as the passkey domain (changing the domain later makes every passkey unusable) — must match what users actually see. |
| `BACKEND_CORS_ORIGINS` | no | `http://localhost:8091,http://localhost:5173` | Comma-separated list of origins the API accepts. **Must include** `FRONTEND_URL`. No trailing slashes. |

---

## Email — SMTP (optional)

Mail goes out over SMTP with any provider or mail server. Mail is on once
`SMTP_HOST`, `SMTP_USER` and `SMTP_PASSWORD` are all set. If left blank,
all email features degrade gracefully: invitation links are printed to the
backend log instead of sent, and sign-in codes are handed out with
`scripts.login_code` (see [LOGIN.md](LOGIN.md)). See
[EMAIL.md](./EMAIL.md) for how to set this up.

| Variable | Required | Default | Description |
|---|---|---|---|
| `SMTP_HOST` | no | empty (mail disabled) | SMTP server name. |
| `SMTP_PORT` | no | `587` | SMTP port. 587 (STARTTLS) is recommended; many hosts block outbound 25 and 465. |
| `SMTP_USER` | no | empty (mail disabled) | SMTP login name. |
| `SMTP_PASSWORD` | no | empty (mail disabled) | SMTP login password. Secret, never logged. |
| `SMTP_SECURITY` | no | `auto` | `auto` (TLS from the first byte on port 465, STARTTLS otherwise), `starttls` or `ssl`. The server certificate and host name are always verified. |
| `SMTP_FROM_EMAIL` | no | `info@vrwb.de` | Sender address, e.g. `info@your-domain.app`. Must be an address your SMTP account may send from. Empty in the backend = `SMTP_USER`. |
| `SMTP_FROM_NAME` | no | `Lyst` | Display name shown as the sender in the inbox. |

---

## AI — Ollama (optional, recommended)

Powers shopping-item categorisation, recipe URL/photo import, and the
"was kann ich kochen?" suggestions. With no Ollama reachable, those
features return a polite error; the rest of the app is unaffected. See
[OLLAMA.md](./OLLAMA.md).

| Variable | Required | Default | Description |
|---|---|---|---|
| `OLLAMA_BASE_URL` | no | `http://host.docker.internal:11434` | URL the backend uses to reach Ollama. Common values: `http://host.docker.internal:11434` (Ollama on same host, works thanks to compose's `extra_hosts`), `http://<lan-ip>:11434` (Ollama on a different machine), `http://ollama:11434` (Ollama as a sibling compose service). |
| `OLLAMA_TEXT_MODEL` | no | `llama3.1:8b` | Text-generation model for categorisation, URL recipe import, suggestions. Pull on the Ollama host first: `ollama pull llama3.1:8b`. The legacy var name `OLLAMA_MODEL` is still accepted as a fallback. |
| `OLLAMA_VISION_MODEL` | no | `llava:7b` | Vision-capable model for the photo recipe importer. Set empty to disable photo import. `ollama pull llava:7b` to install. |
| `OLLAMA_TEXT_KEEP_ALIVE` | no | `-1` | How long Ollama keeps the text model resident: `-1` = forever, `1h` / `30m` / `5s` = duration, `0` = unload immediately. Pinned forever by default since categorisation is hot-path. |
| `OLLAMA_VISION_KEEP_ALIVE` | no | `1h` | Same idea for the vision model. Defaults to one hour so RAM is freed when nobody's importing photos. |
| `OLLAMA_TIMEOUT_SECONDS` | no | `300` | Hard timeout for Ollama HTTP calls. Bump if your home server is very slow on cold model loads. |

---

## AI — Anthropic Claude (optional)

Cloud LLM as an alternative to Ollama for recipe import and suggestions.
Pay-per-token. Leave the API key empty to keep Claude disabled.

Both the key and the model can also be set in the admin portal (Einstellungen →
Claude); the `.env` values are only the defaults. The key entered there is
stored **encrypted** (derived from `SECRET_KEY` — rotating `SECRET_KEY` makes it
undecryptable, so it falls back to `ANTHROPIC_API_KEY` and has to be entered
again) and wins over the `.env` key. The model picker is loaded live from
Anthropic, so new Claude models are selectable as soon as they ship.

| Variable | Required | Default | Description |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | no | empty (Claude disabled) | Get one at <https://console.anthropic.com/settings/keys>. Overridable in the admin portal. |
| `ANTHROPIC_MODEL` | no | `claude-haiku-5-5` | Model id. Overridable in the admin portal, whose picker lists what Anthropic currently offers. |
| `ANTHROPIC_TIMEOUT_SECONDS` | no | `120` | Hard timeout for Anthropic API calls. |

---

## Nutrition lookup — USDA + Open Food Facts (optional, recommended)

When a user adds or imports a recipe ingredient, Lyst hits two
upstream databases in parallel and surfaces both as grouped results:

- **USDA FoodData Central** ([fdc.nal.usda.gov](https://fdc.nal.usda.gov))
  — Foundation + SR Legacy datasets. The clean source for *raw cooking
  ingredients*: searching "Avocado" returns the raw fruit (~160 kcal /
  100 g), not "100% Pure Avocado Oil Spray". Requires a free API key
  (per request, not per call). Rendered under the **"Lebensmittel"**
  heading in the Nährwerte sheet. USDA is English-only; Lyst ships a
  curated German → English mapping (~200 common ingredients) plus a
  lightweight normaliser so users keep typing German.
- **Open Food Facts** ([world.openfoodfacts.org](https://world.openfoodfacts.org))
  — barcode/product database. Best for the case where the user *does*
  want a specific packaged product ("Milram Frischkäse", "Lidl
  Avocados"). No API key, free, German-native. Rendered under the
  **"Markenprodukte"** heading.

What the backend does on your behalf when lookup is on:

- Sends parallel `GET` to USDA `/fdc/v1/foods/search` and OFF
  `/cgi/search.pl` for each ingredient name on the **AI recipe
  importer** (URL / photo / HTML / PDF / free-text) and on every
  **manual "Nährwerte" sheet** click.
- Identifies itself with `User-Agent: Lyst/1.4 (https://github.com/laarsv/Lyst)`
  on OFF as the fair-use policy asks; USDA only requires the key.
- Caches each merged result for 7 days in the backend process and
  serialises outgoing calls (~1 req/sec per upstream) so neither
  service gets hammered.

| Variable | Required | Default | Description |
|---|---|---|---|
| `NUTRITION_LOOKUP_ENABLED` | no | `true` | Master switch. Set to `false` to skip both USDA and OFF; the "Nährwerte" sheet then only offers the local Ollama estimate + manual entry. Already-stored values are unaffected — this only governs new lookups. |
| `FDC_API_KEY` | no | empty (USDA disabled) | Free API key from <https://fdc.nal.usda.gov/api-key-signup.html>. Without it the USDA group is silently skipped; OFF + KI + manual still work. With it, USDA results appear above OFF results. |
| `NUTRITION_TRANSLATE_FALLBACK` | no | `false` | When the German term isn't in the static translation table AND USDA returned nothing, optionally do a single Ollama call to translate the ingredient and retry USDA. Off by default because it adds noticeable latency per miss — expanding `backend/app/data/ingredient_translations.py` is the preferred path. |

### Recommended setup

1. Grab a free API key at <https://fdc.nal.usda.gov/api-key-signup.html>
   (email + name + intended use — instant issuance, no rate-limit tiers
   below 1000 req/h).
2. Add `FDC_API_KEY=...` to `.env`.
3. Restart the backend container.
4. Search "Avocado" in any recipe ingredient — the first result under
   "Lebensmittel" should now be raw avocado around 160 kcal / 100 g.

### Privacy / air-gapped

Set `NUTRITION_LOOKUP_ENABLED=false` if you want to keep all recipe
data local (no external HTTP requests during recipe edits/imports).
Both USDA and OFF are external services — the master switch covers
both.

---

## Common scenarios

### Plain self-hosted, single host

```ini
POSTGRES_PASSWORD=<openssl rand -hex 16>
SECRET_KEY=<openssl rand -hex 32>
INITIAL_ADMIN_EMAIL=admin@your-domain.app
FRONTEND_URL=https://lyst.your-domain.app
BACKEND_CORS_ORIGINS=https://lyst.your-domain.app
SMTP_HOST=smtp.your-provider.example
SMTP_PORT=587
SMTP_USER=lyst@your-domain.app
SMTP_PASSWORD=<the account's password>
SMTP_FROM_EMAIL=lyst@your-domain.app
SMTP_FROM_NAME=Lyst
```

### External Postgres (e.g. managed)

```ini
DATABASE_URL=postgresql+asyncpg://lyst:<password>@db.internal:5432/lyst
```

The bundled `db` service still starts but stays unused — comment out the
whole `db:` block and the `depends_on` of `backend` in
`docker-compose.yml` if you want to remove it entirely.

### Behind a reverse proxy on a different host

`FRONTEND_URL` and `BACKEND_CORS_ORIGINS` always point at the **public**
address users see, never at the internal Docker host:

```ini
FRONTEND_URL=https://lyst.example.com
BACKEND_CORS_ORIGINS=https://lyst.example.com
```

### Ollama on the same host (Linux)

Default works — `extra_hosts: host.docker.internal:host-gateway` in the
compose file makes the backend container reach the host's Ollama.

### Ollama on a sibling Docker host

```ini
OLLAMA_BASE_URL=http://192.168.1.42:11434
```

### Ollama as a sibling compose service

See [OLLAMA.md](./OLLAMA.md) for the commented compose snippet — set:

```ini
OLLAMA_BASE_URL=http://ollama:11434
```

### Air-gapped (no email, no AI)

Just leave the optional sections empty:

```ini
SMTP_HOST=
SMTP_USER=
SMTP_PASSWORD=
ANTHROPIC_API_KEY=
# OLLAMA_BASE_URL pointing at an unreachable host is fine — AI features
# return a clean error in the UI, nothing else breaks.
```

---

## Integration / Automation (n8n Picnic-Mail-Import)

For importing Picnic recipe e-mails (`.eml`) **server-to-server** — e.g. an
n8n flow that watches a mailbox and forwards each Picnic recipe mail to Lyst.
This is separate from the in-app upload (which uses the logged-in user); the
API call has no user, so the owner is configured here.

| Variable | Required | Default | Description |
|---|---|---|---|
| `LYST_INTEGRATION_API_KEY` | no | _(empty)_ | Shared secret for the integration API. Sent by the caller as the `X-API-Key` header. **Empty disables the endpoint** (returns `503`). Use a long random value. |
| `LYST_PICNIC_IMPORT_OWNER_EMAIL` | no | _(empty)_ | E-mail of the existing Lyst account that API-imported recipes are created for. Must match a real user. Required for the endpoint to work (else `503`). |

### Endpoint

```
POST /api/recipes/import-eml
Header: X-API-Key: <LYST_INTEGRATION_API_KEY>
Body:   the raw .eml  (Content-Type: message/rfc822)
        — or multipart/form-data with a `file` field
```

Behaviour is identical to the in-app upload: the Picnic parser runs (no AI),
the hero image is downloaded + stored locally, a duplicate check (image hash →
title) prevents re-imports, the recipe is created with `source="structured_import"`,
and nutrition fill runs in the background.

Response JSON:

```json
{ "status": "created",      "recipe_id": 42, "title": "…", "message": "…" }
{ "status": "duplicate",    "recipe_id": 42, "title": "…", "message": "…" }
{ "status": "unrecognized", "recipe_id": null, "title": null, "message": "…" }
```

`401` on a missing/wrong key, `503` if the key or owner e-mail isn't
configured, `429` if the light rate limit (30/min) is exceeded.

```ini
LYST_INTEGRATION_API_KEY=$(openssl rand -hex 32)
LYST_PICNIC_IMPORT_OWNER_EMAIL=du@example.com
```

Example call:

```bash
curl -X POST https://<host>/api/recipes/import-eml \
  -H "X-API-Key: $LYST_INTEGRATION_API_KEY" \
  -H "Content-Type: message/rfc822" \
  --data-binary @rezept.eml
```

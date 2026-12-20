"""Sign-in code without mail, for the operator.

For servers that send no mail (BREVO_API_KEY empty) and for accounts whose address cannot
receive mail (e.g. the seed admin `admin@lyst.local`): the person clicks "Code senden" on the
sign-in page as usual, then the operator runs this on the server and passes the code on. It
replaces the code of the newest open request for that address (the browser that asked keeps
its id), so the code is never stored or logged, only printed here.

Usage:
    docker compose exec backend python -m scripts.login_code person@example.org
"""
from __future__ import annotations

import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.core.database import AsyncSessionLocal  # noqa: E402
from app.services.login_code_service import clean_email, replace_open_code  # noqa: E402


async def main(raw: str) -> int:
    email = clean_email(raw)
    if email is None:
        print("Keine gültige E-Mail-Adresse.", file=sys.stderr)
        return 2
    async with AsyncSessionLocal() as db:
        code = await replace_open_code(db, email)
    if code is None:
        print(
            f"Für {email} ist keine Anmeldung offen. Erst auf der Anmeldeseite „Code senden“ "
            "klicken, dann dieses Skript innerhalb von 10 Minuten starten.",
            file=sys.stderr,
        )
        return 1
    print(f"Code für {email}: {code} (10 Minuten gültig, nur im Browser, der ihn angefordert hat)")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__.strip().splitlines()[-1], file=sys.stderr)
        sys.exit(2)
    sys.exit(asyncio.run(main(sys.argv[1])))

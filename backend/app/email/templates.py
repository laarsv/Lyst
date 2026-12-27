"""HTML email templates. Plain string formatting; trivially extendable.

Everything that comes from a user (names, titles, messages, addresses) goes through escape()
in the HTML part. Subjects are plain text and stay unescaped."""
from html import escape

# Brand tokens kept in sync with the frontend tailwind config (royal blue).
_BRAND = "#2947c9"
_BRAND_HOVER = "#233ba8"
_BG = "#f5f5f0"
_INK = "#1a1a1a"
_MUTED = "#888884"
_LINE = "#e5e5e3"

_BASE = f"""<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{{title}}</title>
</head>
<body style="margin:0;padding:0;background:{_BG};font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:{_INK};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:{_BG};padding:32px 0;">
<tr><td align="center">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid {_LINE};border-radius:10px;overflow:hidden;">
<tr><td style="padding:32px 40px 16px 40px;">
<div style="font-size:28px;font-weight:500;color:{_BRAND};letter-spacing:-0.5px;">lyst</div>
</td></tr>
<tr><td style="padding:8px 40px 32px 40px;font-size:16px;line-height:1.55;color:{_INK};">
{{body}}
</td></tr>
<tr><td style="padding:20px 40px;background:{_BG};color:{_MUTED};font-size:13px;text-align:center;border-top:1px solid {_LINE};">
Diese E-Mail wurde automatisch von lyst gesendet.
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>"""


def _btn(url: str, label: str) -> str:
    return (
        f'<p style="margin:24px 0;">'
        f'<a href="{escape(url)}" style="display:inline-block;background:{_BRAND};color:#ffffff;'
        f'text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:500;">'
        f"{label}</a></p>"
    )


def invite_email(name: str, invite_url: str) -> tuple[str, str]:
    body = (
        f"<p>Hallo {escape(name)},</p>"
        f"<p>du wurdest zu <strong>lyst</strong> eingeladen — der App für deine Listen, "
        f"Rezepte und Notizen.</p>"
        f"<p>Klicke auf den Button, um dein Konto einzurichten:</p>"
        f"{_btn(invite_url, 'Konto einrichten')}"
        f"<p style='color:{_MUTED};font-size:14px;'>Der Link ist 48 Stunden gültig.</p>"
    )
    return "Du wurdest zu lyst eingeladen", _BASE.format(title="lyst Einladung", body=body)


def login_code_email(
    code: str, minutes: int, hint: str = "Gib ihn auf der Anmeldeseite ein."
) -> tuple[str, str, str]:
    """(subject, html, text) for the sign-in code. Own layout instead of _BASE: a card with the
    code large, light and dark, no images (many mail apps don't load them), and the code in the
    preview line so it can be read from the notification. Tables and inline styles because
    Outlook and Gmail support little else; the dark block only kicks in where supported."""
    valid = f"Er gilt {minutes} Minuten und nur in dem Browser, in dem du ihn angefordert hast."
    warning = "Gib den Code an niemanden weiter. Falls du das nicht warst, ignoriere diese Mail."
    subject = "Dein Code für lyst"
    font = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
    mono = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace"
    html = f"""<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Dein Code für lyst</title>
<style>
  :root {{ color-scheme: light dark; }}
  @media (prefers-color-scheme: dark) {{
    .seite {{ background: #141414 !important; }}
    .karte {{ background: #1e1e1e !important; border-color: #2e2e2e !important; }}
    .marke {{ color: #6b86ee !important; }}
    .titel {{ color: #f0f0ee !important; }}
    .text, .fuss {{ color: #a3a39e !important; }}
    .code {{ background: #161e3a !important; border-color: #1c284e !important; color: #aeb9ee !important; }}
  }}
</style>
</head>
<body class="seite" style="margin:0;padding:0;background:{_BG};">
<div style="display:none;max-height:0;overflow:hidden;">{code} ist dein Code. Er gilt {minutes} Minuten.</div>
<table role="presentation" class="seite" width="100%" cellpadding="0" cellspacing="0" style="background:{_BG};font-family:{font};">
<tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" class="karte" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#ffffff;border:1px solid {_LINE};border-radius:18px;">
  <tr><td align="center" style="padding:36px 28px 32px;">
    <div class="marke" style="font-size:28px;line-height:32px;font-weight:500;color:{_BRAND};letter-spacing:-0.5px;">lyst</div>
    <h1 class="titel" style="margin:20px 0 6px;color:{_INK};font-size:22px;line-height:28px;font-weight:600;">Dein Code für lyst</h1>
    <p class="text" style="margin:0 0 24px;color:#6b6b67;font-size:15px;line-height:22px;">{hint}</p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td align="center" class="code" style="padding:18px 8px 18px 16px;background:#ebeffc;border:1px solid #d5ddf8;border-radius:12px;color:#223aa8;font-family:{mono};font-size:36px;line-height:44px;font-weight:700;letter-spacing:8px;">{code}</td>
    </tr></table>
    <p class="text" style="margin:24px 0 0;color:#6b6b67;font-size:14px;line-height:21px;">{valid}</p>
  </td></tr>
  </table>
  <p class="fuss" style="max-width:400px;margin:20px auto 0;color:#6b6b67;font-size:12px;line-height:18px;">{warning}</p>
</td></tr>
</table>
</body>
</html>"""
    text = f"Dein Code für lyst: {code}\n\n{valid}\n{warning}"
    return subject, html, text


def email_changed_email(name: str, new_email: str) -> tuple[str, str]:
    """To the OLD address after the account moved to a new one."""
    body = (
        f"<p>Hallo {escape(name)},</p>"
        f"<p>dein Konto bei <strong>lyst</strong> gehört jetzt zur Adresse "
        f"<strong>{escape(new_email)}</strong>. Anmelde-Codes gehen ab sofort dorthin.</p>"
        f"<p>Warst du das nicht? Dann melde dich gleich bei der Person, die lyst für dich betreibt.</p>"
    )
    return "Deine E-Mail-Adresse bei lyst wurde geändert", _BASE.format(title="Adresse geändert", body=body)


def reminder_email(list_title: str, message: str | None, app_url: str) -> tuple[str, str]:
    msg_html = f"<p><em>{escape(message)}</em></p>" if message else ""
    body = (
        f"<p>Erinnerung an deine Liste:</p>"
        f"<h2 style='font-size:22px;margin:8px 0 16px 0;font-weight:500;letter-spacing:-0.01em;'>{escape(list_title)}</h2>"
        f"{msg_html}"
        f"{_btn(app_url, 'Liste öffnen')}"
    )
    return f"lyst erinnert: {list_title}", _BASE.format(title=f"Erinnerung: {escape(list_title)}", body=body)


def plant_care_reminder_email(
    plant_name: str, kind: str, note: str | None, app_url: str
) -> tuple[str, str]:
    """Sent by the scheduler when a plant's care moment falls due. `kind` is
    "water", "fertilize" or "prune". `note` carries the optional "wie viel"-
    Freitext, only shown for watering."""
    safe_name = escape(plant_name or "(Pflanze)")
    note_html = ""
    if kind == "water":
        headline, action, intro, emoji = "Zeit zum Gießen", "gießen", "Diese Pflanze braucht Wasser:", "💧"
        note_html = (
            f"<p style='color:{_MUTED};font-size:14px;'><em>{escape(note)}</em></p>" if note else ""
        )
    elif kind == "prune":
        headline, action, intro, emoji = "Zeit für den Schnitt", "schneiden", "Diese Pflanze sollte geschnitten werden:", "🌿"
    else:
        headline, action, intro, emoji = "Zeit zum Düngen", "düngen", "Diese Pflanze braucht Dünger:", "🌱"
    body = (
        f"<p>{intro}</p>"
        f"<h2 style='font-size:22px;margin:8px 0 16px 0;font-weight:500;letter-spacing:-0.01em;'>{emoji} {safe_name}</h2>"
        f"{note_html}"
        f"{_btn(app_url, 'Pflanze öffnen')}"
    )
    return f"lyst erinnert: {plant_name} {action}", _BASE.format(title=headline, body=body)


def welcome_email(name: str, app_url: str) -> tuple[str, str]:
    body = (
        f"<p>Hallo {escape(name)},</p>"
        f"<p>willkommen bei <strong>lyst</strong>! Dein Konto ist jetzt einsatzbereit.</p>"
        f"<p>Erstelle deine erste Einkaufsliste, Packliste oder Notiz:</p>"
        f"{_btn(app_url, 'lyst öffnen')}"
        f"<p>Viel Spaß!</p>"
    )
    return "Willkommen bei lyst", _BASE.format(title="Willkommen bei lyst", body=body)


def test_email(triggered_by: str, recipient: str) -> tuple[str, str]:
    body = (
        f"<p>Das ist eine Test-E-Mail von <strong>lyst</strong>.</p>"
        f"<p>Wenn du diese Nachricht erhältst, ist der Mailversand "
        f"korrekt konfiguriert und lyst kann Einladungen, Anmelde-Codes und "
        f"Erinnerungen verschicken.</p>"
        f"<p style='color:{_MUTED};font-size:14px;margin-top:32px;'>"
        f"Empfänger: <code>{escape(recipient)}</code><br>"
        f"Ausgelöst von: {escape(triggered_by)}"
        f"</p>"
    )
    return "lyst — Test-E-Mail", _BASE.format(title="Test-E-Mail", body=body)


def recipe_share_email(
    sharer_name: str, recipe_title: str, share_url: str
) -> tuple[str, str]:
    """External-share email: sender shared a recipe with someone who does
    not have a Lyst account. They get the public link."""
    body = (
        f"<p><strong>{escape(sharer_name)}</strong> hat dir ein Rezept geteilt:</p>"
        f'<p style="font-size:18px;margin:12px 0 4px 0;">"{escape(recipe_title)}"</p>'
        f"<p>Du kannst es direkt im Browser ansehen — kein Konto nötig:</p>"
        f"{_btn(share_url, 'Rezept öffnen')}"
        f"<p style='color:{_MUTED};font-size:14px;'>"
        f"Falls du auch eigene Rezepte verwalten möchtest, gibt es Lyst unter "
        f"<a href='https://github.com/laarsv/Lyst' style='color:{_BRAND};'>"
        f"github.com/laarsv/Lyst</a>.</p>"
    )
    return (
        f"{sharer_name} hat dir ein Rezept geteilt: {recipe_title}",
        _BASE.format(title=f"Rezept: {escape(recipe_title)}", body=body),
    )


def recipe_book_share_email(
    sharer_name: str, share_url: str
) -> tuple[str, str]:
    """External-share email for a whole recipe book."""
    body = (
        f"<p><strong>{escape(sharer_name)}</strong> hat dir das gesamte Rezeptbuch geteilt.</p>"
        f"<p>Du kannst alle Rezepte im Browser durchstöbern — kein Konto nötig:</p>"
        f"{_btn(share_url, 'Rezeptbuch öffnen')}"
        f"<p style='color:{_MUTED};font-size:14px;'>"
        f"Falls du auch eigene Rezepte verwalten möchtest, gibt es Lyst unter "
        f"<a href='https://github.com/laarsv/Lyst' style='color:{_BRAND};'>"
        f"github.com/laarsv/Lyst</a>.</p>"
    )
    return (
        f"{sharer_name} hat dir ein Rezeptbuch geteilt",
        _BASE.format(title="Geteiltes Rezeptbuch", body=body),
    )


def task_assigned_email(
    actor_name: str,
    task_text: str,
    parent_kind: str,
    parent_title: str,
    url: str,
) -> tuple[str, str]:
    """Sent when someone gets assigned a task. `parent_kind` is
    "list" or "note" — we use it to phrase the breadcrumb. URL deep-
    links to the parent resource with `task=<id>` so a future frontend
    highlight-pass can scroll-into-view + pulse the row."""
    safe_text = escape(task_text or "(ohne Text)")
    safe_parent = escape(parent_title or "")
    where = "Liste" if parent_kind == "list" else "Notiz"
    body = (
        f"<p><strong>{escape(actor_name)}</strong> hat dir eine Aufgabe zugewiesen:</p>"
        f'<p style="font-size:17px;margin:8px 0 4px 0;">„{safe_text}"</p>'
        f'<p style="color:{_MUTED};font-size:13px;margin-top:0;">'
        f"in der {where} <em>„{safe_parent}\"</em></p>"
        f"{_btn(url, 'Aufgabe öffnen')}"
        f'<p style="color:{_MUTED};font-size:13px;">'
        f"Du erhältst diese E-Mail, weil dir jemand in Lyst eine Aufgabe "
        f"zugewiesen hat.</p>"
    )
    return (
        f"{actor_name} hat dir eine Aufgabe zugewiesen",
        _BASE.format(title="Aufgabe zugewiesen", body=body),
    )


def task_reminder_email(
    task_text: str,
    parent_kind: str,
    parent_title: str,
    url: str,
) -> tuple[str, str]:
    """Sent by the scheduler when a task's reminder_at falls due."""
    safe_text = escape(task_text or "(ohne Text)")
    safe_parent = escape(parent_title or "")
    where = "Liste" if parent_kind == "list" else "Notiz"
    body = (
        f'<p><strong>Erinnerung:</strong> „{safe_text}"</p>'
        f'<p style="color:{_MUTED};font-size:13px;margin-top:0;">'
        f"in der {where} <em>„{safe_parent}\"</em></p>"
        f"{_btn(url, 'Aufgabe öffnen')}"
    )
    return (
        f"Erinnerung: {task_text}",
        _BASE.format(title="Aufgabe-Erinnerung", body=body),
    )


def note_mention_email(
    actor_name: str, note_title: str, note_url: str
) -> tuple[str, str]:
    """Sent when somebody @-mentions a Lyst user inside a note they have
    access to. note_url deep-links into the editor at the note id; the
    in-app mention chip carries the same user id so a future
    "highlight first mention on open" pass can target it.

    Permission is enforced on the *backend* before the email goes out —
    a mention of a user who doesn't have access to the note never
    reaches this function. (See `dispatch_new_mentions`.)"""
    safe_title = escape(note_title or "(ohne Titel)")
    body = (
        f"<p><strong>{escape(actor_name)}</strong> hat dich in der Notiz "
        f'<em>„{safe_title}"</em> erwähnt.</p>'
        f"{_btn(note_url, 'Notiz öffnen')}"
        f'<p style="color:{_MUTED};font-size:13px;">'
        f"Du erhältst diese E-Mail, weil jemand dich mit @ in einer dir "
        f"freigegebenen Notiz erwähnt hat.</p>"
    )
    return (
        f"{actor_name} hat dich in „{note_title}\" erwähnt",
        _BASE.format(title="Erwähnung in einer Notiz", body=body),
    )


def note_share_email(
    sharer_name: str, note_title: str, share_url: str
) -> tuple[str, str]:
    """External-share email: sender shared a note with someone who does
    not have a Lyst account. They get the public read-only link."""
    body = (
        f"<p><strong>{escape(sharer_name)}</strong> hat dir eine Notiz geteilt:</p>"
        f'<p style="font-size:18px;margin:12px 0 4px 0;">"{escape(note_title)}"</p>'
        f"<p>Du kannst sie direkt im Browser ansehen — kein Konto nötig:</p>"
        f"{_btn(share_url, 'Notiz öffnen')}"
        f"<p style='color:{_MUTED};font-size:14px;'>"
        f"Falls du auch eigene Notizen verwalten möchtest, gibt es Lyst unter "
        f"<a href='https://github.com/laarsv/Lyst' style='color:{_BRAND};'>"
        f"github.com/laarsv/Lyst</a>.</p>"
    )
    return (
        f"{sharer_name} hat dir eine Notiz geteilt: {note_title}",
        _BASE.format(title=f"Notiz: {escape(note_title)}", body=body),
    )


def registration_request_email(name: str, email: str, title: str | None, url: str):
    subject = "Neue Registrierungsanfrage bei Lyst"
    body = (f"<h2>{subject}</h2><p>{escape(name)}<br>{escape(email)}</p>"
            "<p>Die E-Mail-Adresse wurde per Code bestätigt.</p>")
    if title:
        body += f"<p>Einladung zur Liste „{escape(title)}“</p>"
    body += "<p>Bestätige deine Entscheidung im Adminbereich.</p>"
    body += _btn(url + "-approve", "Freigeben") + _btn(url + "-reject", "Ablehnen")
    return subject, _BASE.format(title=subject, body=body)


def registration_approved_email(url: str, invited: bool):
    subject = "Dein Zugang zu Lyst ist freigegeben"
    body = f"<h2>{subject}</h2><p>Melde dich mit deiner bestätigten E-Mail-Adresse an.</p>"
    if invited:
        body += "<p>Nach der Anmeldung kannst du den Beitritt zur Liste bestätigen.</p>"
    body += _btn(url, "Zur Einladung" if invited else "Anmelden")
    return subject, _BASE.format(title=subject, body=body)

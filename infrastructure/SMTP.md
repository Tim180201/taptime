# Custom SMTP für Supabase Auth

Supabase versendet Auth-E-Mails direkt. SMTP-Zugangsdaten gehören deshalb **nicht** in die
Taptura-Serverkonfiguration und nicht ins Repository, sondern ausschließlich in Supabase:

`Dashboard → Authentication → SMTP Settings`

Für Brevo eintragen:

| Feld | Wert |
|---|---|
| Custom SMTP | aktiviert |
| Sender email | `no-reply@taptura.de` |
| Sender name | `Taptura` |
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Username | Brevo **SMTP login** |
| Password | neu erzeugter Brevo **SMTP key** |

SMTP-Key und Login werden nur zwischen Brevo und Supabase übertragen. Nicht in Chat, `.env`,
Shell-Historie oder Git kopieren. Nach dem Speichern unter `Authentication → Rate Limits` die
projektweite E-Mail-Grenze prüfen. In Brevo das Link-Tracking für Auth-Mails abschalten.

## DNS für `taptura.de`

In Brevo die Absenderdomain hinzufügen und die dort für dieses Konto erzeugten SPF- und
DKIM-Werte **wortgetreu** bei INWX setzen. Keine Schlüsselwerte aus Beispielen
übernehmen. Bestehende SPF-Einträge berücksichtigen, damit es je Domain nur einen gibt. Zusätzlich genau
einen DMARC-TXT-Record auf `_dmarc.taptura.de` setzen. Für die Einführung genügt `p=none`, bis reale Zustellberichte eine strengere Policy erlauben.

Für Antworten und Zustellberichte braucht `taptura.de` einen MX-Eintrag mit zuständigem
Postfach oder eine eingerichtete Mailweiterleitung.

Abschlussprüfung:

1. Brevo zeigt Domain, SPF und DKIM als authentifiziert.
2. `dig +short TXT taptura.de`, `dig +short TXT <brevo-dkim-host>` und
   `dig +short TXT _dmarc.taptura.de` liefern die veröffentlichten Werte.
3. Eine echte Passwortzurücksetzung erreicht ein fremdes Postfach und liegt nicht im Spam.
4. Die Nachrichtenkopfzeilen zeigen `spf=pass`, `dkim=pass` und `dmarc=pass`.

Der Product Owner richtet DNS, SMTP und die Mailvorlagen ein, pflegt sie bei Änderungen und entfernt
abgelöste Einstellungen. Bei einem Wechsel der Absenderdomain passt er DNS und Supabase-Sender gemeinsam an.
Betreff und HTML stehen in den Vorlagen für [Einladung](../docs/mail/Einladung.md) und
[Passwort zurücksetzen](../docs/mail/Passwort_zuruecksetzen.md).

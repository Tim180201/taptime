# Anmelde-Mails über INWX

Supabase Auth verschickt Einladungen und Passwort-Mails über das INWX-Postfach
`no-reply@taptura.de` (D-192). Im Supabase-Dashboard unter
*Authentication → SMTP Settings* gelten diese Einstellungen.

| Feld | Wert |
|---|---|
| Custom SMTP | aktiviert |
| Sender email | `no-reply@taptura.de` |
| Sender name | `Taptura` |
| Host | `smtp.webspace.bz` |
| Port | `587` |
| Username | `no-reply@taptura.de` |
| Password | Passwort dieses INWX-Postfachs |

Der Product Owner verwahrt das Postfachpasswort im Passwortmanager und trägt es ausschließlich
im Supabase-Dashboard ein. Es gehört nie in Chat, `.env`, Shell-Historie oder Git.

INWX verfolgt weder Öffnungen noch Klicks. Fehlermeldungen gehen an `verwaltung@taptura.de`.
INWX erlaubt 500 Mails je Stunde und Domain. Die projektweite E-Mail-Grenze in Supabase steht
unter *Authentication → Rate Limits*. Die DNS-Einträge für den Mailversand stehen in den
[Betriebsfakten](../ADO/04_Operations/Betriebsfakten.md).

## Versand prüfen

Der PO fordert über „Passwort vergessen“ eine echte Passwort-Mail für ein eigenes Konto an.
Im empfangenen Original prüft er `spf=pass`, `dkim=pass` und `dmarc=pass`. Der
Passwort-Link führt direkt zum vorgesehenen Ziel, ohne Umleitung über einen Tracking-Dienst.
Der PO bestätigte diese Ergebnisse am 09.12.2026 an einer echten Passwort-Mail (D-192).

Der PO richtet Postfach, DNS, SMTP und Mailvorlagen ein, pflegt sie bei Änderungen und entfernt
abgelöste Einstellungen. Bei einem Wechsel der Absenderdomain passt er DNS und Supabase-Absender
gemeinsam an. Betreff und HTML stehen in den Vorlagen für
[Einladung](../docs/mail/Einladung.md) und [Passwort zurücksetzen](../docs/mail/Passwort_zuruecksetzen.md).

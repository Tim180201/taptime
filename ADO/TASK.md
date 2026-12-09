# Aktuelle Aufgabe

> **Stand 09.12.2026:** Produktion läuft seit dem 08.12. auf `14c8225` (T-159b). Auf `main` liegen zusätzlich T-160
> (Android-Kennung, `63664f0`) und T-163 (Caddy-Test, `9d2aef7`), beide noch nicht ausgeliefert. Diese Aufgabe
> bringt Impressum und Datenschutzerklärung online und bereitet die Kartenlinks der neuen Apps vor (D-191, D-189).
> Danach folgen Deploy und App-Builds.

## T-164 · Pflichtseiten, Links und Kartenlinks der neuen Apps

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Neue öffentliche Pfade in der Caddy-Datei, Links in
App und Portal, Protokoll des Caddy-Dienstes; kein Datenmodell, keine Anmeldung · **Zeitbox:** eine Sitzung. Reißt
sie: melden, nichts weglassen.

**Ziel:** `taptura.de/impressum` und `taptura.de/datenschutz` sind ohne Passwort erreichbar, auf beiden Domains wie
`/app` und `/tag`; der Rest der Startseite bleibt geschützt. Von jeder Seite der Website, aus dem Portal und aus der
App führt ein Link zu beiden Seiten. Karten mit `taptura.de/tag` öffnen auch die Apps mit den neuen Kennungen.

### Umfang

1. **Zwei Seiten** in `apps/landing-web` nach dem Muster von `app.html` und `tag.html` (eigener kleiner Bauteil,
   gleiche Gestaltung, selbst gehostete Schriften, ohne Skript lesbar, keine fremden Adressen). Text wortgetreu aus
   `ADO/06_Recht/Impressum.md` und `ADO/06_Recht/Datenschutzerklaerung.md`, jeweils der Teil unter der Linie; die
   Hinweise darüber gehören nicht auf die Seite. Überschriften als echte Überschriften, die Tabelle als Tabelle,
   Telefon und E-Mail als Links. Steht im Text etwas, das der Code nicht belegt: melden, nicht umschreiben.
2. **Caddy:** `/impressum` und `/datenschutz` in die Liste der öffentlichen Pfade des Startseiten-Blocks, mit
   Umleitung von `/impressum/` und `/datenschutz/` wie bei `/app/`. Die Tests der Startseite belegen auf
   `tb-infra.de` und `taptura.de`: beide Seiten ohne Passwort 200 mit den strengen Kopfzeilen der Startseite;
   Startseite und übrige Pfade weiter 401.
3. **Links:** im Fuß von `index.html`, `app.html`, `tag.html` und den beiden neuen Seiten; im Portal auf der
   Anmeldeseite und im Fuß des Arbeitsbereichs; in der App auf der Anmeldeseite und im Bereich „Konto“. Die Adressen
   stehen an einer Stelle (`shared/product.json`, neben `appUrl`); die App öffnet sie im Browser.
4. **`assetlinks.json`:** drei Einträge für die neuen Kennungen; die bisherigen drei bleiben (D-119). Der Test der
   Startseite erwartet die sechs Kennungen. Fingerabdrücke vom PO (09.12.2026, `eas credentials`, öffentliche
   Werte):
   - `de.taptura.app`:
     `F8:EA:70:A0:18:13:73:6B:AA:D1:EC:2A:60:FE:77:B2:98:32:52:77:D6:C9:FF:12:E6:FF:52:B7:82:1B:C7:B9`
   - `de.taptura.app.productionvalidation`:
     `29:51:92:C3:80:A7:D1:DA:9A:57:A8:6F:FC:3E:46:2D:77:41:7B:C1:37:F7:B5:6F:51:E9:A8:BC:15:DC:D7:77`
   - `de.taptura.app.validation`:
     `4F:4B:1D:0E:22:D5:8F:EF:D4:C1:FA:7A:90:91:6B:8B:4B:39:D1:C5:5B:44:2D:68:26:F9:A7:A1:67:75:D2:8E`
5. **Fußzeile:** „(Arbeitsname)“ entfällt in `apps/landing-web/tag.html` (im Brief zu T-159b übersehen).
6. **Protokoll des Caddy-Dienstes:** In `infrastructure/docker-compose.server.yml` schreibt `caddy` wie
   `backend-api` nach journald (`tag: taptime-caddy`); journald behält höchstens 14 Tage
   (`infrastructure/logging/taptime-journald.conf`). Heute liegt das Protokoll ohne Frist im Standard-Speicher von
   Docker und enthält bei Verbindungsfehlern IP-Adressen; die Datenschutzerklärung sagt 14 Tage zu. Belegen, dass
   Deploy, Rücknahme, `taptime-status` und die Betriebsskripte das Protokoll weiter lesen können oder es nicht
   brauchen. Der Datenbank-Dienst bleibt unverändert.
7. **Leser der Caddy-Datei** (P2 aus dem Review zu T-163): `siteBlocks` in `infrastructure/caddy/tests/localCaddy.mts`
   erkennt auch Kopfzeilen mit Leerzeichen oder Kommentar nach `{`. Ein Test zählt die Kopfzeilen der Caddy-Datei auf
   oberster Ebene (ohne globale Optionen und Snippets) gegen die erkannten Blöcke.
8. **`CHANGELOG.md`:** eine Zeile unter „Unveröffentlicht“.

### Nachtrag 09.12. (D-192, Bericht zu PR #23)

Die Anmelde-Mails gehen seit dem 09.12. über das INWX-Postfach `no-reply@taptura.de` statt über Brevo. Umsetzung im
bestehenden PR #23 auf `task/t164`: den neuen `main` hineinmergen (kein Rebase), dann:

9. **Datenschutzerklärung neu übernehmen:** In `ADO/06_Recht/Datenschutzerklaerung.md` haben sich die Abschnitte 3,
   5, 6, 8, 10 und 11 geändert (Brevo entfällt; die Befunde aus Punkt 3 des Berichts sind eingearbeitet). Den Teil
   unter der Linie aus dem aktuellen `main` wortgetreu übernehmen; die Tests der Seite folgen dem Text.
10. **Anleitungen zum Mailversand:** `infrastructure/SMTP.md` beschreibt INWX statt Brevo: Host `smtp.webspace.bz`,
   Port `587`, Benutzer `no-reply@taptura.de`, Passwort dieses Postfachs nur im Supabase-Dashboard (nie in Chat,
   `.env`, Shell-Historie oder Git); kein Verfolgen von Öffnungen und Klicks; INWX erlaubt 500 Mails je Stunde und
   Domain. Prüfung: Kopfzeilen einer echten Passwort-Mail mit `spf`, `dkim` und `dmarc` bestanden, Link ohne
   Umleitung. Die Brevo-Schritte entfallen; die DNS-Einträge von INWX stehen in
   `ADO/04_Operations/Betriebsfakten.md`. In `infrastructure/DEPLOY.md` Schritt 1 von „Umzug auf taptura.de,
   Stufe 2“ als erledigt und durch D-192 abgelöst kennzeichnen. In `docs/store/privacy.md` die Zeile
   „Supabase → Brevo“ durch INWX ersetzen und die Vertragsstände nach
   `ADO/06_Recht/Verzeichnis_Verarbeitungstaetigkeiten.md` angleichen.

Danach volle CI auf dem neuen Kopf, Review der Änderung, Nachtrag im Bericht und in `gh-pr-checks.txt`.

### Tests und Nachweis

- Browser-Test der beiden Seiten in großer Breite und in Handy-Breite: lesbar, keine Überbreite, jeder Link bedient.
- Die Links in App und Portal sind getestet (Ziel-Adresse, öffnet im Browser).
- **Schwächungsproben** nach AGENTS 4, mindestens: einer der beiden Pfade fehlt in der Caddy-Liste; ein neuer
  Fingerabdruck fehlt; der Link in der App zeigt auf eine andere Adresse; `caddy` ohne journald; eine Kopfzeile mit
  Kommentar nach `{` wird übersehen.
- **Kein Testname entfällt.** Ändert sich ein Name, steht er alt und neu im Bericht.
- Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t164-review/`. **Bericht:** `.t164-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t164` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Danach (nicht Teil dieser Aufgabe)

Vor dem Deploy hat der PO am 09.12. die Verträge zur Auftragsverarbeitung mit Hetzner und INWX abgeschlossen und
den Mailversand auf INWX umgestellt (D-192); damit stimmt die Datenschutzerklärung. Dann Deploy, Build-Nummern
fortsetzen, App-Builds, Mindest-Builds (DEPLOY.md).

### Grenzen

- Inhalte der Startseite bleiben bis auf die Fußlinks (T-161). `apps/backend-api/src/minimumAppBuilds.json` bleibt.
- Keine Migration, kein Lockfile, keine neue Abhängigkeit, nichts unter `ADO/` und `.github/`.
- Passt eine Vorgabe nicht zum Stand oder fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein DNS, kein Supabase, kein Brevo, kein INWX, kein EAS-Build, kein `eas credentials`, keine
  GHCR-Paketaktion, kein manueller Workflow-Start, keine Image-Pulls, nichts installieren. `/opt/taptime/.env` und
  `/etc/taptime-*` liest Development nie.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

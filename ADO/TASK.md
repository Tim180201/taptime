# Aktuelle Aufgabe

> **Stand 06.12.2026:** Produktion läuft seit dem 01.12. auf `a81de55`. Der Name bleibt Taptura, das Produkt zieht
> auf `taptura.de` um (D-182). Diese Aufgabe ist Stufe 1: Die neuen Adressen kommen dazu, nichts Altes ändert sich.

## T-159a · Neue Adressen zusätzlich bedienen (D-182, Stufe 1)

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Auslieferungsweg aller Web-Adressen; kein
Datenmodell, keine Anmeldung, kein App-Code · **Zeitbox:** eine Sitzung. Reißt sie: melden, nichts weglassen.

**Ziel:** Nach dem nächsten Deploy antwortet der Server unter `api.taptura.de`, `portal.taptura.de` und `taptura.de`
genauso wie heute unter `api.tb-infra.de`, `admin.tb-infra.de` und `tb-infra.de`. Die bisherigen Adressen verhalten
sich unverändert. Noch zeigt nichts auf die neuen Adressen; das folgt mit T-159b.

### Umfang

1. **`infrastructure/caddy/Caddyfile`:** Der Block der API bedient zusätzlich `api.taptura.de`, der Block der
   Verwaltung zusätzlich `portal.taptura.de`, der Block der Startseite zusätzlich `taptura.de`. `www.taptura.de`
   leitet wie `www.tb-infra.de` auf seine Hauptadresse um. HTTP leitet je Adresse auf HTTPS derselben Adresse um.
   Inhalt der Blöcke, Header, Content-Security-Policy, Pfade und Reihenfolge bleiben gleich.
2. **Betreiber-Bereich:** Der Block `betreiber.tb-infra.de` bleibt Zeichen für Zeichen unverändert. Die
   Betreiber-Pfade antworten auf den neuen Adressen mit 404 wie auf den bisherigen. Es gibt keine Betreiber-Adresse
   unter `taptura.de`.
3. **Keine Weiterleitung** von einer bisherigen auf eine neue Adresse oder umgekehrt.
4. **Tests:** Alle Tests und Hilfen, die die Adresszeilen der Caddy-Datei lesen (`infrastructure/caddy/tests`,
   `infrastructure/tests`, `apps/admin-web/tests/PasswordResetCaddy.test.ts`, `scripts/browser/harness.mjs`), werden
   angepasst und erweitert: Jede Antwort, die ein Test heute für eine bisherige Adresse prüft, wird auch für die
   neue geprüft (Status, Sicherheits-Header, Content-Security-Policy, Inhalt, Passwortschutz der Startseite, `/tag`,
   `/app`, `assetlinks.json`). Dazu: `www.taptura.de` leitet mit 301 auf `https://taptura.de` samt Pfad um; HTTP
   leitet auf dieselbe Adresse um; eine unbekannte Adresse verhält sich wie heute.
5. **Unverändert bleiben** `infrastructure/deploy`, Überwachung und Betriebswerkzeuge. Sie prüfen weiter die
   bisherigen Adressen, damit ein Fehler der neuen Adressen diesen Deploy nicht zurückrollt. Prüft eines davon den
   Wortlaut der Caddy-Datei, wird nur diese Prüfung angepasst und im Bericht genannt.
6. **`infrastructure/DEPLOY.md`:** neuer Abschnitt „Umzug auf taptura.de, Stufe 1“ mit den Schritten des PO. Vor dem
   Deploy: vier DNS-A-Einträge (`taptura.de`, `www`, `portal`, `api`) auf den Produktionsserver, kein AAAA ohne
   eingerichtetes IPv6, Prüfung der Auflösung. Nach dem Deploy: drei Abrufe vom Mac mit erwarteter Antwort
   (`/health`, zweimal `/version.txt`) und die Startseite mit Passwort. Hinweise: Caddy holt die Zertifikate beim
   Start selbst und versucht es bei fehlendem DNS erneut; die bisherigen Adressen berührt das nicht; künftige
   Unteradressen von `taptura.de` müssen HTTPS können (HSTS mit `includeSubDomains`).
7. **`CHANGELOG.md`:** eine Zeile unter „Unveröffentlicht“. Dabei die Zeile zu mehr als 50 Wiederaufnahmefällen
   berichtigen: Die App nennt, für wie viele offene Fälle der Server keine Details liefert (Nachzug aus T-157a).

### Tests und Nachweis

- **Gleichheit:** Für jede bisherige Adresse und eine feste Liste von Pfaden (im Bericht) sind Status, Header und
  Inhalt mit der Caddy-Datei von `main` und mit der neuen gleich. Der Vergleich liegt in `.t159a-review/`.
- **Schwächungsproben** nach AGENTS 4 aus dem Diff, mindestens: Eine neue Adresse fehlt in einem Block; `www` leitet
  auf die falsche Adresse; ein Betreiber-Pfad ist auf einer neuen Adresse erreichbar; HTTP leitet auf eine andere
  Adresse.
- **Kein Testname entfällt.** Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von
  `gh pr checks` in `.t159a-review/`. **Bericht:** `.t159a-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder
  Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t159a` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Nicht in dieser Stufe (das ist T-159b): App (`eas.json`, `tagHosts.json`), `shared/product.json`, Mailvorlagen,
  Supabase, die Standardadressen in Deploy und Überwachung, die Android-Kennung, Inhalte der Startseite.
- Keine Datei unter `apps/*/src`, `packages/*/src` oder `shared/`, keine Migration, keine Änderung an einem
  Workflow, kein Lockfile, keine neue Abhängigkeit, nichts unter `ADO/`.
- Passt eine Vorgabe nicht zum Stand oder fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein DNS, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller
  Workflow-Start, keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

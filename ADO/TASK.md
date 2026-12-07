# Aktuelle Aufgabe

> **Stand 07.12.2026:** Produktion läuft seit dem 07.12. auf `175c223` (T-159a). Die neuen Adressen antworten neben
> den bisherigen. Diese Aufgabe ist Stufe 2 des Umzugs auf `taptura.de` (D-182): Alles, was Kunden und neue Apps
> benutzen, zeigt auf die neuen Adressen. Die bisherigen Adressen gelten weiter.

## T-159b · Auf die neuen Adressen umstellen (D-182, Stufe 2)

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Server-Adresse der App, Adresse auf neuen Karten,
Standardadressen von Deploy und Überwachung; kein Datenmodell, keine Anmeldung · **Zeitbox:** eine Sitzung. Reißt
sie: melden, nichts weglassen.

**Ziel:** Ein neuer App-Build spricht mit `api.taptura.de` und schreibt `https://taptura.de/tag` auf neue Karten.
„App laden“ führt zu `https://taptura.de/app`. Deploy, Überwachung und Betriebswerkzeuge prüfen die neuen Adressen.
Karten, Apps und Links mit den bisherigen Adressen funktionieren unverändert weiter.

### Umfang

1. **App, Server-Adresse:** `apps/mobile/eas.json` setzt `EXPO_PUBLIC_TAPTIME_API_BASE_URL` auf
   `https://api.taptura.de`. Die Supabase-Werte bleiben.
2. **App, Karten:** `apps/mobile/src/nfc/tagHosts.json` nennt `taptura.de` an erster und `tb-infra.de` an zweiter
   Stelle. Neue Karten bekommen damit `https://taptura.de/tag`. Karten mit jeder der beiden Adressen werden gelesen
   und öffnen die App wie bisher. Eine fremde Adresse bleibt abgewiesen.
3. **`shared/product.json`:** `appUrl` wird `https://taptura.de/app`.
4. **Startseite:** Der Zusatz „(Arbeitsname)“ entfällt in `apps/landing-web/index.html` und `app.html`. Der übrige
   Inhalt bleibt (T-161).
5. **Standardadressen:** `infrastructure/deploy` (Gesundheit, Version des Kunden-Webs, Startseite),
   `infrastructure/monitoring/taptime-immediate-monitor`, `infrastructure/operations/taptime-runtime-rotate` und
   `infrastructure/operations/taptime-landing-password` nutzen `api.taptura.de`, `portal.taptura.de` und
   `taptura.de`. Die Variablen zum Überschreiben bleiben. Alles zum Betreiber-Bereich bleibt auf
   `betreiber.tb-infra.de` (`infrastructure/deploy`, `taptime-operator-db-login`, `BackendHttpServer.ts`).
6. **Schutz vor Tippfehlern:** Ein Test liest jede Standardadresse aus diesen vier Dateien und belegt an der
   Caddy-Datei, dass ein Block genau diesen Namen bedient. Sonst fiele ein falscher Name erst beim Deploy auf.
7. **Tests:** Jede Prüfung, die eine umgestellte Adresse nennt, zieht mit. Neu belegt: Eine Karte mit
   `https://taptura.de/tag` und eine mit `https://tb-infra.de/tag` werden beide angenommen; eine neue Karte wird mit
   `taptura.de` beschrieben; der Android-Filter nennt beide Adressen. Beispieladressen in Tests, die das Kunden-Web
   meinen, heißen `portal.taptura.de`. Die Tests der Caddy-Datei prüfen weiter beide Adressen.
   `scripts/browser/harness.mjs` nutzt für das Kunden-Web die neue Adresse.
8. **Dokumente:** `docs/mail/Einladung.md` („App laden“ auf `https://taptura.de/app`),
   `docs/mail/Passwort_zuruecksetzen.md` (Site URL `https://portal.taptura.de`), `infrastructure/SMTP.md` (Absender
   `no-reply@taptura.de`, DNS-Abschnitt für `taptura.de`, dazu ein Hinweis: Die Domain braucht einen MX-Eintrag
   oder eine Weiterleitung, damit Antworten und Zustellberichte ankommen). In `infrastructure/DEPLOY.md` die
   Kundenadressen in Befehlen und Prüfungen und `TAPTIME_EMPLOYEE_INVITATION_REDIRECT_URL` mit
   `https://portal.taptura.de/willkommen`. Betreiber-Adressen bleiben.
9. **`infrastructure/DEPLOY.md`, neuer Abschnitt „Umzug auf taptura.de, Stufe 2“** mit den Schritten des PO in
   dieser Reihenfolge. **Vor dem Deploy:** (a) Brevo: Domain `taptura.de` bestätigen, SPF- und DKIM-Werte wortgetreu
   bei INWX, ein DMARC-Eintrag mit `p=none`, Absender `no-reply@taptura.de`; Prüfung wie in SMTP.md. (b) Supabase,
   URL Configuration: `https://portal.taptura.de/willkommen` zusätzlich in die Redirect-Liste; der bisherige
   Eintrag bleibt. (c) Konsole als root: den Deploy-Controller aus dem Operations-Abbild des freigegebenen Commits
   aktualisieren (bestehender Abschnitt). Dann die Einladungsadresse in `/opt/taptime/.env` ändern: ein Befehl, der
   nur diese eine Zeile ersetzt, und eine Prüfung, die nur die Zahl der Treffer ausgibt. Kein Schritt zeigt den
   Inhalt der Datei. Danach die Datei nach dem bestehenden Abschnitt im Passwortmanager verwahren. (d) Deploy.
   **Nach dem Deploy:** (e) Supabase: Site URL `https://portal.taptura.de`, Absender `no-reply@taptura.de`,
   Einladungsvorlage mit dem neuen Link. (f) Prüfung mit einem eigenen Postfach: Einladung (Absender, „Passwort
   setzen“ öffnet `portal.taptura.de/willkommen`, „App laden“ öffnet `taptura.de/app`) und „Passwort vergessen“
   (der Link öffnet `portal.taptura.de/passwort-neu`); Kopfzeilen mit `spf=pass`, `dkim=pass`, `dmarc=pass`.
   (g) Hinweis: Ältere App-Builds lesen Karten mit `taptura.de` nicht. Neue Karten erst einrichten, wenn alle Geräte
   einen Build mit beiden Karten-Adressen haben; das sichern die Mindest-Builds nach dem bestehenden Abschnitt.
10. **`infrastructure/DEPLOY.md`, Abschnitt „Ausliefern“:** Nach den Prüfungen setzt der PO ein Git-Tag
    `deploy/<JJJJ-MM-TT>-<kurzer Commit>` auf den ausgelieferten Commit und überträgt es (D-185), mit Befehl.
11. **`CHANGELOG.md`:** eine Zeile unter „Unveröffentlicht“.

### Tests und Nachweis

- **Restliste:** `git grep -n 'tb-infra\.de' -- . ':!ADO' ':!CHANGELOG.md'` steht im Bericht, jede Stelle mit ihrem
  Grund: bisherige Adresse im Übergang (Caddy-Datei und ihre Tests, zweite Karten-Adresse), Betreiber-Bereich oder
  Status-Adresse des Image-Workflows (bleibt bis T-159c). Jede andere Stelle ist umgestellt.
- **App-Konfiguration ohne Build:** Die aufgelöste Konfiguration des Profils `production-validation` trägt die neue
  Server-Adresse und beide Karten-Adressen in der richtigen Reihenfolge (vorhandener Test oder `expo config`).
- **Schwächungsproben** nach AGENTS 4, mindestens: alte Server-Adresse in `eas.json`; Karten-Adressen vertauscht;
  zweite Karten-Adresse entfernt; ein Tippfehler in einer Standardadresse; alte `appUrl`.
- **Kein Testname entfällt.** Ändert sich ein Name, weil er eine Adresse nennt, steht er alt und neu im Bericht.
- Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t159b-review/`. **Bericht:** `.t159b-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t159b` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Nichts unter `.github/`: Die Status-Adresse des Image-Workflows bleibt bis T-159c. Keine Änderung an
  `infrastructure/caddy/Caddyfile`: Es gibt noch keine Weiterleitung von alt auf neu.
- `apps/backend-api/src/minimumAppBuilds.json` bleibt (eigener kleiner Commit nach den App-Builds). Die
  Android-Kennung bleibt (T-160). Inhalte der Startseite bleiben (T-161).
- Keine Datei unter `apps/backend-api/src`, keine Migration, kein Lockfile, keine neue Abhängigkeit, nichts unter
  `ADO/`.
- Passt eine Vorgabe nicht zum Stand oder fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein DNS, kein Supabase, kein Brevo, kein EAS-Build, keine GHCR-Paketaktion, kein
  manueller Workflow-Start, keine Image-Pulls, nichts installieren. `/opt/taptime/.env` und `/etc/taptime-*` liest
  Development nie.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

# Aktuelle Aufgabe

> **Stand 09.12.2026:** Produktion läuft seit dem 08.12. auf `14c8225` (T-159b). Auf `main` liegt zusätzlich T-160
> (Android-Kennung `de.taptura.app`, `63664f0`), noch nicht ausgeliefert. Vor den Pflichtseiten (T-164) wird ein
> wackliger Caddy-Test stabil, damit ein roter Lauf nicht den nächsten Deploy aufhält.

## T-163 · Caddy-Test wartet auf alle Zertifikate

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig. Nur Tests, kein Produktionscode · **Zeitbox:** eine
halbe Sitzung. Reißt sie: melden, nichts weglassen.

**Anlass:** Im CI-Lauf `48105456940` (PR #20) scheiterten in `infrastructure/caddy/tests/taptime-operator-web.test.mjs`
zwei Tests mit TLS-Alarm 80, beide an `api.taptura.de`; im erneuten Lauf für denselben Commit waren sie grün. Der Test
startet Caddy mit lokalem Aussteller (`local_certs`) und wartet in `before()` nur, bis `admin.tb-infra.de` antwortet.
Die Zertifikate der übrigen Namen stellt Caddy unabhängig davon aus.

**Ziel:** Der Test beginnt erst, wenn Caddy für jeden HTTPS-Namen der Caddy-Datei ein Zertifikat ausliefert. Scheitert
der Start, nennt die Ausgabe die fehlenden Namen und zeigt das Protokoll des Caddy-Containers.

### Umfang

1. **Namen aus der Caddy-Datei:** eine kleine Funktion in `infrastructure/caddy/tests/localCaddy.mts`, die die
   HTTPS-Namen der Site-Blöcke liefert (ohne `http://`-Adressen), neben `siteBlock` und `localListeners`. Keine von
   Hand gepflegte Liste: Ein neuer Name in der Caddy-Datei wird so automatisch abgewartet.
2. **Startbedingung:** `before()` wartet, bis für jeden dieser Namen ein TLS-Handshake mit dem lokalen Aussteller
   gelingt. Gemeinsame Zeitgrenze 60 Sekunden, kurze Pausen zwischen den Versuchen.
3. **Fehlerbild:** Läuft die Zeit ab, endet `before()` mit einer Meldung, die die fehlenden Namen nennt, und mit den
   letzten Zeilen von `docker logs` des Caddy-Containers. Vorher belegen, dass dieses Protokoll im Test nur
   synthetische Werte enthält.
4. **Die anderen Caddy-Tests** (`taptime-landing-web.test.mjs`, `taptime-caddy-forwarding.test`,
   `taptime-caddy-recovery.test.mjs`, `apps/admin-web/tests/PasswordResetCaddy.test.ts`) daraufhin prüfen, ob sie
   dieselbe Lücke haben (HTTPS mit lokalem Aussteller und Warten auf nur einen Namen). Ergebnis je Datei im Bericht;
   dieselbe Lösung nur dort, wo dieselbe Lücke besteht.
5. **Ursache:** An der Dokumentation von Caddy und CertMagic klären, wie bei `local_certs` ausgestellt wird
   (Reihenfolge, gleichzeitige Ausstellung, Wiederholung nach einem Fehlschlag), und mit Quelle berichten. Was offen
   bleibt, steht als offen im Bericht, nicht als Vermutung.
6. **`CHANGELOG.md`:** eine Zeile unter „Unveröffentlicht“.

### Tests und Nachweis

- Ein Test der neuen Funktion an der echten Caddy-Datei: Er erwartet genau die heutigen neun HTTPS-Namen und keinen
  `http://`-Eintrag.
- **Schwächungsproben** nach AGENTS 4, mindestens: ein zusätzlicher, nicht bedienter Name in der Warteliste führt
  zum Abbruch mit klarer Meldung und Protokoll (in CI oder belegt über einen Test der Wartefunktion); die Funktion
  aus Punkt 1 übersieht einen Namen in einem Block mit zwei Adressen.
- **Kein Testname entfällt.** Ändert sich ein Name, steht er alt und neu im Bericht.
- Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t163-review/`. **Bericht:** `.t163-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t163` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Nur Testdateien und `localCaddy.mts`. Keine Änderung an `infrastructure/caddy/Caddyfile`, an Workflows unter
  `.github/`, an Produktionscode, Migrationen oder Lockfile, keine neue Abhängigkeit, nichts unter `ADO/`.
- Keine Wiederholung im Workflow als Ersatz für die Wartebedingung.
- Passt eine Vorgabe nicht zum Stand oder fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein DNS, kein Supabase, kein Brevo, kein EAS-Build, keine GHCR-Paketaktion, kein
  manueller Workflow-Start, keine Image-Pulls, nichts installieren. `/opt/taptime/.env` und `/etc/taptime-*` liest
  Development nie.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

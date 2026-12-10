# Aktuelle Aufgabe

> **Stand 10.12.2026:** Produktion läuft seit dem 09.12. auf `c2763f8`; auf `main` liegen zusätzlich T-167 (`72c11f0`,
> Betreibername auf den Pflichtseiten) und T-168 (`c256132`, Karten-Verwaltung stempelt nie). Diese Datei enthält T-169
> (läuft) und T-157g, je ein eigener Chat und ein eigener PR, nacheinander im selben Arbeitsordner: T-157g erst nach
> dem Merge von T-169. Der Brief für T-165 folgt; T-166 wartet auf C-015 und C-016.

## T-169 · Prüffälle derselben Person der Reihe nach (Portal)

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig. Nur Admin-Web, keine Serveränderung · **Zeitbox:** eine
kurze Sitzung. Start erst nach dem Merge von T-168.

**Befund (PO und TL, 10.12.2026):** Zwei offene Fälle derselben Person (Quelle `offline_v2`). Wer den jüngeren zuerst
entscheidet, bekommt vom Server `conflict`: Die Entscheidung muss beim ältesten offenen Fall dieser Person beginnen
(`expected_prefix`, sortiert nach `recorded_at` und `work_event_id`, Migration 049, um Zeile 440 bis 497; für
`server_legacy` entsprechend nach `received_at`). Das Portal zeigt dann die Rückfallmeldung aus
`adjudicationConflictNotice` („Der Prüffall wurde inzwischen geändert …“). Das ist irreführend, der PO konnte den Fall
nicht schließen.

### Umfang

1. In `ReviewsView`: Für Fälle der Quellen `offline_v2` und `server_legacy`, vor denen in der Liste ein offener Fall
   derselben Person und Quelle steht, sind die Entscheidungsknöpfe gesperrt. Darunter steht genau:
   „Erst den älteren Fall dieser Person entscheiden. Er steht weiter oben.“
   Die Liste kommt bereits in der Reihenfolge des Servers; prüfe im Bericht, dass das für beide Quellen gilt.
2. Kommt trotzdem `conflict` (zum Beispiel, weil der ältere Fall für eine Standortleitung nicht sichtbar ist), zeigt das
   Portal: „Ein älterer Fall dieser Person muss zuerst entschieden werden. Laden Sie „Zeiten prüfen“ neu.“ Die übrigen
   Meldungen bleiben.
3. Tests: zwei Fälle derselben Person, der zweite gesperrt mit Hinweis, der erste entscheidbar; nach der Entscheidung
   des ersten ist der zweite frei. Fälle verschiedener Personen bleiben unabhängig. Die Layout-Tests bei 320 und 1440
   Pixeln bleiben grün.
4. CHANGELOG.md: ein Eintrag.

### Nicht-Ziele und Git

Keine Serveränderung, keine neue Abhängigkeit, nichts installieren, keine Image-Pulls, kein manueller Workflow-Start.
Eigener Branch `task/t169`, Pull Request gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen.

## T-157g · Alter Produktname raus

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig. Nur Texte; Bezeichner, Pfade, Schema, Header und
Dateinamen bleiben · **Zeitbox:** eine Sitzung. Start erst nach dem Merge von T-169.

**Auftrag (PO, 10.12.2026):** Wo der alte Produktname „TapTim.e“ als Name steht, steht künftig „Taptura“:
Dokumente, READMEs, Paketbeschreibungen, Kommentare, Fehlermeldungen, systemd-Beschreibungen, der Titel der
Betriebsmeldungen und Testdaten. Der technische Name `taptime` bleibt (D-180 (2)): Ordner, Dateinamen, Pakete
`@taptime/…`, Bezeichner wie `TapTimeNfcIngress` oder `normalizeTapTimeNameV1`, Variablen `TAPTIME_*`, Header
`X-TapTime-…`, Medientypen `application/vnd.taptime.…`, Schema und Rollen `taptime_*`, Server-Pfade, Images und
Repository. Teil der Inventur (T-157, D-180), auf Wunsch des PO vorgezogen.

**Bestand (gezählt vom TL auf `c256132`):** „TapTim.e“ 245-mal in 97 Dateien. „TapTime“ als eigenes Wort (nicht Teil
eines Bezeichners oder Headers) zwölfmal: zehn angewendete Migrationen, ein Test dazu, eine Meldung in
`taptime-restore-verify`. Kopfzeilen und Einträge in `ADO/STATUS.md`, `ADO/PLAN.md`, `ADO/DECISIONS.md` und
`ADO/BEKANNTE_KLEINIGKEITEN.md` hat der TL schon auf `main` geändert.

### Umfang

1. Ersetze „TapTim.e“ durch „Taptura“ in allen Dateien des Repositorys, außer den Ausnahmen in Punkt 3. Rein
   mechanisch: Jede geänderte Zeile unterscheidet sich von der alten nur durch diese Ersetzung. Kein Umformulieren,
   kein Aufräumen nebenbei. Das gilt auch für Testdaten (Organisationsnamen wie „TapTim.e GmbH“ werden „Taptura GmbH“).
2. Dazu drei einzelne Stellen:
   - `infrastructure/backup/taptime-restore-verify`: „RLS check found no TapTime application table.“ wird
     „RLS check found no Taptura application table.“
   - `infrastructure/MONITORING.md`: die Testnachricht `-d 'Taptime Test'` wird `-d 'Taptura Test'`.
   - `apps/admin-web/tests/T109DeliverySources.test.ts`: In `diagnosticOnly` wird die alte Schreibweise zu „Taptura“,
     passend zu den Abbruchgründen in `AdminWebApiClient.ts` und `AuthenticatedHttpRequestExecutor.ts`. `literalBrand`
     und die Prüfung der Store-Vorlagen bleiben, wie sie sind.
3. Ausnahmen, sie bleiben wörtlich:
   - Angewendete Migrationen in `apps/backend-schema/migrations/` (D-180 (5)) und der Test, der deren Meldung erwartet
     (`apps/backend-identity/tests/B4IdentityResolution.test.ts`, „TapTime roles must not be SUPERUSER“).
   - Die zwei festen Prüfwerte zum Bootstrap-Digest: die Eingabe `'TapTim.e GmbH'` direkt vor `'937b69e1…'` in
     `apps/backend-bootstrap/tests/C3BNameAndCoordinator.test.ts` und
     `packages/administration-contract/tests/AdministrationContract.test.ts`. Ein fester Prüfwert wird nie neu
     berechnet. Die übrigen Testdaten in beiden Dateien werden ersetzt.
   - Der Testtitel „rejects an unsafe TapTim.e API base URL %s“ in `apps/mobile/tests/runtime/runtimeConfiguration.test.ts`:
     `acceptance.yml` (DS-4) nennt ihn wörtlich, und `acceptance.yml` gehört dem PO. Beide ändern sich später zusammen
     (BEKANNTE).
   - `acceptance.yml`, `ADO/TASK.md` und die vier vom TL geänderten Dateien unter `ADO/` (siehe oben): nicht anfassen.
   - Namen außerhalb des Repositorys, so wie sie dort heißen: Hetzner-Projekt *Taptime*, Einträge im Passwortmanager
     (`infrastructure/DEPLOY.md`, `infrastructure/RESTORE.md`, `ADO/04_Operations/Betriebsfakten.md`).
   - Alles Technische, auch wenn es „TapTime“ oder „Taptime“ enthält: `TapTime…`-Bezeichner, `withTaptimeLiveActivity`,
     `TaptimeMark`, `X-TapTime-…`.
   Bist du bei einer Stelle unsicher: nicht ändern und im Bericht nennen.
4. Wächter: neuer Test `scripts/productName.test.mjs` (`node:test`, keine neue Abhängigkeit) und ein eigener Schritt
   dafür in `.github/workflows/ci.yml` im Job „Typecheck, test, and build“ (neben „Verify CI workspace build
   dependencies“). Der Test liest alle Dateien aus `git ls-files`, überspringt Binärdateien und sucht (a) die alte
   Schreibweise mit Punkt und (b) „TapTime“ als eigenes Wort (davor und danach weder Buchstabe noch Ziffer, `_` oder
   `-`). Erlaubt sind genau die Ausnahmen aus Punkt 3, je Datei mit fester Anzahl: zu (a) je einmal `ADO/DECISIONS.md`
   (D-180 nennt die alte Schreibweise), `acceptance.yml`, `runtimeConfiguration.test.ts`,
   `C3BNameAndCoordinator.test.ts` und `AdministrationContract.test.ts`; zu (b) je einmal die zehn Migrationen 004, 006
   bis 012, 016 und 023 sowie `B4IdentityResolution.test.ts`. `ADO/TASK.md` ist ganz ausgenommen, Briefe zitieren den
   alten Namen. Der Test enthält die alten Schreibweisen selbst nicht wörtlich (Muster aus Teilen zusammensetzen). Bei
   einem Fund nennt er Datei, Zeile und Text. Belege, dass er rot wird, wenn du eine Fundstelle zurücksetzt.
5. Betrieb: Die geänderten Betriebsdateien (systemd-Beschreibungen, Titel in den Monitor-Skripten,
   `taptime-restore-verify`) liefert der Deploy als Betriebsdateien aus. Nenne im Bericht jede geänderte Betriebsdatei
   und was der Deploy deswegen tut (Dienst oder Timer neu starten oder nicht, Quelle `infrastructure/deploy`).
   Konsolenarbeit darf nicht nötig sein; wäre sie es, stoppe und melde dich. App-Teile (Podspecs, Meldungen der
   Module und Plugins) wirken erst mit dem nächsten App-Build, ohne Änderung im Verhalten.
6. `CHANGELOG.md`: ein Eintrag, ohne den alten Namen wörtlich, etwa: „Dokumente, Meldungen und Kommentare nennen
   das Produkt einheitlich Taptura.“

### Beweis (D-180 (7), für diese Aufgabe angepasst)

- Probe des TL auf `c256132` mit den Ausnahmen oben: genau 94 Dateien und 236 Zeilen reine Ersetzung, dazu der neue
  Test, `ci.yml` und `CHANGELOG.md`. Neue Fundstellen aus T-169 kommen dazu; nenne sie. Weicht deine Zahl sonst ab,
  begründe es je Datei.
- Im Bericht: `git diff --stat main...HEAD | tail -1`, die Liste aller verbleibenden Fundstellen, die Zahl der Tests
  vorher und nachher (gleich, plus der neue Wächter) und die Liste der Testtitel, die sich nur durch den Namen ändern.
- Typecheck und alle Tests der Workspaces lokal, dazu die Betriebs- und Monitor-Tests, die lokal laufen; CI grün.

### Nicht-Ziele und Git

Keine Umbenennung von Dateien, Ordnern, Paketen, Bezeichnern, Variablen, Headern, Schema, Rollen, Images oder des
Repositorys. Keine Änderung im Verhalten. Keine neue Abhängigkeit, nichts installieren, keine Image-Pulls, kein
manueller Workflow-Start. `acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen. Commit-Nachrichten auf
Englisch. Eigener Branch `task/t157g`, Pull Request gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf,
Testzahlen und die Belege aus „Beweis“.

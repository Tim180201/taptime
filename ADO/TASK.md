# Aktuelle Aufgabe

> **Stand 06.12.2026:** Produktion läuft seit dem 01.12. auf `a81de55`. T-158 ist auf `main` (`2ffcd34`); der PO baut
> daraus die Apps. Daneben beginnt die Inventur (D-180). Diese Aufgabe ist ihr erster Schritt.

## T-157a · Einstieg: README, Mitarbeit, Änderungsliste und Reste (D-180)

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig. Nur Dokumente und Ordnung im Hauptordner, kein
Produktcode, kein Verhalten · **Zeitbox:** eine Sitzung. Reißt sie, entfällt zuerst Punkt 7 und wird gemeldet.

**Grundlage:** Prüfbericht von Development vom 06.12. (A-001, A-002, A-003, A-023, A-026 bis A-030) und Prüfung des
TL. Die Einstiegsdokumente stammen aus der Zeit vor dem ersten Code und widersprechen dem Stand.
**Maßstab:** Ein fremder Entwickler versteht nach README und CONTRIBUTING, was das Projekt ist, wie es aufgebaut ist,
wie er es startet und wie hier gearbeitet wird. Jede Aussage stimmt mit dem Stand überein.

### Umfang

1. **`README.md` neu, auf Deutsch, höchstens 150 Zeilen.** In dieser Reihenfolge: was das Produkt ist (Name aus
   `shared/product.json`, technischer Name `taptime`); Bestandteile als Tabelle (jeder Ordner der obersten Ebene, jede
   App und jedes Paket mit einem Satz); Voraussetzungen (Node wie in der CI, PostgreSQL für die Server-Tests); erste
   Schritte mit Befehlen (installieren, Pakete bauen, Typecheck, Tests ohne Datenbank, Tests mit Datenbank an einem
   Workspace, Web lokal starten, Verweis auf `apps/mobile/README.md`); wo was steht (Architektur, Entscheidungen,
   Stand, Betrieb). Keine Statuszeile, die veraltet. Der Abschnitt „Reference Projects“ entfällt.
2. **`CONTRIBUTING.md` neu:** der Ablauf nach AGENTS 7 in Kurzform und die Regeln 1 bis 6 aus D-180. Verbindlich
   bleibt `AGENTS.md`; nichts wird abweichend wiederholt. Kein Dokument verweist mehr auf `ADO/99_Archive` (D-181).
3. **`CHANGELOG.md` neu** nach „Keep a Changelog“, auf Deutsch. „Unveröffentlicht“: die fünf Punkte aus #16. Dann
   „01.12.2026 · `a81de55`“ mit je einer Zeile aus Nutzersicht für das, was dieser Deploy brachte (laut STATUS: T-144,
   T-055a bis d, T-148a/b, T-149a/b, T-147a/b, T-154, T-156, Migration 077; Inhalt aus den Zeilen in `ADO/PLAN.md`).
   Die Zeilen nennen keine Aufgaben-Kennung, aber den Pull Request, wo es einen gibt. Ältere Auslieferungen: ein
   Satz mit Verweis auf Git und `ADO/DECISIONS.md`. Nichts aufschreiben, was nicht belegt ist.
4. **`.github/pull_request_template.md` neu** (Aufgabe, Änderung, Nachweise, Grenzen) und der Kommentar in
   `CODEOWNERS` ohne „Human Architect“. Die Regel `* @Tim180201` bleibt.
5. **`.gitignore`:** überholte Kommentare und die Zeile `firebase-debug.log` entfernen, `.t[0-9]*-review/` ergänzen.
   Kein anderes Muster entfällt. `.easignore` und `.dockerignore` bleiben unverändert.
6. **Tote Verweise:** `package.json` (Beschreibung) und beide Dateien unter `.codex/agents/` verweisen auf
   `ADO/README.md` und einen „Adaptive Verification Standard“; beides gibt es nicht. `name` und `sandbox_mode`
   bleiben. Die Anweisungen nennen künftig nur Rolle, Grenzen (Reviewer: unabhängig und nur lesend) und die
   Lesereihenfolge (`AGENTS.md`, `ADO/STATUS.md`, `ADO/ARCHITECTURE.md`, `ADO/TASK.md`). Sie wiederholen keine Regel
   aus `AGENTS.md`. Der Satz zu `research/` bleibt.
7. **`docs/`:** `docs/README.md` neu (was hier liegt). Umbenennen: `T-047-Einladungsvorlage.md` in
   `mail/Einladung.md`, `T-094b-Ruecksetzvorlage.md` in `mail/Passwort_zuruecksetzen.md`; alle Verweise nachziehen
   (`DEPLOY.md`, `docs/store/README.md`, zwei Tests in `apps/admin-web/tests`: dort nur der Pfad).
   `T-047-Inbetriebnahme.md`: jeden noch gültigen Schritt in `infrastructure/SMTP.md` oder `DEPLOY.md` nachweisen
   oder dort ergänzen, dann löschen. `T-047-Verifikation.md` löschen (Protokoll vom 17.09., bleibt in Git).
8. **Reste:** die sechs `.gitkeep` außerhalb von `ADO/` löschen. Die bestehenden Root-Skripte bleiben unverändert
   (die CI nutzt sie); README sagt, was sie abdecken. Neu erlaubt: `typecheck:all` über alle Workspaces.

### Tests und Nachweis

- **Frischer Klon:** Jeder Befehl aus README läuft in einem frischen Klon des Zweigs außerhalb des Hauptordners
  (`npm ci` dort ist erlaubt); Ausgabe in `.t157a-review/readme-befehle.log`. Was nicht läuft, steht nicht in README.
- **Verweise:** Liste aller Pfade und Links aus den geänderten Dokumenten mit dem Beleg, dass jedes Ziel existiert.
- **`.gitignore`:** Die Listen der ignorierten und der unversionierten Dateien im Hauptordner sind vorher und
  nachher gleich (`git status --short --ignored`).
- **Kein Testname ändert sich, kein Test entfällt.** Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4),
  die Ausgabe von `gh pr checks` in `.t157a-review/`. **Bericht:** `.t157a-review/bericht.md` nach AGENTS 8, mit
  Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t157a` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Keine Datei unter `apps/*/src`, `packages/*/src` oder `shared/`, keine Migration, keine Änderung an einem
  Workflow, kein Lockfile, keine neue Abhängigkeit, nichts unter `ADO/`. In `infrastructure/` nur die Verweise und
  Schritte aus Punkt 7.
- Keine Kundennamen, keine Server-Adressen und keine Preise in README, CONTRIBUTING oder CHANGELOG.
- Passt eine Vorgabe nicht zum Stand oder fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

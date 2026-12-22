# Aktuelle Aufgabe

> **Stand 21.12.2026:** Die Aufgaben davor sind auf den Zweigen bis `engineering/t150` umgesetzt (D-210), ihre Briefe stehen in
> `git log -p -- ADO/TASK.md`.

## T-184 · Neue Seiten in der Layoutprüfung

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig, nur Tests und gefundene Darstellungsfehler · **Zeitbox:** eine
Sitzung · **Zweig:** `engineering/t184` auf `engineering/t150`. Vorher lesen: `AGENTS.md`, `ADO/ARCHITECTURE.md`.

**Ziel:** Die Seiten aus T-152, T-182, T-183 und T-150 sind in der Browserprüfung so abgedeckt wie die älteren Seiten.

### Umfang

1. Szenen in `scripts/browser/scenarios.mjs` und `apps/admin-web/tests/layoutFixture.tsx`, nur mit erfundenen Daten:
   Monatsabschluss (noch nicht möglich mit offenen Fällen, bereit, abgeschlossen mit Korrekturliste), Auswahl der doppelten Stunde,
   Hinweis „Kunde/Kontingent wurde inzwischen geändert“, Personalnummer bei Ehemaligen (leer und gesetzt), Schalter der strengen
   Zuordnung (aus mit Zahl der Personen ohne Zuordnung, an) und der neue Prüfgrund. Dazu die Auffangseite im Betreiber-Web.
2. Findet die Prüfung Fehler in Layout, Kontrast oder Bedienhilfen, dann beheben, so klein wie möglich, und im Bericht nennen.
3. `scripts/browser/t122c.mjs` ist schon an den Monatsabschluss angepasst und bleibt so.

Chrome startet in deiner Umgebung nicht immer. Dann die Szenen schreiben, Typecheck und Unit-Tests laufen lassen und genau das
berichten; der Browserlauf wird danach außerhalb nachgeholt.

### Nicht-Ziele und Git

Kein neues Verhalten. Nichts unter `ADO/`, keine Änderung an `AGENTS.md` und `acceptance.yml`. Kein Commit und kein Push, kein
Deploy, kein App-Build, kein Docker. Unabhängige Tests laufen gleichzeitig, höchstens drei Läufe zugleich.

### Belege

Typecheck und Tests von `admin-web` und `operator-web`, Zahlen vorher und nachher. Liste der neuen Szenen. Bericht nach AGENTS 8,
höchstens eine Seite, auf Deutsch.

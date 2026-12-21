# Aktuelle Aufgabe

> **Stand 21.12.2026:** Die Aufgaben davor sind auf den Zweigen bis `engineering/t182` umgesetzt (D-210), ihre Briefe stehen in
> `git log -p -- ADO/TASK.md`.

## T-183 · Personalnummer

**Für:** Development (Astra, Extra High) · **Risiko:** mittel, Lohnangabe und Personendaten · **Zeitbox:** eine Sitzung · **Zweig:**
`engineering/t183` auf `engineering/t182`. Vorher lesen: `AGENTS.md`, `ADO/ARCHITECTURE.md`.

**Ziel:** Jede Person hat für die Lohnabrechnung eine brauchbare Personalnummer.

### Umfang

1. D-157: Hat ein entzogener Zugang keine Personalnummer, trägt ein Administrator sie einmal nach, mit demselben Protokoll wie bei
   Aktiven. Ändern und Entfernen bleiben bei Ehemaligen gesperrt; alles andere am entzogenen Zugang bleibt unverändert.
2. TL-Review T-123a: Das erste Zeichen neuer Personalnummern ist Buchstabe oder Ziffer. Vorhandene Nummern bleiben gültig.
3. Vorher D-141, D-143, D-156 und D-157 lesen. Kein neues Lohnformat.
Angriffe als Pflichttest: anderer Betrieb, Standortleitung, zweites Nachtragen, gleiche Nummer wie eine aktive Person.

### Umgebung

Die nächste freie Migration ist 084. PostgreSQL läuft auf 127.0.0.1:5432, eigene Datenbank `taptime_t183`; Rollen gelten für den ganzen
Cluster, deshalb Datenbank-Suiten nacheinander. Tests dürfen dort ihre eigenen Wegwerf-Datenbanken anlegen, Datenbanken
anderer Projekte nicht anfassen. Kein Docker starten, nichts am System installieren.
`apps/admin-web/tests/T108Vocabulary.test.ts` prüft auch Texte der App und des Betreiber-Web.

### Nicht-Ziele und Git

Nichts unter `ADO/`, keine Änderung an `AGENTS.md` und `acceptance.yml`. Kein Commit und kein Push, kein Deploy, kein App-Build.
Nur Testdaten. Nichts anfassen, was nicht zur Aufgabe gehört. Die Vorschläge der Liste sind Vorschläge: Findest du einen
kleineren oder sichereren Weg, nimm ihn und begründe ihn. Lässt sich ein Fund nicht nachstellen, ändere nichts daran und berichte.
Unabhängige Tests laufen gleichzeitig, höchstens drei Läufe zugleich und nie zwei gegen dieselbe Datenbank.

### Belege

Je Fund zuerst ein roter Test. Typecheck und Tests jedes berührten Workspace, Zahlen vorher und nachher. Schwächungsprobe je
neuer Sperre. Eigener kritischer Durchgang über den ganzen Diff. `CHANGELOG.md`: eine Zeile je sichtbarer Änderung, aus
Nutzersicht, ohne Kennung. Bericht nach AGENTS 8, höchstens eine Seite, auf Deutsch, mit Schritten für die Prüfung durch den PO.

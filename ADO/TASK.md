# Aktuelle Aufgabe

> **Stand 21.12.2026:** Die Aufgaben davor sind auf den Zweigen bis `engineering/t183` umgesetzt (D-210), ihre Briefe stehen in
> `git log -p -- ADO/TASK.md`.

## T-150 · Strenge Zuordnung

**Für:** Development (Astra, Max) · **Risiko:** hoch, Mandantentrennung und Personendaten · **Zeitbox:** eine Sitzung · **Zweig:**
`engineering/t150` auf `engineering/t183`. Vorher lesen: `AGENTS.md`, `ADO/ARCHITECTURE.md`.

**Ziel:** Ein Betrieb kann einschalten, dass Beschäftigte nur ihre zugeordneten Kunden und Projekte sehen und erfassen.

### Umfang

1. Schalter je Betrieb, aus als Voreinstellung, geändert nur durch einen Administrator im Portal, mit Protokoll. Aus: alles bleibt
   Byte für Byte wie heute (D-135).
2. An: Beschäftigte sehen, suchen und erfassen nur Zugeordnetes, in App und Portal, auch in den Freigaben ohne Netz. Der Server
   setzt das durch, nicht die Oberfläche. Eigene vergangene Zeiten bleiben mit Namen sichtbar.
3. Karte eines nicht zugeordneten Kunden: Die Erfassung geht nie verloren, sie wird ein Prüffall mit eigenem Grund. Das ist unsere
   Annahme, bis frogs die Frage zur Vertretung beantwortet hat. Allgemeine Arbeit, Pause und Beenden einer laufenden Zeit gehen immer.
4. Vor dem Einschalten nennt das Portal, wie viele Personen noch keine Zuordnung haben.
5. Entzug einer Zuordnung wirkt auf neue Erfassungen, ohne Netz spätestens mit dem Ablauf der Freigabe. Laufende Zeiten bleiben.
6. Der Schalter gilt für die Rolle Beschäftigte. Administratoren sehen den ganzen Betrieb, Standortleitungen ihren Bereich, beide
   wie heute. Wer selbst stempelt und eine dieser Rollen hat, wird nicht eingeschränkt.
7. Der neue Prüfgrund braucht in Portal und App einen verständlichen Text. Installierte Apps, die ihn nicht kennen, müssen ihn
   vertragen: vorher prüfen, was sie bei unbekannten Gründen tun, und die Schnittstelle nur in einer neuen Fassung erweitern.
Vorher D-102, D-112, D-135 und die Aufgaben T-117 und T-118 in der Historie lesen. Angriffe als Pflichttest: anderer Betrieb, anderer
Standort, alte App, alte Route, Suche nach dem Namen eines nicht zugeordneten Kunden, Fehlermeldung verrät keinen Namen.

### Umgebung

Die nächste freie Migration ist die nach der letzten im Ordner. PostgreSQL läuft auf 127.0.0.1:5432, eigene Datenbank
`taptime_t150`; Rollen gelten für den ganzen Cluster, deshalb Datenbank-Suiten nacheinander. Tests dürfen dort ihre eigenen
Wegwerf-Datenbanken anlegen, Datenbanken anderer Projekte nicht anfassen. Kein Docker starten, nichts am System installieren.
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

# Aktuelle Aufgabe

> **Stand 21.12.2026:** T-179 ist auf `engineering/t179` umgesetzt (D-210), der Brief steht in
> `git log -p -- ADO/TASK.md`.

## T-152 · Monatsabschluss

**Für:** Development (Astra, Max) · **Risiko:** hoch. Geld, Personendaten, Mandantentrennung, Migration · **Zeitbox:** zwei
Sitzungen · **Zweig:** `engineering/t152` auf `engineering/t179`. Vorher lesen: `AGENTS.md`, `ADO/ARCHITECTURE.md`,
ADR-0014, ADR-0023, D-020, D-071, D-078, D-131, D-134, D-152, D-156, D-163, D-172 bis D-174, D-176 und D-211.

**Ziel:** Der Betrieb schließt einen Monat ab. Danach steht fest, was abgerechnet wird, und jede spätere Änderung ist sichtbar.

### Verhalten

1. **Abschließen:** Nur ein Administrator, für den ganzen Betrieb und einen vergangenen Kalendermonat (Europe/Berlin, nach
   dem Beginn der Zeit), ein Knopf im Portal. Monate werden der Reihe nach abgeschlossen; der erste Abschluss darf bei jedem
   vergangenen Monat beginnen, ältere Monate gelten dann als mit abgeschlossen.
2. **Vorher klären:** Laufende Zeiten mit Beginn im Monat und offene Prüf- und Wiederaufnahmefälle des Monats sperren den
   Abschluss. Das Portal nennt Anzahl und Personen und führt mit einem Klick dorthin. Sich überschneidende Zeiten einer
   Person (Verbesserungsliste 22) sperren nicht (D-071), das Portal nennt die Personen aber vor dem Abschluss und vor dem
   Herunterladen des Lohnexports.
3. **Danach:** Eigene und fremde Zeiten eines abgeschlossenen Monats ändert, löscht, trägt nach und verschiebt nur noch ein
   Administrator, immer mit Grund. Das gilt für jeden Weg: App, Portal, Prüffälle, Wiederaufnahme, alte Routen. Auch das
   Verschieben einer Zeit in einen oder aus einem abgeschlossenen Monat zählt dazu.
4. **Späte Erfassungen:** Kommt eine Erfassung ohne Netz erst nach dem Abschluss an, geht sie nie verloren. Sie wird ein
   Prüffall mit eigenem Grund, den der Administrator entscheidet.
5. **Korrekturliste:** Je abgeschlossenem Monat zeigt das Portal alle Änderungen seit dem Abschluss: Person, vorher, nachher,
   Unterschied in Stunden, wer, wann, Grund. Als CSV ladbar. Auch hier erscheint, was über einen Prüffall kam (D-174).
6. **Festhalten:** Der Abschluss speichert, wer wann abgeschlossen hat, die Summe je Person und die Nutzungszahl (D-176). Kein
   Wiederöffnen; Korrekturen reichen aus.
7. **Alte Stempel-Route** (Verbesserungsliste 16, `/v1/lifecycle-events` und `/v2/lifecycle-events`): Eine Uhrzeit, die älter als
   fünf Minuten ist, wird ein Prüffall. Nachgesendete Belege alter App-Versionen (`OfflineSyncScheduler.ts:564`) dürfen
   dabei nicht verloren gehen; prüfe zuerst, wie die Route sie erkennt.

### Umfang

- Beginne mit einer Liste aller Schreibwege auf Zeiten, aus dem Code und den Datenbank-Funktionen abgeleitet. Die Sperre sitzt in
  der Datenbank an einer Stelle, an der kein Schreibweg vorbeikommt, nicht in jeder Route einzeln.
- Neue Migration nach dem Muster der letzten, RLS eingeschaltet und erzwungen, Rechte so eng wie möglich. Installierte Apps
  bekommen eine Antwort, die sie heute schon verstehen und die nichts verliert; belege das am Vertrag der alten Fassung.
- Wer legt den Abschluss an, wer ändert ihn, wer entfernt ihn (AGENTS 1, Punkt 5): anlegen der Administrator, ändern niemand,
  entfernen nur mit dem Löschen des Betriebs (T-016).
- `infrastructure/DEPLOY.md`: Prüfschritte für den PO. `CHANGELOG.md`: je sichtbarer Änderung eine Zeile. README der API.

### Belege

- Echtes PostgreSQL, eigene Datenbank `taptime_t152`; Aufstieg von Migration 081 mit Bestandsdaten.
- Je Schreibweg ein Test, der im abgeschlossenen Monat scheitert, und einer, der im offenen Monat gelingt.
- Gleichzeitigkeit: Abschluss und Änderung im selben Moment; zwei Abschlüsse gleichzeitig.
- Angriffe: anderer Betrieb, Standortleitung, Beschäftigte, entzogener Administrator, pausierter Betrieb.
- Monatswechsel und Zeitumstellung; Zeit über Mitternacht am Monatsende zählt im Monat ihres Beginns.
- Ein vollständiger Monatsabschluss von der Erfassung über Prüffall, Abschluss, Lohnexport und Korrektur bis zur Korrekturliste,
  Summen von Hand nachgerechnet. Laufzeit in Pilotgröße (D-152) gemessen.
- Schwächungsprobe je Sperre. Typecheck und Tests jedes berührten Workspace, Zahlen vorher und nachher.

### Nicht-Ziele und Git

Kein Freigabeablauf je Person (T-048), kein neues Lohnformat (T-123b), keine Mail, kein Abschluss in der App. Keine neue
Abhängigkeit, nichts herunterladen, nichts unter `ADO/`, keine Änderung an `AGENTS.md` und `acceptance.yml`. Kein Commit und kein
Push. Nur Testdaten. Reicht die Zeitbox nicht, zuerst Punkt 7, dann die CSV der Korrekturliste zurückstellen und melden.

Bericht (höchstens eine Seite, auf Deutsch): Liste der Schreibwege mit Test, geänderte Dateien, Testzahlen, Schwächungsproben,
ausgelassene Prüfungen mit Grund, offene Fragen, Schritte für den Deploy.

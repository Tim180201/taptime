# Aktuelle Aufgabe

> **Stand 21.12.2026:** Die Aufgaben davor sind auf den Zweigen bis `engineering/t181` umgesetzt (D-210), ihre Briefe stehen in
> `git log -p -- ADO/TASK.md`.

## T-182 · Portal: veraltete Stände und Tippen

**Für:** Development (Astra, Extra High) · **Risiko:** mittel, Löschen und Kontingente · **Zeitbox:** eine Sitzung · **Zweig:**
`engineering/t182` auf `engineering/t181`. Vorher lesen: `AGENTS.md`, `ADO/ARCHITECTURE.md`.

**Ziel:** Wer mit einem veralteten Fenster arbeitet, überschreibt nichts unbemerkt.

### Umfang

Funde 8 (Betreiber-Web), 20, 28, 29, 32 und 33 (Portal-Teil) und 34. 28 und 29 als neue Fassung der Route, die alte bleibt für installierte
Apps gültig. Prüfe, ob weitere Lösch- oder Änderungswege im Portal dasselbe Problem haben, und nenne sie im Bericht.

### Funde aus der Verbesserungsliste (Stand `a450b2d`, nur gelesen, Zeilen können verschoben sein)

#### 8. Auffangseite bei Fehlern
Fundstelle: Das Portal hat eine Auffangseite (apps/admin-web/src/App.tsx:402). In apps/mobile/src und apps/operator-web/src fanden wir keine.
Risiko: Ein einzelner Anzeigefehler kann dort die ganze Oberfläche beenden. Außerdem erfährt niemand davon, denn es gibt keine eigene Fehlermeldung an den Server.
Vorschlag: In beiden eine Auffangseite mit „Neu laden“ ergänzen. Später eine sparsame Fehlermeldung an den eigenen Server, nur mit Version, Bereich und Fehlerklasse und ohne Personendaten.
Quelle: 
React: Error Boundaries

#### 20. Portal: Ein Klick direkt nach dem Laden kann verloren gehen
Fundstelle: apps/admin-web/src/App.tsx, der Effekt zum Angleichen der Adresse und navigate direkt darunter (Zeilen 116 bis 136). Läuft der Effekt einer älteren Darstellung erst nach dem Klick, vergleicht er die neue Adresse mit der alten Route und setzt beides zurück.
Risiko: Wer sofort nach dem Laden auf einen Menüpunkt klickt, landet möglicherweise wieder auf der vorigen Seite. Daten gehen nicht verloren. In Taptura Care ist der Fehler laut Care-Team aufgetreten und behoben. In Taptura ist er nur gelesen und nicht nachgestellt.
Vorschlag: Im Effekt vor dem Zurückschreiben prüfen, ob die Adresse im Browser noch zur Route dieser Darstellung gehört. Dazu ein Test, der direkt nach dem Laden klickt.
Quelle: Meldung des Care-Teams vom 20.12.2026 und eigene Durchsicht

#### 28. Alte Löschbestätigung gilt auch nach einer Umbenennung
Fundstelle: apps/backend-schema/migrations/046_customer_management.sql:106. Der Server prüft, ob der Kunde aktiv ist und ob eine Zeit läuft, aber nicht, ob er inzwischen geändert wurde.
Risiko: Bestätigt eine Person das Löschen, während eine andere den Kunden umbenennt, wird der umbenannte Kunde archiviert und seine Karten werden frei. Die Zeiten bleiben erhalten. Dafür müssen zwei Personen gleichzeitig arbeiten.
Vorschlag: Die angezeigte Fassung (row_version) mitsenden und bei einer Abweichung neu bestätigen lassen.

#### 29. Altes Fenster überschreibt ein neueres Stundenkontingent
Fundstelle: apps/backend-schema/migrations/037_customer_monthly_quota.sql:58, apps/admin-web/src/views/CustomerQuota.tsx:17. Der letzte Wert gewinnt ohne Hinweis.
Risiko: Zwei Personen ändern dasselbe Kontingent, beide sehen eine Erfolgsmeldung. Die Warnung kann dadurch zu spät kommen. Die alten Werte bleiben in der Datenbank.
Vorschlag: Den gesehenen Wert mitsenden und bei einer Abweichung nachfragen.

#### 32. Hinweis, wer einen Kommentar später sieht
Fundstelle: apps/mobile/src/timeEditing/TimeEditingControls.tsx:242, apps/admin-web/src/TimeEditingControls.tsx:167. Am Feld steht nur „Kommentar“ oder „Kommentar (optional)“. Der Text geht in die Einzelzeiten-Datei (packages/time-entry-export-contract/src/csv.ts:188), so ist es mit D-067 gewollt.
Risiko: Jemand schreibt etwas Persönliches hinein, zum Beispiel zur Gesundheit, und es landet in der Datei für die Lohnabrechnung.
Vorschlag: Ein Satz am Feld: „Dein Büro sieht diesen Kommentar. Er steht auch in der Datei mit den Einzelzeiten.“

#### 34. Portal: Uhrzeiten werden bei jedem Buchstaben neu berechnet
Fundstelle: apps/admin-web/src/TimeEditingControls.tsx:109, apps/admin-web/src/TimeFields.tsx:32, packages/core/src/domain/BusinessLocalTime.ts:114. Beim Tippen eines Kommentars werden Beginn und Ende jedes Mal neu bestimmt und dafür viele Datumsformatierer angelegt.
Risiko: Auf langsamen Geräten könnte das Tippen stocken (unbelegt, nicht gemessen).
Vorschlag: Den Formatierer einmal anlegen und wiederverwenden.

#### 33. Zeitumstellung: Doppelte Stunde im Portal
Fundstelle: apps/admin-web/src/TimeFields.tsx:11 und :14. Kommt eine Uhrzeit zweimal vor, weist das Portal sie ab, ohne Auswahl.
Vorschlag: Wie in der App (T-181) „erste“ oder „zweite“ Stunde anbieten. `zonedLocalCandidates` in `packages/core` liefert beide
Zeitpunkte; das Vorbild ist `useLocalMinute` in apps/mobile/src/timeEditing/TimeEditingControls.tsx.

### Umgebung

Die nächste freie Migration ist 083. PostgreSQL läuft auf 127.0.0.1:5432, eigene Datenbank `taptime_t182`; Rollen gelten für den
ganzen Cluster, deshalb Datenbank-Suiten nacheinander. Andere Datenbanken nicht anfassen. Kein Docker starten, nichts am System
installieren. `apps/admin-web/tests/T108Vocabulary.test.ts` prüft auch Texte der App und des Betreiber-Web.

### Nicht-Ziele und Git

Nichts unter `ADO/`, keine Änderung an `AGENTS.md` und `acceptance.yml`. Kein Commit und kein Push, kein Deploy, kein App-Build.
Nur Testdaten. Nichts anfassen, was nicht zur Aufgabe gehört. Die Vorschläge der Liste sind Vorschläge: Findest du einen
kleineren oder sichereren Weg, nimm ihn und begründe ihn. Lässt sich ein Fund nicht nachstellen, ändere nichts daran und berichte.
Unabhängige Tests laufen gleichzeitig, höchstens drei Läufe zugleich und nie zwei gegen dieselbe Datenbank.

### Belege

Je Fund zuerst ein roter Test. Typecheck und Tests jedes berührten Workspace, Zahlen vorher und nachher. Schwächungsprobe je
neuer Sperre. Eigener kritischer Durchgang über den ganzen Diff. `CHANGELOG.md`: eine Zeile je sichtbarer Änderung, aus
Nutzersicht, ohne Kennung. Bericht nach AGENTS 8, höchstens eine Seite, auf Deutsch, mit Schritten für die Prüfung durch den PO.

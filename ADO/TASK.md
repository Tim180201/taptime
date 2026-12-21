# Aktuelle Aufgabe

> **Stand 21.12.2026:** Die Aufgaben davor sind auf den Zweigen bis `engineering/t180` umgesetzt (D-210), ihre Briefe stehen in
> `git log -p -- ADO/TASK.md`.

## T-181 · Bedienung der App

**Für:** Development (Astra, Extra High) · **Risiko:** mittel, App und Karteneinrichtung · **Zeitbox:** eine Sitzung · **Zweig:**
`engineering/t181` auf `engineering/t180`. Vorher lesen: `AGENTS.md`, `ADO/ARCHITECTURE.md`.

**Ziel:** Die App sagt ehrlich, was passiert ist, und fängt Fehler verständlich ab.

### Umfang

Funde 8 (App-Teil), 18, 19, 25, 26, 27, 30, 32 (App-Teil) und 33. Bei 27 darf nach einem Neustart keine Buchung doppelt entstehen.
Die Auffangseite schreibt keine Personendaten ins Protokoll und lässt wartende Erfassungen unberührt. Texte: kurz, du-Form wie heute.
Kein zusätzlicher Schritt beim Stempeln.

### Funde aus der Verbesserungsliste (Stand `a450b2d`, nur gelesen, Zeilen können verschoben sein)

#### 8. Auffangseite bei Fehlern
Fundstelle: Das Portal hat eine Auffangseite (apps/admin-web/src/App.tsx:402). In apps/mobile/src und apps/operator-web/src fanden wir keine.
Risiko: Ein einzelner Anzeigefehler kann dort die ganze Oberfläche beenden. Außerdem erfährt niemand davon, denn es gibt keine eigene Fehlermeldung an den Server.
Vorschlag: In beiden eine Auffangseite mit „Neu laden“ ergänzen. Später eine sparsame Fehlermeldung an den eigenen Server, nur mit Version, Bereich und Fehlerklasse und ohne Personendaten.
Quelle: 
React: Error Boundaries

#### 18. Android: Hinweis, wenn der Kartenleser nicht startet
Fundstelle: apps/mobile/src/nfc/RnNfcScanAdapter.ts:119 gibt das Ergebnis beim Dauerlesen nicht weiter. apps/mobile/src/nfc/CardOpening.ts versucht es alle 300 Millisekunden erneut, ohne Hinweis.
Risiko: Die App könnte bereit aussehen, aber nicht auf Karten reagieren. Wie oft das vorkommt, ist unbekannt.
Vorschlag: Nach mehreren Fehlversuchen einen Hinweis zeigen und die Wiederholung verlangsamen.
Quelle: Durchsicht durch das Care-Team und eigene Durchsicht

#### 19. Android: Töne für Beginn, Ende und Fehler bleiben stumm
Fundstelle: apps/mobile/modules/taptime-feedback/android/src/main/java/com/taptime/feedback/TapTimeFeedbackModule.kt:129. Der AudioTrack wird mit MODE_STATIC angelegt und steht bis zum ersten write() auf STATE_NO_STATIC_DATA. Zeile 129 verlangt aber schon vorher STATE_INITIALIZED und bricht ab. Der Testersatz apps/mobile/tests/feedback/T096AudioAssertions.kt:9 meldet sofort STATE_INITIALIZED, deshalb fällt es im Test nicht auf.
Risiko: Nach dem Quelltext spielt die Android-App die Töne nie ab. Wer nicht auf den Bildschirm schaut, merkt einen Fehler nur an der Vibration, die nicht betroffen ist. Auf einem Telefon haben wir es nicht geprüft.
Vorschlag: Vor dem Schreiben nur STATE_UNINITIALIZED als Fehler werten, nach dem Schreiben wie bisher auf STATE_INITIALIZED prüfen. Den Testersatz um den Zwischenstand ergänzen und im normalen Fall prüfen, dass play() aufgerufen wird. Danach auf einem echten Telefon anhören.
Quelle: 
Android: AudioTrack, Durchsicht durch das Care-Team und eigene Durchsicht

#### 25. Gleichnamige Kunden sind beim Einrichten einer Karte nicht zu unterscheiden
Fundstelle: apps/mobile/src/screens/AdminSetupScreen.tsx:107. Die Auswahl zeigt nur den Namen. Gleiche Namen sind erlaubt (apps/backend-administration/tests/C3CPostgresAdministration.test.ts:944).
Risiko: Wird der falsche Kunde gewählt, landen alle späteren Buchungen dieser Karte bei ihm.
Vorschlag: Bei gleichen Namen zusätzlich den Standort zeigen, und bei gleichem Standort ein weiteres Merkmal.

#### 26. Neue Karte ohne Echtheitsnachweis wird als voller Erfolg gemeldet
Fundstelle: apps/mobile/src/administration/SunCardSetup.ts:33, apps/mobile/src/screens/AdminSetupScreen.tsx:188. Fehlt auf dem Server die Konfiguration, bleibt die einfache Registrierung und es erscheint „Karte eingerichtet“. Der Test apps/mobile/tests/administration/CardSetupFlow.test.ts:73 schreibt das so fest.
Risiko: Das Büro glaubt möglicherweise, die Karte sei geschützt. Laut ADO/STATUS.md ist die Konfiguration im Betrieb angelegt, dann tritt der Fall dort nicht ein.
Vorschlag: Nach dem Einrichten anzeigen, ob die Karte einen Echtheitsnachweis hat.

#### 27. iPhone: „Schon erfasst“, obwohl nichts gebucht wurde
Fundstelle: apps/mobile/src/nfc/SunLink.ts:83. Die Kartenadresse wird gemerkt, bevor der Server geantwortet hat.
Risiko: Scheitert die Erfassung und kommt dieselbe Mitteilung ein zweites Mal, meldet die App „Schon erfasst“. Wer die Karte neu anhält, ist nicht betroffen, denn dann entsteht eine neue Adresse.
Vorschlag: Das Ergebnis mitspeichern und bei einer Wiederholung das echte Ergebnis zeigen.

#### 30. Fremder Inhalt einer Karte wird ohne Rückfrage überschrieben
Fundstelle: apps/mobile/src/administration/RnNfcTagWriter.ts:39 und :74. Geprüft werden Karte, Schreibschutz und Platz, nicht der vorhandene Inhalt.
Risiko: Eine versehentlich angehaltene beschreibbare Karte verliert ihren Inhalt. Das Formular weist vorher allgemein darauf hin.
Vorschlag: Steht fremder Inhalt auf der Karte, vor dem Schreiben einmal nachfragen.

#### 32. Hinweis, wer einen Kommentar später sieht
Fundstelle: apps/mobile/src/timeEditing/TimeEditingControls.tsx:242, apps/admin-web/src/TimeEditingControls.tsx:167. Am Feld steht nur „Kommentar“ oder „Kommentar (optional)“. Der Text geht in die Einzelzeiten-Datei (packages/time-entry-export-contract/src/csv.ts:188), so ist es mit D-067 gewollt.
Risiko: Jemand schreibt etwas Persönliches hinein, zum Beispiel zur Gesundheit, und es landet in der Datei für die Lohnabrechnung.
Vorschlag: Ein Satz am Feld: „Dein Büro sieht diesen Kommentar. Er steht auch in der Datei mit den Einzelzeiten.“

#### 33. Zeitumstellung: Doppelte Stunde lässt sich nicht nachtragen
Fundstelle: packages/core/src/domain/BusinessLocalTime.ts:97. Kommt eine Uhrzeit zweimal vor, wird sie zu Recht abgewiesen, aber es gibt keine Auswahl.
Risiko: Wer in der Nacht der Herbstumstellung um 2:30 Uhr begonnen hat, kann das nicht eintragen. Das betrifft nur Nachtarbeit an einem Tag im Jahr.
Vorschlag: Bei doppelter Uhrzeit „erste“ oder „zweite“ zur Auswahl anbieten.

### Nicht-Ziele und Git

Nichts unter `ADO/`, keine Änderung an `AGENTS.md` und `acceptance.yml`. Kein Commit und kein Push, kein Deploy, kein App-Build.
Nur Testdaten. Nichts anfassen, was nicht zur Aufgabe gehört. Die Vorschläge der Liste sind Vorschläge: Findest du einen
kleineren oder sichereren Weg, nimm ihn und begründe ihn. Lässt sich ein Fund nicht nachstellen, ändere nichts daran und berichte.
Unabhängige Tests laufen gleichzeitig, höchstens drei Läufe zugleich und nie zwei gegen dieselbe Datenbank.

### Belege

Je Fund zuerst ein roter Test. Typecheck und Tests jedes berührten Workspace, Zahlen vorher und nachher. Schwächungsprobe je
neuer Sperre. Eigener kritischer Durchgang über den ganzen Diff. `CHANGELOG.md`: eine Zeile je sichtbarer Änderung, aus
Nutzersicht, ohne Kennung. Bericht nach AGENTS 8, höchstens eine Seite, auf Deutsch, mit Schritten für die Prüfung durch den PO.

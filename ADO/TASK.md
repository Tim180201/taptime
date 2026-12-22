# Aktuelle Aufgabe

> **Stand 22.12.2026:** T-179 bis T-184 sind als ein Pull Request gemergt (#42, `715a46d`, D-216). Frühere Briefe stehen in
> `git log -p -- ADO/TASK.md`. T-185 kommt in denselben Deploy und in den gemeinsamen Test-Build.

## T-185 · Nachbesserungen vor Deploy und App-Build

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Teil 1 entscheidet, unter welchem Konto eine Arbeitszeit
gespeichert wird · **Zeitbox:** eine Sitzung · **Grundlage:** D-217, D-199, TL-Review zu #42. Keine Migration, keine
Änderung an der Schnittstelle.

### Umfang

1. **App: schon gelesene Karten nicht verlieren.** Heute verwirft Android beim Verlassen der Scanansicht alle wartenden
   Karten und bittet um erneutes Anhalten (`RnNfcScanAdapter`, `finish`). Außerdem kann eine übergebene Karte ohne jeden
   Hinweis verschwinden, wenn die Ansicht schon zu ist (`OfflineCaptureCoordinator.listenForCards`, Prüfung `visible()`).
   - **Gelesen** heißt: Die Karte ist gemeldet, und ihr Nachweis ist ausgelesen oder wird nicht gebraucht. Diese Karten
     speichert die App nach dem Verlassen der Ansicht oder im Hintergrund der Reihe nach, jede mit der Uhrzeit ihres ersten
     Kontakts und mit denselben Regeln wie bei offener Ansicht (Prellen, Reihenfolge, Prüffall).
   - Nach dem Schließen nimmt der Leser keine neue Karte an und beginnt keine neue Verbindung zu einer Karte.
   - **Nur für dieselbe Anmeldung.** Nach Abmelden, Konto- oder Betriebswechsel, Sperre oder Beenden wird nichts mehr
     gespeichert. Abmelden wartet nicht auf die Warteschlange.
   - Das Speichern meldet zurück, ob es geklappt hat. Einmal am Ende: „1 Karte wurde noch erfasst.“ oder „2 Karten wurden
     noch erfasst.“, dazu „Den Stand siehst du unter „Erfassen“.“ Für nicht gespeicherte Karten bleibt der heutige Hinweis
     mit der richtigen Zahl. Keine Karte verschwindet ohne Hinweis. Keine Namen und keine Kartenkennung im Text.
   - **iPhone:** Prüfen, ob eine fertig gelesene Karte nach dem Schließen gespeichert wird. Wenn ja, nur ein Test; wenn
     nein, gleich beheben.
2. **Portal: Rückfrage vor dem Monatsabschluss.** „Monat abschließen“ öffnet einen Dialog (`MobileSheet` mit
   `safeConfirmation`, wie beim Löschen einer Zeit). Er nennt den Monat und sagt: gilt für den ganzen Betrieb, danach ändern
   nur Administratoren mit Grund, der Monat lässt sich nicht wieder öffnen. Beim ersten Abschluss zusätzlich: gilt auch für
   alle früheren Monate. Überschneidungen stehen mit Namen darin. Knöpfe „Abbrechen“ (hat den Fokus) und „Endgültig
   abschließen“. Erst dieser Knopf sendet den Auftrag, genau einmal, mit der gesehenen Fassung der Überschneidungen. Hat sie
   sich geändert, schließt der Dialog, der Monat bleibt offen und der heutige Hinweis erscheint. Monatswechsel und Escape
   schließen ohne Auftrag.
3. **App: Pflichtgrund.** Antwortet der Server beim Ändern, Nachtragen oder Löschen mit `reason_required`, heißt das Feld ab
   dann „Grund der Änderung (Pflicht)“ bzw. „Grund (Pflicht)“, ist wirklich Pflicht und auch bei eigenen Zeiten sichtbar.
   Eingaben bleiben, das zweite Speichern mit Grund gelingt (`TimeEditingControls.tsx`, `TimeVoidControls.tsx`). Das Portal
   macht das über `useClosedMonth` schon richtig und bleibt unverändert.
4. **Dependabot:** `.github/dependabot.yml` schlägt keine großen Versionssprünge mehr vor (npm, Docker, Compose) und lässt
   `expo`, `expo-*`, `react`, `react-dom` und `react-native*` ganz aus; die kommen mit dem Expo-Paket. Anlass: Der erste Lauf
   schlug PostgreSQL 18 und Node 26 vor. PostgreSQL 18 kann das Datenverzeichnis von 17 nicht lesen. Die offenen Vorschläge
   nicht mergen und nicht schließen, nur im Bericht nennen.
5. **Unterlagen:** CHANGELOG (den Satz zum Schließen des Kartenlesers ersetzen), DEPLOY.md: „Danach: App-Builds“ ohne den
   erledigten Punkt „freiwillig“, Monatsabschluss mit Rückfrage, Geräteprüfung unten.

### Belege

- **Angriffsbeispiel als Pflichttest:** Person A hält zwei Karten an, die erste speichert noch. A verlässt die Ansicht und
  meldet sich ab, Person B meldet sich an. Die zweite Karte wird weder für A noch für B gespeichert. Dasselbe mit einem
  anderen Betrieb.
- Tests für: Ansicht verlassen mit keiner, einer und zwei wartenden Karten; App im Hintergrund; Speichern scheitert; Nachweis
  noch nicht ausgelesen; Uhrzeiten und Reihenfolge; Übergabe, während eine Systemmitteilung noch speichert.
- Portal: Abbrechen, Escape, Doppelklick, Monatswechsel, geänderte Überschneidungen, erster Abschluss. Browserszene des
  Dialogs hell und dunkel, breit und schmal.
- App: `reason_required` bei fremder und eigener Zeit, beim Löschen, danach erfolgreiches Speichern.
- Schwächungsproben, je einzeln, Tests rot: Prüfung der Anmeldung entfernt; Uhrzeit beim Speichern statt beim Kontakt; Dialog
  sendet schon beim Öffnen; Feld bleibt freiwillig; große Versionssprünge erlaubt.
- Unabhängiges Review vor dem Bericht (höchstens zwei Runden), CI grün. Prüfnachweise auch unter `.t185-review/` im
  Hauptordner.

**Geräteprüfung des PO** (in DEPLOY.md, gemeinsamer Test-Build): am Android zwei Karten schnell nacheinander anhalten und sofort
auf „Zeiten“ wechseln. Es erscheint der Hinweis, und beide Erfassungen stehen mit der richtigen Uhrzeit da.

### Nicht-Ziele und Git

Nichts unter `ADO/`, keine Änderung an `AGENTS.md` und `acceptance.yml`. Keine Rechte, Rollen oder Regeln des Abschlusses ändern.
Keine neue Abhängigkeit, nichts installieren außer `npm ci` im eigenen Worktree, keine Image-Pulls, kein manueller Workflow-Start,
kein Deploy, kein EAS-Build, keine Geheimnisse lesen. Eigener Worktree und Zweig `task/t185`, PR gegen `main`, nicht mergen.
Bericht nach AGENTS 8 mit Kopf-SHA, PR-Nummer, CI-Lauf, Testzahlen vorher und nachher.

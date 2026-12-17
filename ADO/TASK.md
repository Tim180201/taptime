# Aktuelle Aufgaben

> **Stand 17.12.2026:** T-073d ist gemergt (#35); seine und die früheren Briefe stehen in `git log -p -- ADO/TASK.md`.
> Zwei Aufgaben laufen parallel, jede in eigenem Worktree und Chat: T-174 (Zeiteingabe) und T-176 (Android nativ in
> der CI). Der gemeinsame Deploy (D-208) steht noch aus; danach folgt der gemeinsame Test-Build für den PO.

## T-174 · Zeiteingabe beim Ändern und Nachtragen

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Sichtbare Eingabe in App und Portal, kein Server, keine
Änderung an Regeln oder Belegen · **Zeitbox:** zwei Sitzungen. Kein Gerätetest durch Development; der PO prüft im
gemeinsamen Test-Build. Parallel laufen T-073d (iPhone-Steuerung) und T-176 (CI): andere Dateien, aber
`CHANGELOG.md` und `infrastructure/DEPLOY.md` beim Merge angleichen.

**Ziel (Wunsch des PO):** Uhrzeiten beim Ändern, Nachtragen und Prüfen gibt man überall mit demselben Bauteil ein,
schnell mit der Zifferntastatur oder mit Rädchen wie beim Wecker. Es ersetzt die freien Felder „Von (HH:MM)“ und
„Bis (HH:MM)“ in der App und die Zeitfelder im Portal.

### Umfang

1. **Anzeige:** groß „07 : 30“, leer „-- : --“. Antippen oder Fokus öffnet die Zifferntastatur (App
   `keyboardType="number-pad"`, Portal `inputmode="numeric"`). Darunter zwei Rädchen (Stunden 00 bis 23, Minuten 00
   bis 59, Schritt eine Minute, im Kreis laufend), beides immer gleich.
2. **Tippen:** Das Format ist vorgegeben. Nach zwei Ziffern springt die Eingabe zu den Minuten. Eine erste
   Stundenziffer 3 bis 9 ergibt sofort 03 bis 09 und springt; nach einer 2 sind nur 0 bis 3 möglich. Minuten: erste
   Ziffer 6 bis 9 ergibt 06 bis 09. Löschen springt von den Minuten zurück zu den Stunden. Ungültige Ziffern werden
   nicht übernommen, ohne Fehlermeldung.
3. **Rädchen:** Drehen setzt den Wert sofort, die große Anzeige folgt. Im Portal zusätzlich Pfeil hoch und runter am
   fokussierten Teil und das Mausrad über dem Rädchen; Tab wechselt zwischen Stunden und Minuten und dann zum
   nächsten Feld, Enter wie heute (`advanceTimeField`).
4. **Gleiches Verhalten, zwei Umsetzungen:** Die reine Logik (Ziffern, Sprung, Grenzen, Kreislauf) liegt einmal
   in einem gemeinsamen Paket und wird dort getestet; App (React Native) und Portal (React) nutzen sie. Keine neue
   Abhängigkeit: Rädchen selbst bauen (App etwa `ScrollView` mit Einrasten, Portal eigene Liste).
5. **Ersetzen:** App `TimeEditingControls` (Ändern, Nachtragen, Beenden); Portal `TimeFields` (Ändern, Nachtragen,
   Beenden und „Zeiten prüfen“). Alles Übrige bleibt: Pflichtfelder, gesperrter Zustand, Hinweis bei der
   Zeitumstellung (`parseEditedZonedMinute`), Prüfung der Dauer, „endet am nächsten Tag“, unveränderte Grenzen
   behalten ihren ursprünglichen Zeitpunkt (`resolveTimeFields`). Datumsfelder bleiben, wie sie sind.
6. **Barrierefreiheit:** App `accessibilityRole="adjustable"` mit Erhöhen und Verringern, Vorlesen „Beginn, 7 Uhr
   30“; Portal `role="spinbutton"` je Teil mit `aria-valuenow`, `aria-valuemin`, `aria-valuemax` und
   `aria-valuetext`. Die bestehenden Layout- und Zugänglichkeitsprüfungen im Browser bleiben grün, auch bei der
   kleinsten geprüften Breite; das Bauteil kommt in diese Prüfungen.
7. **Unterlagen:** `infrastructure/DEPLOY.md` mit der Geräteprüfung (unten), CHANGELOG ein Eintrag.

### Belege

- Logik: alle Regeln aus Punkt 2 und 3, Grenzen und Kreislauf (23 → 00, 00 → 59 rückwärts).
- App und Portal: Tippen, Sprung, Löschen, Rädchen und Anzeige gleich; Pfeiltasten und Mausrad im Portal; leer,
  gesperrt, Fehlerhinweis bei der Zeitumstellung; Speichern ergibt genau dieselben Zeitpunkte wie bisher (auch über
  Mitternacht und an den Tagen der Zeitumstellung); unveränderte Grenzen behalten Sekunden und Faltung.
- Schwächungsproben, je einzeln → Tests rot: kein Sprung nach zwei Ziffern; Rädchen und Anzeige nicht gleich; 24
  als Stunde angenommen; Hinweis bei der Zeitumstellung entfernt; Pfeiltaste im Portal ohne Wirkung.
- Vor dem App-Build blockiert auch ein sichtbarer P2 (D-199). Unabhängiges Review durch den Zweitprüfer vor dem
  Bericht; CI grün. Prüfnachweise (auch `gh pr checks`) zusätzlich im Hauptordner unter `.t174-review/` ablegen.

**Geräteprüfung des PO** (in DEPLOY.md, gemeinsamer Test-Build und Portal): In der App eine Zeit nachtragen, eine
ändern und eine laufende beenden, je einmal nur getippt und einmal nur mit Rädchen; im Portal dasselbe mit Tastatur,
Pfeiltasten und Mausrad, dazu ein Prüffall unter „Zeiten prüfen“. Die gespeicherten Zeiten stimmen.

### Nicht-Ziele und Git

Keine Änderung an Datumsfeldern, Regeln, Prüffällen oder Server. Keine neue Abhängigkeit, nichts installieren,
keine Image-Pulls, kein manueller Workflow-Start, kein Deploy, kein EAS-Build. `/opt/taptime/.env` nie lesen.
`acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen. Eigener Worktree und Branch `task/t174`, PR
gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen je Workspace vorher und nachher,
Belege, Ergebnis des Zweitprüfers.

## T-176 · Android nativ in der CI bauen

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig bis mittel. Nur CI, keine Änderung an App oder
Server · **Zeitbox:** eine Sitzung. Parallel laufen T-073d und T-174: andere Dateien, `CHANGELOG.md` beim Merge
angleichen.

**Ziel:** Fehler im nativen Android-Code fallen in der CI auf, nicht erst im EAS-Build. Heute baut die CI Android nur
als JS-Bündel (`expo export`, BEKANNTE T-073b Teil 2). Nativ geändert wurden zuletzt Kotlin (Intent-Annahme),
`withPrivateNfcManager` (umgeleitete Gradle-Quelle), `withNfcTagDispatch` (Manifest-Filter).

### Umfang

1. **Neuer Job in `.github/workflows/ci.yml`**, `ubuntu-24.04` wie die anderen: `npm ci`, im Ordner `apps/mobile`
   `npx expo prebuild --platform android --no-install` mit derselben Konfiguration wie der EAS-Build (Variante wie
   im Profil `production-validation`), dann Gradle mit dem Release-Variant und dem Debug-Schlüssel der Vorlage, ohne
   Geheimnisse. Danach `scripts/verifyOfflineStorageAndroidBoundary.mjs` auf dem zusammengeführten Manifest und eine
   Prüfung, dass das zusammengeführte Manifest den Filter `vnd.android.nfc://ext/taptura.de:t` und die
   `https://…/tag`-Filter enthält.
2. **Nur wenn nötig bauen:** Der Job startet immer und meldet immer ein Ergebnis (wichtig für T-155), baut aber nur,
   wenn sich `apps/mobile`, `shared`, die Pakete der App (wie in `buildProductionValidationAndroid.mjs`),
   `package.json`, `package-lock.json` oder die CI-Datei selbst geändert haben. Bei Pushes auf `main` und bei Pull
   Requests gegen den passenden Vergleichsstand; im Zweifel bauen.
3. **Werkzeuge:** Java und Android-SDK aus dem Runner-Abbild. Keine neue Fremd-Action; ist eine unvermeidbar, nur
   `actions/*`, auf den vollständigen Commit-SHA festgelegt und im Bericht begründet. Zunächst kein Cache; Dauer
   messen. Zeitgrenze für den Job 30 Minuten.
4. **Sicherheit:** `permissions: contents: read` wie heute, `persist-credentials: false`, kein Geheimnis, keine
   Artefakte hochladen.
5. **Unterlagen:** CHANGELOG nur, falls der Abschnitt für Entwickler das vorsieht. Den Eintrag in BEKANNTE passt
   der TL nach dem Merge an.

### Belege

- PR-CI: Der neue Job ist grün und baut wirklich (Gradle-Ausgabe, Dauer). Die Entscheidung „bauen oder nicht“ liegt
  in einem kleinen Skript mit Tests (welche Pfade bauen, welche nicht, Push auf `main`, Pull Request, fehlender
  Vergleichsstand → bauen); kein zusätzlicher CI-Lauf nur dafür.
- Rot-Beweis im PR: ein vorübergehender Commit mit einem absichtlichen Kotlin-Fehler in
  `modules/taptime-nfc-ingress` macht genau diesen Job rot; danach zurücknehmen. Ebenso einmal ein fehlender
  Manifest-Filter (Prüfung rot). Beide Läufe im Bericht nennen.
- Kosten: gemessene Minuten je Lauf mit und ohne Bau; Schätzung je Monat bei heutiger Zahl an Läufen; falls über
  15 Minuten je Bau, einen Vorschlag für einen Cache mit Abwägung nennen, nicht einbauen.
- Unabhängiges Review durch den Zweitprüfer vor dem Bericht; CI grün. Prüfnachweise (auch `gh pr checks`)
  zusätzlich im Hauptordner unter `.t176-review/` ablegen.

### Nicht-Ziele und Git

Kein iOS-Build (bleibt beim EAS-Build), keine Signatur mit echten Schlüsseln, keine Änderung an App, Server oder
Image-Workflow. Keine neue Abhängigkeit, nichts installieren, keine Image-Pulls, kein manueller Workflow-Start, kein
Deploy, kein EAS-Build. `acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen. Eigener Worktree und
Branch `task/t176`, PR gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Läufe (grün, rot und ohne Bau),
Dauer, Ergebnis des Zweitprüfers.

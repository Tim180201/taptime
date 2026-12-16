# Aktuelle Aufgabe

> **Stand 16.12.2026:** T-172 (#33) und T-073c (#34) sind gemergt; ihre Briefe stehen in den vorigen Fassungen dieser
> Datei (`git log -p -- ADO/TASK.md`). Der gemeinsame Deploy (Migrationen 079 bis 081, Server-Teil von T-073c) folgt
> unabhängig von dieser Aufgabe (D-208). Diese Datei enthält T-073d (D-202, Punkt 3), die letzte Stufe vor dem
> gemeinsamen Test-Build für den PO.

## T-073d · Knopf „Stempeln“ am iPhone

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Neue Steuerung in der vorhandenen Widget-Erweiterung,
nur iPhone, kein Server, keine Änderung an Belegen · **Zeitbox:** eine Sitzung. Kein Gerätetest durch Development; der
PO prüft im gemeinsamen Test-Build. Beginn von `main` nach dem Merge von T-073c.

**Ziel:** Ab iOS 18 gibt es den Knopf „Stempeln“ als Steuerung für Kontrollzentrum, Sperrbildschirm und Aktionstaste.
Ein Druck öffnet Taptura mit aktivem Leser; die Person hält nur noch die Karte an das iPhone.

### Umfang

1. **Steuerung:** Ein `ControlWidget` mit `ControlWidgetButton` „Stempeln“ in der vorhandenen Erweiterung
   (`modules/taptime-lock-screen/widget`, `TapTimeWidgetBundle`), nur ab iOS 18 (`if #available`); die App selbst
   bleibt bei iOS 16.4. Symbol aus SF Symbols oder ein eigenes Taptura-Symbol, kein fremdes Markenzeichen. In den
   Einstellungen der Aktionstaste und in der Galerie des Kontrollzentrums heißt sie „Stempeln“ mit dem App-Namen.
2. **Öffnen:** Die Steuerung startet eine App-Intent, die Taptura in den Vordergrund holt (`openAppWhenRun` oder das
   für iOS 18 vorgesehene Muster) und eine interne Adresse des jeweiligen Schemas übergibt, nach dem Muster von
   `isLockScreenCaptureLink` (etwa `<schema>://lock-screen/stempeln`). Ist das iPhone gesperrt, verlangt iOS zuerst das
   Entsperren. Ein Kaltstart im Hintergrund startet React nicht (`TapTimeForegroundLaunch`).
3. **In der App:** Die Adresse öffnet „Erfassen“ und startet den Leser genau einmal, unabhängig von „Beim Öffnen
   direkt scannen“. Dafür die Leseanfrage aus T-073c in `CardOpening` nutzen (`requestedRead`: Wechsel zu „Erfassen“,
   Warten auf die Erneuerung der Freigabe, genau ein Start, kein zweiter Leser während eines Scans, verfällt bei
   Kontowechsel, Hintergrund oder Verlassen der Ansicht), keinen zweiten Weg bauen. Kein Start parallel zu einer
   Karten-Adresse; nach Abbrechen kein Neustart. Die Erfassung ist eine gewöhnliche mit Seriennummer und Nachweis, auch
   ohne Netz, mit der Bestätigung aus T-172. Ist niemand angemeldet, zeigt die App die Anmeldung und startet keinen
   Leser. Läuft gerade eine Einrichtung in „Karten“, bleibt sie unberührt: kein Wechsel, kein Leser.
4. **Diagnose:** In „Übertragung“ eine Zeile wie beim Sperrbildschirm-Tipp (Zeitpunkt, Aufruf angekommen, Ergebnis),
   ohne Inhalte, UID oder Nachweis.
5. **Unterlagen:** `infrastructure/DEPLOY.md` mit der Geräteprüfung (unten), angehängt an die Geräteprüfung nach
   T-073d; CHANGELOG ein Eintrag.

### Belege

- Konfigurationstest: Die Erweiterung enthält die Steuerung nur hinter `iOS 18`, die Ziele der Erweiterung und der
  App bleiben bei iOS 16.4, die Adresse passt je Variante zum Schema.
- Tests der App: Adresse öffnet „Erfassen“ und startet den Leser genau einmal; nicht während einer Einrichtung, nicht
  ohne Anmeldung, nicht parallel zu einer Karten-Adresse oder einem laufenden Leser; „Beim Öffnen direkt scannen“ aus
  ändert daran nichts; Abbrechen ohne Neustart; Kalt- und Warmstart.
- iOS-Projekt lokal kompilieren, wenn Xcode vorhanden ist und das ohne Installation geht; sonst im Bericht sagen,
  dass erst der EAS-Build kompiliert.
- Schwächungsproben, je einzeln → Tests rot: zweiter Leserstart; Leserstart während einer Einrichtung; Leserstart
  ohne Anmeldung; eigener Leserstart an `requestedRead` vorbei.
- Vor dem App-Build blockiert auch ein sichtbarer P2 (D-199). Unabhängiges Review durch den Zweitprüfer vor dem
  Bericht; CI grün. Prüfnachweise (auch `gh pr checks`) zusätzlich im Hauptordner unter `.t073d-review/` ablegen.

**Geräteprüfung des PO** (in DEPLOY.md, mit dem gemeinsamen Test-Build, iPhone mit iOS 18 oder neuer): „Stempeln“ ins
Kontrollzentrum und auf den Sperrbildschirm legen, wenn vorhanden auf die Aktionstaste. Je einmal drücken, entsperren,
Karte halten → gestempelt mit Bestätigung. Einmal das Lesefenster abbrechen → kein neues Fenster. Einmal ohne Netz →
gestempelt, oben rechts erst nach zehn Sekunden gelb. Einmal abgemeldet → Anmeldung, kein Lesefenster.

### Nicht-Ziele und Git

Keine Kurzbefehle-Automation mit NFC (D-202), keine Kachel für Android, keine Änderung an Live-Aktivität,
Sperrbildschirm-Aktionen, Erfassungsregeln oder Server. Keine neue Abhängigkeit, nichts installieren, keine
Image-Pulls, kein manueller Workflow-Start, kein Deploy, kein EAS-Build, keine Aktionen im Apple-Konto.
`/opt/taptime/.env` nie lesen. `acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen. Eigener Worktree
und Branch `task/t073d`, PR gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen je
Workspace vorher und nachher, Belege, Ergebnis des Zweitprüfers, ob lokal kompiliert wurde.

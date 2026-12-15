# Aktuelle Aufgabe

> **Stand 15.12.2026:** T-073b Teil 2 ist gemergt (#32), T-172 ist bei Development; die Briefe stehen in den vorigen
> Fassungen dieser Datei (`git log -p -- ADO/TASK.md`). Diese Datei enthält T-073c. Format, Schlüssel und Regeln:
> ADR-0026, D-201, D-202, D-205, D-206. Danach folgt T-073d, dann der gemeinsame Test-Build für den PO.

## T-073c · Stempeln mit Nachweis, iPhone über die Mitteilung

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Erfassungsweg auf beiden Plattformen, Nachweis im
Beleg, neue Server-Route, Universal Link · **Zeitbox:** zwei bis drei Sitzungen. Kein Gerätetest durch Development;
der PO prüft im gemeinsamen Test-Build. Beginn von `main`, sobald T-172 gemergt ist. Wer früher beginnt, baut zuerst
Server-Route und Plattform-Anbindung und schließt die Anzeige erst nach dem Merge von T-172 an.

**Ziel:** Jede Erfassung mit einer SUN-Karte schickt den Nachweis (`k`, `e`, `c`) mit. Android: Karte ans Handy, auch
bei geschlossener App, und nur Taptura meldet sich. iPhone: Karte ans entsperrte iPhone, Tipp auf die Mitteilung,
Taptura stempelt direkt. Gewöhnliche UID-Karten funktionieren unverändert.

### Umfang

1. **Nachweis lesen und mitschicken, auf allen Wegen.** Die geöffnete App liest auf Android und iPhone in derselben
   Berührung die Seriennummer und den zweiten Datensatz (bei 424-Karten über den Weg aus T-073b Teil 2). Der Nachweis
   wird streng geprüft wie auf dem Server (`k` Zahl, `e` 32 und `c` 16 Hex in Großbuchstaben); nur ein gültig
   geformter geht mit. Online über `SUN_LIFECYCLE_PATH` (`/v2/lifecycle-events`), ohne Netz mit der Erfassung
   gespeichert und über `SUN_OFFLINE_LIFECYCLE_PATH` (`/v6/lifecycle-events/offline`) gesendet. Der Nachweis gehört
   zum Beleg: Wiederholungen, Neustart und Wiederherstellung schicken ihn unverändert. Ändert sich das lokale Schema,
   dann mit Migration und Tests wie bei Schema 11. Karten ohne Nachweis verhalten sich wie heute.
2. **Android bei geschlossener App.** Neuer Filter `NDEF_DISCOVERED` für `vnd.android.nfc://ext/taptura.de:t` in
   `withNfcTagDispatch` (mit dessen strenger Prüfung); `TapTimeNfcIngress` übernimmt aus dem Intent Seriennummer
   und Nachweis aus dem zweiten Datensatz und entfernt die Extras wie heute. Die Filter für `https://…/tag` bleiben
   für die alten Karten. Kein AAR.
3. **iPhone über die Mitteilung, mit Netz.** `associatedDomains` mit `applinks:taptura.de`; die Datei
   `https://taptura.de/.well-known/apple-app-site-association` (JSON, ohne Weiterleitung, `application/json`,
   öffentlich vor dem Passwort der Startseite) erlaubt nur den Pfad `/tag` für `<Team-ID>.com.tim180201.mobile`. Die
   Team-ID ist nicht geheim und kommt vom PO. Öffnet die Adresse Taptura, erkennt der Server die Karte aus dem Nachweis
   (Punkt 5); danach läuft eine gewöhnliche Erfassung mit Nachweis und der Bestätigung aus T-172. Ist niemand
   angemeldet, zeigt die App die Anmeldung, verwirft die Adresse und sagt ruhig „Melde dich an und halte die Karte
   dann noch einmal an dein iPhone.“ Jede Adresse wird genau einmal verarbeitet (Merkliste auf dem Gerät, etwa die
   letzten 100 für 24 Stunden); ein zweites Öffnen zeigt neutral „Schon erfasst. Es hat sich nichts geändert.“, ohne
   Anfrage. Erfassungszeit ist der Moment der Verarbeitung (Grenze in ADR-0026). Das Öffnen über die Adresse startet
   nie zusätzlich den Leser.
4. **iPhone ohne Netz (D-206).** Scheitert das Erkennen der Karte am Netz oder bleibt die Antwort länger als drei
   Sekunden aus, zeigt die App „Kein Netz. Halte die Karte noch einmal kurz an dein iPhone.“ und startet den Leser
   genau einmal. Diese zweite Berührung ist eine gewöhnliche Erfassung mit Seriennummer und Nachweis, auch ohne Netz.
   Der Nachweis aus der Adresse wird nicht gespeichert. Ein Serverfehler führt zum selben Weg; eine Antwort wie
   „Karte nicht zugeordnet“ zeigt das Problem. Kein Lese-Schlüssel auf dem Gerät.
5. **Server: Karte aus dem Nachweis erkennen.** Neue Route `POST /v3/scan-context/resolve` mit `organizationId` und
   `sunProof`: `e` mit dem META-Schlüssel der Fassung entschlüsseln, UID wie bei `/v2/scan-context/resolve` im
   Betrieb des angemeldeten Akteurs auflösen, gleiche Antworten wie v2. Nur lesen: kein Zähler, keine Entscheidung
   über die Signatur (das bleibt bei der Erfassung). Eine UID aus einem anderen Betrieb ergibt dieselbe Antwort wie
   eine unbekannte. Fehlende Schlüssel, unbekannte Fassung und falsche Form mit klaren Codes nach dem Muster der
   Nachbarrouten; Begrenzung der Anfragen wie bei v2. Den Nachweis nie protokollieren. README der API ergänzen.
6. **„Beim Öffnen direkt scannen“ (D-202).** Einstellung je Person auf dem Gerät, bei den übrigen Einstellungen der
   App; Vorgabe an für Mitarbeiter, aus für Standortleitung und Administrator. iPhone: Kommt die Erfassen-Ansicht in
   den Vordergrund (Start oder Rückkehr) und wird keine Adresse verarbeitet, startet der Leser einmal von selbst;
   nach Abbrechen erst beim nächsten Öffnen wieder. Android: Die Erfassen-Ansicht liest Karten, solange sie sichtbar
   ist, ohne Tipp auf den Kreis. Nie in „Karten“ (Einrichten).
7. **Portal:** Die fünf SUN-Gründe unter „Zeiten prüfen“ nennen Person und Zeitpunkt der Erfassung und in einfachen
   Worten, was zu prüfen ist, ohne den Nachweis selbst (BEKANNTE, T-073a).
8. **Datenschutz:** Kein Nachweis, keine Adresse und keine UID in Logs, Absturzberichten, Diagnosen oder Anzeigen.
9. **Unterlagen:** README der API; `infrastructure/DEPLOY.md` mit der Geräteprüfung (unten) und dem Hinweis, dass EAS
   beim ersten Build mit `associatedDomains` die Fähigkeit im Apple-Konto abgleicht (der PO bestätigt im Terminal).
   Ändert sich das Inventar der Betriebsdateien, nennt DEPLOY.md den Konsolenschritt für den Deploy-Controller;
   Development sagt im Bericht ausdrücklich, ob er nötig ist. CHANGELOG: ein Eintrag.

### Belege

- Nachweis: Form gültig und ungültig (Länge, Kleinbuchstaben, fehlend, `k` keine Zahl); unverändert bei
  Wiederholung, Neustart, Warteschlange und Wiederherstellung; UID-Karten unverändert.
- Android: Manifest-Test (Filter für den eigenen Typ vorhanden, `https`-Filter bleiben, kein AAR); Ingress-Test mit
  NDEF-Nachricht (Nachweis übernommen, Extras entfernt).
- iPhone: Konfigurationstest für `associatedDomains` (wie bei T-104c); Test der AASA-Auslieferung (Inhalt, Typ, keine
  Weiterleitung, ohne Passwort erreichbar). Adresse: online genau eine Erfassung; zweites Öffnen ohne Anfrage;
  nicht angemeldet; ohne Netz und bei Serverfehler startet der Leser genau einmal; „Karte nicht zugeordnet“.
- Server-Route mit echtem PostgreSQL: eigener Betrieb, fremder Betrieb mit derselben UID, falsche Form, unbekannte
  Fassung, fehlende Schlüssel; kein Zähler verbraucht (dieselbe Adresse danach als Erfassung angenommen); Rechte
  wie v2; kein Nachweis im Log. Ende zu Ende im Testaufbau: Erfassung mit Nachweis über v2 und v6 angenommen, Zähler
  gespeichert; dieselbe Adresse erneut → Prüffall.
- Einstellung: Vorgaben je Rolle; Leser startet am iPhone einmal je Öffnen und nie beim Öffnen über eine Adresse;
  Android liest nur in der Erfassen-Ansicht.
- Portaltexte der fünf Gründe (Test).
- Schwächungsproben, je einzeln → Tests rot: Merkliste aus; Leser startet beim Öffnen über eine Adresse; Nachweis
  fehlt bei der Wiederholung; Auflösung über den Betrieb hinweg; Auflösung verbraucht den Zähler.
- Vor dem App-Build blockiert auch ein sichtbarer P2 (D-199). Unabhängiges Review durch den Zweitprüfer vor dem
  Bericht; CI grün.

**Geräteprüfung des PO** (in DEPLOY.md, mit dem gemeinsamen Test-Build und den zwei Testkarten aus T-073b Teil 2):
Android 15, wenn möglich 16 oder 17: App geschlossen, Karte ans Handy → nur Taptura, Zeit gestempelt; App offen →
gestempelt. iPhone auf dem Home-Bildschirm: Karte ans iPhone → Mitteilung → Tipp → gestempelt mit Bestätigung.
iPhone ohne Netz (WLAN und Mobilfunk aus, nicht Flugmodus): Hinweis und zweite Berührung, danach gestempelt. Eine alte
UID-Karte funktioniert weiter. „Zeiten prüfen“ zeigt bei normalen Erfassungen keinen Prüffall.

### Nicht-Ziele und Git

Kein Knopf „Stempeln“ (T-073d), keine Zeiteingabe (T-174), kein Zurücksetzen von Karten, keine fertig eingerichteten
Karten (T-175), kein META-Schlüssel auf dem Gerät (D-206). Keine neue Abhängigkeit, nichts installieren, keine
Image-Pulls, kein manueller Workflow-Start, kein Deploy, kein EAS-Build, keine Aktionen im Apple-Konto.
`/opt/taptime/.env` nie lesen. `acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen. Eigener Worktree
und Branch `task/t073c`, PR gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen je
Workspace vorher und nachher, Belege, Ergebnis des Zweitprüfers, ob ein Konsolenschritt für den Deploy nötig ist.

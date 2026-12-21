# Aktuelle Aufgabe

> **Stand 21.12.2026:** T-177 (#39), T-162 mit T-153 (#40) und T-161b (#41) sind gemergt; die früheren Briefe stehen in
> `git log -p -- ADO/TASK.md`. T-179 bis T-185 baut das Team der Company AI Platform auf eigenen lokalen Zweigen (D-210).

## T-179 · Richtige Zeiten in der App

**Für:** Development (Astra, Extra High) · **Risiko:** hoch, Erfassung und Offline-Speicher · **Zeitbox:** eine Sitzung ·
**Zweig:** `engineering/t179`, Ausgangsstand `a450b2d`. Vorher lesen: `AGENTS.md`, `ADO/ARCHITECTURE.md`, D-112, D-117,
D-122, D-158 und D-203.

**Ziel:** Die App speichert die Uhrzeit, zu der die Person gehandelt hat, und verliert keine Handlung. Vier Funde, nur gelesen und
nicht nachgestellt. Weise jeden zuerst mit einem roten Test nach. Lässt sich ein Fund nicht nachstellen, ändere nichts
daran und berichte das.

1. **„Zeit beenden“ aus der Pause** (`apps/mobile/src/work/MobileWorkCoordinator.ts:420` und `:616`,
   `apps/mobile/src/offline/OfflineCaptureCoordinator.ts:1555`): Der Stopp steht bis zur Bestätigung des Pausenendes nur im
   Arbeitsspeicher und bekommt erst danach seine Uhrzeit. Soll: Zeitpunkt und ausstehender Stopp sind beim Drücken dauerhaft
   gespeichert. Die Reihenfolge aus D-117 bleibt. Tests: Antwort kommt 20 Minuten später; App wird dazwischen beendet;
   Pausenende wird abgelehnt; doppeltes Drücken; Kontowechsel (der Stopp gehört nur zum Konto, das gedrückt hat).
2. **Android, zweite Karte kurz nach der ersten** (`apps/mobile/src/nfc/RnNfcScanAdapter.ts:215` und `:229`): Eine andere Karte
   wird während der Verarbeitung still verworfen. Soll: Verschiedene Karten werden mit ihrer eigenen Uhrzeit der Reihe nach
   verarbeitet. Dieselbe Karte bleibt entprellt wie heute. Die Warteschlange ist begrenzt; was nicht mehr hineinpasst, wird
   der Person gemeldet.
3. **Handyuhr ohne Netz** (`apps/mobile/src/nfc/RnNfcScanAdapter.ts:85`, `apps/mobile/src/offline/OfflineCaptureCoordinator.ts:1419`,
   `clockProofIsConsistent` in `apps/backend-offline-sync/src/OfflineLifecycleIngestionCoordinator.ts`): Eine um bis zu fünf
   Minuten falsche Handyuhr verschiebt die Stempelung unbemerkt. Prüfe, ob die nachgerechnete Zeit aus Serverzeit und
   Laufzeituhr ohne Änderung am Belegformat genutzt werden kann, auch für installierte ältere Apps und den SUN-Nachweis.
   Geht das nur mit neuem Belegformat oder Migration, baue es nicht, sondern beschreibe den kleinsten sicheren Weg.
4. **iPhone** (`apps/mobile/src/nfc/IosNfcSession.ts:125`): Nutze den frühesten Zeitpunkt, den das System meldet. Test für den
   Wechsel um Mitternacht.

### Nicht-Ziele und Git

Keine neue Abhängigkeit, nichts herunterladen, keine Änderung unter `ADO/` oder an `AGENTS.md`, `acceptance.yml`. Kein Commit
und kein Push, das übernimmt der Technical Lead der Company AI Platform. Schema der Gerätedatenbank nur ändern, wenn es nicht anders geht; dann mit
Aufstiegspfad und Test von der heutigen Fassung. Keine neuen Texte ohne Not, Ton wie in der App. Nichts anfassen, was nicht
zu den vier Funden gehört. Nur Testdaten.

### Belege

- Typecheck und Tests von `@taptime/mobile`, `@taptime/core` und jedem weiteren berührten Workspace, Zahlen vorher und
  nachher. PostgreSQL läuft lokal auf Port 5432; lege bei Bedarf eine eigene Datenbank `taptime_t179` an und nutze keine andere.
- Schwächungsprobe je neuer Sperre oder Bedingung: einzeln entfernen, ein Test muss rot werden, danach zurücknehmen.
- Danach ein eigener kritischer Durchgang über den ganzen Diff: Datenverlust, Doppelbuchung, Kontowechsel, Neustart.
- `CHANGELOG.md`: eine Zeile je sichtbarer Änderung unter „Unveröffentlicht“, aus Nutzersicht, ohne Kennung.

Bericht (höchstens eine Seite, auf Deutsch): geänderte Dateien, je Fund Nachweis und Lösung, Testzahlen, Schwächungsproben,
ausgelassene Prüfungen mit Grund, offene Risiken, Schritte für die Prüfung am Gerät.

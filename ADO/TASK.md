# Aktuelle Aufgabe

> **Stand 15.12.2026:** T-073b Teil 2 (App) ist bei Development; sein Brief steht in der vorigen Fassung dieser Datei
> (`git log -p -- ADO/TASK.md`). Diese Datei enthält T-172 (D-203). Danach folgen T-073c und T-073d, dann ein
> gemeinsamer Test-Build für den PO, aus dem die Builds für die Stores werden.

## T-172 · Ruhige Erfassung in der App

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Sichtbar auf beiden Plattformen; berührt den Zeitplan
der Übertragung, nicht Belege, Warteschlange, lokales Schema oder Server · **Zeitbox:** zwei Sitzungen. Kein
Gerätetest durch Development; der PO prüft im gemeinsamen Test-Build.

**Ziel:** Nach jeder Erfassung sieht die Person nur den Erfolg und den neuen Zustand, online und ohne Netz gleich
(D-203). Gelb erscheint nur bei einem echten Problem. Die Anzeige oben rechts bleibt beim normalen Scannen ruhig. Nach
der Rückkehr des Netzes wird sofort übertragen.

### Umfang

1. **Ein Bestätigungsmoment je Erfassung.** Gilt für den Scan, die Knöpfe der laufenden Zeit („Zeit beenden“, „Pause
   starten“, „Pause beenden“) und „Manuell erfassen“. Online wartet die App höchstens 1,5 Sekunden auf die
   Entscheidung des Servers; der Text bleibt stehen, nur der Ring zeigt, dass die Karte erkannt ist. Kommt in dieser
   Zeit keine Entscheidung oder ist das Handy ohne Netz, folgt die Bestätigung, sobald die Erfassung sicher auf dem
   Handy liegt. Für dieselbe Erfassung danach kein zweiter Moment, keine zweite Vibration und kein neuer Text, auch
   wenn der Server später bestätigt; Uhr und Karte der laufenden Zeit aktualisieren sich still.
2. **Inhalt der Bestätigung.** Eine kurze Erfolgsanimation (grüner Ring, Haken, ein Puls; bei „Bewegung reduzieren“
   ohne Bewegung), eine Vibration, dann der neue Zustand: „Zeit läuft“ mit Arbeitsziel, „Pause läuft“, „Zeit beendet“
   mit Dauer, wenn der Server sie kennt, sonst mit Beginn und Ende. Ohne Entscheidung des Servers kommt der Zustand aus
   der vorläufigen Anzeige (D-159); ohne bestätigten Ausgangsstand lautet die Bestätigung „Erfasst“, ebenfalls grün.
   Die Bestätigung ist ein eigenes Bauteil, das T-073c (Tipp auf die Mitteilung) und T-073d (Knopf „Stempeln“) nutzen.
3. **Keine Übertragungstexte beim Erfassen.** In Scan-Ansicht, laufender Zeit und „Manuell erfassen“ entfallen unter
   anderem „GESPEICHERT“, „Sicher gespeichert, wird nachgereicht“, „Bereit für den nächsten Tap“, „Wird übertragen …“,
   „offline gespeichert“, „Sicher lokal gespeichert“, „Synchronisierung läuft“, „Scan wird sicher verarbeitet“ und die
   Zählung wartender Erfassungen bei „Offline bereit“. Knöpfe der laufenden Zeit, die wegen einer wartenden Erfassung
   gesperrt sind, bleiben an ihrem Platz; der Grund erscheint erst beim Antippen kurz als Hinweis. Der Knopf
   „Unveränderte Daten erneut senden“ und die Scan-Zustände `retry_pending` und `submitting` entfallen (heute nirgends
   erzeugt). Erklärende Texte in „Meine Zeiten“ und „Übertragung“ bleiben.
4. **Gelb nur bei echten Problemen.** Warn- und Fehlerfarbe nur für: Ablehnung durch den Server, Prüffall, Scan
   gescheitert (Karte nicht lesbar, NFC nicht verfügbar, Zuordnung nicht erreichbar, Speicher voll), Karte nicht
   zugeordnet, Sitzung ungültig, Aktualisierung nötig sowie angehaltene, geschützte oder nicht übertragene
   Erfassungen. Neutral ohne Gelb: Scan abgebrochen, keine Karte erkannt, doppelter Scan („Schon erfasst. Es hat sich
   nichts geändert.“). Weicht eine spätere Entscheidung des Servers von der Bestätigung ab, zeigt die Ansicht still den
   richtigen Zustand, und oben rechts wird sofort gelb.
5. **Ruhige Darstellung.** Keine springenden Texte oder Größen: Ring und Bereiche behalten Größe und Lage vor, während
   und nach der Bestätigung; Wechsel blenden weich über. Bildschirmleser hören je Erfassung genau eine Ansage.
6. **Anzeige oben rechts.** Grün, wenn alles angenommen ist. Neutral ohne Gelb, solange der Stand beim Start noch
   unbekannt ist oder eine Erfassung seit weniger als zehn Sekunden wartet. Gelb, wenn (a) die Warteschlange seit zehn
   Sekunden ununterbrochen nicht leer ist, gemessen ab dem Moment, in dem sie nicht mehr leer war, ab App-Start oder
   ab der Rückkehr in den Vordergrund; (b) ein Prüffall vorliegt; (c) eine Erfassung angehalten, geschützt oder nicht
   übertragen ist oder die App aktualisiert werden muss; (d) eine angenommene Erfassung seit 15 Minuten auf die
   externe Sicherung wartet, gemessen ab der ersten Beobachtung in diesem App-Lauf, ohne Änderung am lokalen Schema.
   Ein Zeitgeber wertet die Grenzen aus, auch wenn sich sonst nichts ändert.
7. **„Übertragung“.** Dort stehen die Einzelheiten in ruhigen Sätzen, etwa „1 Erfassung wartet. Sie bleibt sicher
   auf dem Handy und wird automatisch gesendet.“ und für (d) „Deine Zeiten sind beim Server. Die zusätzliche Sicherung
   dauert länger als üblich; deine Belege bleiben so lange auf dem Handy.“ Ein einziger Knopf „Jetzt senden“, nur wenn
   er sofort eine Anfrage startet: Erfassungen warten, keine Übertragung läuft, keine Wartezeit des Servers
   (`Retry-After`) ist offen, keine Aktualisierung nötig, kein Halt ohne Wiederholung, Netz laut Gerät vorhanden. Sonst
   ein Satz wie „Wird automatisch gesendet, sobald wieder Netz da ist.“ Nach dem Antippen verschwindet der Knopf bis
   zum Ende des Versuchs. Im Fall (d) kein Knopf.
8. **Sofort senden nach Netzrückkehr (Befund TL).** Nach dem ersten Auslöser eines App-Laufs setzen heute nur `manual`
   und `runtime_start` die eigenen Wartezeiten des Rückzugs zurück (`prepareDrain`); nach längerer Zeit ohne Netz kann
   der nächste Versuch bis zu fünf Minuten entfernt liegen (`OFFLINE_RETRY_CAP_MILLISECONDS`). Das ist die
   wahrscheinliche Ursache der langsamen Übertragung im Praxistest vom 11.12. Künftig setzen auch `network_hint` und
   `foreground` diese Wartezeiten zurück, höchstens einmal je zehn Sekunden; der Abgleich der externen Sicherung startet
   dann ebenfalls sofort. Eine Wartezeit des Servers bleibt in allen Fällen bestehen, auch bei „Jetzt senden“ (im
   Speicher genügt; nach einem Neustart gilt das heutige Verhalten). Development bestätigt im Bericht mit einem Test,
   dass dies die Beobachtung erklärt, oder nennt den anderen Befund.
9. **Sperrbildschirm** (iOS Live-Aktivität, Android-Mitteilung): Die Hinweise „wird gesichert“, „offline
   gespeichert“, „Wird übertragen …“ und „Wird gesendet …“ entfallen; es bleibt der Zustand. „Nicht gesendet · kein
   Netz“, „Noch nicht bestätigt“, „Bitte App öffnen“ und „Bitte App aktualisieren“ bleiben. Befehle und Logik bleiben
   unverändert.
10. **Unterlagen:** CHANGELOG ein Eintrag; in `infrastructure/DEPLOY.md` die Geräteprüfung des PO (unten).

### Belege

- Zustandstabelle im PR: jeder Zustand von Scan und Übertragung mit Farbe, Text und Ort; dieselbe Tabelle als Test.
- Tests mit gefälschter Uhr: ein Moment und eine Vibration je Erfassung (online schnell, online langsamer als
  1,5 Sekunden, ohne Netz, spätere Bestätigung, spätere Ablehnung); oben rechts bei 9,9 Sekunden neutral und bei zehn
  Sekunden gelb, nach der Rückkehr in den Vordergrund wieder zehn Sekunden Ruhe; Sicherung bei 14:59 Minuten neutral
  und bei 15:00 gelb; Prüffall sofort gelb.
- „Jetzt senden“: sichtbar genau in den genannten Fällen; ein Druck startet genau eine Anfrage; bei offener Wartezeit
  des Servers, laufender Übertragung oder fehlendem Netz nicht sichtbar.
- Netzrückkehr nach zehn Minuten ohne Netz mit mehreren Fehlversuchen: erste Anfrage innerhalb einer Sekunde;
  `Retry-After` des Servers bleibt eingehalten; höchstens ein Zurücksetzen je zehn Sekunden.
- Texte: keiner der entfallenen Übertragungstexte in Scan-Ansicht, laufender Zeit, „Manuell erfassen“ und
  Sperrbildschirm (Test der Texte, für Swift und Kotlin, soweit dort Tests bestehen).
- Ring und Bereiche: gleiche Größe vor, während und nach der Bestätigung (Layout-Test).
- Schwächungsproben, je einzeln → Tests rot: zweiter Moment bei später Bestätigung; Gelb vor zehn Sekunden; Gelb
  für die Sicherung vor 15 Minuten; Knopf trotz offener Wartezeit des Servers; kein Zurücksetzen bei Netzrückkehr;
  `Retry-After` beim Zurücksetzen übergangen.
- Unverändert grün: die Tests zu Warteschlange, Belegen, Wiederherstellung und Abmelden. Keine Änderung an
  Datenbankschema, Belegen oder Server.
- Vor dem App-Build blockiert auch ein sichtbarer P2 (D-199). Unabhängiges Review durch den Zweitprüfer vor dem
  Bericht; CI grün.

**Geräteprüfung des PO** (in DEPLOY.md, mit dem gemeinsamen Test-Build nach T-073d): auf Android und iPhone je online
und im Flugmodus Zeit starten, Pause starten und beenden, Zeit beenden. Dabei nur Bestätigung und Zustand, oben
rechts kein Gelb in den ersten zehn Sekunden. Flugmodus aus: die Erfassungen sind nach wenigen Sekunden angenommen,
oben rechts wieder grün.

### Nicht-Ziele und Git

Kein Erfassen mit Nachweis und kein Universal Link (T-073c), kein Knopf „Stempeln“ (T-073d), keine Zeiteingabe
(T-174). Keine Änderung an Belegen, Warteschlange, Reihenfolge, lokalem Schema oder Server. Keine neue Abhängigkeit,
nichts installieren, keine Image-Pulls, kein manueller Workflow-Start, kein Deploy, kein EAS-Build.
`/opt/taptime/.env` nie lesen. `acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen. Eigener Branch
`task/t172` von `main`, PR gegen `main`, nicht mergen. Überschneidet sich etwas mit dem offenen PR zu T-073b Teil 2,
erst nach dessen Merge angleichen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen je Workspace vorher und
nachher, Belege, Zustandstabelle, Ergebnis des Zweitprüfers.

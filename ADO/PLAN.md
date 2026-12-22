# Taptura — Plan bis zum ersten Kunden

> **One Tap. One Decision.** Jede Aufgabe unten muss diesem Ziel dienen.

**Team:** Tim (Product Owner) · Claude (Technical Lead) · Codex (Development)
**Leitentscheidung:** Erst das System vollständig fertig, dann Firma, Recht und Store (D-007), mit getrennten Uhren für
reine Wartezeiten (D-011). Grundlage: Anforderungsprüfung gegen den Code (D-012) und Code-Analyse 28.09. (D-103).
**Stand 21.12.2026:** Produktion und Auslieferungsstand siehe STATUS. Was ausgeliefert ist, steht in `CHANGELOG.md`.
Erledigte Aufgaben stehen in Git: die Tabelle bis 05.10. mit allen Begründungen in `git show 1043011:ADO/PLAN.md`, die
erledigten Zeilen bis T-140 in `git show b50e85a:ADO/PLAN.md`, bis T-158 in `git show a23e823:ADO/PLAN.md`, T-159a in
`git show 175c223:ADO/PLAN.md`, T-159b in `git show 14c8225:ADO/PLAN.md`, T-163 in `git show 9d2aef7:ADO/PLAN.md`,
T-164 in `git show 23352ba:ADO/PLAN.md`, T-167 in `git show 72c11f0:ADO/PLAN.md`, T-168 in
`git show c256132:ADO/PLAN.md`, T-169 in `git show e64dcaf:ADO/PLAN.md`, T-165 in
`git show 9113fa5:ADO/PLAN.md`, T-173 in `git show 3f4c2db:ADO/PLAN.md`.

---

## Bis zum Pilot

| | Aufgabe | Inhalt | Wer |
|---|---|---|---|
| **T-055e** | Nach dem Pilotstart: Vorbeugung und Automatik | Lease erst nach Archivnachweis (L1), Bewertungsfenster aus belegter Ausfallzeit (W1), signierte Entscheidungskette für eine automatische Wiederaufnahme (O2). Entwurf T-055 Teil 1, Abschnitt 5. | Codex |
| **T-150** | Strenge Zuordnung (Wunsch frogs, D-135, D-213) | T-150 ✓ auf `engineering/t150` (21.12., nicht gemergt), Migration 085: Schalter je Betrieb unter „Einrichtung → Kunden und Projekte“, aus als Voreinstellung, mit Protokoll. Beschäftigte sehen, suchen und erfassen dann nur Zugeordnetes, auch ohne Netz; Leitungen und Administratoren wie bisher. Die Karte eines nicht zugeordneten Kunden wird ein Prüffall. Offen: Antwort von frogs zur Vertretung. | Codex |
| **T-184** | Neue Seiten in der Browserprüfung | T-184 ✓ auf `engineering/t184` (21.12., nicht gemergt): zwölf Szenen für Monatsabschluss, veraltete Stände, Herbststunde, Personalnummer, strenge Zuordnung, Prüfgrund und Auffangseite; 841 Browserfälle grün. Dazu der an Migration 085 angepasste Wiederherstellungstest. | Codex |
| **T-151** | Gruppenstunden (Wunsch frogs) | Zuerst ein Entwurf wie bei T-055: mehrere Schüler an einer Stunde, die Lehrkraft zählt einmal, jeder Schüler einmal mit Gruppengröße. Taptura speichert die Fakten und rechnet keine Preise oder Löhne; das tun Lohnprogramm und Business Central über Lohnart und Artikel. Braucht die Antworten von frogs. | Codex |
| **T-152** | Monatsabschluss (D-211) | T-152 ✓ auf `engineering/t152` (21.12., nicht gemergt), Migration 082: Der Administrator schließt den Monat für den ganzen Betrieb unter „Lohnexport“, eine Sperre in der Datenbank für alle Schreibwege, Korrekturliste mit CSV, Hinweis auf Überschneidungen vor dem Export, zurückliegende Uhrzeiten auf der alten Stempel-Route werden Prüffall. Verbesserungsliste 16 und 22. Vor dem Deploy: Prüfungen mit Docker (CI) und die PO-Probe in DEPLOY.md. Antworten von frogs („Wer schließt wann ab?“) fehlen noch. | Codex |
| **T-153** | Betriebsskripte unter Ubuntu 26.04 | `timeout` aus uutils beendet mit `--kill-after` sofort hart (137 statt 124); `retention_command` anpassen (etwa `gnutimeout`) und die Betriebstests auf 26.04 laufen lassen. Vor einem Server-Upgrade und vor dem Ende des 24.04-Runners; nicht vor dem Pilot nötig. | Codex |
| **T-155** | `main` technisch schützen (D-167, Stufe 2) | Ein Sammel-Job in der CI als einzige Pflichtprüfung und eine Schutzregel für `main`: nur über Pull Request, nur mit grüner Prüfung. Für ein privates Repository braucht das einen bezahlten GitHub-Tarif (Freigabe PO). Dazu eine neue Vorlage für Pull Requests (die alte nennt archivierte Dateien), die offenen Dependabot-Vorschläge #5 und #7 prüfen, alte Zweige aufräumen. Die drei Teile der Layout-Prüfung gleichmäßiger verteilen: Einer braucht 8,5 Minuten, die anderen knapp 5, und dieser eine bestimmt die Wartezeit der CI. Das GHCR-Aufräumen wiederholt vorübergehende Fehler von GitHub (502, leere Antwort), statt den Image-Lauf rot zu beenden. Klein, vor dem Pilot. | Codex, PO |
| **T-157** | Inventur (Wunsch PO 01.12., Ziel und Regeln in D-180, Entscheidungen in D-181) — in Arbeit | Grundlage: Prüfbericht von Development vom 06.12. (34 Befunde) und Prüfung des TL. **Stufe 1:** T-157a ✓ Einstieg (README, Mitarbeit, Änderungsliste, Reste; auf main `a23e823`, #17); der TL schreibt ARCHITECTURE und die Coding Standards neu, kürzt DECISIONS und die internen Unterlagen auf den geltenden Stand und sortiert BEKANNTE, PLAN und die Rechtstexte. **Stufe 2, mechanisch und mit Beweis (gebaute Ausgabe und Testnamen gleich):** T-157b Formatierung, T-157c Kommentare, T-157d Dateinamen von Tests, Skripten und CI-Jobs. **Stufe 3:** T-157e Doppelungen im Code, T-157f Betriebs-Dokumente, README der Workspaces, Build-Anleitung und Verzeichnis der Datenbank-Funktionen, T-157g ✓ alter Produktname in allen Texten, mit Wächter in der CI (`d8e7b16`, #27). **Zwischen zwei Aufgaben:** `acceptance.yml` (60 Testnamen, drei Texte, vom PO freigegeben). Die Löschliste ist ausgeführt (07.12.: alte Zweige, Arbeitskopien, Build- und Prüfordner; Sicherung in `~/taptime-archiv/`). **Nach dem Pilotstart, nur mit Entscheidung des PO:** Importe über App-Grenzen, Aufteilen der großen Dateien. Dazu T-155. | Codex + TL |
| **T-159c** | Umzug, Stufe 3, nach dem Pilotstart | Die bisherigen Kundenadressen leiten auf die neuen weiter; die Status-Adresse des Image-Workflows zieht mit um. | Codex |
| **T-160** | Android-Kennung `de.taptura.app` (D-182, D-189) | T-160 ✓ Kennungen, Tests und Anleitung für den PO (`63664f0`, #20). PO: je Kennung den Schlüssel anlegen und den Fingerabdruck nennen (`assetlinks.json` ausgeliefert 09.12. mit `c2763f8`); nach dem Deploy von T-165 die Build-Nummer fortsetzen, dann die App-Builds für den Pilot; mit dem nächsten Deploy danach die Mindest-Builds anheben und „Online / vor Ort“ freigeben. Die alten Einträge in `assetlinks.json` bleiben, bis kein Gerät mehr eine App mit alter Kennung hat (D-119). Neue Karten mit `taptura.de` erst, wenn alle Geräte den neuen Build haben. iPhone bleibt. | Codex + PO |
| **T-161** | Website: neue Startseite (D-182, D-184, D-186 bis D-188) | Die Pflichtseiten sind seit 09.12. öffentlich (T-164). Die Startseite neu nach dem Entwurf, Fassung 14 (Artifact „Taptura Website – Entwurf“): Ablauf zum Selbst-Tippen, Funktionen in Reitern, White Label, Preisrechner, Fragen, Verweis ins Portal. T-161a ✓ Prüfbericht von Development (07.12., lokal in `.t161-review/`): Faktencheck jeder Aussage, zehn Änderungen, Bauplan in fünf Aufgaben. Gebaut wird zuerst die statische Seite hinter dem Passwort, dann die Interaktion. Der Brief verlangt einen Browser-Test, der jedes klickbare Element am großen Bildschirm und in Handy-Breite bedient, selbst gehostete Schriften und das Zeichen aus `shared/brand/mark.json`; Stempelpunkte und der Hell-/Dunkel-Schalter der alten Seite entfallen. Preise netto zzgl. 19 % USt. (D-198). Offen beim PO: Feinschliff der Texte. Öffentlich erst mit den Pflichtseiten. | TL + Codex |
| **T-162** | Kurzer Konsolenweg für eine Einstellung (Vorschlag TL 08.12.) | Ein root-Befehl aus dem Operations-Abbild ändert genau eine Zeile der `/opt/taptime/.env`: Name und neuer Wert als Argumente, nur für eine feste Liste nicht geheimer Einstellungen; Sicherungskopie, Zählung vorher und nachher, keine Ausgabe von Inhalten, Rücknahme bei Abweichung. Dazu in DEPLOY.md: der Name der Kopie im Passwortmanager und der Fall, in dem der PO eine nicht geheime Zeile dort von Hand nachziehen darf. Anlass: Die Einladungsadresse brauchte an der US-Konsole elf Zeilen und drei Anläufe (07. und 08.12.). Vor dem nächsten Eingriff an der Konsole. | Codex |
| **T-166** | Datenschutzerklärung: KI-Support mit Mistral (D-195) | Den freigegebenen Wortlaut aus Punkt 4 der Hinweise in `ADO/06_Recht/Datenschutzerklaerung.md` unverändert unter die Linie setzen (letzter Absatz von Abschnitt 4, Zeile in Abschnitt 11) und in `apps/landing-web/datenschutz.html` spiegeln, beides in einem PR: Der Browser-Test vergleicht Seite und Text Wort für Wort. `support@taptura.de` bleibt einfacher Text, kein Mail-Link (der Test zählt nur `kontakt@`). Start erst, wenn der TL der Company AI Platform C-015 (Schwärzung) und C-016 (Löschung im Postfach) fertig und getestet meldet; ausgeliefert vor der ersten echten Supportmail. | Codex + TL + PO |
| **T-170** | Schnittstelle „Taptura-Betrieb v1“ für den Leitstand der Company AI Platform (C-033) | Erst nach den Pilot-Aufgaben (PO 10.12.); bis dahin bei Taptura nichts bauen. Stufe 1: Routen, Maschinenzugang (Token auf dem Mac des PO erzeugt, bei Taptura nur Prüfwert, Wechsel mit höchstens 24 h Überlappung, Widerruf sofort), Vertragstests in der CI gegen Schemas und Beispiele der Company AI Platform (Variante B, keine Testinstanz), nur `dataset: synthetic`; `deployedAt` über den Deploy-Controller (Installation durch den PO an der Konsole). Vertrag v1 laut Antwort vom 10.12.: `syncBacklog` gestrichen, Kurz-Commit erlaubt, nicht erfasste Werte `null`. Vorher Route und Termin an den anderen TL melden. Brief folgt vom TL. | Codex |
| **T-073** | Fälschungssichere Karten NTAG 424 DNA, iPhone ohne geöffnete App (D-200, D-201, D-202, ADR-0026) — in Arbeit | T-073a ✓ SUN-Prüfung auf dem Server, Migration 078, `taptime-sun-keys` (#29, `484ae70`, ausgeliefert und Schlüssel angelegt 11.12.). T-073b Teil 1 ✓ Einrichten über den Server mit Betrieb in der Ableitung (D-205), Migration 080 (#31, Deploy zusammen mit T-173). T-073b Teil 2 ✓ App als Durchreiche (Android IsoDep, iPhone ISO 7816), Hinweis beim ersten Einrichten (D-204), Capability Container schreibgeschützt, entfernte Karten wieder einrichten, Migration 081 (#32). Geräteprüfung mit zwei Testkarten im gemeinsamen Test-Build nach T-073d (Wunsch des PO). T-073c ✓ Erfassen mit Nachweis auf Android und iPhone, Universal Link `/tag` mit Apple-Datei, Route `/v3/scan-context/resolve`; Tipp auf die Mitteilung stempelt direkt mit Bestätigung; Einstellung „Beim Öffnen direkt scannen“ (D-202); Portaltexte der SUN-Gründe mit Person und Zeit; ohne Netz am iPhone ein zweiter Handgriff (D-206); Adresse ohne Nachweis öffnet den Leser (D-209) (#34). Server-Teil mit dem gemeinsamen Deploy (D-208). T-073d ✓ Knopf „Stempeln“ als Steuerung ab iOS 18 (Kontrollzentrum, Sperrbildschirm, Aktionstaste), öffnet Taptura mit aktivem Leser (D-202) (#35). Danach ein gemeinsamer Test-Build für den PO, aus dem die Builds für App Store und Play Store werden, samt Mindest-Builds und Deploy. Vor dem Einrichten der Karten für frogs Gerätetest des Formats (Android 15, wenn möglich 16 oder 17, iPhone). | Codex |
| **T-172** | Ruhige Erfassung in der App (D-203) | T-172 ✓ (#33, 15.12.). Nach dem Scan nur der Erfolg: Animation und neuer Zustand („Zeit läuft“, „Pause läuft“, „Zeit beendet“ mit Dauer), ohne Netz genauso. Keine Texte zur Übertragung in der Scan-Ansicht, keine Zwischenzustände und springenden Texte, ruhige Übergänge. Gelb nur bei echten Problemen (Ablehnung, Prüffall, Scan gescheitert, Aktualisierung nötig). Die Statusanzeige oben rechts wird gelb, wenn ein Fall bei der Verwaltung liegt oder eine Erfassung zehn Sekunden nach dem Scan noch nicht beim Server angenommen ist, nie direkt beim Scan; das Warten auf die externe Sicherung erst nach 15 Minuten. Einzelheiten und „Erneut senden“ nur dort, und der Knopf nur, wenn er etwas bewirkt. Dazu sofortiges Senden nach der Rückkehr des Netzes (Befund TL: der Rückzug wartete bis zu fünf Minuten). Android und iPhone; T-073c und T-073d bauen auf der Bestätigung auf. Geräteprüfung mit dem gemeinsamen Test-Build. | Codex |
| **T-174** | Zeiteingabe beim Ändern und Nachtragen (Wunsch des PO) | T-174 ✓ (#37, 17.12.). In App und Portal ein eigenes, überall gleiches Bauteil: groß „07 : 30“, Antippen öffnet die Zifferntastatur, Format vorgegeben, nach zwei Ziffern springt der Cursor zu den Minuten; darunter Rädchen wie beim Wecker, beides synchron; im Portal zusätzlich Pfeiltasten und Mausrad. Ersetzt die freien Felder „Von (HH:MM)“ und „Bis (HH:MM)“. Kommt in den gemeinsamen Test-Build (PO 17.12.), der Portal-Teil mit dem Deploy. | Codex |
| **T-176** | Android nativ in der CI bauen (Vorschlag TL 15.12.) | Ein CI-Job erzeugt das Android-Projekt (`expo prebuild`) und baut es mit Gradle, nur bei Änderungen unter `apps/mobile/`, damit Fehler in nativem Code nicht erst im EAS-Build auffallen. Kosten in CI-Minuten messen; iOS bleibt beim EAS-Build. T-176 ✓ (#36, 17.12.): eigener Job mit Gradle-Cache und gezielter Wiederholung bei Netzfehlern, etwa 10 Minuten mit kaltem Cache, rund 600 Runner-Minuten mehr je Monat. | Codex |
| **T-177** | Name statt E-Mail oben in der App (Vorschlag TL 15.12., vom PO gewünscht 16.12.) | Die Kopfzeile zeigt heute die E-Mail der Anmeldung, weil die App den Namen nicht kennt. Die Sitzung liefert künftig den Anzeigenamen der aktuellen Mitgliedschaft (neue Fassung der Sitzungsroute, nur der eigene Name), die App zeigt ihn und sonst wie heute die E-Mail. Der Server-Teil braucht einen Deploy. Dazu räumt die Merkliste geöffneter Kartenadressen abgelaufene Einträge auf allen Seiten auf (Befund aus T-178). Bei Development (Brief in TASK, 17.12.). | Codex |
| **T-178** | Rechtstexte an T-073 anpassen | T-178 ✓ (#38, 17.12.): Datenschutzerklärung Abschnitte 7 und 8 samt Seite `datenschutz.html`, Information für Beschäftigte und Verzeichnis der Verarbeitungstätigkeiten; Wortlaut vom PO am 17.12. freigegeben, nicht anwaltlich geprüft. Online mit dem gemeinsamen Deploy. | Codex + TL + PO |
| **T-179** | Richtige Zeiten in der App (D-210) | T-179 ✓ auf `engineering/t179` (21.12., nicht gemergt): „Zeit beenden“ aus der Pause sichert Uhrzeit und Stopp sofort (Gerätedatenbank Schema 12), eine zweite Karte kurz nach der ersten geht nicht verloren, frühester Zeitpunkt am iPhone. Offen: falsche Handyuhr ohne Netz (Verbesserungsliste 17) braucht ein neues Belegformat, siehe BEKANNTE. Geräteprüfung mit dem gemeinsamen Test-Build. | Codex |
| **T-180** | Sicherheits-Updates und Betrieb (D-210) | T-180 ✓ auf `engineering/t180` (21.12., nicht gemergt): PostgreSQL 17.12, Node 24.24.0, Caddy 2.11.9, Vite, Vitest und shell-quote angehoben, Dependabot für npm und Docker, wöchentlicher Audit, höchstens 73 statt 181 Datenbankverbindungen, Anfragegrenze je Konto statt je Adresse, sechste Meldung bei gehäuften Serverfehlern, Portale komprimiert, HTTP/3 aus. Verbesserungsliste 1 bis 7, 9, 11, 12. Vor dem Deploy: CI mit den neuen Images samt Wiederherstellung, dann das Wartungsfenster nach DEPLOY.md, „Sicherheitsupdates und Wechsel auf PostgreSQL 17.12“ (`RESTORE_IMAGE` auf dem Server und Deploy-Controller vorher erneuern). | Codex |
| **T-181** | Bedienung der App (D-210) | T-181 ✓ auf `engineering/t181` (21.12., nicht gemergt): Auffangseite mit „Neu laden“, Hinweis bei nicht startendem Leser, Töne am Android, Kennung bei gleichnamigen Kunden, „mit/ohne Echtheitsnachweis“ nach dem Einrichten, echtes Ergebnis bei wiederholter Kartenmitteilung am iPhone, Rückfrage vor dem Überschreiben fremder Inhalte, Hinweis am Kommentar, Auswahl der doppelten Stunde. Verbesserungsliste 8, 18, 19, 25 bis 27, 30, 32, 33 (App-Teil). Geräteprüfung mit dem gemeinsamen Test-Build: Töne und Leser am Android, Kartenmitteilung am iPhone, Karteneinrichtung auf beiden. | Codex |
| **T-182** | Portal: veraltete Stände und Tippen (D-210) | T-182 ✓ auf `engineering/t182` (21.12., nicht gemergt), Migration 083: Löschen, Umbenennen und Kontingent vergleichen den gesehenen Stand und verlangen bei einer Abweichung eine neue Bestätigung (neue Fassungen der Routen, die alten bleiben gültig), der erste Klick nach dem Laden bleibt erhalten, Auffangseite im Betreiber-Web, Hinweis am Kommentar, Auswahl der doppelten Stunde, kein Neuberechnen beim Tippen. Verbesserungsliste 8, 20, 28, 29, 32, 33, 34 (Portal-Teil). Weitere Wege ohne Vergleich: BEKANNTE. Browserprüfung mit dem gemeinsamen Test. | Codex |
| **T-183** | Personalnummer (Teil von T-123b, D-157) | T-183 ✓ auf `engineering/t183` (21.12., nicht gemergt), Migration 084: Ein Administrator trägt eine fehlende Personalnummer an einem entzogenen Zugang einmal nach (Archiv, „Zeiten ansehen“); danach ist sie fest. Neue Nummern beginnen mit Buchstabe oder Ziffer, vorhandene bleiben gültig. | Codex |
| **Stores** | App Store und Google Play (D-207) | iPhone: Vorprüfung nach dem gemeinsamen Deploy (D-208), danach Tausch gegen den gemeinsamen Build; ob gleich der gemeinsame Build geht, entscheidet der PO nach T-073d; alle Angaben im Dokument „Store-Einreichung Taptura“. Offen: Weiterleitung `demo@taptura.de`, neue Bildschirmfotos, Store-Build am Mac. Google Play: Konto privat angelegt; Testpflicht prüfen, sonst Umwandlung in ein Organisationskonto (D-U-N-S). Datenschutzerklärung und Information für Beschäftigte sind an T-073 angepasst (T-178). | PO, TL |
| **Pilot** | Betrieb frogs | Betrieb anlegen, Standortleitungen einladen, Tags verteilen. Voraussetzung: T-150 bis T-152, T-073, T-160, T-165, T-168, T-169 und T-123b ausgeliefert (App-Build und Deploy), grüne Wochenprobe (D-152), Gewerbeanmeldung, AVV/TOM nach B15, Haftpflicht mit Cyber-Baustein (D-116), Supabase Pro mit der Gewerbeanmeldung (D-130), Aussperr-Test bestanden, Abnahme nach `acceptance.yml` (T-146). | PO |

---

## Pilotmonat 1

| | Aufgabe | Inhalt |
|---|---|---|
| **T-125** | Wiederaufnahme nach Entzug (F-153, D-141) | Derselbe Zugang wird wieder aktiv, mit Protokolleintrag; vorher jede Stelle prüfen, die „entzogen ist endgültig“ voraussetzt (Offline-Berechtigungen, Belege, Archive, eine Mitgliedschaft je Person). Erst, wenn frogs den Fall hat. | Codex |
| **T-111** | Eindeutiger Vorgänger in „Zeiten prüfen“ (aus T-110) | Der Prüfvertrag liefert eine serverseitige Kennung der blockierenden früheren Erfassung; „Zeiten prüfen“ verlinkt dann direkt dorthin. Bis dahin nur der Satz „Eine frühere Erfassung muss zuerst geprüft werden.“ ohne Link, weil gleiche Sequenznummern zweier Geräte derselben Person keine sichere Zuordnung erlauben (TL-Entscheidung 06.10.). Teil 2 (Schließen ohne lesbare Tageszeiten) geht in T-135. | Codex |
| **T-123b** | Erstes Lohnprogramm-Format (D-156) | Nach der Antwort von frogs und einer Beispiel-Importdatei ihres Lohnbüros: Importformat des genutzten Programms (vermutlich DATEV LODAS oder Lohn und Gehalt) mit Berater- und Mandantennummer, abgenommen mit einem echten Testimport. Dazu fehlende Personalnummer bei Ehemaligen nachtragen (D-157) und das erste Zeichen der Personalnummer auf Buchstabe oder Ziffer beschränken (TL-Review T-123a). Weitere Programme (Lexware, Sage, Agenda, Addison) jeweils erst mit dem ersten Kunden. | Codex |
| **T-124** | Business-Central-Anbindung (Wunsch frogs) | Stunden je Mitarbeiter und je Schüler/Projekt aus denselben Zeilen; Richtung (Taptura schiebt oder BC holt), Ziel in BC (Standard-Zeiterfassung oder eigene Schnittstelle des BC-Partners), Umgang mit Korrekturen nach der Übergabe, Sandbox. Nummern aus BC an Person und Kunde (mit T-123). Übertragungslauf mit Wiederholung und Protokoll in der Verwaltung; Zugangsdaten nur auf dem Server. Erst nach Sandbox-Zugang schneiden; zwei bis vier Sitzungen. | Codex |
| **T-140b** | Ohne Netz wie mit Netz, Stufe 2 (D-158) | Pause und Ende vom Sperrbildschirm ohne Netz: Der native Teil schreibt die Aktion in den verschlüsselten Offline-Speicher, am iPhone über die App-Intents der Live-Aktivität. Erst wenn der Pilot zeigt, wie oft Lehrkräfte ohne Netz arbeiten. |
| **T-075 ✓** | Paket mit weicher Grenze (D-087) — abgeschlossen `28e3685` (Testnachtrag `5aa8ea2`) | Paketgröße je Betrieb (Migration 048), Änderung mit Grund im Betreiber-Protokoll, Höchstwert aktiver Zugänge je Monat aus der Mitgliedschaftshistorie, Hinweis für Administratoren; nichts wird gesperrt. |
| **T-048, T-050** | Arbeitstag freigeben, Pausenautomatik (D-046, D-047, D-096) | Während Monat 1 bauen, Freigabe zu Monat 2 zuschalten (D-063). |
| **T-037** | Ungeprüfte Befunde aus dem Gutachten 06.09. (damals B07–B09, Text in Git) | Erst am Code verifizieren, dann beheben oder verwerfen. |
| **T-106 ✓** | Plausibilität an der Servergrenze (B02, D-122) — abgeschlossen `06b3008` | Gerätezeit in der Zukunft wird Prüffall, Korrektur höchstens 24 h, strenge Zeitstempel, Pflichtgründe mit sichtbarem Text (Migration 049, Drift-Probe der Funktionskörper). |
| **B03–B06, B12, B16** | Analyse-Pakete | B16 gleicht dabei die älteren Aufgaben ohne ✓ (Tabelle in Git) und die Kleinigkeiten aus STATUS mit dem Code ab. |

## Später, ohne Termin

T-016 Löschkonzept und Betroffenenrechte (mit B23) · T-020 Freigabekette für nicht per NFC erfasste Zeiten (D-014) ·
T-017 Feinschliff, Barrierefreiheit, Sitzung (D-015) · T-031b Startseite öffentlich mit Impressum (nach dem Pilot) ·
T-042 Aufstiegspfade der Gerätedatenbank (fällig vor der ersten Schemaänderung der Gerätedatenbank nach dem Pilotstart)
· T-044 Lesemodus gehört der App · T-056 CI baut die Images (teils mit T-064, T-078, T-098 erledigt; mit B14
abgleichen) · T-023 und T-029 (Vorschläge: Übersicht als Arbeitsvorrat, Ansichten folgen der Arbeit) · T-051
Überstunden und Urlaub (geparkt, braucht ein Soll-Modell) · T-175 Fertig eingerichtete Taptura-Karten (D-204, Weg 2):
Kartenvorrat auf dem Server, Einrichten nur durch den Betreiber an einem Gerät seines Vertrauens, Kunden ordnen nur zu;
nach dem Pilot, sobald Karten an mehrere Kunden gehen. Ob ältere Zeilen ohne ✓ der Tabelle in Git erledigt sind, klärt
B16.

---

## Phase 2 — Offiziell werden

Läuft nach D-011 in Teilen parallel.

| Bahn | Wer | Inhalt |
|---|---|---|
| **Firma** | Tim | Pilot als Einzelunternehmer (D-116), später GmbH; Konto, Finanzamt, Steuerberater |
| **Marke** | Tim | Produktname, Ähnlichkeitsrecherche, DPMA-Anmeldung (längste Uhr, über neun Monate); die Tags hängen seit D-119 nicht mehr am Namen |
| **Recht** | Tim + Anwalt | AVV (Entwurf für frogs vom 02.12. liegt vor, D-178), Datenschutzerklärung, AGB; Verzeichnis und TOM prüfen lassen (Texte zuerst an den Code angleichen, B15) |
| **Store** | Tim + Codex | D-U-N-S, Play-Firmenkonto, Icon, Texte, signiertes Release |
| **Support** | Tim + Claude | Meldeweg, Störungsprozess, 72-Stunden-Frist nach Art. 33 DSGVO |
| **Vertrieb** | Tim + Claude | Produktüberblick als PDF (TL 29.10.): nach der Gewerbeanmeldung Impressum nach § 5 DDG und Website-Adresse ergänzen; an Interessenten erst nach dem gemeinsamen Deploy. Termin mit frogs (CEO und Entwickler) Ende November: Folien und Leitfaden als Artifacts |

**Eigenes Tor:** Die Website wird erst öffentlich, wenn Impressum nach § 5 DDG und Datenschutzerklärung stehen.

## Phase 3 — Pilot und Verkauf

Echter Pilotbetrieb mit AVV · Politur an den Stellen, die im Pilot weh taten · Preis, Einseiter, Demo-Pfad ·
Mitbestimmungs-Handreichung für Kunden mit Betriebsrat · Go/No-Go.

**Stempelpunkte (D-144), nach dem Pilot:**

| | Aufgabe | Inhalt | Wer |
|---|---|---|---|
| **T-128** | Karten für „Allgemeine Arbeitszeit“ und Projekte | Heute darf eine Karte nur auf einen Kunden oder auf „Pause“ zeigen (`nfc_assignments_subject_shape_v3`, Migration 017). Künftig auf jedes Arbeitsziel; beliebig viele Karten je Ziel (für Kunden schon heute möglich). Server mit Migration, Offline-Freigaben und Erfassung; „Karte einrichten“ in App und Web mit Zielwahl; neuer App-Build. Antippen wie heute: starten, beenden, wechseln. Etwa zwei Sitzungen. | Codex |
| **Prototypen** | Wandrahmen (01) und Tischkeil (04) aus dem 3D-Drucker | PLA oder PETG, kein Filament mit Metall- oder Carbonanteil; Karte im Scheckkartenformat (NTAG 424 DNA, D-111) höchstens etwa 1 mm unter der Oberfläche (Druckpause oder Kartenschlitz); Keil mit Gummifüßen und schwerer Füllung. Lesetest mit iPhone und Android, mit und ohne Hülle (auch Metallring), Rahmen auf Holz, Gipskarton und Metall. Danach Fotos und kurzes Video für die Startseite. | PO |


## Was bewusst wartet

Controlling und Stundensätze, Budgets, Self-Service-Onboarding, Abrechnungsautomatik, Dashboards, vollständige
Rollenmatrix mit System Owner und Team Lead, Mehrfach-Mitgliedschaft, Statusseite, Zertifizierungen. Ein Feld, das heute
niemand benutzt, ist Datenschutz-Ballast und Migrationsschuld.

## Was der Betrieb kostet

**Laufend:** Hetzner-Server mit Backups und Storage Box (bisher rund 8 € netto im Monat; mit den Rechnungen prüfen), ab der
Gewerbeanmeldung Supabase Pro mit 25 USD im Monat (D-130) und die Jahresgebühr des Apple Developer Program. Seit
dem 07.12. das Mail-Paket bei INWX (4,99 € im Monat mit USt.) mit den Postfächern und seit dem 09.12. dem Versand der
Anmelde-Mails (D-192, Brevo entfällt), dazu die Domain `taptura.de`.
**Einmalig:** 25 USD Play Console, 290 € Markenanmeldung und das Rechtspaket.

---

## Analyse-Pakete nach T-098 (D-103)

Neutral benannt; die Einordnung aller 191 Befunde liegt nur lokal in `.audit-2026-09/`. Nummern (T-…) bekommt ein
Paket, wenn es startet; große Pakete werden dann geteilt.

| Paket | Inhalt | Befunde | Zeitpunkt |
|---|---|---|---|
| B01 | Lohnexport inhaltlich (laufende Einträge, Spalten, Verwaltungsstopp, Zeitbudget; PO-Fragen) | F-017, F-043, F-061, F-140 | vor dem ersten Lohnexport |
| B02 | Plausibilität an der Servergrenze | F-010, F-016, F-062, F-081, F-095, F-099 | Monat 1 |
| B03 | Admin-Web: Bedienung und Robustheit | F-018, F-040, F-041, F-042, F-093, F-094, F-111, F-112, F-133, F-156 | Monat 1 |
| B04 | App: Bedienung und Texte | F-034, F-035, F-106, F-107, F-149, F-150 | Monat 1 |
| B05 | App: Sitzung und Hintergrund | F-011, F-030, F-033, F-147 | Monat 1 |
| B06 | Server-Robustheit | F-009, F-044, F-045, F-046, F-080, F-113, F-115, F-116, F-117, F-118 | Monat 1 |
| B07 | Schema: Eigentümer, Rechte, Views, append-only | F-013, F-087, F-088, F-089, F-090, F-091, F-154, F-155, F-169 | Monat 1–2 |
| B08 | Idempotenz und Sperrreihenfolge | F-097, F-098, F-100, F-110, F-134, F-137 | Monat 2 |
| B09 | Engine: Duplikatfenster, Verwaltungs-Trigger | F-022, F-138, F-139 | Monat 2 |
| B10 | Cursor für Ziele und Projekte | F-019, F-096 | Monat 2 |
| B11 | Deploy-Controller: Fehlersemantik, Protokoll, Tests unter errexit | F-036, F-037, F-059, F-077, F-108, F-128, F-184 | vor dem Deploy danach |
| B12 | Sicherung und Monitoring: Zeitgrenzen, Totmannschalter | F-049, F-055, F-056, F-084, F-120, F-122, F-123 | mit T-132 (D-149) |
| B13 | Sicherung vereinfachen, PITR-Reichweite (PO/TL) | F-053, F-060, F-125, F-182 | Monat 2–3 |
| B14 | CI und Migrationen | F-109, F-126, F-127, F-129, F-130, F-131, F-132 | Monat 2 |
| B15 | Rechtstexte an den Code angleichen | F-025, F-026, F-050, F-082, F-083, F-102, F-163 | vorgezogen als T-134 (D-149) |
| B16 | Doku straffen | F-064, F-065, F-135, F-142, F-144, F-151, F-152 | Monat 1 |
| B17 | Linter, Formatter, Tests mit Verhalten | F-164, F-165, F-166 | nach Pilotstart |
| B18 | HTTP-Schicht: Routentabelle, Transaktionshülle | F-157, F-158, F-162, F-173, F-174 | nach Pilotstart |
| B19 | Admin-Web-Struktur | F-170, F-171, F-172, F-190, F-191 | nach Pilotstart |
| B20 | Kernkette einmal, geteilte Validierung | F-071, F-160, F-161 | nach Pilotstart |
| B21 | Schema-Snapshot und Rückbau | F-167, F-168, F-177, F-178, F-185, F-187, F-188, F-189 | nach Pilotstart |
| B22 | Demo-Pipeline und toter Code | F-086, F-175, F-176, F-180, F-181, F-183, F-186 | nach Pilotstart |
| B23 | Aufbewahrung und Wachstum | F-051, F-119 | mit T-016 |
| B24 | Kalender und Zeitzone | F-023, F-072, F-141, F-159 | nach Pilotstart |

**Offene Fragen an frogs (Folgetermin, der Pilot ist zugesagt):** Start als Ganzes oder in Stufen, erster Standort,
Ansprechpartner; Umsatzsteuerbefreiung (D-116); Karten je Schüler oder Raum, gleich als NTAG 424 DNA (D-111). Laut
frogs.school findet die Nachhilfe bei den Familien zuhause statt: Liegt die Karte dann bei der Familie?
**Gruppen (T-151):** Welche Gruppengrößen haben eigenen Preis und eigenen Lohn? Zählt die angemeldete oder die anwesende
Zahl, und was gilt bei Fehlen, Zuspätkommen, früherem Gehen? Feste oder wechselnde Gruppen? **Online (T-148):** Kostet
und zahlt eine Online-Stunde anders, gibt es gemischte Gruppen? **Zuordnung (T-150):** Wie läuft eine Vertretung?
**White Label (T-149):** Reicht Logo plus eine Farbe, oder ein ganzes Farbschema (Entwurf am 30.11. verschickt)?
Logo-Dateien für hellen und dunklen Hintergrund und Farbcodes. Die Farben müssen die Kontrastprüfung bestehen: Das Blau
`#155DFC` der Website geht nur im hellen Schema, im dunklen braucht es einen hellen Ton wie `#0CEEFA`. **Preis
(D-170):** Sind die Pilotmonate kostenlos? Betrag je Person oder Staffeln, Mindestbetrag, Zahlung im Voraus für je drei
Monate. **Versicherung:** Verlangt frogs eine Mindestsumme der Haftpflicht? **Lohn
(T-123b):** Welches Lohnsystem, rechnet es über Lohnarten, und in welcher Form bekommt es heute die Stunden (Beispieldatei)?
**Business Central (T-124):** Stunden je Mitarbeiter, je Schüler oder beides, mit welchen Nummern; eigener Artikel oder
Preis je Gruppengröße; schiebt Taptura oder holt BC; Korrekturen nach der Übergabe; Sandbox. **Monatsabschluss (T-152):**
Wer schließt wann ab? **Identity Provider:** welcher Anbieter, haben alle Lehrkräfte dort ein Konto (nach dem Pilot)?

**Offene PO-Fragen:** F-069 (Reaktivieren gelöschter Kunden, Projekte, Standorte), F-146 (Leerlauf-Abmeldung im Web),
F-148 (eigene laufende Zeit beenden je Rolle). F-153 ist mit D-141 entschieden (T-125). F-021 liegt in T-055; F-179 ist mit
T-084 erledigt.

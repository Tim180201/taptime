# Taptura — Status

**Stand 21.12.2026.** Höchstens eine Seite, überschreiben statt anhängen (AGENTS 6). Frühere Fassung mit allen
Befunden und Deploys: `git show b50e85a:ADO/STATUS.md`.

## Jetzt

- **Produktion:** `484ae70` seit dem Deploy am 11.12. (T-073a, Migration 078, vorher `9113fa5`), Tag
  `deploy/2026-12-11-484ae70`. Davor Deploy-Controller an der Konsole erneuert (neue Betriebsdatei). Geprüft von PO
  und TL: Belege im Deploy-Protokoll (078 angewendet), `health`, `current-version`, viermal `version.txt`. Voller
  CI-Nachbau des TL auf demselben Baum grün bis auf die bekannten Docker-Schritte (D-171). SUN-Schlüssel Fassung 1
  angelegt (`taptime-sun-keys`), `.env`-Kopie im Passwortmanager erneuert (11.12.). Alle Karten bleiben `uid`.
  Praxistest des PO mit bestehenden Karten bestanden (Android online mit den T-168-Schritten, iPhone ohne Netz;
  die Übertragung dauerte und wirkte unruhig, daher T-172). Mindest-Builds unverändert.
- **Sicherung:** Aufräumen täglich `ok` (06.12.: 55 Basen, 4 Marker); WAL wächst gewollt bis zur ältesten
  aufbewahrten Basis. Die Wochenprobe ist grün. T-144 wirkt (6 s statt 59 s, kein Alarm seit dem Deploy). Der erste
  Durchlauf mit Upload nach einer neuen Basis ist noch nicht gemessen (BEKANNTE).
- **Apps:** in Benutzung iPhone aus `62266b4` (Build 14) und Android aus `5ba70b8`, Geräteprüfung PO 10.11. bestanden.
  Prüf-Builds aus `2ffcd34`: iPhone-Build 16 liegt in TestFlight (06.12.), das Ergebnis für Android ist offen (lokales
  Schema 11: keine ältere App darüber installieren). Neue Builds aus `9113fa5` (10.12.): Android 22 mit der Kennung
  `de.taptura.app.productionvalidation` beim PO installiert, die alte Prüf-App entfernt; iPhone 17 an TestFlight
  übergeben. Mindest-Builds unverändert, sie kommen mit T-073 (D-200). Store: App Store Connect ist bis auf Build und
  Bildschirmfotos ausgefüllt (15.12., D-207); Google Play wartet auf die Klärung des Kontos.
- **Aufgabe:** T-073 vor dem Pilot (D-200, D-201, D-202, ADR-0026). T-073a ist ausgeliefert (#29); T-173, T-073b, T-172,
  T-073c, T-073d, T-176, T-174 und T-178 sind gemergt (#30 bis #38). Der gemeinsame Deploy folgt mit `1773f99`
  (Migrationen 079 bis 081, Server-Teil von T-073c, Portal mit der Zeiteingabe aus T-174, Datenschutzerklärung aus
  T-178; D-208), voller CI-Nachbau des TL davor. Bei Development: T-177 (Name statt E-Mail, Brief in TASK); es kommt
  mit, wenn es rechtzeitig abgenommen ist. Danach der gemeinsame Test-Build für den PO mit T-174 (PO 17.12.). Daraus
  werden die Builds für App Store und Play Store (D-U-N-S liegt vor); die Angaben für die Stores bereitet der TL vor.
  Als Nächstes das Betriebspaket aus T-162 und T-153, danach T-155. Die Geräteprüfung zu T-165 macht der PO nebenbei.
  T-166 wartet auf C-015 und C-016 im Agenten-System. T-150 bis T-152 und T-123b warten auf frogs.
- **Eigene Zweige (D-210):** Seit 21.12. baut das Team der Company AI Platform lokal ab `a450b2d` weiter. Fertig und
  geprüft sind T-179 und T-181 (App), T-152 (Monatsabschluss, Migration 082), T-180 (Sicherheits-Updates, Betrieb),
  T-182 (Portal, Migration 083), T-183 (Personalnummer, Migration 084), T-150 (strenge Zuordnung, Migration 085,
  D-213) und T-184 (Browserprüfung). Nichts davon ist gepusht, gemergt oder ausgeliefert. Gemeinsam geprüft am 21.12.:
  alle Suiten, 841 Browserfälle und mit Docker Wiederherstellung, Zeitpunkt-Restore, Caddy und die Betriebstests. Offen
  für die CI: die Imagebauten und der Android-Export. Der Prüfauftrag an den TL liegt bei Tim. Der nächste
  App-Build bringt Schema 12 der Gerätedatenbank: danach keine ältere App darüber installieren.
- **Ablauf:** Jede Umsetzung läuft über einen Pull Request (D-167, AGENTS 7), bisher #8 bis #38. Ein CI-Lauf verbraucht
  49 Minuten Kontingent und läuft fest auf `ubuntu-24.04`, wie der Server (Ubuntu 26.04: T-153). Der TL prüft nach
  Risiko und baut die CI nur vor einem Deploy ganz nach (D-171); vor einem App-Build blockiert auch ein sichtbarer P2 in
  der App (D-199). Schutz von `main`: T-155.
- **frogs:** Der Pilot ist zugesagt (CEO, Ende November). Wünsche: nur zugeordnete Schüler, Gruppenstunden, online und
  vor Ort getrennt, White Label, später ein Identity Provider. Der Folgetermin klärt die Fragen im PLAN. Ein Entwurf
  für das White Label ging am 30.11. an den CEO (`Claude outputs/`). Preis nach Nutzung (D-170), Betrag offen.

## Weg zum Pilot

Der gemeinsame Deploy (D-208) → gemeinsame App-Builds, Geräteabnahme (mit T-165 und der Liste unten) und Mindest-Builds
mit Deploy (DEPLOY.md) → Karten für frogs einrichten; daneben die Inventur (T-157) und die Website (T-161) → T-150
(strenge Zuordnung) → T-151 (Gruppenstunden, Entwurf zuerst) → T-152 (Monatsabschluss) → T-123b (Lohnformat) → Pilot
(D-152). Ziel des TL: 1. März 2027. Vorschlag an den PO vom 02.12., noch nicht entschieden: Stufe 1 im Januar mit einem
Standort, alle zum 1. Februar.

**Vor echten Daten (D-116):** Gewerbeanmeldung, danach Supabase Pro (D-130) und D-U-N-S; AVV und eine IT-Haftpflicht
(Vermögensschäden) mit Betriebshaftpflicht- und Cyber-Baustein; beide Apps in den Stores (D-129). Eine anwaltliche
Prüfung folgt erst nach dem Pilot (D-197).

Fertig ist das Produkt, wenn das ausgelieferte, wiederherstellbare System einen vollständigen Monatsabschluss übersteht.

## Beim PO

- **Gewerbe:** Die Anmeldung bei der Stadt Mayen ist eingereicht (29.11.). Die steuerliche Erfassung über ELSTER folgt,
  sobald das Zertifikat erneuert ist. Mit der Bestätigung: Supabase Pro (D-130) und D-U-N-S.
- **AVV mit frogs:** Entwurf liegt vor (D-178, `ADO/06_Recht/AVV_Vertrag_Entwurf.md`), seit 09.12. mit Mistral im
  Support (D-195), seit 10.12. mit dem eigenen Support-Server. Platzhalter füllen (Anschrift und Kontakt wie im
  Impressum, T-134), an frogs schicken; das informiert frogs zugleich über den Support-Server (Regel 8).
  Unterschreiben erst, wenn C-015 und C-016 fertig sind und Anhang III Abschnitt 10 geprüft ist.
- **Haftpflicht:** Angebot einholen (Recherche TL 30.11.). Vorher schriftlich bestätigen lassen: SaaS als
  Auftragsverarbeiter mit Daten Minderjähriger, Art. 82 DSGVO und AVV, Inhalt des Cyber-Bausteins.
- **Umzug (D-182):** Stufe 2 ist erledigt (08.12.). Neue Karten mit `taptura.de` erst nach den Mindest-Builds. Die
  zwei veralteten `.env`-Einträge im Passwortmanager löschen. **T-160:** Schlüssel und Fingerabdrücke liegen vor
  (09.12.); jetzt die Build-Nummern fortsetzen und bauen (der TL führt).
- **Mail und Verträge:** AVV Hetzner und INWX abgeschlossen, Supabase über die Nutzungsbedingungen (09.12.).
  Mails über INWX (D-192, geprüft); Brevo-Konto in einigen Tagen schließen, dann DNS aufräumen (Betriebsfakten).
- **Konten:** neue Abos über `verwaltung@taptura.de`, bestehende Konten einzeln umstellen, INWX nicht (D-193).
- **Support (D-194, D-195):** KI-Dienst Mistral AI mit Zero Data Retention; AVV und Datenschutzerklärung
  freigegeben (nicht anwaltlich geprüft). Das Support-System läuft seit 10.12. auf einem eigenen Server (Hetzner
  Nürnberg, Projekt „Leitstand“, Sicherungen in Falkenstein; Meldung nach Regel 8 vom 10.12., AVV angepasst).
  Echte Kundenmails erst nach C-015, C-016, T-166, unterschriebenem AVV und Freigabe des PO.
- **Karten:** NTAG 424 DNA funktioniert als normale Karte am Android und am iPhone in der geöffneten App (PO, 10.12.).
  Android 15 fragt bei Karten nur mit Adresse „Taptura oder Chrome“; bis T-073c einmal „Taptura“ und „Immer“ wählen. Am
  iPhone bleibt ein Handgriff nötig (Apple); Lösung in D-202. Die Karten sind beim PO; das Format schreibt erst unsere
  App beim Einrichten (T-073b), also nach dem Gerätetest des Formats einrichten. Grenze beim ersten Einrichten und
  Information des Kunden: D-204.
- **Inventur (D-181):** Offen ist `acceptance.yml` (60 Testnamen, drei Texte; der TL legt sie erneut vor), dazu der
  Rechte-Hinweis nach dem Gewerbe. Die Löschliste ist ausgeführt (07.12., Sicherung in `~/taptime-archiv/`).
- **Website (D-186 bis D-188, D-191):** Pflichtseiten öffentlich seit 09.12. Preise netto zzgl. 19 % USt. (D-198).
  Betreibername auf den Pflichtseiten seit 10.12. (T-167, D-196). Offen: Texte der Startseite (T-161).
- **Store-Links:** TestFlight- und Play-Test-Link liefern. Nach Supabase Pro: Schutz vor geleakten Passwörtern (D-130).

## Restliche Geräteabnahme (PO)

- je 20 Einrichtungen am iPhone und am Android; Einladung eines zweiten Kontos bis „App laden“;
- VoiceOver und TalkBack einmal, große Schrift; T-115: über Nacht am Ladekabel und zehnmal nach langer Sperre;
- T-149b: Marke am Gerät (Logo, Farbe, Start ohne Netz, anderes Konto), Schritte in DEPLOY.md;
- T-147: eigene Zeit im laufenden Monat ändern, ältere Zeit ohne Knöpfe, Liste „Selbst geändert“ im Web;
- T-158: Ziel beim Ändern abwählen, Grundfeld beim Tippen des Datums, Logo im Kopf (Schritte in DEPLOY.md);
- T-148: „Online / vor Ort“ erst nach den Mindest-Builds einschalten; T-156: Nutzungszahlen im Web ansehen;
- Android ohne Antippen: offene App, Hintergrund, beendete App, zwei Karten nacheinander, morgens als Erstes.

## Beobachten

- GHCR-Aufräumen brach am 14.10. und 01.12. ab (Images veröffentlicht), der nächste Lauf räumte nach. Nie von Hand.
- Fehlt einem laufenden Eintrag die Projektion 043, scheitert das Lesen eigener Zeiten (T-103): nach Restore prüfen.
- Android 16 zeigt laufende Benachrichtigungen als „Live Update“, Android 17 meldet Tags mit Web-Adresse (D-037):
  am ersten solchen Gerät prüfen. Bleibt eine Karte nach dem Lesemodus am Handy liegen, könnte Android sie erneut an
  die App geben (T-112): in der Android-Abnahme prüfen.
- `.env`-Kopie im Passwortmanager nach jeder Änderung der Datei erneuern, vor dem Deploy (DEPLOY.md, Betriebsfakten).

## Weitere Dateien

- Kleinigkeiten (P2/P3): `ADO/BEKANNTE_KLEINIGKEITEN.md`. Fakten für den Betrieb: `ADO/04_Operations/Betriebsfakten.md`.

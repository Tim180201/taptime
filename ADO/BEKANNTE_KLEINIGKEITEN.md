# Taptura — Bekannte Kleinigkeiten (P2/P3, offen)

Hierher gehören die nicht blockierenden Befunde aus Reviews und Tests (AGENTS 5): je Befund eine Zeile, Herkunft in
Klammern, Einzelheiten in Git. Erledigte Zeilen werden entfernt, nicht durchgestrichen. Keine Seitengrenze, aber nichts
als diese Liste. Einordnung in die Analyse-Pakete mit B16. Stand bis 31.10.: aus `ADO/STATUS.md` hierher verschoben.

- **T-150, Review (P2):** Schalten zwei Administratoren die strenge Zuordnung gleichzeitig, kann eine Änderung mit einem
  Datenbankkonflikt enden; das Portal sagt dann, dass sie nicht bestätigt ist, und bietet „Erneut versuchen“ an. Ändert sich eine Zuordnung
  genau zwischen Lesen und Übertragen einer Karte über die alte Online-Route, bleibt der Beleg zuerst auf dem Handy.
- **T-150, Durchsicht (P3):** Installierte Apps zeigen bei einem solchen Prüffall einen allgemeinen Grund und als Ziel
  „Karte zur Prüfung“. Abgelaufene Ziele blendet erst der nächste App-Build aus einer offenen Auswahl aus.
- **T-183, Review (P2):** Wird ein Zugang in einem zweiten Fenster entzogen, bleibt die offene Liste im ersten bis zum
  Neuladen veraltet. Falsches Speichern verhindert die Datenbank.
- **T-182, Development (P3):** Ohne Vergleich mit dem gesehenen Stand bleiben Zeitlöschungen, Zeitkommentare,
  Standortzuweisungen und die Zuordnung von Kunden und Projekten zu Beschäftigten. Installierte Apps benutzen beim Löschen
  und Umbenennen von Kunden weiter die alten Routen ohne Vergleich.
- **T-181, Development (P3):** Gleichnamige Kunden unterscheidet die App nur an der Kennung, die Schnittstelle liefert keinen
  Standort. In den Kundendetails steht für Administratoren und Standortleitungen die volle Kennung.
- **T-181, Development (P3):** Die Auffangseite selbst protokolliert nichts. Was React Native bei einem Anzeigefehler ins
  Geräteprotokoll schreibt, ist nicht geprüft. Der Schutz vor doppelten Kartenmitteilungen merkt sich höchstens 100
  Mitteilungen in 24 Stunden.
- **T-180, Durchsicht (P2):** `npm audit` meldet noch 24 Funde (vorher 30), davon einer kritisch und zehn hoch. Sie
  stecken in der App (Expo, react-native-svg) und in Bau- und Testwerkzeugen, keiner im Code des Servers. Sie gehören in
  ein eigenes Paket mit App-Build. Sie sind bis 05.01.2027 zurückgestellt (`.github/audit-deferred.json`); danach wird der
  wöchentliche Audit rot. Der Abgleich der Laufzeitpakete des Servers durch den TL (22.12.) fand keinen der Funde.
- **T-180, TL-Review (P2):** IPv6-Adressen zählen einzeln, und alle Grenzen teilen sich 100.000 Fenster. Mit vielen Adressen
  aus einem Netz lassen sich die Fenster füllen, neue Nutzer bekommen dann kurz 429. Keine Daten betroffen. T-186.
- **T-180, TL-Review (P3):** Der wöchentliche Image-Scan hat keine Schweregrenze und wird voraussichtlich oft rot sein; nach
  dem ersten Lauf eine Regel festlegen. `RESTORE_IMAGE` auf dem Server muss nach jedem Wechsel des PostgreSQL-Abbilds von
  Hand angeglichen werden (DEPLOY.md); später als Befehl in `taptime-setting`.
- **T-150, TL-Review (P3):** `target_not_assigned_v1` schränkt nichts ein, wenn die Sitzung keine Mitgliedschaft gesetzt hat.
  Alle heutigen Wege setzen sie; bei neuen Wegen beachten. Die zweite Rollenprüfung in `close_month_v1` (nach der Sperre)
  hat keinen eigenen Test, davor prüft die API.
- **T-161b, TL-Review (P3):** Ist die Preisstaffel ungültig, bleibt die Tabelle ohne Rechner stehen. Die Schriften laden als
  TTF (97 bis 274 KB je Gewicht); vor der Öffnung der Startseite WOFF2 und Teilmengen prüfen.
- **T-162, T-153, TL-Review (P3):** Steht die Einladungsadresse in Anführungszeichen in der `.env`, schreibt `taptime-setting`
  sie neu und startet das Backend einmal neu. Eine Änderung an `scripts/changedInputs.mjs` baut Android nicht nativ.
- **T-177, TL-Review (P3):** Ein neuer Name erscheint in der App erst nach einem Neustart oder der nächsten Erneuerung der
  Anmeldung (gewollt, steht in DEPLOY.md).
- **T-180, Development (P3):** Die Grenzen (300 Anfragen je Konto und Minute, 3.000 je Adresse, 300 ungeprüfte je Adresse)
  sind gewählt, nicht gemessen. Viele gleichzeitig ungeprüfte Anfragen aus einem WLAN können gültige Nutzer kurz bremsen.
  Eine zweite API-Instanz braucht vorher eine neue Aufteilung der Verbindungen.
- **T-180, Durchsicht (P3):** Zwei Tests laufen nur unter Linux oder in der CI grün, am Mac waren sie schon vorher rot:
  `taptime-landing-image.test.mjs` (`install -D`) und `PasswordResetCaddy.test.ts` (Docker).
- **T-152, Durchsicht (P3):** „Monat abschließen“ wirkt sofort und lässt sich nicht zurücknehmen; der Hinweis steht nur
  darüber. Eine Rückfrage kommt mit T-185. Ein Kommentar an einer Zeit im abgeschlossenen
  Monat steht mit seinem Text als Grund in der Korrekturliste. Das Löschen eines ganzen Betriebs (T-016) scheitert schon
  heute an unveränderlichen Arbeitszielen.
- **T-179, Development (P2, Verbesserungsliste 17):** Ohne Netz übernimmt der Beleg eine um bis zu fünf Minuten falsche
  Handyuhr. Aus dem heutigen Belegformat lässt sich die richtige Zeit nicht eindeutig ableiten, auch nicht mit SUN. Der
  kleinste sichere Weg ist ein neues Belegformat mit der Laufzeituhr beim Kontakt; alte Belege bleiben unverändert.
- **T-179, Durchsicht (P3):** Wird das Pausenende abgelehnt oder ein Prüffall, entfällt der wartende Stopp (D-117); die
  Zeit läuft weiter, bis jemand sie beendet. Dieselbe Karte ein zweites Mal, während ihre erste Erfassung noch
  gespeichert wird, zählt weiter als Prellen. Die Warteschlange (acht Karten) liegt bis zum Speichern im Arbeitsspeicher.
- **T-173, TL-Review (P3):** Ein Betrieb, dessen erste Mitgliedschaft nicht im selben Vorgang wie der Betrieb entstand
  (etwa über den Bootstrap), zeigt „noch nicht angemeldet“ und den Knopf; der Versand meldet dann „klären“. Sichere
  Richtung. In `infrastructure/DEPLOY.md` ist eine Zeile im SUN-Abschnitt länger als 120 Zeichen.
  `verifySunProof` kennt nur Fassung 1; eine Fassung 2 braucht Code.
- **T-073b Teil 2, TL-Review (P2):** Den nativen iPhone-Teil (Objective-C, Swift, Widget-Erweiterung) übersetzt erst
  der EAS-Build; Android baut die CI seit T-176 nativ. `withPrivateNfcManager` entfernt beim Generieren die
  Protokollausgaben von `react-native-nfc-manager`; bei jedem Update der Bibliothek neu prüfen.
- **T-176, Zweitprüfung (P3):** Die Wiederholung bei Netzfehlern greift auch bei einem Verbindungsfehler zum lokalen
  Gradle-Daemon (unnötig); ein Auflösungsfehler in `checkReleaseAarMetadata` wird nicht wiederholt. Beides endet rot,
  nie fälschlich grün.
- **T-073d, TL-Review (P3):** Scheitert der Leserstart nach „Stempeln“, zeigt die App den Text der Kartenadresse
  („Die Karte konnte nicht erkannt werden …“). Abgemeldet öffnet „Stempeln“ die Anmeldung ohne eigenen Hinweis.
- **T-073b Teil 1, Development (P2, lokaler Ablauf):** T-099 überschritt lokal zeitweise die Grenze für
  Blockzugriffe, auch auf unverändertem `main`; in der CI grün. Bei Wiederholung zuerst die Messung ansehen.
- **T-157g, TL 10.12. (P3):** Der Testname zu DS-4 steht in `acceptance.yml` und in `runtimeConfiguration.test.ts` noch mit dem alten Produktnamen. Beim nächsten Abgleich von `acceptance.yml` (PO) beide zusammen auf „Taptura“ ändern und die Ausnahme im Wächter `scripts/productName.test.mjs` streichen. Ebenso kosmetisch: Das Hetzner-Projekt heißt noch „Taptime“; benennt der PO es um, `infrastructure/DEPLOY.md` und `infrastructure/RESTORE.md` anpassen.
- **T-165, TL 10.12. (P3):** Der Server behält die Einladung per Geheimnis (`/v1/administration/employee-invitations`, `/v1/employee-enrollment/redeem` samt Funktionen und Grenzen), weil ältere Apps den Knopf noch zeigen. Nach den Mindest-Builds abbauen, mit den Dokumenten der Workspaces. Ebenso offen: Beim erneuten Senden zeigt das Portal bei der Grenze je Minute (HTTP 429 `rate_limited`) „derzeit nicht erreichbar“ statt eines Hinweises zum Warten.
- **T-165, TL-Review (P3):** Beim erneuten Senden in der App führen die benannten 503-Fehler (`invitation_needs_attention` und andere) zu „derzeit nicht erreichbar“; das Portal nennt sie einzeln. Der Portaltest mit 100 Prüffällen lief einmal unter paralleler Last über fünf Sekunden (Zweitprüfer); bei Wiederholung die Frist erhöhen.
- **T-169, TL-Review (P3):** Der Hinweis „Erst den älteren Fall dieser Person entscheiden …“ ist nicht per `aria-describedby` mit den gesperrten Knöpfen verbunden; er steht direkt darunter, Axe ohne Befund.
- **T-164, Review Development (P2):** `siteBlocks` erkennt Caddy-Adresslisten über mehrere Zeilen nicht; der Browser-Test der Pflichtseiten erwartet fest genau einen Telefonlink. Vor der nächsten Änderung an Caddyfile oder Impressum beachten.
- **T-164, Development (P3):** Wortlaut der Datenschutzerklärung: Abschnitt 3 „Ohne sie kann die Seite nicht ausgeliefert werden“ gilt nicht für die Angaben des Browsers; Abschnitt 8 „Bei jeder Verbindung“ gilt nur für die Produkt-API, nicht für die Anmeldung. Bei der nächsten Überarbeitung präzisieren, Text und Seite zusammen.
- **T-164, TL-Review (P3):** Verwaister Kommentar in `scripts/browser/layout.test.mjs` nach dem Verschieben von `shard.assertNotEmpty()`.
- **Deploy 07.12. und 10.12., TL (P3):** Der erste Abruf von `api.tb-infra.de` (10.12.: `api.taptura.de`) direkt nach dem Neustart von Caddy scheiterte (`curl: (7)`), die Wiederholung im Skript gelang, der Deploy endete grün. Bei jedem Deploy mit neuer Caddy-Datei zu erwarten; nur beobachten.
- **Karten, TL 10.12. (P2):** Android 15 (Samsung, One UI 7) zeigt bei Karten nur mit Adresse „Taptura oder Chrome“, obwohl die App-Links geprüft sind; ab Android 17 käme eine Mitteilung „Link öffnen“ dazu. Behebung mit dem Kartenformat aus T-073 (D-201); bis dahin einmal „Taptura“ und „Immer“ wählen. In die Anleitung für frogs aufnehmen, falls der Pilot mit einfachen Karten beginnt.
- **Pilot-Vorbereitung, TL-Review T-157a (P2):** Vor dem Einladen vieler Personen an einem Tag die E-Mail-Grenze bei Supabase prüfen (Authentication → Rate Limits). Die frühere `SMTP.md` nannte für eigenen SMTP-Versand einen Startwert von 30 je Stunde; die Zahl ist nicht belegt und steht nicht mehr im Dokument.
- **T-157a, TL-Review (P3):** Die README der Workspaces sind veraltet (zum Beispiel `apps/backend-schema`: alter Name, Stand Migration 009, „not a production backend“). Eigene Aufgabe in der Inventur (T-157f).
- **App-Builds 06.12., TL (P3):** Der Bau aus einem eigenen Klon (`~/taptime-build-<sha>`) steht in keinem Dokument; `apps/mobile/README.md` beschreibt den Bau aus dem Hauptordner. Mit der veralteten EAS-CLI auf dem Mac bricht die Apple-Anmeldung im Build ab; der Build läuft ohne Anmeldung mit den bei Expo hinterlegten Zugangsdaten. In T-157f nachtragen.
- **Startseite, TL 06.12. (P3):** Die öffentliche Seite `/tag` zeigt in der Fußzeile „(Arbeitsname)“. Die Startseite wirbt für Reinigung und Handwerk und nennt das iPhone „in Vorbereitung“. Überarbeitung mit T-161, die Fußzeile vor dem Pilot.
- **Umzug, TL 06.12. (P3):** Der Image-Workflow liest die geschützten Versionen von `admin.tb-infra.de/status/…`. Die Adresse bleibt bis T-159c bestehen und zieht dort mit um.
- **AVV-Entwurf, TL (P2):** Der Entwurf sagt die Löschung nach Vertragsende binnen 30 Tagen zu. Ein geprüftes Werkzeug dafür fehlt (T-016); auch von Hand angelegte Sicherungsstände müssen dann gelöscht werden. Vor der ersten Löschweisung bauen.
- **T-146, Bericht (für T-157):** Ohne Protokoll sind nur Randvorgänge: jede einzelne An- und Abmeldung, die Anforderung einer Passwortrücksetzung, die Zustellung einer Einladung, das physische Beschreiben einer Karte, das Bestätigen eines Kontingenthinweises, jede Ausgabe eines Sperrbildschirm-Schlüssels, die natürliche Person hinter Betriebsvorgängen am Server. Beim Umbenennen eines Betriebs fehlen alter und neuer Name im Ereignis. DS-10 in `acceptance.yml` genauer fassen oder Lücken einplanen (PO).
- **T-146, TL-Review (P3):** Zwei der vier DS-6-Tests laufen nur auf dem Mac (Kotlin-Compiler aus dem Gradle-Cache, macOS) und werden in der CI übersprungen. Für die Abnahme zählt die Aufzeichnung des PO.
- **T-146, TL-Review (P3):** Der LK-9-Test hat eine Zeitgrenze von zwei Sekunden für 200 Buchungen (gemessen 0,1 bis 0,23 s). Wird er auf einem langsamen CI-Rechner rot, zuerst die Messung ansehen, nicht die Grenze heben.
- **T-156, TL-Review (P3):** Beide Web-Oberflächen verlangen die neue Fassung mit den Nutzungszahlen. Gegen einen Server vor Migration 076 laden „Mitarbeiter“ (Administrator) und die Betreiber-Übersicht nicht. Betrifft nur ein Zurückrollen des Servers allein.
- **T-156, Development (P2, lokaler Ablauf):** Die Upgrade-Proben ändern Rollen im ganzen Datenbank-Cluster. Sie dürfen nicht neben anderen Suiten auf demselben Cluster laufen (erster Lauf mit HTTP 503).
- **T-154, TL-Review (P3):** Nach einem Zurücksetzen der Erfassung ohne Sitzungswechsel (`invalidateCapture`) zeigt die App den Stand vom Server erst nach der nächsten Sitzungsmeldung wieder. Sichere Richtung, selten.
- **T-147a, PO und TL-Review (P2):** „Selbst geändert“ zeigt nicht, was eine Leitung über einen Prüffall oder eine Wiederaufnahme an eigenen Zeiten ändert (D-174). Der Ausschluss der Wiederaufnahmen in `read_self_time_changes_v1` hat keinen Test. Mit T-152 entscheiden.
- **T-147a, TL-Review (P3):** Das Audit-Ereignis einer Korrektur enthält nur die Zeiten, nicht Ziel und Arbeitsmodus. Revision und Liste enthalten beides.
- **T-147a, TL-Review (P3):** `time_edit_now_v1()` ist eine Test-Naht im Produktionsschema. Nur der Eigentümer darf sie ausführen, keine Laufzeitrolle kann sie ersetzen; mit dem nächsten Rückbau prüfen, ob sie in die Tests wandern kann.
- **T-147a, Bericht (P2):** Ein früher lokaler API-Lauf meldete ein Timeout im Test zur verlorenen Kundenantwort; nach dem Neubau des Verwaltungs-Workspaces grün. Zwei parallel gestartete lokale Läufe teilten sich eine Testdatenbank. In der CI nicht aufgetreten.
- **T-149b, TL-Review (P3):** Sehr breite Logos werden im Kopf der App sehr flach (760 × 40 ergibt 96 × 5). In DEPLOY.md ein Seitenverhältnis bis etwa 4 : 1 empfehlen.
- **T-149b, Bericht (P3):** Bei geschütztem oder noch nicht gebundenem lokalem Speicher liegt die online geladene Marke nur im Arbeitsspeicher; ohne Netz erscheint sie dann erst nach der nächsten Anmeldung mit Netz.
- **T-149a, TL-Review (P3):** „Marke ändern“ im Betreiber-Bereich zeigt die gesetzten Werte nicht; beide Farben und beide Dateien müssen jedes Mal neu angegeben werden.
- **T-149a, TL-Review (P3):** Textblöcke und Bytes hinter den Bilddaten bleiben im gespeicherten PNG. Unschädlich, weil das Logo nur als Bild angezeigt wird; bei Gelegenheit beim Speichern entfernen.
- **T-149a, TL-Review (P3):** Logo und Betriebsname liegen nach dem Abmelden noch im privaten Browser-Cache (`private, no-cache`). Keine Personendaten.
- **T-149a, Bericht (P2):** Rund 87 ms Uhrenversatz zwischen Anwendung und Docker-Testdatenbank ließ lokal zwei Sperrbildschirm-Tests mit `invalid_interval` scheitern (wie T-132). In der CI nicht aufgetreten.
- **T-149a, Bericht (P3):** Der HTTP-Server zählt Anfragen je Instanz. Tests mit vielen Anfragen an eine Instanz bekommen 429; solche Tests starten je Fall eine eigene Instanz.
- **T-148b, TL-Review (P3):** Zeiten verwalteter Personen liest die App bei eingeschaltetem „Online / vor Ort“ über `/v2/administration/managed-person-time`, sonst über v1. Vereinheitlichen, sobald v1 an dieser Stelle nicht mehr gebraucht wird.
- **T-148b, TL-Review (P3):** An einem Server vor T-148a (nach einem Rollback) fragt die App die Sitzung zweimal an, erst in Version 4, dann in Version 3.
- **T-148b, TL-Review (P3):** Die Kundenstunden in der App zeigen „Online / vor Ort“ nicht; das Web zeigt die Angabe je Tag.
- **T-148b, TL-Review (P3):** Im Offline-Bildschirm und in den Formularen für Nachtrag und Änderung ist der Knopf gesperrt, solange die Auswahl fehlt. Sonst zeigt die App beim Antippen einen Pflichtfeld-Hinweis.
- **T-148a, TL-Review (P3):** `organizations.work_mode_enabled` ist nullable; NULL und false bedeuten beide „aus“. Alle Leser fangen das ab. Bei der nächsten Schemaänderung an dieser Stelle auf NOT NULL umstellen.
- **T-148a, TL-Review (P3):** In der Monatsübersicht werden die drei Teilstunden einzeln gerundet. Ihre Summe kann um 0,01 h von „Stunden“ abweichen. Mit T-123b klären, welche Spalten das Lohnprogramm importiert.
- **T-148a, TL-Review (P3):** Im Web ist die Auswahl eine Liste mit „Bitte wählen“. Der PO hatte zwei große Knöpfe gewählt (29.11.); die App hat seit T-148b zwei Start-Knöpfe (D-168). Ob das Web nachzieht, entscheidet der PO.
- **T-055d, TL-Review (P3):** Die neue App überträgt nur gegen einen Server mit `GET /v1/restore-recovery`. Nach einem Rollback davor erfasst sie weiter und wartet (DEPLOY.md).
- **T-055d, lokaler CI-Nachbau (P2):** Der gemeinsame ShellCheck-Aufruf im Linux-Testcontainer endete mit Signal 9, die Nicht-root-Backup-Probe ohne Docker-CLI mit Status 127. Derselbe ShellCheck-Aufruf lief als Mac-Benutzer durch, die Backup-Probe mit UID 1000 und vorhandener CLI in der lokalen VM. Erstläufe und Gegenproben stehen im T-055d-Bericht.
- **T-055c, Remote-CI (P2):** Lauf 46265390049 war aus zwei Gründen rot, beide ohne Bezug zum Diff: Der Runner bekam ShellCheck 0.11 (SC2329 in `taptime-operator-deploy.test`), und `T055bRecoveryPostgres.test.ts` verließ sich darauf, dass ein anderer Test das PostgreSQL-Image vorher lädt (Vitest ordnet nach Dateigröße). Behoben mit Direktive und eigenem Pull-Schritt. Auslöser war der Wechsel von `ubuntu-latest` auf Ubuntu 26.04; die CI läuft seit dem 29.11. fest auf `ubuntu-24.04`.
- **Ubuntu 26.04, `timeout` (P2, vor jedem Server-Upgrade P1):** Ubuntu 26.04 bringt `timeout` aus uutils mit. Mit `--kill-after` sendet es KILL sofort nach dem ersten Signal und endet mit 137 statt 124 (Lauf 46267055101, `taptime-retention-blocks.test`). `retention_command` in `taptime-restore-verify` würde Borg dort ohne Frist beenden und den Abbruch als Fehler statt als Teilerfolg werten. Vor einem Server-Upgrade auf 26.04 und vor dem Ende des 24.04-Runners beheben (etwa mit `gnutimeout`) und die Betriebstests auf 26.04 laufen lassen.
- **T-055c, TL-Review (P3):** `taptime_time_review_read_function_owner` hat SELECT auf die ganze Tabelle `restore_recovery_operations`; gelesen werden nur `id` und `activated_at`. Bei der nächsten Schemaänderung an dieser Stelle auf Spaltenrechte verengen (wie in 070).
- **T-055c, TL-Review (P3):** Fälle mit „Vollständigkeit unbestätigt“ bleiben bis T-016 in „Zeiten prüfen“ und stehen nach Eingangszeit vor neueren offenen Fällen. Bei vielen solchen Fällen offene zuerst zeigen.
- **T-055c, lokale Prüfstrecke (P2):** Der erste Nicht-root-Backup-Lauf brach mangels Docker-CLI im vorhandenen Testimage ab; dieselbe Suite lief mit UID1000 und eingebundener vorhandener CLI grün. Frühere Implementierungs-/Fixturefehler (TRUNCATE-Reset, Rechte-Matrix, Schema043 im aktuellen Lifecycle-Test, Browser-Fixturewechsel) und ihre Korrekturen sind in `.t055c-review/bericht.md` dokumentiert; spätere grüne Läufe ersetzen diese Warnsignale nicht.
- **T-055a, lokale Prüfstrecke (P2):** Die ersten Läufe scheiterten an fehlendem Routentyp, einem Shell-Test mit `!` außerhalb einer Bedingung, dem nach Docker-Neustart geänderten Testport, einer unerlaubten Annahme über vorhandene Replay-Zeit, einer im Test falsch formatierten PostgreSQL-Recovery-Zeit, unvollständigen Pause- und Cleanup-Fixtures sowie fehlendem Docker im zusätzlichen Nicht-root-Testcontainer und einem durch Zsh-Modifikatoren falsch angegebenen Test-Mount. Ursachen und Korrekturen stehen mit unveränderten Erstlogs in `.t055a-review/bericht.md`; spätere grüne Läufe ersetzen diese Warnsignale nicht.
- **T-055, TL zum Entwurf (P3):** Hat eine Person nach einem Restore ein zweites Gerät, das sich noch nicht gemeldet hat, kann ein neuer Tap vom ersten Gerät noch automatisch entschieden werden, bevor ihr offener Fall bekannt ist (D-162). Die Prüfung zeigt dann beide; eine Sperre aller Personen bis zur Meldung aller Geräte ist bewusst nicht gewählt.
- **T-144, TL-R1 (P3):** Nach jeder neuen Stundenbasis liest der erste Upload-Durchlauf weiter drei Manifestwerte per Borg. Gemessen am 06.12. nach dem Deploy: Durchlauf nach neuer Basis ohne Upload 6 s (Basisprüfung 1 s), vorher 59 s (54 s); kein Alarm. Der Durchlauf mit Upload nach einer neuen Basis ist noch nicht gemessen, weil im Fenster keine Erfassung lag; beim nächsten `taptime-status` nach einer Erfassung ablesen. Bei erneutem Alarm oder knapper Laufzeit TASK Punkt 3 (Grenze aus Intervall und gemessener Dauer) oder die drei Werte in einem Borg-Aufruf prüfen.
- **T-144, lokaler R2-Vorlauf (P2):** zsh deutete `:r` in `$PWD:$PWD:ro` als Variablenmodifikator und erzeugte das falsche Mountziel; der Test fehlte (Exit 127, vor Testbeginn). Der Bash-Helfer nutzt jetzt `/repo:ro`; Ursache, echter Rotnachweis und beide grünen Benutzerläufe sind in `.t144-review/r2-nonroot-*.log` belegt.
- **T-144, lokale Prüfstrecke (P2):** Der vorhandene Browser-Fokustest prüfte nach Escape vor dem `requestAnimationFrame` des Einladungsformulars (lokale Shard 1 rot, `layout.test.mjs:183`). Diagnose belegt Fokus vor Callback falsch, danach richtig; mit TL-Freigabe wartet der Test jetzt auf den vorgesehenen Fokus und prüft weiter denselben Knopf. Erstfehler bleibt in `.t144-review/ci/ci-web-layout-2.log`, Diagnose in `fokus-diagnose.log`; Ergebnisse der vollständigen Wiederholungen im T-144-Bericht.
- **T-142, Gerät (PO 10.11., P3):** Android braucht beim ersten Öffnen von „Meine Zeiten“ 0,85–1,5 s, das Ziel unter 1 s ist knapp verfehlt; das iPhone zeigt es sofort. Bei Bedarf später mit einem Hermes-Profil am Gerät nachmessen.
- **T-145, unabhängiges Review R1 (P2):** Läuft eine native Aktion von A über einen Kontowechsel zu B hinweg und scheitert das erste Lesen nach der Antwort vorübergehend, kann der `catch`-Fallback bei erneut erfolgreichem Lesen B auf `OPEN_APP` setzen und dessen Nonce drehen. Keine Buchung oder Datenoffenlegung; erneuter Abgleich erforderlich.
- **T-145, lokale Prüfstrecke (P2):** Neuer SDK-Test zunächst mit iOS-16.1-Ziel statt der tatsächlichen Pod-Mindestversion 16.4; Availability-Fehler vor der Intent-Prüfung. Der Test leitet das Ziel jetzt aus der Podspec ab; Erstfehler bleibt in `.t145-review/focused.log`.
- **T-142, TL (P3):** Beim schnellen Tabwechsel nutzt „Meine Zeiten“ einen bestätigten Stand bis 30 s weiter; fremde Änderungen (Verwaltung, anderes Gerät) erscheinen erst danach oder mit „Aktualisieren“.
- **T-142, lokale Messstrecke (P2):** Erster Browser-Vorlauf begann vor dem fertigen Spitzenprofil-Export und brach mit `ENOENT` ab; vollständige Vergleichsserien erst nach dem Export und ohne parallele Prüf-/Buildlast. Ein Testaufruf vom Repository-Root fand wegen des Workspace-Filters keine Tests; im Mobile-Workspace korrekt ausgeführt. Werkzeugfehler und getrennte Abschlussnachweise in `.t142-review/bericht.md`.
- **Tests mit festem Monatsfenster (TL 09.11., P3):** `T085QuotaPostgres` „removes“ und „employees receive no quota fields“ (Oktober) sowie `TimeEntryExportPostgres` (Juli) setzen mit heutiger Zeit und lesen einen festen vergangenen Monat; sie können seitdem ohne Aussage bestehen. Beim nächsten Anfassen auf eine Zeit im Fenster stellen (Muster `011e67e`).
- **T-141, TL (P3):** Die nativen Namenstests (Kotlin, Swift) laufen nur mit lokalem Gradle-Cache bzw. unter macOS; in der GitHub-CI werden sie übersprungen, wie bei T-104b.
- **T-141, unabhängiges Review (P2):** Swift nimmt den ersten Graphemcluster, Kotlin den ersten Unicode-Codepoint; bei nicht vorkomponierbaren Zeichenfolgen etwa „किरण शर्मा“ entstehen `कि. श.` bzw. `क. श.`. Keine Offenlegung des vollen Namens; die vereinbarten Beispiele stimmen überein.
- **T-141, lokale Prüfstrecke (P2):** Zusatzrunner zunächst ohne Log-Verzeichnis (`ENOENT`, vor jedem Test), nach eigener Verzeichnisanlage grün. Zusätzlicher Mobile-Lauf in der Sandbox scheiterte in zwei unveränderten Swift-Tests am gesperrten Compiler-Cache (`Operation not permitted`); CI mit Cache-Zugriff grün. Erstfehler und Abschlusslauf im lokalen Bericht.
- **T-140, TL-R1 (P2/P3):** Ohne bekannte Grundlage zeigt „Erfassen“ offline nur den Hinweis statt der früheren Karte (P2); „offline gespeichert“ erscheint auch mit Netz bis zur Bestätigung in App und Sperrbildschirm (P3).
- **T-140, unabhängiges Review R1 (P2):** Bei lokalem Ende von A und serverseitigem Ende von B mit gleichem Ergebnisstatus und anschließend leerem Aktivstand fehlt der Abweichungshinweis; betroffene Stop-Zeit-ID künftig mitvergleichen.
- **Lokale CI (T-140, P2):** Host-Node 26 überschattet JSDOM-`localStorage`; Webtests scheitern. Workflow-Node 24.17.0 ist installiert und wird für den CI-Nachbau explizit im PATH gewählt. Erstfehler bleibt in `.t140-review/ci/ci-quality-final-10.log`. TL-R1: Sandbox-Zugriffe auf Build-/Compiler-Caches und lokale Testdienste waren gesperrt; nach Freigabe grün. Ein 5-s-Timeout im unveränderten Konfigurationstest unter Parallelbetrieb trat einzeln und im vollständigen Quality-Lauf nicht erneut auf (`tl-r1-mobile.log`, `tl-r1-regressionen.log`).
- **Android-Karte (T-139, unabhängiges Review R2, P2):** Nach einer geworfenen DB-Leseoperation vor dem Speichern erscheint der Wiederholungshinweis, der Scan bleibt aber bis zur nächsten Sitzungserneuerung gesperrt.
- **T-104e, TL-R1 P3-1:** Fehlt die Archiv-Anforderungszeile nach Prozessende zwischen COMMIT und Registrierung, bleibt `archiveStatus` pending; erneutes Senden derselben Befehls-ID behebt das.
- **T-104e, TL-R1 P3-6:** Android-Wiederherstellen nach Wegwischen und SAVING in `project` nur durch Quelltext-Tests abgedeckt; Nachweis per Geräteabnahme.
- **T-135, unabhängiges Review R1 (P2):** Beginnt eine laufende Zeit während einer Cursor-Seitenfolge der Tageszeiten, fehlt sie gegebenenfalls bis zum Aktualisieren; der neue Leser vergleicht den laufenden Stand nicht auf jeder Folgeseite. Schreibprüfung unverändert.
- **Lokale CI (T-135, P2):** `T104cNative` erreichte beim parallelen Prüf-/Messaufbau das 60-s-Swift-Compilerlimit; unverändert separat in 45 s grün. Ursache Last wird vermutet; Erstfehler bleibt in `.t135-review/ci/ci-quality-10.log`.
- **Test, TL-R1 T-104e (P2):** admin-web `T108Experience` („loads the named person from a later page …“) wackelt unter Last; lokaler R2-Quality-Lauf grün.
- **Lohnexport (T-123a, TL-R1):** Personalnummer mit führendem Bindestrich erscheint wegen des Formelschutzes als `'-…` (P2, Ursache im Brief, mit T-123b) · Zahl „ohne Personalnummer“ in Pilotgröße nicht gemessen (P3) · Monatsübersicht sortiert Umlaute nach Z (P3).
- **Betrieb (T-132, TL-R1, offen):** Borg-Altkonfiguration vor dem Löschen beiseite schieben statt `rm` (Konfliktfall); `Persistent=true` kann nach Neustart Sicherung und Probe zugleich nachholen; `plan_restore_space` ruft für jedes WAL-Archiv `borg list` auf (PITR-Laufzeit); monatliche Einzellöschung mit T-136b durch Sammellöschung ersetzt (wirkt mit dem gemeinsamen Deploy).
- **Export (T-099b, TL-R1, P3):** Fehler vor dem ersten Exportbyte führen zum Verbindungsabbruch statt 503.
- **Export (T-099b, TL-R1, P3):** FOR-SHARE-Sperren auf Akteur, Mitgliedschaft und Betrieb bleiben während des Downloads bestehen (bis 8 s).
- **Export (T-099b, TL-R1, P3):** `ExportConnection.close()` wartet ohne Zeitgrenze auf `client.end()`.
- **Export (T-099b, TL-R1, P3):** Der Abbruch nutzt eine neue Verbindung außerhalb der zehn Plätze.
- **Export (T-099b, TL-R1, P3):** Die Vorab-Zählung zählt die View ohne die Joins von v2 bis v4.
- **Migration (T-099b, TL-R1, P3):** Die Indizes in 063 werden ohne `CONCURRENTLY` angelegt.
- **Export (T-099b, TL-R1, P3):** Ein voller Spitzenmonat braucht beim Client etwa 10 Mbit/s innerhalb der 8-s-Frist.
- **Lokale CI (T-099b, P2):** ShellCheck-Sammellauf vom lokalen VM-OOM-Killer beendet; gleicher Dateisatz mit gleicher
  Linux-Version einzeln grün. Host-v0.11 meldet bestehende SC2329-Hinweise; CI-v0.9 grün, Infrastruktur unverändert.
- **Lokale CI (T-132, P2):** der T-092-Offlinetest mischt Host- und Datenbankuhr; mit PostgreSQL in Colima trat ein ungültiges Zeitdelta auf. Uhrabweichung belegt; kompletter C2-Lauf mit PostgreSQL auf demselben Host grün, Details in `.t132-review/`.
- **Sperrbildschirm iPhone (T-104c):** ein Link, der nach einem Hintergrundstart ankommt, geht verloren (der Start
  landet ohnehin auf „Erfassen“) · das Plugin übernimmt `ios.version` nicht (heute ungenutzt) · Zeitüberschreitung und
  TLS-Fehler gelten als „Noch nicht bestätigt“ statt „Nicht gesendet“ · nach der 8-Stunden-Grenze von iOS erst beim nächsten Öffnen wieder sichtbar ·
  `@expo/plist` ist nur indirekt vorhanden (alle P3).
- **Sperrbildschirm Android (T-104b):** ein 401 beim Ausstellen entfernt Stand und Meldung vor dem zweiten Versuch;
  scheitert dieser, fehlt die Meldung bis zum nächsten Öffnen (P2) · „Wird gesendet …“ bleibt nach Prozesstod bis zum
  Öffnen · „Wird übertragen …“ auch ohne tatsächliche Übertragung (abgelehntes Speichern, angehaltene Übertragung) ·
  nach bestätigter eigener Erfassung einmal „Der Stand hat sich geändert“ · Ablauf von „Zeit beendet“ auf dem
  Hauptthread, Entschlüsseln auf dem JS-Thread · Rennen „gesendet/nicht gesendet“ nur in der Beschriftung ·
  verworfenes Empfänger-Ergebnis bei einem Scan während „Erneut senden“ · `permissionAsked` geht bei
  Entschlüsselungsfehler verloren · der Abgleich verliert eine Änderung während eines laufenden Abgleichs · unter
  Android 7 bleibt „Zeit beendet“ nach Prozesstod bis zum Öffnen (alle P3) · `FOREGROUND_SERVICE` ist gesperrt, der
  WorkManager-Dienst bleibt deklariert und unbenutzt (gewollt).
- **App:** nach gescheitertem Neustart der Laufzeit kann die Sitzung außerhalb der Startreihenfolge starten (T-115,
  P2) · ein dauerhaft
  defekter Android-Schlüsselspeicher zeigt P01 mit „Erneut versuchen“ statt Support-Hinweis (T-115) · Kopf zeigt die E-Mail statt „Name · Rolle“, die Sitzung liefert keinen Namen (T-107) · nach einer
  Offline-Aktion bleibt die Karte der laufenden Zeit auf „Erfassen“ bis zur Bestätigung gesperrt (T-107) · Anzeige „wird gesichert“ eines Verwaltungsstopps nur im Speicher · „Meine Zeiten“ nur
  laufender und Vormonat, Summe nur über den geladenen Zeitraum (T-077, T-058) · Kalenderwoche über zwei Monate „nicht
  vollständig geladen“ (T-079) · offline vor einem Rollenwechsel erfasst → Prüffall (T-080) · Abbruch im
  Vorbereitungsfenster des Kontowechsels → Schutzzustand, jede fremde `.db`-Datei im SQLite-Ordner ebenso (T-076) · iOS
  Uhrdatei bei gesperrtem iPhone nicht lesbar (T-072, wichtig für T-073/T-104) · Sitzungsvergleich ohne
  Verwaltungsumfang (T-059) · Android SecureStore prüft das Ergebnis von `commit` nicht · Web-Export der App scheitert an
  `wa-sqlite.wasm` (P2) · `NativeAndroidFeedback` bedient auch iOS (Name, T-112) · alte App-Builds können nach Deploy 5 gelöschte
  Einträge ohne Grund (`none`) nicht anzeigen, bis der neue Build installiert ist (T-116a) · Suchtest „Kunden“ einmal über
  5 s bei paralleler Last, isoliert 0,7 s (T-118b; zweiter Fall 15.10., Test in T-105 mit eigener Frist gehärtet) · fällt ein Token-Refresh genau mit einer Karte
  zusammen (erster Vordergrund nach über einer Stunde im Hintergrund), kann die Sitzungsbenachrichtigung die Zeitgrenze
  der Erfassung ein zweites Mal verschieben (T-121, P3, Fall „morgens als Erstes“ im Nachtest).
- **Beschäftigte (T-102):** wird beim Blättern jemandem der Zugang entzogen, können Personen nach ihm auf der nächsten
  Seite fehlen (Aktualisieren hilft).
- **Paket (T-075):** eine nie angenommene Einladung belegt den Platz, bis der Zugang entzogen wird (gewollt, D-087) ·
  `operator_create_organization_v3` ist eine Kopie von v2 mit Paketgröße, v4 (T-107) zusätzlich mit Namen; v2 und v3
  beim nächsten Rückbau entfernen.
- **Web:** globale Aktualisierung lädt Kundenstunden nicht neu (T-084) · Tags für die Standortleitung nur in der App
  (T-062) · ungeteiltes Bündel über 500 kB · Inhaltslinks 44 px, Blatt ohne Überschrift, zweimal „Hauptnavigation“
  (T-074) · `/app` bricht bei 200 % Schrift und 390 px mitten im Wort um, ohne Trennstrich (T-120, P3) ·
  Übersicht überschreibt beim Prüfen den Suchstand der Einrichtung (T-118b, P3) · Archiv-Markierungen bleiben nach
parallelem Entzug oder Löschen trotz „Aktualisieren“ bis zum Seiten- oder Monatswechsel alt (T-127b, P2) · am Handy
leere Feldbeschriftungen („Zeiten“ bei Projekten im Archiv, „Hinweise und Aktionen“ in nur lesenden Zeiten, „Aktionen“
bei der eigenen Zeile unter Zugänge) und „gelöscht“ doppelt bei gelöschten Kunden; Archiv-Reiter brechen bei 390 px um
(T-127b, P3) · am Handy dehnt sich die Pille
  „läuft“ in der gestapelten Tabellenzeile über die volle Breite (T-122a, P3) · Admin-Bündel über 500 kB, Vite warnt
  (T-122a, P2, keine neue Bündelarchitektur in der Gestaltung) · „Passwort vergessen“ braucht `SubmitEvent.submitter` (Safari ab 15.4, T-101) · Zeitfehler in
  Lohnexport-Korrektur und „Zeiten prüfen“ nicht mehr per `aria-describedby` an den Feldern (T-113) · Anlegen meldet
  Fehler 23514 als ungültige Eingabe, unbekannter Standort als `forbidden` (T-090) · abgewiesene Prüfposten ohne Erklärung.
- **Server und SQL:** `read_managed_person_time_v2` übernimmt Details und Kalender als Kopie aus v1 (sonst griffe die Frist
  aus D-115); beim nächsten Rückbau auf eine gemeinsame Funktion zurückführen (T-127a, P3) · direkter SQL-Pfad `taptime_admin_setup` prüft keine Betriebspause (T-085) · `xmin` über
  `::text::xid` (T-086, mit der nächsten Migration) · mehrere Standort-Grants im Handy-Vertrag nicht
  darstellbar (T-059) · Nachtragen ohne externen Archivnachweis bis T-016 (D-078) · frühere Offline-Prüfgründe vor
  `administration_stopped`, Dreiminutenmeldung kann sich verzögern (T-069) · Geräteuhr bei manueller Erfassung,
  unbegrenzter vergessener Stopp, Offline-Pausenkonflikte ohne aktive Zeit · Lease-Bindung nach Restore (P1, eigene
  Aufgabe T-055) · C3E2-Test „expired deadline“ einmal rot beim neuen Versuch (13.10., Ursache offen); seit T-116a wird
  eine Verbindung mit gescheitertem ROLLBACK verworfen, beobachten · Rotnachweis der SQL-Tests zum Entfernen fehlt
  (Prozess, T-116a); ebenso für die später ergänzten T-118a-Tests (Parallelität, Historie, Seiten) ·
  `taptime_admin_setup_data_function_owner` liest `memberships` seit 057 ganz statt spaltenweise (T-118a, P3) ·
  `read_mobile_work_targets_v2` und `read_time_backfill_targets_v2` sind seit 057 unbenutzt, beim nächsten Rückbau entfernen.
- **Betrieb:** Deploy-Kantenprüfung zeigt direkt nach dem Caddy-Neustart einmal `curl: (7)`, der nächste Versuch ist
  grün (06.10.) · WAL-Spool gehört UID 999 (Kollision mit `dnsmasq`, T-057) · Kantenprüfung nach dem Caddy-Wechsel
  schließt die Backend-Gesundheit ein (T-031) · `taptime-landing-password` ohne Eingabeaufforderung · systemd meldet
  „unit file changed“ beim Ordnerwechsel · `registered_chain_watermark` liest direkt statt über eine Lesefunktion ·
  Health ohne Cache, alte Caddy-Assets · Caddy-Negativprüfung: EXIT-Trap verliert `holder` · Monitoring-Test braucht
  GNU-Werkzeuge · ShellCheck CI 0.9 gegen lokal 0.11 · DNS-Wildcard nach dem Pilot verengen · MONITORING.md: nach
  `cat ntfy.new` gleich `clear`; für `daily-healthchecks.curl` fehlt eine Befehlsfolge, bewährt hat sich `grep -v '^url'
  healthchecks.curl >`, `read -rs u` und `printf … >>` (T-024, P3, mit der nächsten Runbook-Änderung) · DEPLOY.md,
  Stufe 2: Der Befehl für die Einladungsadresse ist an der US-Konsole kaum fehlerfrei zu tippen (Unterstriche,
  Doppelpunkt); bewährt hat sich `k=$(grep -io "^taptime.emplo.ee.invitation.redirect.url" $f)` und `,` als
  Trennzeichen in `sed` (T-162) · `T068aOperatorApi.test.ts` nennt als abgewiesene Kundenadressen nur die neuen (P3).
- **Sicherheit:** in T-119 (CSP, SECURITY DEFINER, Policies, Anmeldung nach D-139).
- **Entwicklung:** Root-Build mit veralteten Workspace-Deklarationen (Reihenfolge Identity → Administration → API) ·
  Swift-Tests der iOS-Uhr nur auf macOS · Landing-Workflow-Tests nur unter Linux · PostgreSQL-Suiten seriell · PITR-Test braucht Linux-Werkzeuge und
  Linux-Dateirechte (T-116b) · der Codex-Zweitprüfer verlangt laut `.codex/agents/taptime_reviewer.toml` eine technisch
  schreibgeschützte Umgebung, die Codex nicht bietet, und meldet deshalb formal CHANGES REQUIRED ohne Befund (T-134, P3).

# Betriebssichtbarkeit

> **Sofortmonitor aktualisiert am 21.12.2026.**
> Die Datenschutzbeschreibung ist ein Entwurf des Technical Lead vom 22.10.2026
> (Migration 062, bis T-104c) und keine Rechtsberatung.

Die Backend-Diagnosen gehen als JSON nach stderr; Docker leitet sie mit dem Tag
`taptime-backend-api` an journald weiter. Der eigene Logschreiber erzeugt `timestamp`,
`error_class`, `correlation_id` und optional `route` aus dem Diagnosevertrag. Auf den
Einladungswegen `account_invitation_provider_request` und `account_invitation_needs_attention`
können `organization_id`, `administrator_membership_id`, `operator_id`, `target_account`
und `reason` hinzukommen. Kennungen werden nur als gültige UUID, Gründe nur aus der festen
Auswahl übernommen; ein E-Mail-Fingerabdruck wird nicht ausgegeben. `target_account` kann
die Kennung des Anbieterkontos enthalten. Diese Angaben sind zu Personen zuordenbar.
Zweck ist neben der Störungsbehebung der Nachweis von Anbieteraufrufen beim Einladen und
Fällen mit Handlungsbedarf. Namen, E-Mail im Klartext, Kundenbezeichnungen, Zeitinhalte,
Token und Anfragekörper übernimmt dieser Logschreiber nicht. Das ist keine Aussage über
sämtliche Dienst- oder Anbieterprotokolle. Datenbank-Audits, Namensänderungshistorie und
Anmeldestand sind getrennte Datenbestände; die journald-Frist löscht sie nicht.

```sh
journalctl CONTAINER_TAG=taptime-backend-api --since today --output=cat
```

Die aus `infrastructure/logging/taptime-journald.conf` versioniert installierte Datei
`/etc/systemd/journald.conf.d/60-taptime.conf` begrenzt alle Journale auf 14 Tage und 256 MiB bei
mindestens 1 GiB freiem Plattenplatz. Der API-Container muss den Docker-Logging-Treiber
`journald` und den Tag `taptime-backend-api` verwenden.

## Sechs Meldungen

| Text | Prüfung | Versand |
|---|---|---|
| `API antwortet nicht` | jede Minute | ntfy, Priorität 5, einmal je Ausfall |
| `<Route> <Anzahl>` | jede Minute, mindestens fünf HTTP-5xx-Antworten derselben API-Route in den letzten fünf Minuten | ntfy, Priorität 5, einmal je betroffener Route bis zur Erholung |
| `WAL-Archivierung steht: <Ursache>; at=<UTC>` | jede Minute; Status fehlt/ist nicht `ok`, Lebenszeichen fehlt, laufender Durchlauf überschreitet 600 s oder älteste benötigte WAL-Position und letzter extern bestätigter Wasserstand belegen keinen rechtzeitigen lückenlosen Fortschritt | ntfy, Priorität 5, einmal je Ausfall |
| `Sicherung überfällig` | täglich 08:00 Europe/Berlin, letzter Erfolg älter als zwei Stunden | gebündelt, ntfy, Priorität 3 |
| `Wiederherstellungsprüfung fehlgeschlagen` | täglich 08:00 Europe/Berlin, letzter Status nicht `ok` oder älter als acht Tage | gebündelt, ntfy, Priorität 3 |
| `Platte über 80 Prozent` | täglich 08:00 Europe/Berlin, Belegung mindestens 80 Prozent | gebündelt, ntfy, Priorität 3 |

Der Sofortmonitor zählt die eigenen Abschlusszeilen des Backends mit `error_class=http_5xx`.
Jede abgeschlossene 5xx-Antwort auf einer registrierten API-Route erzeugt genau eine solche
Zeile mit dem festen Routennamen. Weitere Diagnosen zur selben Anfrage, Einladungen, Fehler
von Caddy und der eigene Erreichbarkeitstest unter `/health` zählen nicht mit. Die Nachricht
enthält nur Route und Anzahl, etwa `offline_lifecycle_v4 7`. Bei einem Alarm lokal die
Diagnosen dieser Route prüfen. Keine Protokollzeilen weiterleiten.

Der Sofortmonitor legt `/var/lib/taptime-monitor/server-errors` nach erfolgreicher Zustellung
mit Modus 0600 an. Er ersetzt die Liste gemeldeter Routen atomar, streicht Routen unter der
Schwelle und entfernt die leere Datei. Danach kann dieselbe Route erneut melden. Bei Stilllegung
entfernt root die Datei nach dem Anhalten des Monitors. Bei Lesefehlern im Journal bleibt der
Zustand erhalten. Fehlgeschlagene Zustellungen werden beim nächsten Lauf erneut versucht,
solange die Schwelle erreicht ist. In beiden Fehlerfällen bleibt das Lebenszeichen aus.

Für eine lokale Probe mit Testdaten im Repository `bash infrastructure/monitoring/tests/server-errors.test`
ausführen. Der Test simuliert Journal und Versand. Er prüft die Schwelle, doppelte
Meldungen, die Erholung und den Ausfall von Journal oder Versand.

Das normale WAL-Altersfenster wird aus
`WAL_ARCHIVE_INTERVAL_SECONDS * WAL_ARCHIVE_MISSED_CYCLES` aus derselben Backup-Konfiguration
abgeleitet, die Empfänger und Archivierer steuert. Bei Rückstand werden die älteste noch
benötigte WAL-Datei und der letzte externe Archivstand gemeinsam ausgewertet; ein späteres
Archiv hinter einer älteren Lücke ist ausdrücklich nicht gesund. Auch bei leerer
Ereigniswarteschlange löst ein stehender Empfänger oder veralteter Status aus.

Die WAL-Meldung nennt genau eine zuerst fehlgeschlagene Prüfung und die Prüfzeit in UTC:
`Sicherung läuft seit … min`, `Wiederherstellungsprüfung läuft seit … min`,
`Durchlauf hängt seit … min (Phase base)`,
`Archivierer ohne Lebenszeichen seit … min`, `WAL-Segment wartet seit … min` oder
`Status nicht ok` (auch bei fehlender/ungültiger Evidenz oder einer Lücke).
Minuten sind abgerundet; die Grenzen werden in Sekunden geprüft. Phase und Text stammen
aus einer festen Auswahl, niemals aus Fehlermeldungen von Borg oder systemd. Keine Pfade,
Adressen oder Geheimnisse werden übernommen. Solange derselbe Ausfall ansteht, bleibt es
bei einem Alarm, auch wenn später eine andere Prüfung fehlschlägt.

`WAL-Archivierung steht` bedeutet: Der externe Archivnachweis fehlt oder ist nicht rechtzeitig
aktuell. Drei mögliche Ursachen sind ein ausgefallener WAL-Empfänger/Archivierer, ein nicht
erreichbares Borg-Repository oder eine noch nicht abgeschlossene WAL-Datei. Der Empfänger
überträgt bereits laufend, Borg archiviert aber nur abgeschlossene Dateien. Die Compose-Dateien
setzen kein `archive_timeout` (D-066): Sonst erzeugen die Archivquittungen selbst fortlaufend
neue Segmente. Der Archivierer fordert in jedem Durchlauf einen Wechsel an, wenn eine offene
Anforderung im noch offenen Segment liegt. Er wartet danach höchstens zehn Sekunden auf die
vollständige Datei im Spool und archiviert sie im selben Durchlauf. Trifft sie später ein,
wird sie im nächsten Durchlauf abgeholt; eine `.partial`-Datei wird nie archiviert. Eine
Anforderung in einem schon geschlossenen Segment löst keinen weiteren Wechsel aus. Das Alarmfenster bleibt
unverändert; Segmentabschluss allein ist noch kein externer Archivnachweis. Bei einem Alarm
Empfänger/Archivierer, Repository-Erreichbarkeit und die älteste offene Anforderung samt
lückenlosem Archivstand prüfen.

Zwischen den Durchläufen liegt jeweils die halbe konfigurierte Pause. Jeder Durchlauf prüft
Empfänger, offenen Archivbedarf, Datenbank-Wasserstand und vollständige Spool-Dateien. Ohne
Arbeit und bei unverändertem Wasserstand entsteht der frische Status `ok` lokal, ohne Borg.
Vollständig quittierte Spool-Reste werden nach lokalem Prüfsummenvergleich entfernt;
Timeline-Historien ohne Quittungsvertrag werden weiterhin extern abgelegt. Bei Arbeit, geändertem
Wasserstand oder nach `WAL_ARCHIVE_RECONCILE_INTERVAL_SECONDS` (Standard 900 s) läuft der
Vollabgleich. Er lädt genau eine Archivliste für Basis, Marker und WAL-Kette. Fehler bleiben
`failed`, bis ein Vollabgleich wieder erfolgreich ist; fehlende Basis/Verifizierung behält
weiterhin den eigenen Wartezustand.

Die drei unveränderlichen Manifestwerte der neuesten Basis (Systemkennung, Archiv-Clusterkennung,
Start-WAL-Datei) liest der Archivierer einmal je Basis und Dienstlauf. Unter derselben Borg-Sperre
legt er `latest-base-manifest` im vorhandenen `WAL_ARCHIVE_CACHE_DIRECTORY` an. Eigentümer ist der
effektive Benutzer, produktiv root; Datei 0600, Verzeichnis 0700. Der Cache ist an den exakten
Basisnamen und das konfigurierte Repository gebunden. Eine neue
Basis wird neu gelesen und ersetzt die Datei atomar, erst nach gültiger Clusterbindung und
erfolgreicher Start-WAL-Prüfung. Ungültige, fremde, verlinkte oder unsicher berechtigte Cache-Dateien
lassen den Durchlauf scheitern; sie werden nicht als Erfolg gewertet. Bei jedem Dienststart
entfernt der Archivierer den Cache und Reste unter `latest-base-manifest.*`, auch nach Restore
oder unterbrochenem Schreiben. Beim Rückbau entfernt root diese Dateien nach dem Anhalten des
Dienstes. Es entsteht keine Archivquittung: Die exakte Existenz des Start-WAL wird in jedem
Vollabgleich im frisch unter Sperre geladenen Inventar geprüft; ein fehlender Name bleibt ein
Fehler. `borg info` berechnet dafür keine zusätzlichen Archivstatistiken mehr. Upload-Read-back
und lückenlose Kettenprüfung bleiben unverändert. Die tiefe
Wiederherstellungsprüfung liest weiterhin selbst aus Borg. Ein gelöschter Cache wird beim
nächsten Vollabgleich neu aufgebaut.

Zu Beginn jedes Durchlaufs und bei jedem Phasenwechsel ersetzt der Archivierer atomar
`wal-archive-progress` neben seiner konfigurierten Statusdatei (Eigentümer ist der effektive
Benutzer, produktiv root; Modus 0600, kein Symlink).
Die Datei enthält den festen Durchlaufbeginn und die Beobachtungszeit in UTC, die Phase
sowie PID, Linux-Prozessstart und Bootkennung. Sie enthält kein `ok`. Bei regulärem Ende,
Fehler, TERM/INT/HUP und beim Dienststart entfernt der Archivierer die Datei; nach SIGKILL
oder Neustart wird ein Rest wegen der nicht mehr lebenden Prozessidentität verworfen.
Beim Rückbau entfernt root sie nach dem Anhalten des Archivierers aus dem Zustandsverzeichnis.

Nur ein gültiges Zeichen eines noch lebenden Prozesses toleriert ein veraltetes Lebenszeichen.
Die 600 s (`WAL_ARCHIVE_CYCLE_MAX_SECONDS`, fest im Code) zählen ab dem späteren von
Durchlaufbeginn, Sicherungsende und Ende der Wiederherstellungsprüfung. Die Endzeiten kommen
aus systemd (`InactiveEnterTimestamp`, auch bei Abbruch); während die Dienste laufen,
gelten ihre eigenen Obergrenzen unten. Phasenwechsel und weitere Wächterprüfungen verlängern
die Durchlauffrist nie. Nach 601 s ab diesem festen Beginn alarmiert der Wächter auch bei
frischem Status; die gemeldeten Minuten zählen ebenfalls ab diesem Beginn.
Fehlendes oder ungültiges Zeichen gewährt keine zusätzliche
Zeit; das normale Fenster bleibt 120 s bei 60 s × 2. Der Wächter liest zuerst den
Sicherungs- und Prüfzustand, Fortschritt und Archivstatus und nimmt danach die Prüfzeit. Ein während
dieser Abfragen frisch geschriebenes Zeichen wird so nicht als zukünftig verworfen.
Die Reihenfolge verlängert keine Frist. Ein fehlender/fehlgeschlagener Status und
überfällige wartende Segmente werden durch Fortschritt nicht gesund. Sicherungspause und
einmalige Nachholfrist gelten weiterhin wie unten beschrieben.

Der Archivierer legt im vorhandenen Cache-Verzeichnis `reconcile-state` als reinen Takt-Hinweis
an und ersetzt ihn nach erfolgreichem Vollabgleich. Er entfernt ihn bei Fehler und Dienststart;
fehlende, unpassende oder unlesbare Inhalte erzwingen ebenfalls den Vollabgleich. Darin stehen
Zeitpunkt, Clusterkennung und zuletzt geprüfter Wasserstand, keine Zugangsdaten. Die Datei ist
keine Archivquittung: Jeder Status liest den aktuellen Bedarf und Wasserstand aus PostgreSQL.
Ein Rücksprung der Uhr erzwingt den Vollabgleich. Die Laufzeiten kommen
zu den Pausen hinzu. Intervall, verpasste Zyklen und das daraus berechnete Alarmfenster bleiben
unverändert. Ein Einmallauf führt weiterhin genau einen Durchlauf aus. Eine Journalzeile
`WAL cycle` nennt Dauer in Sekunden, neu hochgeladene Segmente, abgeglichene Archive,
angeforderten Wechsel (0/1) und Exit-Status. Zusätzlich nennt sie die Dauer der Phasen
`database_seconds`, `archive_list_seconds`, `base_seconds`, `upload_seconds`,
`reconcile_seconds` und `lock_seconds`, auch bei Fehlern. Die Phasen sind disjunkte
Ablaufabschnitte in ganzen Sekunden: Datenbank umfasst lokale Vor-/Nachprüfung und Status,
Basis/Hochladen/Abgleich schließen ihre jeweiligen SQL-Aufrufe ein; Sperrwartezeit steht
separat. Am Ende steht `at=<UTC>` mit der Zeit am Durchlaufende. Der Anfang bleibt
`WAL cycle: `; der unveränderte Filter von `taptime-status` zeigt alle bisherigen Kennzahlen
und verwirft das zusätzliche Zeitfeld. Dafür ist kein Konsolenschritt nötig.
Die Zeile enthält weder Speicherpfade noch Adressen.

Auch `taptime-restore-verify.service` hält die Borg-Sperre. Während die Einheit läuft oder
auf die Sperre wartet (`activating`, `active`, `deactivating`), pausiert die WAL-Prüfung bis
höchstens 90 Minuten ab `InactiveExitTimestamp` (`RESTORE_VERIFY_PAUSE_MAX_SECONDS=5400`).
Danach lautet die Ursache „Wiederherstellungsprüfung läuft seit … min“, auch bei frischem
Archivstatus und gleichzeitig wartender Sicherung. Die feste Grenze wird weder gelernt noch
durch weitere Wächterläufe verlängert. Ohne laufende Prüfung gelten die bisherigen Regeln.

Nur die geplante Sonntagsprüfung ohne Pin, Zielzeitpunkt, Migrationsprobe oder Materialisierung
schreibt ihren bestehenden Restore-Status als fehlgeschlagen, wenn ihr eigenes Aufräumen
fehlschlägt oder danach der letzte erfolgreiche Aufräumlauf mehr als acht
Tage zurückliegt bzw. nicht belegt ist. Der Tagesmonitor meldet dies über die vorhandene
Wiederherstellungsmeldung. Eine gepinnte Deploy-Probe bleibt bei erfolgreicher Wiederherstellung
`ok`, auch bei altem Aufräumerfolg, `unregistered` oder Aufräumfehler; das Aufräumergebnis
bleibt in `retention-status` sichtbar. `unregistered` allein ist kein Fehler, hebt aber
die Acht-Tage-Regel der Sonntagsprüfung nicht auf. `partial` bedeutet einen Budgetstopp, auch
wenn Borg nach SIGINT noch einen Checkpoint geschrieben hat; der nächste stündliche Lauf
inventarisiert den tatsächlichen Bestand neu. Ein echter Borg-Fehler bleibt `failed` mit
24 Stunden Abstand zum nächsten Versuch. Die 30–60 Sekunden SIGINT-Kulanz und Compact sind
bereits im Aufbewahrungsbudget enthalten und verlängern keine Alarmfrist.
erst `ok` setzt den letzten vollständigen Erfolg. Der Tagesmonitor meldet
„Sicherungsaufbewahrung fehlgeschlagen oder seit acht Tagen nicht vollständig“ bei `failed`,
fehlendem/ungültigem Status oder fehlendem vollständigen Erfolg der letzten acht Tage. Eine neue
Teilmenge setzt diese Frist nicht zurück. Ein Schreibfehler
von `archive-counts` erscheint nur auf stderr und macht den WAL-Durchlauf nicht ungültig.

Basissicherung und Archivierer halten dieselbe Borg-Sperre. Solange die Sicherung läuft oder
auf diese Sperre wartet, pausiert der Wächter die WAL-Altersprüfung für die doppelte Dauer der
letzten abgeschlossenen Sicherung, mindestens 600 und höchstens 3300 Sekunden. Ohne gültige
gemerkte Dauer gelten 600 Sekunden. Bei inaktiver Sicherungseinheit merkt der Wächter
`InactiveEnterTimestamp − InactiveExitTimestamp`; die laufende Sicherung verlängert ihre
Toleranz niemals selbst. Ein gültiger Aufbewahrungsstatus (`running`, `ok` oder `partial`) aus genau dieser Sicherung
gewährt zusätzlich bis zu `BACKUP_RETENTION_BUDGET_SECONDS` ab Aufbewahrungsbeginn (Standard 600 s,
zulässig 90–600 s), insgesamt weiterhin höchstens 3300 s ab Sicherungsbeginn. Blockfortschritte
ändern diesen Beginn nicht; auch die Abschlussarbeiten behalten dieselbe feste Frist.
Alte, zukünftige oder unsichere Statusdateien verlängern nichts.
Danach meldet er `WAL-Archivierung steht`, auch
bei frischem Status ohne offene Anforderung. Der Beginn folgt dem Verlassen des inaktiven
Zustands der Sicherungseinheit (`InactiveExitTimestamp`); ein `oneshot` ist während
`ExecStart` einschließlich Sperrwartezeit noch `activating`. Nach dem Ende
(`InactiveEnterTimestamp`, auch bei Abbruch) gilt einmalig eine Nachholfrist von
`WAL_ARCHIVE_CATCHUP_SECONDS` (Standard 300 s, zulässig 1–600 s). Für Herzschlag und Datenalter
ist die Frist das spätere Ende aus normalem Altersfenster und Sicherungsende plus Nachholzeit.
Die 120 s des normalen Fensters werden nicht auf die Nachholzeit addiert. Bei einer alten
offenen Anforderung gibt es nach 299 s keinen Alarm, nach 301 s einen. Weitere Wächterläufe
verlängern diese Frist nicht; neuere Anforderungen behalten mindestens ihr normales Fenster. Ein fehlender oder
fehlgeschlagener Archivstatus und eine Lücke bleiben nach der Sicherung Fehler. Der Monitor
liest die Einheitsdaten über die lokale systemd-Verbindung; sein Sandboxprofil erlaubt dafür
`AF_UNIX`. Die Sicherungshäufigkeit bleibt unverändert.

Im laufenden Takt beginnt die Kettenprüfung bei der in PostgreSQL bestätigten Wassermarke
der aktuellen verifizierten Basis: Geprüft werden Anschluss und Lückenfreiheit der neuen
Archive, danach ihre Quittung und Fortschreibung. Bei registrierter Quittung entfällt eine
weitere `borg info`-Abfrage: Die Quittung entstand erst nach bytegenauem Read-back. Ohne
Quittung bleibt der Read-back über `archived_checksum` unverändert. Bereits bestätigte Vorgänger werden dabei
nicht einzeln erneut abgefragt. Ohne eine Marke für diese Basis (auch nach Basiswechsel oder
Restore) wird vollständig ab Basis geprüft. Ein fehlender Anschluss oder eine Lücke erzwingt
ebenfalls diese vollständige Prüfung; eine verbleibende Lücke bleibt ein Fehler. Die tiefe
Prüfung durch `taptime-restore-verify` bleibt unverändert. Der Vollabgleich inventarisiert die
Archivnamen; er ersetzt weder die Wiederherstellungsprüfung noch die Aufbewahrung. Im reinen
Leerlauf kann eine neue externe Störung erst beim nächsten Vollabgleich auffallen (standardmäßig
bis zu 15 Minuten zuzüglich Laufzeit); neuer Archivbedarf löst die Prüfung sofort aus.
Bei bereits registrierter Basis mit gebundener Wassermarke beweist die unter derselben
Borg-Sperre geladene Archivliste deren exakte Existenz; fehlt ihr Name, scheitert der Durchlauf.
Die dafür bisher verwendete `borg info`-Statistik entfällt. Dasselbe gilt für die reine
Existenzprüfung des Start-WAL der neuesten physischen Basis. Basis-Erstprüfung/Neuprüfung
und noch nicht quittierte Uploads behalten ihre übrigen Aufrufe.

Der Wächter erzeugt und ersetzt `backup-duration-seconds` und `backup-pause-max-seconds` unter
`/var/lib/taptime-monitor` atomar als root mit Modus 0600. Die erste Datei enthält die zuletzt
gemerkte Dauer, die zweite die daraus berechnete aktuelle Toleranz. Ungültige Dauerwerte setzen
die Toleranz auf 600 Sekunden zurück. Beim Rückbau hält root den Wächter an und entfernt beide
Dateien; fehlende Dateien stellen beim nächsten Start den Standard wieder her.

`taptime-status` zeigt zusätzlich lokal gespeicherte Archivzahlen (Basis, WAL, Marker) mit
Erhebungszeitpunkt, den letzten Aufräumversuch, dessen Ergebnis, den letzten erfolgreichen
Aufräumzeitpunkt, `partial` mit bestätigter Löschmenge/Rest und die Wächter-Toleranz. Die Zähler
betreffen WAL/Marker des aktuellen Laufs; Basen stehen in der gesonderten Archivzählung.
Beim ersten Lauf nach Deploy 10 kann der alte Rückstand mehrere stündliche Teilläufe erfordern.
Solange acht Tage kein vollständiger Erfolg vorliegt, bleiben Tagesalarm und Wochenprobe rot.
`failed` verlangt Prüfung des lokalen Journals; nicht in einer schnellen manuellen Schleife wiederholen.
Er liest weder Backup-Konfiguration noch Borg und
bleibt während einer Sicherung aufrufbar. Fehlende oder ungültige Zustände erscheinen als
„unbekannt“. Die Archivzahlen stammen von Sicherung und vollem Archivierer-Abgleich; im
Leerlauf können sie bis zum nächsten Vollabgleich unverändert bleiben. Fehler beim Aufräumen
stehen im Journal und im lokalen Status.
**T-083:** Die neuen Statuszeilen erscheinen erst nach dem nächsten Konsolenschritt;
Sicherung, Archivierer und Wächter wirken sofort mit dem Deploy (siehe `DEPLOY.md`).

## Geheimnisse und Telefon

`/etc/taptime-monitor/ntfy.curl`, `/etc/taptime-monitor/healthchecks.curl` und
`/etc/taptime-monitor/daily-healthchecks.curl` gehören `root`, haben Modus `0600` und enthalten
die drei geheimen URLs. Die Skripte übergeben nur den
Dateipfad an curl; das ntfy-Thema und die Healthchecks-UUID erscheinen dadurch nicht in `argv`.
Auch ntfy-Antwortkörper werden verworfen, weil die erfolgreiche Serverantwort den geheimen
Themennamen wiederholt und sonst in stdout beziehungsweise journald landen würde.
Der ntfy-Themenname wird auf dem Server aus 32 Zufallsbytes erzeugt und nur dem Product Owner
zur Einrichtung der App gegeben.

Nach einem Telefonwechsel sind einmalig die Mitteilungen für ntfy zu erlauben. Auf dem iPhone
muss der Product Owner ntfy außerdem in jeden tatsächlich verwendeten Fokus aufnehmen, damit
Priorität 5 dort hörbar zugestellt werden darf; derzeit gehört ntfy in den Schlaf-Fokus. Auf
Android ist entsprechend in ntfy unter `Settings → Channel settings` für den Kanal der
maximalen Priorität das Übersteuern von „Nicht stören“ zu erlauben. Priorität 5 bleibt für beide
Sofort-Meldungen gesetzt, ersetzt aber nicht diese Betriebssystemfreigabe.

### T-024: ntfy-Thema erneuern

Nur der PO an der Root-Konsole nach separater Freigabe; der TL begleitet. Keine Ausgabe mit
Themenname fotografieren oder an den Chat geben. Der PO erzeugt den neuen Namen aus 32
Zufallsbytes direkt in einer geschützten curl-Datei. Jede Zeile einzeln tippen:

```sh
umask 077
cd /etc/taptime-monitor
cp -p ntfy.curl ntfy.old
t=$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')
printf 'url = "https://ntfy.sh/%s"\n' "$t" > ntfy.new
unset t
chown root:root ntfy.new
chmod 600 ntfy.new
cat ntfy.new
```

Nur der PO liest hier den Namen ab und abonniert ihn in der ntfy-App mit denselben
Mitteilungs-/Fokusrechten wie bisher. Den Healthchecks.io-**Down-Webhook** ebenfalls auf die neue
URL umstellen; Body und Header bleiben wie unten. Danach an der Konsole aktivieren und testen:

```sh
mv ntfy.new ntfy.curl
curl -fsS -o /dev/null -K ntfy.curl -H 'Priority: 5' -d 'Taptura Test'
```

Erst nach Empfang am Telefon das alte Abonnement entfernen und `shred -u ntfy.old` ausführen.
Bei einem Fehler `mv ntfy.old ntfy.curl`, App und Webhook wieder auf das alte Ziel stellen und
den TL einschalten. Kein Antwortkörper wird ausgegeben: ntfy würde darin den geheimen Namen
wiederholen. Der PO legt das Ziel an, ändert es bei Rotation/Telefonwechsel und entfernt die
curl-Datei samt App-Abonnement und Healthchecks-Webhook bei Stilllegung. Die endgültige
`ntfy.curl` gehört root:root mit 0600 und wird anschließend getrennt verwahrt.

Healthchecks.io enthält genau einen groben Totmannschalter: Zeitraum fünf Minuten, Nachfrist
15 Minuten. Dieses absichtlich träge Zeitfenster vermeidet Fehlalarme bei normalen
Serverneustarts; den Ausfall nur der API meldet der Server selbst sofort. Der Server sendet jede
Minute nach vollständig erfolgreicher Prüfung von API, Serverfehlern und WAL beziehungsweise erfolgreich
zugestelltem Erstalarm einen leeren `HEAD` an die geheime Ping-URL. Schlägt die Alarmzustellung
fehl, unterbleibt das Lebenszeichen. Nur der Übergang auf *Down* löst einen
POST-Webhook an das geheime ntfy-Thema aus:

- Body: `API antwortet nicht`
- Header: `Title: Taptura Betrieb`, `Priority: 5`, `Tags: rotating_light`
- Kein Up-Webhook, keine E-Mail-Integration

Healthchecks.io erhält aus Taptura ausschließlich Zeitpunkt, Absender-IP und den opaken
Check-Endpunkt eines leeren Lebenszeichens. Es erhält keine Protokolle, Organisations-, Kunden-
oder Personendaten. Für diese Betriebsprüfung verarbeitet der Dienst daher keine
personenbezogenen Daten im Auftrag von Taptura; die vom Product Owner selbst angelegten
Accountdaten verarbeitet der Anbieter nach seiner eigenen Datenschutzerklärung in eigener
Verantwortung.

### Totmannschalter des Tagesmonitors (T-132)

Fehlt die private Datei oder sind ihre Metadaten unsicher, prüft der Tagesmonitor trotzdem alle
Betriebsbedingungen. Er ergänzt dieselbe ntfy-Meldung um „Totmann der Tagesprüfung nicht eingerichtet“
(auch als alleinigen Befund), sendet keinen Ping und endet mit Fehler. Der Deploy weist diesen
Zustand bereits in seiner Vorprüfung anhand der Metadaten zurück.

Der PO legt einen eigenen Healthchecks-Check mit Periode **ein Tag** und Toleranz **eine Stunde**
an. Down-Webhook an das vorhandene ntfy-Thema: „Tagesprüfung ausgeblieben“, Titel „Taptura Betrieb“,
Priorität 5, kein Up-Webhook. Als Vorlage dient `healthchecks.curl.example`; der PO trägt die
zweite UUID nur in `/etc/taptime-monitor/daily-healthchecks.curl` ein (root:root, 0600), niemals in
Befehlsargumente, Chat oder Foto. Nach dem Deploy einmal `systemctl start taptime-daily-monitor`
und `systemctl show taptime-daily-monitor -p Result` prüfen und den Eingang des Pings im Dashboard
belegen. Der Code erstellt und entfernt den externen Check nicht; beim Rückbau entfernt der PO
Check und Datei nach dem Anhalten des Tagesmonitors.

Der Tagesmonitor pingt erst nach allen Prüfungen und gegebenenfalls erfolgreicher Zustellung der
gebündelten Meldung. curl hat je Versuch zehn Sekunden und zwei Wiederholungen; die Einheit endet
spätestens nach fünf Minuten. Ein Zustellfehler oder fehlender/unsicherer Konfigurationspfad lässt
den Lauf scheitern und sendet kein Erfolgssignal. Das bisherige minütliche Lebenszeichen bleibt
ein eigener Check. Beide Checks übertragen nur ein leeres Lebenszeichen.

Die Sicherung und die Wiederherstellungsprobe prüfen ihren Arbeitsbedarf jetzt vor dem Schreiben
gegen dieselbe Plattenschwelle wie der Tagesmonitor. Platzmangel setzt den jeweiligen Status auf
Fehler und nutzt dessen bestehende Meldung. Der Arbeitsordner liegt geschützt auf der Platte;
Lebenszyklus, Reserve und Rückbau stehen in `RESTORE.md`. Hetzners zusätzliche tägliche
Plattenkopien (sieben Plätze) können Arbeitskopien und alte Zugangswerte enthalten; auch nach einer
Rotation bis zu sieben Tage. Sie ersetzen keine grüne Borg-Wiederherstellungsprobe (D-151).

## Installation und Prüfung

Die beiden Skripte unter `/usr/local/sbin`, ihre Services und Timer unter
`/etc/systemd/system` sowie die journald-Konfiguration kommen aus dem Operations-Abbild der
ausgelieferten Version. Der Deploy validiert sie vor Generalprobe und Sicherung, wechselt sie
gemeinsam und liest geänderte Einheiten neu ein. Nur die geheimen Dateien
`/etc/taptime-monitor/ntfy.curl`, `/etc/taptime-monitor/healthchecks.curl` und
`/etc/taptime-monitor/daily-healthchecks.curl` werden getrennt
eingerichtet und vom Deploy nicht verändert. Der Restore-Dienst schreibt seinen dauerhaften
Status nach `/var/lib/taptime-monitor/restore-status.json`; das Verzeichnis ist root-only.
Auf dem bestehenden Produktionsserver sind alle Timer bereits aktiviert. WAL-Empfänger und
Archivierer sind dauerhafte Dienste, keine Timer. Auf einem
Ersatzserver werden sie nach dem ersten erfolgreichen Deploy einmalig aktiviert:

```sh
systemctl enable --now taptime-wal-receiver.service taptime-wal-archiver.service
systemctl enable --now taptime-backup.timer taptime-restore-verify.timer
systemctl enable --now taptime-immediate-monitor.timer taptime-daily-monitor.timer
systemctl list-timers 'taptime-*'
systemctl start taptime-immediate-monitor.service
systemctl start taptime-daily-monitor.service
systemctl is-active taptime-wal-receiver.service taptime-wal-archiver.service
```

Meldungstests verwenden ausschließlich kontrollierte Statusdateien beziehungsweise einen
kurzen API-Stopp. Geheim-URLs werden dabei weder ausgegeben noch als Argument übergeben. Nach
jeder Prüfung müssen API, WAL-Archivstatus, Restore-Status, Dienste und alle Timer wieder grün
sein.

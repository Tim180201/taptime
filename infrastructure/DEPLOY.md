# Wiederholbar ausliefern

Backend, Admin-Web, Betreiber-Web, Startseite und Betriebsdateien werden nach erfolgreicher `CI` eines
Pushs auf `main` aus diesem Repository einmal von `Release container images` gebaut. Vor jedem Bau
wird geprüft, dass der exakte Commit in der Geschichte von `main` liegt. Jeder geprüfte Stand erzeugt die zu seinen Fähigkeiten gehörenden unveränderlichen Abbilder,
zum Beispiel
`ghcr.io/tim180201/taptime-backend-api:abcdef0`,
`ghcr.io/tim180201/taptime-backend-api:admin-web-abcdef0`,
`ghcr.io/tim180201/taptime-backend-api:operator-web-abcdef0`,
`ghcr.io/tim180201/taptime-backend-api:landing-web-abcdef0` und
`ghcr.io/tim180201/taptime-backend-api:operations-abcdef0`. Sie liegen getrennt im selben
öffentlichen GHCR-Paket und bleiben ohne Registry-Geheimnis anonym lesbar. Es gibt bewusst kein
`latest` und keinen Build auf dem Server. Nur der kurze Tag `ops` zeigt als Tippabkürzung auf das
neueste automatisch veröffentlichte Operations-Abbild; dessen Revision wird im Abbild selbst
geprüft. Ein manueller Bau für eine alte Rücknahmeversion verschiebt `ops` ausdrücklich nicht.
Backend und die vorhandenen Weboberflächen werden gemeinsam auf die gewünschte Anwendungsversion geschaltet.
Historische Quellen ohne `apps/operator-web` erzeugen kein Betreiber-Abbild. Das Backend-Abbild
trägt dafür das aus der Quelle abgeleitete Label `io.taptime.operator-web`; ein fehlendes Label
älterer Abbilder bedeutet ebenfalls, dass diese Version kein Betreiber-Web enthält.
Entsprechend kennzeichnet `io.taptime.landing-web` die Startseite. Historische Quellen ohne
`apps/landing-web` erzeugen kein Startseiten-Abbild; fehlende Fähigkeit deaktiviert die
Startseite, ein fehlgeschlagenes Herunterladen gilt niemals als fehlende Fähigkeit.
Ein neuer Anwendungsstand nimmt automatisch sein
gleich markiertes Operations-Abbild mit; eine Rücknahme auf eine bereits bekannte Anwendung oder ein historisches Ziel ohne Startseiten-Fähigkeit
behält dagegen den zuletzt installierten, neueren Betriebsstand.
Der Image-Bau nutzt keinen GitHub-Actions-Cache, damit ein hängender Cache-Import oder -Export die Veröffentlichung eines geprüften Stands nicht verhindert (D-094).
Die Veröffentlichungen laufen nacheinander, damit Bau und Aufräumen verschiedener Commits sich nicht
überschneiden. Actions sind auf vollständige Commit-SHAs festgelegt; Dependabot schlägt wöchentlich
Aktualisierungen vor. Diese durchlaufen die übliche Prüfung, keine automatische Übernahme.

## Einspielung der Zweige T-179 bis T-184 in drei Schritten

Ausgangspunkt ist laut TL-Auftrag vom 22.12.2026 `2123eca`. Die Angabe `484ae70` in
`ADO/STATUS.md` unter „Jetzt“ ist überholt. Der PO prüft vorab `current-version` und die
Webversionen nach [Ausliefern](#ausliefern). Bei Abweichung anhalten.

Der TL prüft die Zusammenstellung und baut vor jedem Deploy die CI vollständig nach.
Der PO gibt jeden Produktionsschritt und die Builds gesondert frei. Die Zweige bauen
aufeinander auf. Der Kopf von T-180 enthält schon 082. Dem Stand von T-184 fehlen
Nachbesserungen der Einzelzweige. Die getrennten Zielrevisionen samt Nachbesserungen
sind **offen, vom TL zu bestätigen**. Vorher keinen Zweig direkt ausliefern.

Für Schritt 1 und 2 prüft die CI jeweils den freigegebenen Stand auf `main`.
Danach veröffentlicht „Release container images“ Backend, Weboberflächen und
Operations-Image derselben Revision. Erst nach erfolgreichem Image-Lauf fortfahren.
Der PO startet den Deploy nach [Ausliefern](#ausliefern) im interaktiven Mac-Terminal
mit der jeweiligen siebenstelligen Zielrevision. Die CI startet keinen Deploy.
Der Prozess muss mit Status 0 enden. Die Abschlusszeile `[7/7]` muss den richtigen Wechsel zeigen.
`current-version` und alle ausgelieferten `version.txt` müssen die Zielrevision nennen.
`/health` muss erfolgreich antworten.

Quellen sind `AGENTS.md` § 7, `ADO/DECISIONS.md` D-171 und D-210, `.github/workflows/ci.yml`
(„CI“) und `.github/workflows/container-image.yml` („Build and publish …“).
Für Git-Marken `live/…` fehlt hier eine Regel in `AGENTS.md` § 7. Für `npm run releases`
fehlt der Eintrag in `package.json` unter `scripts`. Beides ist **offen, vom TL zu bestätigen**.

### 1. Betrieb und Sicherheit

**Voraussetzungen.** T-162, T-153 und die Website aus `main` bis `a450b2d` mit T-180
zusammenstellen. Noch keine Migration ab 082 einspielen. Die CI muss Caddy, physische
Wiederherstellung und Zeitpunkt-Restore mit den neuen Images bestanden haben.
Die Nachbesserung aus `engineering/t180` muss enthalten sein. Externe Images mit Tag
und Index-Digest prüfen. Das gilt auch für Node 24.24.0, PostgreSQL 17.12 und Caddy 2.11.9.

**Wartungsfenster ohne Stempeln.** Vorschlag Sonntag nach 20 Uhr. Vorläufig 60 Minuten
einplanen, **offen, vom TL zu bestätigen**. Rechenannahme ohne Produktionsmessung.
Je 15 Minuten für Sicherung samt Wiederherstellungsprobe vor und nach der Migration
und für das abschließende Paar. Weitere 15 Minuten für Wechsel und Kontrollen.
Der TL gleicht das vorab mit den letzten Laufzeiten ab. Bei Verzögerung erst nach
erfolgreicher Prüfung öffnen. Offline erfasste Vorgänge bleiben auf dem Gerät.
Die Apps übertragen sie nach dem Wiederanlauf mit Netz.

1. **Root an der Serverkonsole** erneuert den [Controller](#deploy-controller-installieren-oder-aktualisieren)
   aus `operations-<Zielrevision>`. Erfolgsmeldung und `operations-version` müssen die
   Freigabe nennen. Bei Fehler stoppen. Der normale Deploy ersetzt den Controller nie.
2. **Root** prüft Version, Verbindungen, Erweiterungen, Slots, Volume, Sicherung und WAL
   nach [Vor dem ersten Wechsel](#vor-dem-ersten-wechsel). Die [Nacharbeiten](#nacharbeiten-laut-postgresql)
   anhand des Bestands klären. Das vollständige Image aus Compose laden. Die Zeile
   `RESTORE_IMAGE` aus dem freigegebenen Backup-Beispiel samt Digest in
   `/etc/taptime-backup/config` übernehmen. Eigentümer root, Modus 0600 und getrennte
   Kopie prüfen. `taptime-restore-verify` vor dem Wechsel ausführen. Bei Fehler den
   bisherigen Wert zurücksetzen und abbrechen.
3. **PO und root** unterbrechen Schreibzugriffe. Das Verfahren dafür ist **offen, vom TL zu bestätigen**.
   Keine parallele Sicherung oder Probe starten. **PO** startet den Deploy wie oben.
   Der Migrationsdienst kann `database` bereits neu erstellen. **Root** prüft den laufenden
   Dienst und erstellt ihn nur bei Bedarf nach [Wechsel und Prüfung](#wechsel-und-prüfung)
   mit derselben Volume-Auswahl und der Zielrevision neu.
4. **Root** bestätigt vor der Freigabe mit `SHOW server_version` die 17.12 und mit
   `SHOW max_connections` den Compose-Wert. Volume unverändert, physischer Slot aktiv,
   WAL fortgeschritten, Timer und Sofortmonitor fehlerfrei. Vollsicherung und Restore-Probe
   nacheinander starten. Beide müssen einen frischen Erfolgsstatus liefern.
   `taptime-setting einladung portal.taptura.de` muss die unveränderte Adresse melden.
   Die nächste Wochenprobe mit `taptime-status` prüfen.
5. **PO** prüft die Versionen wie oben, die Startseite mit Preisrechner und die
   Kompression nach „Wechsel und Prüfung“. Zum Abschluss mit zwei Testkonten im selben
   WLAN gleichzeitig stempeln. Beide Einträge müssen im Portal erscheinen.

**Rücknahme.** Bei reinem Anwendungsfehler spielt der PO nach
[Rücknahme und Unterbrechung](#rücknahme-und-unterbrechung) `2123eca` ein und wiederholt
die Versionsprüfungen. Betriebsstand, Controller, Restore-Konfiguration und PostgreSQL
bleiben auf dem neuen Stand. Bei Datenbankabweichungen Schreibpause halten und nach
`infrastructure/RESTORE.md`, „Voraussetzungen vor dem Restore“, vorgehen.

Quellen sind hier „Betriebspaket ausliefern“ und „Sicherheitsupdates und Wechsel auf
PostgreSQL 17.12“, auf `engineering/t180` zusätzlich `infrastructure/DEPLOY.md` „Vor dem
ersten Wechsel“, `infrastructure/docker-compose.server.yml` (`database`, `caddy`),
`infrastructure/backend-api/Dockerfile` (`FROM`) und `infrastructure/backup/backup.conf.example`
(`RESTORE_IMAGE`). Zum Zeitansatz siehe `infrastructure/deploy` (`run_backup` und
`run_restore_verification`). Zum Abgleich siehe `ADO/ARCHITECTURE.md` „Mobile-Erfassung und Abgleich“.

### 2. Server-Funktionen und Migrationen 082 bis 085

**Voraussetzungen.** Schritt 1 ist geprüft. Der TL prüft die Serveranteile von T-179,
T-181 und T-184 sowie die nachgebesserten Migrationen. Insbesondere muss der Stand
aus `engineering/t150` mit der Geräteprüfung enthalten sein. Die strenge Zuordnung bleibt aus.

1. **CI** prüft auch die Verträglichkeit mit den historischen Ständen und veröffentlicht
   die Images wie oben. **PO** liefert API, Portal und Betriebsdateien gemeinsam aus.
   Der Controller führt die Migrationen in Reihenfolge aus. Im Protokoll 082
   (Monatsabschluss, T-152), 083 (Änderungskonflikte, T-182), 084 (Personalnummer,
   T-183) und 085 (strenge Zuordnung, T-150) sowie anschließend die Versionsprüfungen belegen.
2. **Root** prüft den Betriebsstand. Nach jeder Wiederherstellung müssen vor der ersten
   Anfrage alle Migrationen des installierten Betriebsstands erfolgreich durchlaufen.
   `taptime-restore-activate` migriert den Kandidaten vor dem Wiederanlauf. Bei Fehler
   gestoppt lassen. Kein manueller Backend-Start. Auch die Rotation des Betreiber-Zugangs
   (`taptime-operator-db-login`, Nachbesserung T-184) hält die Deploy-Sperre bis nach
   Neustart und Sitzungsprüfung. Bei belegter Sperre bleibt der Zugang unverändert.
   Erst nach Deploy oder Aktivierung erneut versuchen.
3. **PO im Testsystem** prüft den [Monatsabschluss](#monatsabschluss-prüfen-t-152-migration-082).
   In zwei Fenstern denselben Kunden ändern. Der zweite Speicherversuch muss den neuen
   Stand zeigen. Im Archiv eine fehlende Personalnummer nachtragen. Danach muss sie
   unveränderlich sein. Unter „Einrichtung → Kunden und Projekte“ müssen der ausgeschaltete
   Schalter und bei gültigen alten Freigaben die betroffenen Geräte erkennbar sein.

**Rücknahme auf den Stand aus Schritt 1 oder auf `2123eca`.** Änderungen während
Prüfung und Rücknahme ausschließen. Der TL muss für alle Betriebe lückenlos belegen,
dass keiner die strenge Zuordnung je eingeschaltet hat. Alle Schalter stehen aus.
Kein Protokolleintrag `StrictAssignmentsChanged` enthält `enabled=true`. Es gibt weder
maskierte Freigaben (`target_masked`) noch Entscheidungen mit `target_not_assigned`.
Ausschalten oder Fristablauf genügt nicht. Bei fehlendem Nachweis oder nach der ersten
Aktivierung nur eine kompatible Serverfassung einsetzen. Geräte können noch Belege halten.

Nur wenn auch die übrigen Rücknahmebedingungen erfüllt sind, spielt der PO die frühere
Anwendung wie in Schritt 1 ein. Migrationen lassen sich nicht zurückspielen.
Schema, Warteschlangen und abgeschlossene Monate bleiben bestehen. Für späte Belege
nach einem Abschluss ist eine API mit Unterstützung für 082 nötig.
Nach irrtümlicher Rücknahme zuerst den kompatiblen Server einspielen. Dann in der App
unter „Übertragung“ auf „Jetzt senden“ tippen und den Prüffall kontrollieren.

Quellen sind `ADO/PLAN.md` „Bis zum Pilot“, `CHANGELOG.md` „Unveröffentlicht“,
hier „Monatsabschluss prüfen“ und „Rücknahme und Unterbrechung“ sowie auf `engineering/t150`
`infrastructure/DEPLOY.md` „Strenge Zuordnung einspielen“, Punkte 1 und 2.
Zum Wiederanlauf siehe `infrastructure/RESTORE.md` „Geprüften Stand materialisieren und aktivieren“,
`infrastructure/backup/taptime-restore-activate` (`migrate_candidate_database`) und
`infrastructure/operations/taptime-operator-db-login` (`deploy_lock`).

### 3. App-Builds für Android und iOS

**Voraussetzungen.** Schritt 2 ist geprüft. Vor dem Build blockiert der TL nach D-199
auch sichtbare P2 in der App, die in einer kurzen Runde behebbar sind.
Sauberen freigegebenen Git-Stand, App-Kennungen und fortlaufende Buildnummern prüfen.

1. **CI** prüft „Android native release“ und den Android-Export. **PO** startet in
   `apps/mobile` zuerst `npm run android:production-validation:build` und dann
   `eas build -p ios --profile production-validation`. Nach erfolgreichem EAS-Bau
   Revision prüfen und genau diesen iOS-Build mit `eas submit -p ios` an TestFlight
   übergeben. Prüf-APK und TestFlight-Build auf echten Geräten installieren.
2. **PO** prüft auf beiden Geräten den Stopp aus der Pause und zwei rasch aufeinanderfolgende
   Karten. Stoppzeit und zweite Erfassung müssen erhalten bleiben. Offline erfassen,
   mit Netz öffnen und den Abgleich prüfen. Mindest-Builds erst nach Geräteabnahme
   separat ausliefern. Keine automatische Store-Freigabe.
3. **PO im separaten Testsystem** prüft beide Richtungen mit erfundenen Daten.
   Alte Apps erhalten am neuen Server bei ausgeschalteter Zuordnung weiter Freigaben.
   Jede gültige alte Freigabe eines aktiven Zugangs sperrt das Einschalten bis zum Ablauf,
   auch nach einem Update. Bei eingeschalteter Zuordnung verlangt der Server ein Update
   von alten Apps (HTTP 426). Neue Apps fordern über `Accept` Freigaben mit `assignmentReview` an.
   Nach Ablauf alter Freigaben Gerätezahl erneut prüfen, einschalten und alle Geräte
   mit Netz neu öffnen. Ohne Netz eine nicht zugeordnete Karte antippen. Erwartet wird
   „Zur Prüfung erfasst“. Vor dem Abgleich ausschalten. Danach muss genau ein Prüffall
   vorliegen und keine neue Arbeitszeit.
4. **Neue App am alten Server.** Vor der ersten Aktivierung verarbeitet `2123eca`
   einen normalen Beleg auch bei Wiederholung genau einmal. Maskierte Belege lehnt
   er ab. Die App hält die Übertragung sichtbar an und bewahrt den Beleg.
   Dann gilt der Wiederanlauf aus Schritt 2.

**Rücknahme.** Der PO stoppt die weitere Verteilung. Ab Schema 12 der Gerätedatenbank
keine ältere App darüber installieren. Lokale Daten erhalten und einen korrigierten
Build mit kompatiblem Schema erneut prüfen. Ein Serverwechsel unterliegt Schritt 2.

Quellen sind `ADO/DECISIONS.md` D-199, `ADO/STATUS.md` „Jetzt“, `ADO/PLAN.md` „Bis zum Pilot“
(T-179 und T-181), `.github/workflows/ci.yml` „Android native release“ und „Bundle Android
product graph“ sowie `apps/mobile/README.md` „Android-Builds mit den neuen Kennungen“
und „Erster TestFlight-Build“. Zur Verträglichkeit siehe auf `engineering/t150`
`infrastructure/DEPLOY.md` „Strenge Zuordnung einspielen“, Punkte 1 bis 4,
`apps/backend-api/src/BackendHttpServer.ts` (`ASSIGNMENT_REVIEW_ACCEPT`) und
`apps/backend-api/tests/T150StrictAssignmentsPostgres.test.ts` („T150 preflight“,
„T150 installed transport“ und „T150 rollback“, einschließlich des erwarteten Fehlers F4).

## Sicherheitsupdates und Wechsel auf PostgreSQL 17.12

Dependabot bündelt wöchentlich Vorschläge für Actions, npm, Dockerfiles und Compose.
Der separate [Audit](../.github/workflows/audit.yml) prüft dienstags das Lockfile und
die öffentlichen Basis- und Server-Images. Er baut keine Anwendungsimages. Auch bei
npm-Funden läuft die Imageprüfung. Ein roter Lauf erscheint in GitHub Actions und
blockiert keine Auslieferung. Der Betrieb prüft den Bericht und die Benachrichtigung
für fehlgeschlagene Läufe. Für eine Probe den Workflow manuell starten.

Die [Rückstellungen](../.github/audit-deferred.json) gelten nur für die dort genannten
npm-Meldungen vom 21.12.2026 und die angegebenen Paketpfade und Versionen. Der Betrieb
prüft neue oder geänderte Meldungen, ergänzt oder erneuert einzelne Einträge per Review
mit Grund und Ablaufdatum und entfernt erledigte Einträge. Ab 00:00 UTC am Ablauftag
zählen noch offene Meldungen wieder als Fehler. Fehler beim Abruf oder Auswerten und
Image-Funde bleiben rot. Die Liste gilt nur für den Wochenlauf.

Bei Dependabot-Updates Tag und Index-Digest zusammen prüfen. Dieselbe Referenz in
Dockerfile, Compose und je nach Image auch in Deploy-Controller, Backup-Beispiel und
CI nachziehen. Bookworm und Alpine haben getrennte Indizes.

### Vor dem ersten Wechsel

1. CI mit den neuen Images einschließlich Caddy, Wiederherstellung und Zeitpunkt-Restore
   abwarten. Die folgenden Produktionsschritte erfordern eine eigene Freigabe und ein
   Wartungsfenster. Der PO erneuert den [Deploy-Controller](#deploy-controller-installieren-oder-aktualisieren)
   für die Caddy-Hilfsbefehle. Die Konsole für die Datenbankwartung offen halten.
2. Istzustand erfassen. Im laufenden PostgreSQL `SHOW server_version`, `SHOW max_connections`,
   `SELECT extname, extversion FROM pg_extension` und
   `SELECT slot_type, plugin FROM pg_replication_slots` prüfen. Aktives Datenvolume mit
   `/var/lib/taptime-deploy/postgres-volume` abgleichen. Nur wenn die Datei fehlt, gilt
   `taptime-postgres-data`. Bei Abweichung stoppen. Sicherung, WAL-Fortschritt und
   Wiederherstellung müssen aktuell und erfolgreich sein.
3. Root stellt das PostgreSQL-Image aus [Compose](docker-compose.server.yml) mit Tag und
   Digest bereit und übernimmt die vollständige Zeile `RESTORE_IMAGE` aus dem
   [Beispiel](backup/backup.conf.example) in `/etc/taptime-backup/config`.
   Modus 0600, Eigentümer root und getrennt verwahrte Kopie prüfen. Der Deploy ersetzt
   diese Datei nicht. Vor dem Wechsel `taptime-restore-verify` mit dem neuen Image
   erfolgreich durchlaufen lassen. Bei einem Fehler den bisherigen Wert wiederherstellen
   und den Wechsel abbrechen.

### Nacharbeiten laut PostgreSQL

Für den Wechsel innerhalb 17.x ist kein Dump/Restore nötig. Die folgenden Punkte gegen
den tatsächlichen Bestand aller betroffenen Datenbanken prüfen.

- [17.11](https://www.postgresql.org/docs/release/17.11/) begrenzt logische Ausgabeplugins
  durch `output_plugin_libraries`. Die physische WAL-Sicherung benötigt keine Ausnahme.
  Fremde Decoder einzeln prüfen. Das Schema verwendet `pgcrypto` ohne PGP. Falls Bestände
  mit abgewiesenen PGP-Verfahren existieren, diese als offengelegt behandeln und sicher
  neu verschlüsseln. Bei fehlgeschlagenem `COPY FROM STDIN` in psql-Skripten auch den
  Abschluss `\.` prüfen. Nach dem Update bei möglichen NaN-Werten in Float-Indizes
  von `btree_gist` und bei sehr langen `ltree`-Werten (über etwa 14.653 Labels) in
  B-Baum-Indizes die betroffenen Indizes neu aufbauen.
- [17.12](https://www.postgresql.org/docs/release/17.12/) erfordert für den vollständigen
  Schutz aktualisierte C-Erweiterungen. Mitgelieferte Module aus dem neuen Image verwenden,
  externe neu bauen und `composite_type_mismatch` aktiv lassen. Nach dem Wechsel
  `REINDEX` für B-Bäume auf `bpchar` ohne Längenangabe und für `gist_trgm_ops` einplanen.
  GIN-Indizes bei Verdacht auf fehlerhafte Bereinigung oder Seitenteilung sowie
  TOAST-Indizes bei fehlenden Chunks nach gleichzeitigem Neuaufbau prüfen und erneuern.
  Betroffene Indizes und Sperrzeiten vorab mit dem Technical Lead klären.
  Alte inkrementelle PostgreSQL-Sicherungen nicht weiterverwenden. Der hier eingesetzte
  `pg_basebackup` erstellt Vollsicherungen mit separater WAL-Kette.

### Wechsel und Prüfung

Den Anwendungsdeploy allein nicht als Nachweis eines Datenbankwechsels verwenden.
Der Migrationslauf kann den abhängigen Dienst bereits neu erstellen. Während der
Wartung Schreibzugriffe unterbrechen und keine parallele Sicherung oder Restore-Probe
laufen lassen. Mit dem freigegebenen Compose-Stand **dasselbe geprüfte Volume** als
`TAPTIME_POSTGRES_VOLUME` und die freigegebene `TAPTIME_VERSION` setzen. Den Dienst
`database` bei Bedarf mit `docker compose -f /opt/taptime/source/infrastructure/docker-compose.server.yml up -d --no-deps database`
neu erstellen. Vor weiteren Schreibzugriffen Volume, WAL-Einbindung, Datenbankzustand
und Versionsabfrage prüfen. Bei Abweichung anhalten und [RESTORE.md](RESTORE.md) heranziehen.
Ein Anwendungsrollback nimmt das Datenbankupdate nicht zurück.

Beide Compose-Dateien setzen PostgreSQLs `-N` und `TAPTIME_MAX_CONNECTIONS` aus demselben
Wert. `SHOW max_connections` muss dazu passen. Für **eine** API-Instanz bleiben mindestens
20 Verbindungen für Betrieb, Sicherung und reservierte Zugänge sowie eine eigene
Gesundheitsverbindung frei. Die übrigen Plätze verteilen sich abgerundet auf die
konfigurierten Rollen. Vor einer zweiten Instanz das Gesamtbudget neu aufteilen.

Vor der Freigabe den aktiven physischen Slot, WAL-Fortschritt, `/health`, die Timer und
den Sofortmonitor prüfen. Neue Vollsicherung und Wiederherstellungsprobe nacheinander
ausführen, jeweils Dienstresultat und frischen Status kontrollieren. Der PO prüft mit
zwei Testkonten im selben WLAN gleichzeitiges Stempeln und beide Einträge im Portal.
Im Browser die Netzwerkanzeige prüfen. Große Skripte sollen `Content-Encoding: zstd`
oder `gzip` tragen, API-Antworten keine Kompression. Kein `Alt-Svc` mit `h3`.
Die [Fehlermeldung](MONITORING.md) nur mit synthetischen Daten proben.

## Betriebspaket ausliefern (T-162 und T-153)

Erst nach dem gemeinsamen Deploy von T-073 und T-177 und nach gesonderter Produktionsfreigabe.

1. **Hetzner-Konsole als root.** Den [Deploy-Controller installieren oder aktualisieren](#deploy-controller-installieren-oder-aktualisieren).
   Das Operations-Abbild des freigegebenen Commits verwenden, damit der Controller das neue Werkzeug kennt.
   Die letzte Zeile des Installers muss `ERFOLG: Deploy-Controller <revision> installiert.` lauten.
   Die Revision mit der Freigabe und der danach abgefragten Betriebsversion vergleichen. Bei Abweichung stoppen.
2. **Mac-Terminal.** Den freigegebenen Stand nach [Ausliefern](#ausliefern) ausliefern.
3. **Hetzner-Konsole als root.** `taptime-setting einladung portal.taptura.de` ausführen.
   Erwartet wird `Einladungsadresse unverändert: https://portal.taptura.de/willkommen`.
   Die Einstellung ist bereits gesetzt, das Backend läuft weiter. Bei anderer Ausgabe nach
   [Nicht geheime Einstellung ändern](#nicht-geheime-einstellung-ändern-taptime-setting) vorgehen und die Abweichung melden.
4. T-153 braucht keinen eigenen Eingriff. Mit `taptime-status` prüfen, dass die nächste Wochenprüfung
   der Sicherung erfolgreich ist.

## Erneuten Einladungsversand im Betreiber-Web prüfen (T-173)

Nach dem Deploy legt der PO im Betreiber-Web einen Testbetrieb mit Testpostfach an und bestätigt
„Einladung erneut senden“. Den Maileingang prüfen. Beim sofortigen zweiten Versuch erscheint der
Hinweis auf zehn Minuten. Über den neuesten Link das Passwort setzen und im Portal anmelden.
In der Betreiber-Übersicht steht nach dem Aktualisieren „angemeldet“. Der Versandknopf ist verschwunden.

## SUN-Schlüssel nach dem ersten Deploy mit Migration 078

Vor dem Deploy von T-073a musste der Product Owner den Deploy-Controller an der Konsole erneuern,
damit er die neue Betriebsdatei installiert. Nach dem Deploy führt der Product Owner an der root-Konsole
einmal `taptime-sun-keys` aus. Der Befehl sichert die bisherige Konfiguration für den Rückweg und startet das Backend mit beiden Schlüsseln neu.
Nach den beiden Meldungen „angelegt“ die geschützte Kopie der Server-`.env` im Passwortmanager
erneuern. Ist die Fassung schon vorhanden, die vorhandenen Schlüssel beibehalten.

Die Migrationen 080 und 081 für die Karteneinrichtung benötigen keinen weiteren Konsolenschritt.
Im Betreiber-Web zeigt „Betriebszustand“ unter „SUN-Schlüssel“, ob beide Werte der Fassung 1 gültig
konfiguriert sind. Das Einrichten mit der App erfordert keinen neuen Konsolenschritt.

### Geräteprüfung durch den Product Owner nach T-073d

Beim ersten iOS-Build mit `associatedDomains` gleicht EAS die Fähigkeit „Associated Domains“ im
Apple-Konto ab. Der Product Owner bestätigt dies im Terminal. Vor der Installation im Test prüfen,
dass `https://taptura.de/.well-known/apple-app-site-association` ohne Passwort und Weiterleitung mit
HTTP 200 und `application/json` antwortet. Nur `/tag` darf für `297XNJ63W9.com.tim180201.mobile`
freigegeben sein. Die Datei gehört zum Image der Startseite. Das Inventar der Betriebsdateien bleibt
gleich. Für den Deploy-Controller ist kein Konsolenschritt erforderlich.

Nur mit dem gemeinsamen Test-Build nach T-073d, einem Testbetrieb und zwei neuen NTAG-424-DNA-Testkarten
prüfen. Der Server muss die Karteneinrichtung inklusive CC-Nachtrag enthalten. Die SUN-Schlüssel müssen
als vorhanden angezeigt werden. Die Karten werden dauerhaft an diesen Betrieb gebunden.

1. Als Administrator mit Internetverbindung „Karte einrichten“ öffnen. Auf Android die erste, auf
   dem iPhone die zweite Karte verwenden. Beim ersten Mal je Gerät und Betrieb „Mehr erfahren“ lesen
   und mit „Verstanden“ bestätigen. Das eigene Handy verwenden und andere Lesegeräte fernhalten.
2. Die Karte bis „Karte eingerichtet“ am Handy lassen. Bei einer Karte den Kontakt mitten in der
   Einrichtung unterbrechen. Nach „Halte die Karte noch einmal kurz an dein Handy.“ dieselbe Karte
   erneut anhalten. Falls das Lesefenster schon geschlossen ist, mit demselben Ziel und derselben
   Bezeichnung erneut starten. Prüfen, dass nur eine Zuordnung besteht.
3. Beide Karten wegnehmen und für eine normale Erfassung erneut anhalten. Prüfen, dass die App
   die Erfassung bestätigt und der Server den jeweiligen Echtheitsnachweis annimmt.
4. Eine eingerichtete Karte entfernen und im selben Betrieb wieder einrichten. „Karte eingerichtet“
   muss erscheinen. Die Zuordnung prüfen und dieselbe Karte mit demselben Ziel erneut einrichten.
   Die App meldet „Karte ist bereits eingerichtet.“ Danach die normale Erfassung erneut prüfen.
5. Unter Android 15 und möglichst auch 16 oder 17 die App schließen und die Karte an das entsperrte
   Handy halten. Nur Taptura soll sich melden und genau eine Zeit erfassen. Bei geöffneter App in
   „Erfassen“ mit „Beim Öffnen direkt scannen“ erneut prüfen. In „Karten“ darf kein Zeitleser starten.
6. Auf dem Home-Bildschirm des entsperrten iPhones die Karte anhalten und auf die Mitteilung tippen.
   Genau eine Erfassung mit Bestätigung prüfen. Beim erneuten Öffnen derselben Mitteilung darf sich
   die Zeit nicht ändern.
7. WLAN und Mobilfunk am iPhone ausschalten, den Flugmodus ausgeschaltet lassen. Die Mitteilung einer
   neuen Berührung öffnen. Nach dem Hinweis die Karte ein zweites Mal kurz anhalten. Die Erfassung
   muss lokal gespeichert und nach der Rückkehr ins Netz genau einmal übertragen werden.
8. Am iPhone das Netz wieder einschalten. Unter „Übertragung“ die Einstellung „Beim Öffnen direkt
   scannen“ ausschalten. Eine alte UID-Karte an das entsperrte iPhone halten und die Mitteilung
   öffnen. Taptura muss zu „Erfassen“ wechseln und den Leser einmal mit „Halte dein iPhone an die
   Karte.“ öffnen. Die Karte erneut anhalten und genau eine Erfassung prüfen.
9. Abmelden und die Mitteilung einer neuen Berührung öffnen. Die Anmeldung zeigt „Melde dich an und
   halte die Karte dann noch einmal an dein iPhone.“ Der Leser bleibt geschlossen. Auch nach dem
   Anmelden darf aus dieser Mitteilung keine Erfassung entstehen.
10. „Beim Öffnen direkt scannen“ einschalten. Beim Öffnen von „Erfassen“ startet der Leser einmal.
    Abbrechen und prüfen, dass er erst beim nächsten Öffnen wieder startet. Eine SUN-Karte bei
    bestehender Verbindung über die Mitteilung öffnen. Es darf sich kein zusätzlicher Leser öffnen.
11. Im Portal unter „Zeiten prüfen“ kontrollieren, dass die normalen Erfassungen mit beiden
    Kartentypen keinen Prüffall ausgelöst haben.
12. Auf einem iPhone ab iOS 18 „Beim Öffnen direkt scannen“ ausschalten. Die Taptura-Steuerung
    „Stempeln“ ins Kontrollzentrum und auf den Sperrbildschirm legen. Falls vorhanden, auch der
    Aktionstaste zuweisen. Jede Variante einmal drücken, bei Bedarf entsperren und die Karte
    anhalten. Die App öffnet „Erfassen“ mit dem Leser und bestätigt genau eine Erfassung.
    Dabei einmal mit beendeter App und einmal aus einer anderen Ansicht starten.
13. „Stempeln“ erneut drücken und das Lesefenster abbrechen. Es darf sich kein zweites öffnen.
    Unter „Übertragung“ den Zeitpunkt des letzten Tipps, den angekommenen Aufruf und das Ergebnis
    prüfen. Während „Karte einrichten“ muss die Einrichtung offen bleiben, ohne einen Zeitleser zu starten.
14. Ohne Netz „Stempeln“ drücken und die Karte anhalten. Die App bestätigt die Erfassung sofort.
    Die Anzeige oben rechts wird erst nach zehn Sekunden gelb. Das Netz wieder einschalten und
    die Übertragung abwarten. Abmelden und erneut „Stempeln“ drücken. Die Anmeldung erscheint,
    das Lesefenster bleibt geschlossen.

## Monatliche Nutzung nach Migration 076 (T-156)

Die Betreiberübersicht zeigt unter „Paket und Zugänge“ die Personen mit erfasster Zeit im laufenden und in den
drei vorangegangenen Monaten. Im Kunden-Web sieht die Verwaltung mit Sicht auf den ganzen Betrieb dieselben Zahlen
unter „Mitarbeiter“ bei den Zugängen.

Eine Person zählt pro Betrieb und Monat einmal, sobald eine wirksame Zeit mit Beginn in diesem Berliner Kalendermonat
vorliegt. Laufende und nachgetragene Zeiten zählen in jeder Rolle, auch nach Entzug des Zugangs. Gelöschte Zeiten
fallen aus der Zählung. Bestand der Betrieb seit Beginn des ältesten angezeigten Monats, erscheint der Durchschnitt
der drei abgeschlossenen Monate mit einer Nachkommastelle.

Für offene Monate berechnet jeder Abruf die Zahlen neu. Ab dem Abschluss gilt für beide Anzeigen und den
Durchschnitt die festgehaltene Nutzungszahl, auch nach Korrekturen.

## Strenge Zuordnung einspielen (T-150, Migration 085)

1. API und Portal gemeinsam ausliefern. Migration 085 lässt die Zuordnung überall ausgeschaltet.
   Die Apps aktualisieren, mit Netz öffnen und ausstehende Erfassungen abgleichen. Im Portal unter
   „Einrichtung → Kunden und Projekte“ die Gerätezahl erneut prüfen. Jede noch gültige alte Offline-Freigabe
   eines aktiven Zugangs sperrt das Einschalten bis zum Ablauf, auch nach einem App-Update.
2. **Vor dem ersten Einschalten den Rückweg festlegen.** Für T-150 kommt die Rücknahme auf `2123eca` nur
   infrage, solange nachweislich kein Betrieb die Funktion je eingeschaltet hat. Änderungen während
   der Prüfung und Rücknahme ausschließen. Alle Schalter müssen aus sein, das Protokoll darf keine
   Aktivierung (`StrictAssignmentsChanged` mit `enabled=true`) enthalten und es dürfen weder maskierte
   Freigaben (`target_masked`) noch Entscheidungen mit `target_not_assigned` vorliegen. Bei unvollständiger
   Historie oder nach der ersten Aktivierung nur einen kompatiblen Server einsetzen. Ausschalten und
   Fristablauf reichen nicht aus. Auf Geräten können noch Belege warten, die der alte Server ablehnt.
   Schema und Warteschlangen behalten. Nach einer irrtümlichen Rücknahme zuerst die kompatible Fassung
   wiederherstellen, dann unter „Übertragung“ auf „Jetzt senden“ tippen und den Prüffall kontrollieren. Die übrigen Rücknahmesperren gelten weiter.
3. Nach dem Einschalten die App auf **allen Geräten** mit Netz neu öffnen und die neue Freigabe prüfen.
   Auch eine aktualisierte App kann mit der bisherigen Freigabe offline noch „Zeit läuft“ anzeigen,
   während der Server die Erfassung zur Prüfung vorlegt. Bis zur Erneuerung oder zum Ablauf beachten.
4. **PO-Probe im separaten Testsystem** mit erfundenen Daten. Alte App öffnen, Sperre und Gerätezahl
   prüfen. Nach dem Update und Ablauf der alten Freigabe einschalten, mit Netz neu laden, dann ohne Netz
   eine fremde Kundenkarte antippen. Die App muss „Zur Prüfung erfasst“ zeigen. Vor dem Abgleich ausschalten.
   Nach dem Abgleich genau einen Prüffall und keine neue Arbeitszeit prüfen. Bei Ablauf der Freigabe muss
   „Allgemeine Arbeit“ ausgewählt bleiben.

## Monatsabschluss prüfen (T-152, Migration 082)

API und Portal gemeinsam ausliefern. Es sind keine neuen Schlüssel oder App-Builds erforderlich. Im Protokoll
Migration 082 und danach den Gesundheitscheck prüfen. Die Migration schließt selbst keinen Monat ab.

**PO-Probe ausschließlich im Testbetrieb.** Der erste Abschluss schließt auch alle früheren Monate ein. Ein
Rollback der Anwendung hebt die Datenbanksperre nicht auf. Bei einer Rücknahme die Abschlüsse stehen lassen
und zur Bearbeitung später Belege wieder eine API mit Unterstützung für 082 verwenden.

1. Im Portal als Administrator „Lohnexport“ öffnen. Bei einem vergangenen Testmonat die Namen und Links für
   laufende Zeiten und offene Fälle prüfen. Erst nach Klärung darf der Knopf erscheinen. Überschneidungen
   müssen vor dem Abschluss und vor dem Download sichtbar bleiben.
2. Abschließen, neu laden und Zeitpunkt, Person, Stundensumme und Nutzungszahl prüfen. Im nächsten Monat
   darf kein Monat übersprungen werden. Standortleitung und Beschäftigte dürfen geschlossene Zeiten nicht ändern.
3. Einen zurückgehaltenen Offline-Beleg übertragen und unter „Zeiten prüfen“ entscheiden. Eine Zeit mit Grund
   korrigieren. Vorher, nachher und Differenz mit Korrekturliste, CSV und neuem Lohnexport vergleichen. Der
   Abschlussstand und die Personenzahl im Betreiber-Web müssen gleich bleiben.

## Online / vor Ort nach dem gemeinsamen Deploy (T-148)

Erst einschalten, wenn die wirksamen Mindest-Builds auf iOS und Android die App mit der Auswahl „Online / vor Ort“ verlangen. Manuelle Starts älterer Builds erscheinen als „Nicht angegeben“.

Für einen Betrieb mit getrennter Abrechnung öffnet der Betreiber die Übersicht im Betreiber-Bereich, wählt beim Betrieb „Online / vor Ort ändern“, gibt den Grund ein und bestätigt „Online / vor Ort einschalten“. Zustand in der Übersicht und Eintrag im Protokoll prüfen. Das Ausschalten erfolgt auf demselben Weg. Bei neuen und bestehenden Betrieben ist die Funktion zunächst aus.

Bei einem Server-Rollback vor T-148a warten gespeicherte Belege mit Angabe auf die Rückkehr von
`/v5/lifecycle-events/offline`. Die App behält Original und Gerätefolge bei. Solange ein Beleg mit Angabe wartet,
erfasst das Gerät weiter lokal und überträgt ihn und alle späteren Erfassungen erst nach dem erneuten Deploy.
Auch das Ausschalten des Schalters lässt wartende Belege unverändert. Auf Geräten mit lokalem Schema 10 die neue App behalten.

## PO-Schritte für T-055d und den gemeinsamen Deploy mit T-144

1. **Server.** TL und PO gehen die Schritte für T-144 und T-055a bis d durch. Nach grüner CI und erfolgreichem Image-Lauf startet der PO den gemeinsamen Deploy aus seiner interaktiven Terminalsitzung. Die Mindest-Builds bleiben unverändert, damit die bisherigen Apps weiterarbeiten.
2. **Apps.** Erst nach dem Deploy gibt der PO die neuen Builds für iOS und Android frei. Auf beiden Geräten das Update über die vorhandene App installieren, ohne Neuinstallation, damit die verschlüsselten Belege erhalten bleiben. Ab Schema 9 muss der Build diesen Datenbestand lesen können. Anschließend Anmeldung, Übertragung und eigene Zeiten prüfen.
3. **Mindest-Builds.** Sobald alle Tester den neuen Build haben, nennt der PO die tatsächlichen Build-Nummern (iOS `CFBundleVersion`, Android `versionCode`). Development hebt beide Grenzen in `apps/backend-api/src/minimumAppBuilds.json` in einem eigenen kleinen Commit an. Die Grenzen wirken mit dem nächsten Deploy. Danach den Hinweis „Bitte App aktualisieren“ (HTTP 426) am älteren Build prüfen.
4. **Rollback.** Nach einem Rollback auf einen Serverstand vor T-055a erfassen die neuen Apps weiter lokal und warten mit der Übertragung. Nach dem erneuten Deploy übertragen sie die gesammelten Belege automatisch.

Nach einer Wiederherstellung bearbeitet die Verwaltung die Belege in „Zeiten prüfen“ gemäß `infrastructure/RESTORE.md`.
Die App zeigt mit T-154 den lokalen Beleg bis zur Archivierung und einen offenen Serverfall bis zum nächsten Abgleich nach dem Prüfabschluss. SQL-, HTTP- und App-Tests belegen diesen Ablauf, weil eine Geräteprüfung eine Wiederherstellung voraussetzen würde.

## PO-Schritte für Deploy 10: T-135 und T-136b

Separat durch den PO freizugeben; Deploy 9 bleibt bei `c84dfc9`. Vor Deploy 10 klärt der TL mit
dem PO zuerst die Meldungen vom 27.10. (Sicherung läuft seit 14 Minuten, Wiederherstellungsprobe
fehlgeschlagen). An der Konsole nur `taptime-status`, `borg --version` und die unten genannten
Dienstmetadaten anzeigen. Die Borg-Version an den TL geben; der lokale Nachweis gilt bis dahin
für 1.2.8. Keine Konfiguration, Schlüssel, Passphrase, ntfy- oder Healthchecks-URL ausgeben.

Vorher mit `taptime-status` die gespeicherten Zahlen für Basen, WAL und Marker samt Erhebungszeit
und letzten vollständigen Aufräumerfolg festhalten. Das ist eine Bestandszählung, keine exakte
Löschmenge. Ist die Zählung alt oder unbekannt, erst den nächsten vollständigen Archivierer-Abgleich
abwarten und erneut lesen. Der Lauf meldet die bereits ermittelte Restmenge; während des
Basis-Prune kann sie noch unbekannt sein. Die Löschzähler zählen nur vollständig bestätigte
WAL-/Marker-Blöcke. Bei `partial` mit Zähler null deshalb auch die frische Basenzahl vergleichen:
ein Checkpoint kann bereits Basen entfernt haben. Die Bestandszahlen erneuert der anschließende
Basis-/Archiviererlauf; Erhebungszeit beachten.
Kein manuelles `borg delete`, kein `prune` außerhalb des geschützten Ablaufs.

Danach gilt zwingend diese Reihenfolge:

1. Nach TL-Freigabe sowie grüner CI und grünem Image-Lauf **vor Deploy 10** an der Root-Konsole
   den vollständigen Block unter [„Deploy-Controller installieren oder aktualisieren“](#deploy-controller-installieren-oder-aktualisieren)
   mit dem exakten Operations-Abbild des freigegebenen T-136b-Commits ausführen. Abschlussmeldung
   und `operations-version` müssen diese Revision nennen; bei Abweichung stoppen. Dieser gemeinsame
   Installer ersetzt `taptime-status`, dessen argumentlose sudoers-Regel **und den Controller**.
   T-136b ändert den Controller-Code nicht; er wird wegen der gemeinsamen Installation dennoch
   aus demselben geprüften Abbild installiert. Kein einzelnes Heraus-Kopieren von `taptime-status`.
2. Den Diagnosezugang in der zweiten Sitzung wie im Bootstrap-Abschnitt prüfen, anschließend
   Deploy 10 aus der interaktiven PO-Terminalsitzung ausführen. Der normale Deploy allein
   aktualisiert `taptime-status` nicht; ohne Schritt 1 würde der neue Aufbewahrungsstatus als
   unbekannt erscheinen.
3. Die erste Aufbewahrung und anschließend die Wochenprobe wie unten abnehmen.

Deploy 10 enthält Migration 065 und die Sicherungsskripte. Kein neues Geheimnis nötig;
das Aufbewahrungsbudget gilt ohne Konfigurationsänderung mit 600 Sekunden. Nach dem freigegebenen
Deploy beobachtet der PO die erste Aufbewahrung mit dem aktualisierten `taptime-status` und
`systemctl show taptime-backup -p ActiveState -p Result`. `partial` ist kein Erfolg: beim nächsten
stündlichen Lauf geht es weiter, ohne alte Löschlisten. Nach `ok` die Wochenprobe einmal über
`systemctl start --no-block taptime-restore-verify` starten und danach deren `Result=success`,
den frischen Restore-Status sowie den nächsten Tagesmonitor prüfen. Bei `failed`, fehlendem
Fortschritt oder Alarm über der begrenzten Laufzeit: Journal durch TL prüfen, keine schnelle
manuelle Wiederholung. Fotos zeigen nur diese Metadaten, keine Geheimnisdateien.

## PO-Schritte für Deploy 8: T-132

Vor dem Deploy installiert der PO den neuen Controller nach dem Bootstrap-Ablauf unten.
Der Controller hält jetzt Sicherungs- und Wochenprüftimer an, wartet begrenzt auf beide Dienste
und startet beide Timer auch bei einem Abbruch wieder. Die neue Operations-Version liefert den
Wächter, den Plattenordner als StateDirectory und die Boot-Aufräumregel mit.

Vorher legt der PO in Healthchecks einen **zweiten Check** an (Periode ein Tag, Toleranz eine
Stunde, Down-Meldung „Tagesprüfung ausgeblieben“ an das vorhandene ntfy-Thema). Seine geheime URL
kommt nach `MONITORING.md` ausschließlich in `/etc/taptime-monitor/daily-healthchecks.curl`,
root:root, 0600. Der Deploy prüft nur Metadaten und bricht bei fehlender, verlinkter oder unsicherer
Datei vor der Vorbereitung ab. Er liest und verändert ihren Inhalt nicht. Der Tagesmonitor meldet
eine fehlende Einrichtung zusammen mit seinen übrigen Befunden per ntfy und endet ohne Ping mit Fehler.
Borgs SSH-Grenzen und die Migration des Sicherheitszustands wirken ohne Änderung der Geheimnisse.

Nach erfolgreichem Deploy startet der PO an der Hetzner-Konsole die Wochenprobe einmal selbst.
Die erste Probe kann wegen des nachzuholenden Prune-/Compact-Rückstands länger dauern.
Asynchron starten; die Konsole bleibt bedienbar. Später Zustand und Ergebnis abfragen, erst nach
Ende den frischen Status abnehmen. Jede Zeile einzeln, US-Tastatur wie unten; Status als Foto
belegen, keine Geheimnisdatei anzeigen:

```sh
systemctl start --no-block taptime-restore-verify
```

Später, bis `ActiveState=inactive` und `Result=success`:

```sh
systemctl show taptime-restore-verify -p ActiveState -p Result
cat /var/lib/taptime-monitor/restore-status.json
systemctl start taptime-daily-monitor
systemctl show taptime-daily-monitor -p Result
systemctl show taptime-wal-receiver -p NRestarts
```

Erwartet: Restore `state: ok` mit neuem UTC-Zeitpunkt, Tagesmonitor `Result=success`, der zweite
Check erhält sein Lebenszeichen. F-123 bleibt eine Prüfung am Server: `NRestarts` darf nicht
fortlaufend wachsen. Zusätzlich als root kurz prüfen, dass genau der vorgesehene WAL-Empfänger
am Slot hängt (nur Slot, Aktivität und Anzahl, keine Verbindungsdaten):

```sh
docker exec -u postgres taptime-prod-database-1 psql -d taptime -c "SELECT slot_name,active FROM pg_replication_slots;"
docker exec -u postgres taptime-prod-database-1 psql -d taptime -c "SELECT count(*) FROM pg_stat_replication;"
```

Bei Neustartschleife oder unerwarteter Belegung stoppen und den TL informieren; T-132 ändert den
WAL-Empfänger nicht. Hetzner Cloud Backups bleiben als ganze Plattenkopien aktiv (sieben Plätze,
Nürnberg, D-151). Sie enthalten auch alte Zugangswerte bis zu sieben Tage nach Rotation und sind
kein geprüfter Datenbank-Restore-Weg; Nutzung und Grenzen stehen in `RESTORE.md`.

## Zugang und Berechtigung

Der Produktionsserver ist `taptime-prod` unter `46.225.58.30`. Ausliefern darf nur der Product
Owner oder eine von ihm ausdrücklich beauftragte Person mit dem privaten SSH-Schlüssel, dessen
öffentlicher Teil beim Unix-Benutzer `taptime-deploy` hinterlegt ist. Der Schlüssel und andere
Geheimnisse gehören weder in Git noch in Befehlsargumente. `taptime-deploy` hat kein allgemeines
`sudo`; erlaubt sind `/usr/local/sbin/taptime-deploy` mit einer geprüften Zielversion und
`/usr/local/sbin/taptime-status` **ohne Argumente**. Der Diagnosebefehl zeigt Versionen,
Dienstzustände, die letzten 30 WAL-Durchläufe, Sicherungsanfänge/-enden, gespeicherte
Monitor-Alarme und freien Platz. Er lädt keine Geheimnisdatei und gibt aus dem Journal nur
fest erlaubte Felder aus. Aufruf im eigenen Terminal:

```sh
ssh taptime-deploy@46.225.58.30 'sudo -n /usr/local/sbin/taptime-status'
```

Der unabhängige Rückweg ist die **Hetzner Console**: Projekt *Taptime* → Server
*taptime-prod* → *Aktionen* → *Konsole*. Mit `root` und dem im Passwortmanager verwahrten
Server-Root-Passwort anmelden. Diese Konsole verwendet eine **US-Tastaturbelegung**; die
Passworteingabe bleibt vollständig unsichtbar. **Einfügen ist möglich, aber unzuverlässig:**
Mehrere Zeilen können zu einer verschmelzen, Leerzeichen können fehlen. Deshalb jede Zeile
einzeln tippen oder einfügen, vor Enter vollständig lesen und die geheimnisfreie Abschlusszeile
als Foto sichern. **Nie Strg+Alt+Entf drücken.** Auf einer deutschen Tastatur gelten diese Tasten:

| Gewünschtes Zeichen | Deutsche Taste bei US-Belegung |
|---|---|
| `-` | `ß` |
| `_` | `Shift` + `ß` |
| `/` | Minus-Taste rechts neben dem Punkt |
| `=` | `´` |
| `:` | `Shift` + `Ö` |
| `"` | `Shift` + `Ä` |
| `$` | `Shift` + `4` |
| `{` | `Shift` + `Ü` |
| `}` | `Shift` + `+` |
| `>` | `Shift` + Punkt |
| `\|` | `Shift` + `#` |
| `y`, `z` | `z`, `y` (vertauscht) |

Dieser Weg umgeht SSH und wurde vor dem Sperren des Root-SSH-Logins praktisch geprüft.

## Nicht geheime Einstellung ändern (`taptime-setting`)

Nach Produktionsfreigabe führt der PO an der Hetzner-Konsole als root diesen Befehl aus.

```sh
taptime-setting einladung portal.taptura.de
```

Nur den Host unter `taptura.de` angeben. Die vollständige Zieladresse muss in Supabase als Redirect
erlaubt sein. Das Werkzeug ändert ausschließlich die vorhandene, eindeutige Zeile der Einladungsadresse.

- `Einladungsadresse geändert: https://portal.taptura.de/willkommen (Backend <version> neu gestartet)`
  bestätigt die Änderung und den Neustart mit der laufenden Version. Danach zieht der PO in der sicheren
  Notiz **„Taptura .env (Produktion)“** im Passwortmanager genau diese Zeile von Hand nach
  (`TAPTIME_EMPLOYEE_INVITATION_REDIRECT_URL=https://portal.taptura.de/willkommen`, mit dem gewählten Host).
- `Einladungsadresse unverändert: https://portal.taptura.de/willkommen` bedeutet, dass die Datei und das
  laufende Backend unverändert geblieben sind. An der Notiz ist nichts zu ändern.
- Bei `Aufruf als root: taptime-setting einladung <host>` den Aufruf prüfen. Bei einem anderen Fehler
  stoppen und die Meldung dem TL geben. Nach dem Ersetzen stellt das Werkzeug bei Fehlern die alte
  Datei wieder her und startet das Backend damit neu. Scheitert der Rückweg, den gemeldeten geschützten
  Ordner belassen. Keine Dateiinhalte weitergeben. Root entfernt den Ordner erst nach geprüfter Wiederherstellung.

Nur die mit diesem Befehl geänderte Zeile darf ohne verschlüsselten Transport nachgezogen werden.
Für alle anderen Änderungen, auch für geheime Werte sowie neue oder entfernte Zeilen, gilt der
[verschlüsselte Ablauf](#env-verschlüsselt-im-passwortmanager-verwahren).
Der Deploy-Controller richtet das Werkzeug unter `/usr/local/sbin/taptime-setting` ein und aktualisiert
es mit dem Betriebsstand. Zur Stilllegung entfernt root nach Freigabe den Verweis, sobald der Controller
und das Operations-Abbild das Werkzeug nicht mehr enthalten.

## `.env` verschlüsselt im Passwortmanager verwahren

Diesen Ablauf führt ausschließlich der PO nach separater Freigabe aus, vor einer Rotation und
nach jeder Änderung der `/opt/taptime/.env` außer der
[einzelnen Einladungsadresse mit `taptime-setting`](#nicht-geheime-einstellung-ändern-taptime-setting).
Root liest die Datei nur zur Verschlüsselung. Über SSH wird allein die verschlüsselte Transportdatei
übertragen. Keine Werte
in Chat, Fotos, Befehlsargumente oder Protokolle übernehmen. Bei einem Befehlsfehler stoppen.

1. **Root an der Hetzner-Konsole.** Die Transport-Passphrase im Passwortmanager unter
   **„Taptura env-Transport“** verwahren; nur Kleinbuchstaben außer `y`/`z` sowie Ziffern verwenden.
   Sie wird ausschließlich in die beiden Passphrase-Abfragen von `openssl` getippt. Jede Zeile
   einzeln ausführen:

   ```sh
   cd /home/taptime-deploy
   umask 077
   openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -salt -in /opt/taptime/.env >env.enc
   chown taptime-deploy env.enc
   ```

   Die Ausgabeumleitung `>` verwenden, kein `-out`: Ein fehlendes Leerzeichen an der Option
   führte an der Konsole zu „Unknown cipher“. Die neue Datei hat durch `umask 077` Modus 0600;
   nach `chown` kann `taptime-deploy` sie lesen, ohne Leserecht auf der ursprünglichen `.env`.

2. **Am Mac im eigenen Terminal.** Der Deploy-Schlüssel muss im SSH-Agenten geladen sein
   (siehe „Ausliefern“). Die verschlüsselte Datei landet im Benutzerverzeichnis, außerhalb des
   Repositorys:

   ```sh
   umask 077
   ssh taptime-deploy@46.225.58.30 'cat env.enc' > ~/env.enc
   set -o pipefail
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in ~/env.enc | pbcopy
   ```

   Die Passphrase nur in die `openssl`-Abfrage eingeben. Nach erfolgreichem Entschlüsseln
   **sofort** in die sichere Notiz **„Taptura .env (Produktion)“** im Passwortmanager einfügen und speichern.
   Dazwischen nichts anderes kopieren.
   Die verwahrte Kopie nur anhand der Schlüsselnamen auf Vollständigkeit prüfen, nie Werte
   ausgeben. Danach Zwischenablage leeren und die lokale Transportdatei entfernen:

   ```sh
   pbcopy < /dev/null
   rm ~/env.enc
   ```

3. **Zurück an der Root-Konsole.** Nach erfolgreicher Verwahrung die Server-Transportdatei
   entfernen:

   ```sh
   shred -u /home/taptime-deploy/env.enc
   ```

Der PO erzeugt die Transportdateien bei jeder erneuten Verwahrung neu und entfernt sie danach
auf beiden Rechnern. Bei diesem Ablauf ersetzt er die vollständige Kopie im Passwortmanager.
Bei endgültiger Stilllegung entfernt er Kopie und Transport-Passphrase nach Freigabe.

## Umzug auf taptura.de, Stufe 1

Vor dem Deploy legt der PO für `taptura.de`, `www.taptura.de`, `portal.taptura.de` und
`api.taptura.de` je einen DNS-A-Eintrag auf die IPv4-Adresse des Produktionsservers an.
AAAA-Einträge erst bei eingerichtetem IPv6 setzen. Vom Mac aus die Auflösung für jeden Namen prüfen:

```sh
for host in taptura.de www.taptura.de portal.taptura.de api.taptura.de; do
  echo "$host"
  dig +short "$host" A
  dig +short "$host" AAAA
done
```

Jede A-Antwort muss die Produktionsadresse ergeben. Ohne IPv6 muss jede AAAA-Antwort leer sein.
Caddy holt die Zertifikate beim Start selbst und versucht es bei fehlendem DNS erneut. Die
bisherigen Adressen bleiben dabei erreichbar. Wegen HSTS mit `includeSubDomains` müssen auch
künftige Unteradressen von `taptura.de` HTTPS unterstützen.

Nach dem Deploy ruft der PO vom Mac aus die drei Adressen ab:

```sh
curl --fail --silent --show-error https://api.taptura.de/health
curl --fail --silent --show-error https://portal.taptura.de/version.txt
curl --fail --silent --show-error https://taptura.de/version.txt
```

Erwartet werden HTTP 200 für alle drei Abrufe, die API-Antwort `{"status":"ok"}` und in beiden
Versionsdateien der ausgelieferte Ziel-Commit. In einem privaten Browserfenster
`https://taptura.de/` öffnen. Die Seite muss nach dem Zugang fragen und nach Eingabe von
`pilot` und dem Startseitenpasswort erscheinen.

## Umzug auf taptura.de, Stufe 2

Der Product Owner führt die Schritte in dieser Reihenfolge aus.

1. **Absenderdomain eingerichtet (erledigt).** D-192 hat den damaligen Versand über Brevo am
   09.12.2026 abgelöst. Supabase verschickt die Anmelde-Mails über das INWX-Postfach
   `no-reply@taptura.de`. Einstellungen und Zustellprüfung stehen in der [SMTP-Anleitung](SMTP.md).
2. **Supabase.** Unter *Authentication → URL Configuration* die genaue Adresse
   `https://portal.taptura.de/willkommen` zusätzlich als Redirect erlauben. Den bisherigen
   Eintrag für bereits verschickte Einladungen beibehalten.
3. **Hetzner-Konsole als root.** Nach [Nicht geheime Einstellung ändern](#nicht-geheime-einstellung-ändern-taptime-setting)
   die Einladungsadresse auf `portal.taptura.de` setzen und bei einer Änderung die sichere Notiz nachziehen.
4. **Deploy.** Den freigegebenen Commit nach dem Abschnitt [Ausliefern](#ausliefern)
   aus der interaktiven Terminalsitzung ausliefern und prüfen.
5. **Supabase nach dem Deploy.** Die Site URL auf `https://portal.taptura.de` setzen.
   In den SMTP-Einstellungen den Absender auf `no-reply@taptura.de` ändern und die
   [Einladungsvorlage](../docs/mail/Einladung.md) mit dem neuen Link übernehmen.
6. **Mit einem eigenen Postfach prüfen.** Die Einladung kommt von `no-reply@taptura.de`.
   „Passwort setzen“ öffnet `https://portal.taptura.de/willkommen`, „App laden“ öffnet
   `https://taptura.de/app`. Über „Passwort vergessen“ eine zweite Mail anfordern. Ihr Link
   öffnet `https://portal.taptura.de/passwort-neu`. In beiden Nachrichtenkopfzeilen
   `spf=pass`, `dkim=pass` und `dmarc=pass` prüfen.
7. **Neue Karten.** Ältere App-Builds lesen Karten mit `taptura.de` nicht. Neue Karten
   erst einrichten, wenn alle Geräte einen Build mit beiden Karten-Adressen haben und die
   [Mindest-Builds](#po-schritte-für-t-055d-und-den-gemeinsamen-deploy-mit-t-144) wirksam sind.

## Geräteprüfung nach den App-Builds für T-165

Der PO prüft auf iPhone und Android mit Testkonten im Testbetrieb.

1. Die abgemeldete App öffnen. Die Anmeldeseite bietet „Anmelden“ und „Passwort vergessen“ als einzige Anmeldeaktionen an.
2. Im Portal eine neue Testperson per E-Mail einladen. Im Testpostfach den Link „Passwort setzen“ öffnen, ein Passwort festlegen und die Bestätigung der Seite abwarten.
3. In der App die E-Mail-Adresse der Testperson und das gesetzte Passwort eingeben und „Anmelden“ antippen. Der Startbildschirm der Testperson erscheint.
4. In der App als Administrator eine eingeladene Testperson öffnen und „Einladung erneut senden“ antippen. Die App meldet *Die Einladung wurde per E-Mail versendet.* oder *Bereits angemeldet. Bitte „Passwort vergessen“ nutzen.* Innerhalb von zehn Minuten bei derselben Person erneut antippen. Die Meldung muss die Wartezeit von zehn Minuten nennen. Anschließend eine ausgeschiedene Testperson öffnen und prüfen, dass der Knopf fehlt.

## Geräteprüfung nach dem Android-Build für T-168

Im Testbetrieb mit einem zur Kartenverwaltung berechtigten Konto ohne laufende Zeit beginnen.

1. Unter „Karte einrichten“ eine Arbeitskarte einem Testkunden zuordnen und die Karte wegnehmen. Nach dem Abgleich dürfen weder unter „Meine Zeiten“ eine neue Zeit noch im Portal unter „Zeiten prüfen“ ein neuer Prüffall für das Testkonto erscheinen.
2. Dieselbe Karte mit „Karte prüfen“ lesen. Die App muss die Zuordnung anzeigen. Nach dem Abgleich darf unter „Meine Zeiten“ keine Zeit hinzugekommen sein.
3. Die App schließen und die Karte an das entsperrte Android-Gerät halten. Die Zeit für den Testkunden muss starten. Die Karte wegnehmen, die App wieder schließen und nach dem üblichen Abstand erneut stempeln. Unter „Meine Zeiten“ muss genau eine abgeschlossene Zeit für beide Berührungen stehen.

## Einmalige Einrichtung

Vor dem ersten T-068b-Deploy muss `betreiber.tb-infra.de` per DNS-A-Eintrag auf
`46.225.58.30` zeigen. Ein AAAA-Eintrag ist nur mit tatsächlich eingerichtetem IPv6-Zugang
zulässig. Der Controller löst den Namen vor Sperre, Timeränderung und Downloads auf. Ohne
Auflösung endet er mit `DNS-Eintrag für betreiber.tb-infra.de fehlt`; die übrigen Schritte
bleiben aus. Die Vorprüfung prüft die Auflösung, nicht die korrekte Zieladresse. Diese wird
bei der DNS-Einrichtung kontrolliert; HTTPS und ausgelieferte Inhalte prüft das spätere Tor.

Schreibe den tatsächlich laufenden Commit-Kurzschlüssel nach
`/var/lib/taptime-deploy/current-version`. Diese Datei ist die Rücknahme-Referenz und darf nicht
geraten werden. Das öffentliche Repository erzeugt über GitHub Actions ein öffentliches,
anonym lesbares GHCR-Paket; ein Registry-Passwort wird auf dem Server daher nicht benötigt.
Lege `/opt/taptime/admin-web/status` an. Daneben verwaltet das Deploy-Skript künftig
`releases/<version>` und den atomar gewechselten Symlink `current`; es verändert den
`status`-Ordner bei der Umschaltung nicht.
Für das Betreiber-Web legt der Controller `/opt/taptime/operator-web/releases/<version>`
selbst an und schaltet `current` atomar. Caddy bindet diesen Baum nur lesbar ein.
Alte Releases bleiben für noch geöffnete Browser erhalten; es gibt keine automatische
lokale Löschung. Bei endgültiger Stilllegung entfernt root nach gesonderter Freigabe
den `current`-Link, prüft HTTP 404 und entfernt anschließend den Release-Baum. Bei einer
Rücknahme entfernt der Controller ausschließlich den Link, nicht die Release-Dateien.

Auf einem frischen Server richtet `root` den begrenzten Weg ein. Hetzner muss den öffentlichen
Deploy-Schlüssel zuvor bei der Servererstellung für `root` hinterlegt haben:

```sh
useradd --create-home --shell /bin/bash taptime-deploy
install -d -o taptime-deploy -g taptime-deploy -m 0700 /home/taptime-deploy/.ssh
install -o taptime-deploy -g taptime-deploy -m 0600 \
  /root/.ssh/authorized_keys /home/taptime-deploy/.ssh/authorized_keys
printf '%s\n' \
  'taptime-deploy ALL=(root) NOPASSWD: /usr/local/sbin/taptime-deploy *' \
  > /etc/sudoers.d/taptime-deploy
chmod 0440 /etc/sudoers.d/taptime-deploy
visudo -cf /etc/sudoers.d/taptime-deploy
install -d -o root -g root -m 0755 /opt/taptime/admin-web/status
```

### Deploy-Controller installieren oder aktualisieren

Das Deploy-Skript kann sich nicht selbst ersetzen und der normale Deploy ersetzt es bewusst nie.
Bei jeder technisch freigegebenen Controlleränderung öffnet eine ausdrücklich beauftragte Person
nach separater Produktionsfreigabe die Hetzner Console als `root`. `abcdef0` wird durch die exakt
freigegebene siebenstellige Revision ersetzt:

```sh
v=abcdef0
i=ghcr.io/tim180201/taptime-backend-api:operations-$v
docker pull $i
docker run --rm -v /:/h $i
cat /var/lib/taptime-deploy/operations-version
```

Bei einem Fehler keine weitere Zeile ausführen. Die Abschlussmeldung und die letzte Ausgabe
müssen die technisch freigegebene Revision nennen. **T-057 und die
Controller-Erweiterungen T-068b, T-071 und T-031 werden gemeinsam in einer einzigen Konsolensitzung vor dem großen
Deploy installiert.** Dafür erst das gemeinsame, geprüfte Operations-Abbild verwenden.
Der Block installiert auch den root-eigenen Diagnosebefehl (0755) und die geprüfte Regel
(root:root, 0440) in `/etc/sudoers.d/taptime-status`:

```sudoers
taptime-deploy ALL=(root) NOPASSWD: /usr/local/sbin/taptime-status ""
```

Die leeren Anführungszeichen verbieten Argumente. Der Installer legt beide Dateien an,
aktualisiert sie bei einem weiteren Controller-Update und nimmt sie bei einem Installationsfehler
zusammen mit dem Controller zurück. Bei dauerhafter Entfernung dieses Diagnosezugangs entfernt
root zuerst die sudoers-Datei und dann den Befehl in einer gesondert freigegebenen Konsolensitzung.

Die vollständige Einbindung des Server-Dateisystems mit `-v /:/h` ist nur hier vertretbar:
bewusst, durch `root` in der Hetzner Console und mit dem eigenen, exakt versionierten Abbild. Sie
gibt dem Container absichtlich Schreibzugriff auf den ganzen Server und gehört deshalb
ausdrücklich in keinen automatisierten Ablauf, keine CI und keinen gewöhnlichen Deploy.

`ops` ist nur ein beweglicher Hinweis auf das neueste Operations-Abbild und kein zulässiger
Freigabenachweis für eine Controlleraktualisierung. Das exakte Abbild trägt seine siebenstellige
Revision zusätzlich fest im Installer und in einer getrennten Versionsdatei; der Installer
vergleicht beide, bevor er den eingebundenen Server berührt. Das beweist nur, dass das Abbild in
sich stimmig ist. Danach prüft der Installer die
Shell-Syntax und sudoers-Regel, sichert eine vorhandene Vorgängerfassung und ersetzt Controller,
Diagnosebefehl, Diagnose-Regel und aufgezeichnete Betriebsversion mit Rücknahme bei einem Fehler.
Derselbe Befehl ist wiederholbar
und gilt unverändert auf einem Ersatzserver ohne vorhandenes Deploy-Skript.

Docker kann vor der Abschlussmeldung mehrere Ladezeilen ausgeben; für die Bedienung zählt die
**letzte Zeile**. Erfolg lautet `ERFOLG: Deploy-Controller <revision> installiert.`. Die
ausführende Person vergleicht die dort genannte Revision mit dem technisch freigegebenen Commit, aus dem
die zugehörigen Abbilder gebaut wurden, und fährt nur bei Gleichheit fort — nicht mit der Spitze von `main`, auf der inzwischen
ein `[skip ci]`-Dokumentations-Commit liegen kann. Die gesuchte Revision steht im erfolgreichen
**Push-CI-Lauf des freigegebenen Commits** (Workflow *CI*, Zweig `main`). Dessen Run-ID aus
der URL am Mac verwenden:

```sh
gh run view <ci-run-id> --repo Tim180201/taptime \
  --json workflowName,event,headBranch,conclusion,headSha \
  --jq 'select(.workflowName == "CI" and .event == "push" and .headBranch == "main" and .conclusion == "success") | .headSha'
```

Ohne Ausgabe stoppen. Die vollständige SHA muss mit dem vom TL freigegebenen Commit
übereinstimmen; dessen erste sieben Zeichen sind die Revision für den Konsolenblock.
Der zugehörige erfolgreiche Image-Lauf muss dieselbe Quellrevision gebaut haben: Sein Schritt
*Check out the exact tested commit* verwendet `github.event.workflow_run.head_sha`, und seine
Build-Schritte setzen `org.opencontainers.image.revision` auf diese vollständige Quell-SHA.
**`headSha` des Image-Laufs ist kein Nachweis des gebauten Commits:** Bei `workflow_run`
bezeichnet es die Spitze von `main` beim Start des Image-Laufs und kann bereits einen späteren
Dokumentationscommit nennen. Dieser menschliche Vergleich ist die
Freigabeprüfung, die der bewegliche Tag selbst nicht leisten kann. Bei einer abgewiesenen Nutzlast
lautet die letzte Zeile
`FEHLER: Bootstrap abgebrochen; nichts wurde veraendert.`; dann bleibt die Konsole offen und die
vollständige Ausgabe wird gemeldet. Fehlt eine dieser Abschlusszeilen, ist schon Docker vor dem
Start des Installers gescheitert und hat am Server nichts installiert.

Vor jeder SSH-Härtung muss in einer **zweiten** Sitzung sowohl der neue Zugang als auch dessen
einzige sudo-Regel funktionieren. Nach Schlüsselverlust ist die neu erzeugte Identität
ausdrücklich mit `-i` auszuwählen:

```sh
ssh -i ~/.ssh/taptime-deploy-new taptime-deploy@<server-ip> 'sudo -n -l'
```

Auf einem Ersatzserver außerdem mit `passwd root` ein eigenes Root-Passwort setzen, unmittelbar
im Passwortmanager verwahren und **danach** die Hetzner Console öffnen und dort eine Root-Shell
belegen. Erst dann als `root` die SSH-Härtung installieren:

```sh
cat > /etc/ssh/sshd_config.d/99-taptime-hardening.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
ChallengeResponseAuthentication no
PubkeyAuthentication yes
PermitRootLogin no
EOF
chmod 0644 /etc/ssh/sshd_config.d/99-taptime-hardening.conf
sshd -t
systemctl reload ssh
```

Anschließend muss eine neue Root-SSH-Verbindung mit `Permission denied` scheitern, während der
Aufruf als `taptime-deploy` weiter funktioniert. Bei einem Fehler nichts weiter härten und die
offene Hetzner Console verwenden.

Der Deploy-Controller veröffentlicht nach dem Lesen der Zustandsdateien und unter dem Deploy-Lock
**vor dem ersten Image-Pull** seine Zielversion als `pending_versions` im nicht sensitiven Schutzsatz
`/opt/taptime/admin-web/status/ghcr-protected-versions.json`. Die Reservierung schützt alle Tags des
Ziels, auch `operations-<Ziel>`; `operations_version` schützt weiterhin die installierte Fassung aus
der Zustandsdatei. So sind beide möglichen Operations-Auswahlen geschützt, bevor die Fähigkeit des
Zielabbilds bekannt ist. `current`, `previous` und bekannte Versionen bleiben dabei geschützt.
Der Controller ergänzt bestehende Reservierungen atomar; Abbruch, Rücknahme und Absturz entfernen
sie nicht. Erst die erfolgreiche Endveröffentlichung nach Aktivierung und Gesundheitsprüfung ersetzt
sie durch eine leere Liste, schreibt den neuen aktuellen und vorherigen Stand, die vollständige Datei
`known-versions` und die tatsächlich gewählte Operations-Version. Es gibt keinen zeitgesteuerten
Ablauf und keinen manuellen Bereinigungsschritt für Reservierungen. Die Datei bleibt im vom Controller
erzeugten flachen Format; fremdes oder beschädigtes Format stoppt den Deploy vor dem ersten Pull.

Der Veröffentlichungsworkflow lädt diesen Satz erst nach dem Bauen und Veröffentlichen. Ist er nicht abrufbar oder ungültig, bleiben die
veröffentlichten Abbilder verfügbar; das Aufräumen wird mit Warnung und Eintrag in der Laufübersicht
übersprungen. Dasselbe gilt bei einer unvollständigen Registry-Auskunft oder unbekannten Manifesten.
Geschützt sind Backend, Admin-Web und vorhandene Betreiber- und Startseiten-Abbilder aller bekannten
Anwendungsversionen, alle Abbilder reservierter Versionen, die Operations-Abbilder von `current` und
`previous`, die ausgewählte Operations-Version, `ops` und die **neuesten zehn vollständigen Releases**.
Ein Release umfasst die fünf Versions-Tags und ihre Manifestgraphen. Seine Reihenfolge folgt dem frühesten
`created_at` seiner getaggten Paketversionen (neueste zuerst), bei Gleichstand der Versionskennung
aufsteigend. Ein später ergänztes Abbild oder ein ungetaggtes Kind verjüngt ein Release nicht.
Zusätzlich bleiben sämtliche von erhaltenen Indizes referenzierten Kind-Manifeste bestehen, auch
ohne eigenen Tag und über verschachtelte Indizes. Ein fehlendes `pending_versions` in einem alten
Schutzsatz bedeutet leer; ein ungültiges Feld verhindert jede Löschung.
Unmittelbar vor der ersten Löschung wird der Schutzsatz erneut geladen. Jede inhaltliche Abweichung
oder ein Lesefehler setzt das gesamte Aufräumen mit Warnung aus; die separate Abrufprüfung läuft trotzdem.
Beide Abfragezeiten, die geladenen Schutzsätze und der Löschplan mit Kennung, Digest und Tags stehen
in der Laufübersicht; jede Löschzeile nennt ebenfalls diese drei Angaben.
Gelöscht werden zuerst entbehrliche Eltern, dann deren nicht anderweitig benötigte Kinder.
Danach prüft ein eigener Schritt current, previous, die ausgewählte Operations-Version, `ops` und
die zehn neuesten Releases durch frischen anonymen Abruf der Indizes,
Kind-Manifeste, Konfigurationen und Schichten samt Digest und Größe. Ein Lösch- oder Abruffehler macht
den Lauf rot; die Prüfung erfolgt auch nach einer teilweise fehlgeschlagenen Löschung.
Ältere bekannte und reservierte Stände bleiben geschützt; bereits fehlende Kinder außerhalb der
streng geprüften Menge verhindern das Aufräumen nicht. Bekannte historische Fehlstellen bleiben unverändert.
Ein Restrisiko bleibt ohne gemeinsamen Lock zwischen Workflow und Deploy: Eine Reservierung genau zwischen
zweitem Lesen und Löschen kann ein unbekanntes Ziel außerhalb der zehn neuesten Releases zu spät schützen.

Vor dem ersten T-028-Deploy müssen Backend und Admin-Web für Ziel und Rücknahme sowie die
Operations-Abbilder des freigegebenen T-028-Controllers und der Zielanwendung vorhanden sein.
Starte `Release container images` bei Bedarf manuell vom Zweig `main` mit `source_ref` gleich dem
vollständigen Commit der gewünschten Version. Auch er muss auf `main` liegen und einen erfolgreichen
Push-CI-Lauf aus diesem Repository haben. Dieser Reparaturbau benötigt keine erreichbare Produktion.
Bereits vorhandene unveränderliche Abbilder werden geprüft und nicht neu gebaut; fehlende Backend-,
Admin-Web-, Betreiber-Web-, Startseiten- oder Operations-Abbilder werden ergänzt.
Betreiber-Web wird dabei nur gebaut, wenn es in der ausgewählten Quelle vorhanden ist. Ein
Operations-Abbild einer alten Rücknahmeversion wird zwar vollständig reproduzierbar gebaut, vom
Deploy aber nicht ausgewählt. Für den noch ausstehenden Deploy gilt der dann aktuelle, eigens
freigegebene Commit; die Rücknahmeversion steht in
`/var/lib/taptime-deploy/current-version`, die Betriebsfassung in
`/var/lib/taptime-deploy/operations-version`. Keine davon darf geraten werden.

Vor dem ersten T-035-Deploy wird zuerst der T-035-Controller mit dem exakten Operations-Abbild
nach dem vorigen Abschnitt installiert. Danach ergänzt `root` in der Hetzner Console mit
`sudoedit /etc/taptime-backup/config` die folgende Liste vollständig und führt aus:

```sh
chown root:root /etc/taptime-backup/config
chmod 0600 /etc/taptime-backup/config
bash -n /etc/taptime-backup/config
```

Das Deploy verteilt
bewusst keine Zugangswerte. Fehlen Basisaufbewahrung, WAL-Spool, Containerpfad,
Replikationsslot, Archivintervall, zulässige verpasste Zyklen, WAL-Status, WAL-Cache oder die
konfigurierten Restore-Zeiten, bricht es vor Sicherung und Migration ab. Borg-Zugang und
Passphrase bleiben in ihren getrennten Dateien.
Deploy und Betrieb akzeptieren ausschließlich ein entferntes `ssh://`-Borg-Ziel mit festem
Schlüssel, Batch-Modus und strikt geprüftem Hostschlüssel; lokale Pfade und der lokale Host
brechen vor jeder Sicherung, Archivierung oder Wiederherstellung ab.
Diese nicht geheimen T-035-Werte werden ergänzt, ohne bestehende Zugänge oder Pfade zu
überschreiben:

```sh
BASE_BACKUP_KEEP_HOURLY='24'
BASE_BACKUP_KEEP_DAILY='14'
BASE_BACKUP_KEEP_WEEKLY='8'
BASE_BACKUP_KEEP_MONTHLY='6'
WAL_SPOOL_DIRECTORY='/var/lib/taptime-wal'
WAL_CONTAINER_DIRECTORY='/var/lib/postgresql/wal-archive'
WAL_REPLICATION_SLOT='taptime_offsite_archive'
WAL_ARCHIVE_INTERVAL_SECONDS='60'
WAL_ARCHIVE_MISSED_CYCLES='2'
WAL_ARCHIVE_STATUS_FILE='/var/lib/taptime-monitor/wal-archive-status.json'
WAL_ARCHIVE_CACHE_DIRECTORY='/var/cache/taptime-wal-archive'
RESTORE_RECOVERY_TIMEOUT_SECONDS='14400'
RESTORE_RECOVERY_POLL_SECONDS='5'
```

## Ausliefern

Vor jedem Deploy geht der TL mit dem PO die PO-Schritte aller enthaltenen Aufgaben durch.
Wurde `.env` geändert, verwahrt der PO die vollständige aktuelle Datei nach
[„`.env` verschlüsselt im Passwortmanager verwahren“](#env-verschlüsselt-im-passwortmanager-verwahren)
und bestätigt die Vollständigkeit anhand der Schlüsselnamen, bevor der Deploy beginnt.

Der folgende Ablauf läuft in einer **interaktiven Terminalsitzung des Product Owners** auf
seinem Mac. Codex startet keinen Deploy; seine Werkzeugumgebung kann Hintergrundprozesse
beenden. Mit `ssh-add -l` prüfen, ob der Deploy-Schlüssel im SSH-Agenten geladen ist.
Fehlt er, lädt ihn `ssh-add ~/.ssh/taptime-deploy-new`. Nach Schlüsselverlust beim
SSH-Aufruf zusätzlich `-i "$HOME/.ssh/taptime-deploy-new"` verwenden. `abcdef0` ist durch den
geprüften, in CI grünen Ziel-Commit zu ersetzen. Das Log liegt außerhalb des Repositorys:

```sh
mkdir -p "$HOME/taptime-logs"
ssh-add -l
set -o pipefail
caffeinate -i ssh -t -o ServerAliveInterval=30 -o ServerAliveCountMax=10 taptime-deploy@46.225.58.30 \
  'sudo /usr/local/sbin/taptime-deploy abcdef0' 2>&1 \
  | tee "$HOME/taptime-logs/deploy-$(date +%Y%m%d-%H%M%S).log"
```

Bei fehlendem Agent-Schlüssel vor dem letzten Befehl stoppen. Terminal und Mac bleiben bis
zum Abschluss offen. Die Keepalive-Optionen halten die Verbindung während langer Phasen ohne Ausgabe (Sicherung, Restore-Probe) offen; ohne sie hat am 24.09. ein Netzgerät die Verbindung still getrennt, und der Controller brach sicher ab. Danach liest Codex bei Bedarf das gesicherte Log.

Vor der ersten `[Vorbereitung]`-Zeile hält der Controller den Sicherungs-Timer an und wartet
auf eine laufende Sicherung, höchstens 20 Minuten mit einer Fortschrittszeile je Minute.
Er zeigt laufende und Zielversion, Sicherungszustand samt letztem Ende (`InactiveEnterTimestamp`,
bei Oneshot nicht `ActiveEnterTimestamp`) und Ergebnis, Archivierer/Empfänger sowie freien Platz.
Die Plattengrenze stammt aus dem installierten Tagesmonitor. Bei rotem Befund beginnt keine
Abbildvorbereitung oder Änderung an Anwendung/Betriebsdateien. Nur beim erkannten erstmaligen
Archiv-Cutover dürfen die noch nicht eingerichteten Archivdienste inaktiv sein.
Der EXIT-Trap startet den zuvor aktiven Timer wieder, auch bei Fehler, `INT`, `TERM` und `HUP`.
`SIGKILL`, Stromausfall und Kernelabbruch können keinen Shell-Trap ausführen; nach einem solchen
Abbruch prüft root den Timer über den bestehenden Konsolenweg, bevor weiter ausgeliefert wird.

Ohne genau einen siebenstelligen Commit-Kurzschlüssel bricht das Skript ab. Es lädt Backend und
Admin-Web für Ziel und Rücknahme und bereitet deren Releases vor. Danach liest es die
Betreiber-Fähigkeit aus den beiden Backend-Abbildern und bereitet die jeweils vorhandenen
Betreiber-Releases vor. Bei Erstinstallation lädt es nur das Betreiber-Ziel und protokolliert
`Betreiber-Web wird erstmals installiert; keine Rücknahmeversion`. Ein fehlgeschlagener
Download eines laut Label erforderlichen Abbilds bricht ab. Ein bisher unbekanntes Ziel mit
Startseiten-Fähigkeit wählt sein gleich markiertes Operations-Abbild. Beim erneuten Deploy des
laufenden Stands, einer bekannten Rücknahme **oder einem historischen Ziel ohne Startseite**
behält es den Stand aus `operations-version`. So bleibt auch ein bereits veröffentlichtes
Alt-Abbild ohne das neue Passwortwerkzeug unverändert auslieferbar. Noch vor der Generalprobe extrahiert es dieses Abbild nach
`/opt/taptime/operations/releases/<operations-version>` und prüft Dateibestand,
Dateimodi, Shell-Syntax, systemd-Einheiten, Compose und Caddy. Ein ungültiger Caddyfile wird in
einem getrennten Wegwerf-Container abgewiesen; der laufende Caddy wird dabei weder neu geladen
noch ersetzt. Erst nach vollständig grüner Prüfung wechselt
`/opt/taptime/operations/current` atomar und diese Ziele verweisen auf den ausgewählten Stand:

- `/usr/local/sbin/taptime-operator-grant`, `taptime-operator-db-login` und `taptime-landing-password`
- `/usr/local/sbin/taptime-backup`, `taptime-restore-verify`,
  `taptime-restore-activate`, `taptime-wal-receiver` und `taptime-wal-archiver`
- `/usr/local/sbin/taptime-immediate-monitor` und `taptime-daily-monitor`
- alle zugehörigen versionierten Einheiten unter `/etc/systemd/system/`
- `/etc/systemd/journald.conf.d/60-taptime.conf`
- `/opt/taptime/source/infrastructure/docker-compose.server.yml`
- `/opt/taptime/source/infrastructure/caddy/Caddyfile`
- `/opt/taptime/source/apps/backend-schema/migrations`
- `/var/lib/taptime-deploy/operations-version`

Geänderte systemd-Einheiten werden mit `daemon-reload` eingelesen und aktive Timer neu gestartet;
eine geänderte journald-Konfiguration startet journald neu. Scheitert Installation oder Reload,
stellt das Skript sämtliche bisherigen Ziele einschließlich Migrationsquellen und Versionsstand
sowie den bisherigen Operations-Zeiger wieder her.
Das geschieht vollständig **vor** Generalprobe, Sicherung und Migration.

Nach Operations-Auswahl und Download, aber vor der Installation weist das Skript nach, dass
das Zielabbild den versionierten Vertrag für verzögerte Archivquittungen trägt. WAL-Mount und
Datenbankvertrag wurden in der Vorprüfung getrennt erfasst. Fehlt einer von beiden, beginnt
nach der geprüften Operations-Installation der Archiv-Cutover: das Skript stoppt das alte
Backend, richtet den physischen Empfänger ein und lädt vorhandenes WAL zunächst ohne
Datenbankquittung extern hoch. Vor der Migration erzeugt es eine frische physische Basis, belegt
deren Start-WAL extern und probt die Wiederherstellung samt ausstehenden Migrationen in einem
isolierten Container. Beide Proben erhalten jeweils den exakten Namen ihrer eigenen, gerade
erzeugten Basis aus der abgeschlossenen Sicherungsmeldung nach einer Journalmarke vor dem Start.
Eine inzwischen neuere Basis wird nicht ausgewählt; eine fehlende oder mehrdeutige Meldung
bricht ab. Nach der Migration wiederholt es Basis, WAL-Nachweis und Restore mit dem
aktiven versionierten Archivvertrag. Erst danach aktiviert es beide Weboberflächen im bisherigen Aktivierungsschritt und startet das Backend. Ein
serverbestätigtes WorkEvent kann daher nicht in einem unarchivierten Umschaltfenster entstehen.
Beim ersten Cutover registriert ein synchroner Archiviererlauf die verifizierte Basis, bevor
das unveränderte Zeitfenster für die WAL-Barriere beginnt.
Jede Oberfläche wechselt durch eine atomare
Symlink-Umbenennung. Ihre `index.html` verweist ausschließlich auf
`/releases/<version>/assets/...`; die vorherigen Releases bleiben erreichbar. Deshalb lädt auch
ein Browser an der Umschaltgrenze alle Bausteine aus der Version seiner `index.html`. Der
Caddy-Pfad liefert die kleine `index.html` immer mit `Cache-Control: no-store` aus. Dateien unter
`/releases/*` tragen den Commit-Kurzschlüssel im Pfad und dürfen deshalb ein Jahr lang als
`immutable` zwischengespeichert werden. Nur im Admin-Web bedient `/assets/*` weiterhin ausschließlich die
unversionierten T-006-Bausteine aus dem bisherigen Wurzelverzeichnis, damit auch eine unmittelbar
vor der ersten T-026-Umschaltung geladene alte `index.html` ihre Dateien noch vollständig erhält;
diese Übergangsdateien dürfen nur fünf Minuten im Cache bleiben und müssen danach neu validiert
werden. Der alte Pfad kann in einer Folgeaufgabe entfernt werden, sobald T-026 mindestens fünf
Minuten produktiv ist und keine vor der Umschaltung geöffnete T-006-Seite mehr unterstützt werden
muss. Der
Caddy-Container wird ohne seine Daten- und Konfigurationsvolumes zu verändern neu erzeugt, damit
auch eine neu installierte Caddyfile sicher eingelesen wird. Erst wenn das laufende
Backend-Abbild, beide öffentlichen `/version.txt` und die vollständige öffentliche
Anmeldekonfiguration in beiden tatsächlich ausgelieferten Anwendungsbündeln gemeinsam das Ziel belegen,
schreibt das Skript `current-version` fort. Das
Migrationsabbild bringt die eingefrorenen SQL-Dateien selbst mit; das Skript hält die von T-007
geprüfte lokale Quelle dazu synchron. Wegwerf-Container sowie die im geschützten Plattenordner entpackte Basis
und WAL-Kette existieren nach der Probe nicht mehr.

Basis- und WAL-Upload sowie beide Restore-Proben können minutenlang keine neue Ausgabe
erzeugen; das ist kein Hänger und kein Grund zum Abbrechen. Maßgeblich ist die abschließende
Zeile `[7/7] Auslieferung abgeschlossen: <vorher> -> <ziel>` und ein erfolgreicher Prozessausgang.

Danach vom eigenen Rechner aus die Versions- und Gesundheitsbelege prüfen:

```sh
# Genau eine der beiden current-Prüfungen passend zum Zugangsweg ausführen:
ssh taptime-deploy@46.225.58.30 'cat /var/lib/taptime-deploy/current-version'
ssh -i ~/.ssh/taptime-deploy-new taptime-deploy@46.225.58.30 \
  'cat /var/lib/taptime-deploy/current-version'

curl --fail --silent --show-error https://api.taptura.de/health
curl --fail --silent --show-error \
  --header 'Cache-Control: no-cache' https://portal.taptura.de/version.txt
curl --fail --silent --show-error \
  --header 'Cache-Control: no-cache' https://betreiber.tb-infra.de/version.txt
```

`current-version` und beide `/version.txt` müssen exakt den Ziel-Commit nennen; `/health` muss
erfolgreich antworten. Die gesicherte Deploy-Ausgabe muss zusätzlich
`Backend und startfähiges Admin-Web belegen gemeinsam Version <ziel>` enthalten; diese Prüfung
hat die ausgelieferte `index.html` und ihr versionsgebundenes Anwendungsbündel geladen und darin
Supabase-Herkunft und öffentlichen Anwendungsschlüssel nachgewiesen, ohne deren Werte auszugeben.
Zusätzlich muss `Betreiber-Web: Version <ziel> oder geprüfte Deaktivierung belegt.` erscheinen.
Für eine Version mit Betreiber-Web prüft dieses Tor exakt ein Skript im Release-Pfad,
dessen Erreichbarkeit, die erwartete Supabase-Herkunft und den öffentlichen
`sb_publishable_`-Schlüssel. Für eine historische Version prüft es den fehlenden `current`-Link
und HTTP 404 für Startseite, Versionsdatei und Betreiber-Session.
Der Ledger-Nachweis steht ebenfalls in der Deploy-Ausgabe: Die Zeile
`B3 migrations complete: applied=... existing=...` muss sämtliche Migrationen entweder als neu
angewendet oder vorhanden ausweisen. Fehlt einer dieser Belege, ist die Auslieferung nicht
erfolgreich nachgewiesen.

Nach den erfolgreichen Prüfungen markiert der PO den ausgelieferten Commit vom lokalen
Repository aus (D-185). `abcdef0` durch den soeben geprüften siebenstelligen Ziel-Commit
ersetzen. Als Datum gilt der Tag der Auslieferung.

```sh
version=abcdef0
tag="deploy/$(date +%F)-$version"
git tag "$tag" "$version" && git push origin "refs/tags/$tag"
```

Schlägt die Operations- oder Abbildprüfung **vor** der ersten `[Archiv]`- beziehungsweise
Sicherungszeile fehl, sind Datenbank und Anwendung unangetastet. Danach kann der sichere
Archiv-Cutover das alte Backend bereits gestoppt, die Datenbank mit WAL-Mount neu erzeugt und
eine externe Basis samt WAL geschrieben haben; nach der Migrationszeile kann auch das Schema
fortgeschritten sein. `current-version` bleibt bis zum vollständigen Erfolg unverändert, ist
aber kein Beleg dafür, dass der alte Container noch läuft. Vollständige Ausgabe sichern, Ursache
korrigieren und den Deploy kontrolliert wiederholen. Niemals eine veröffentlichte Migration
umschreiben oder das alte Backend am Archivtor vorbei manuell starten.

## Startseite: Konsole → Deploy → Zugang → Browser (T-031)

Den gemeinsamen Controller aus T-071 und T-031 **einmal** mit dem Konsolenblock oben installieren,
danach den normalen, separat freigegebenen Deploy im interaktiven Terminal des Product Owners
mit geladenem SSH-Agent, `caffeinate` und Log außerhalb des Repositorys ausführen (Abschnitt
„Deploy ausführen“). Keine zweite Controllerinstallation zwischen beiden Aufgaben.
`taptura.de` und `www.taptura.de` müssen auf denselben Server zeigen. Zertifikate werden beim
Deploy geprüft; läuft allein das Startseitenbudget ab, entfernt der Controller deren `current`-Link
und beendet sich mit Fehler. API, Verwaltung, Betreiber-Web und Backend bleiben dabei aktiv.
Die Ursache vorwärts korrigieren und denselben Deploy wiederholen; der Versionszustand wird
bei diesem Fehler noch nicht fortgeschrieben.

Nach erfolgreichem Deploy in der Hetzner-Konsole als root eingeben:

```sh
taptime-landing-password
```

Das Passwort zweimal eingeben, jede Eingabe mit Enter abschließen. Es wird weder angezeigt noch
als Befehlsargument eingegeben. US-Tastatur: **16 bis 64 Kleinbuchstaben ohne y/z und Ziffern**;
im Passwortmanager aufbewahren. Es gibt keine Eingabeaufforderung; Erfolg ist ausschließlich
`gesetzt`. Benutzername im Browser: **pilot**. Zum Sperren:

```sh
taptime-landing-password --disable
```

Erfolg ist `gesperrt`. Ein verworfener Zufallswert ersetzt den Zugang; ein späterer normaler
Aufruf setzt einen neuen. Jeder Wechsel ersetzt die Datei atomar und lädt die laufende
Konfiguration erzwungen neu. Fehler beim Reload oder bei den anschließenden Prüfungen stellen
Datei **und** geladenen Zugang wieder her. Meldet auch dieser Rückweg einen Fehler, keinen Erfolg
annehmen; Konsolensitzung offen halten und an den Technical Lead melden. Das Werkzeug teilt
sich die Auslieferungssperre mit dem Controller.

Browserprüfung: `https://taptura.de/` fragt in einem neuen privaten Fenster nach dem Zugang;
mit `pilot` und Passwort erscheint die Seite. `https://taptura.de/tag`, `/robots.txt` und
`/version.txt` bleiben ohne Zugang erreichbar. `www` leitet mit 301 auf die Hauptdomain um.
Nach `--disable` muss auch der zuvor gültige Zugang abgewiesen werden. Die Anfrage-Adresse ist
noch leer; öffentliches Freischalten und Rechtstexte sind T-031b.

Lebenszyklus: Der Controller legt `/opt/taptime/landing-web/releases/<version>` unveränderlich an
und wechselt oder entfernt nur `current`. Historische Stände bleiben dadurch auslieferbar.
Root entfernt nicht mehr benötigte Release-Verzeichnisse erst nach Abgleich mit den geschützten
Anwendungsständen; GHCR bewahrt deren `landing-web-`-Abbilder mit auf. Der Controller legt
`/opt/taptime/landing-auth` (0700) und bei fehlender Datei `password.hash` (0600) **vor der
Caddy-Vorprüfung** mit gesperrtem Zugang an. Das root-eigene Werkzeug (0700) wird mit den
Betriebsdateien installiert und ersetzt den Hash. Das gesamte Verzeichnis ist read-only in Caddy
eingebunden, damit atomare Dateiwechsler sichtbar bleiben. Bei endgültiger Entfernung: root nimmt
zuerst den Caddy-Block samt Einbindungen über eine geprüfte Betriebsänderung heraus und löscht erst
danach Zugang, Werkzeug und nicht mehr geschützte Releases. Hash-Dateien nie ausgeben oder sichern,
indem sie in einen Bericht kopiert werden.

### Caddy-Rückweg unabhängig vom Backend

Vor jeder Umschaltung validiert der Controller den Kandidaten mit den echten Diensteinbindungen.
Er liest zusätzlich die tatsächlich laufende JSON-Konfiguration über die lokale Admin-Schnittstelle
im Container und legt sie atomar als `/var/lib/taptime-deploy/caddy/running.json` ab (Verzeichnis 0700,
Datei 0600). Die Ladbarkeitsprüfung verwendet die laufenden Einbindungen. Ein Fehler bei Lesen,
Speichern oder Prüfen beendet den Deploy vor der Umschaltung. Die Sicherung wird beim nächsten
Deploy ersetzt; root entfernt den Zustand erst nach endgültiger Stilllegung des Caddy-Rückwegs.

Nach dem Caddy-Wechsel werden zuerst API sowie Versionen von Verwaltung und Betreiber-Web geprüft.
Bei Fehlern stellt der Controller die vorherigen Web-Verweise wieder her und lädt ausdrücklich die
gesicherte JSON-Datei mit erzwungenem Reload. Ein anschließendes GET muss bytegleich zur Sicherung
sein. Anschließend wird ausschließlich Caddy mit dieser Datei als explizitem `--config` neu
erzeugt (`--no-deps`), damit auch ein späterer Container- oder Host-Neustart den Rückweg erhält.
Bei gestopptem Dienst, Neustartschleife oder nicht nachweisbarem Reload geschieht dieser
JSON-Rückstart direkt. Danach wird die laufende JSON erneut abgeglichen. Die dafür angelegte private
`recovery.compose.yml` bleibt bis zum nächsten normalen Deploy bestehen; dann wird wieder die
normale Dienstdefinition verwendet. Die drei bestehenden Oberflächen werden erneut geprüft;
der ursprüngliche Fehlercode bleibt erhalten. Backend und Archivvertragssperre bleiben unberührt.

Meldet der Controller `Caddy-Ruecknahme fehlgeschlagen`, ist die alte Kante nicht nachgewiesen.
Den gespeicherten Zustand nicht überschreiben, keinen weiteren normalen Deploy beginnen und
keine gesamte Compose-Gruppe starten. Root und Technical Lead prüfen in einer separat freigegebenen
Konsolensitzung die Caddy-Einbindungen sowie `running.json`; der manuelle Rückweg verwendet genau
sie mit `recovery.compose.yml`, nur für den Dienst `caddy`, ohne Abhängigkeiten. Danach lokale
Admin-Antwort mit der Sicherung vergleichen und API/admin/betreiber prüfen. Ein zurückgesetzter
Caddy ist keine Erlaubnis, das ältere Backend am Archivtor vorbei zu starten.

## Rücknahme und Unterbrechung

Rücknahme ist derselbe Befehl mit der ausdrücklich gewünschten früheren Anwendungsversion. Sie
behält die separat freigegebene Betriebsfassung und aktiviert Backend und Admin-Web der älteren
Anwendung gemeinsam. Hat die Zielversion ein Betreiber-Web, aktiviert der Controller auch
dessen Release. Ohne Betreiber-Web entfernt er `operator-web/current`, prüft die deaktivierte
Oberfläche und schreibt `Betreiber-Web deaktiviert; keine Oberfläche für diese Version.`.
Caddy gibt dann auch für Betreiber-API und archivierte Betreiber-Assets 404 zurück. Derselbe
Zweig gilt für die automatische Rücknahme ohne Vorversion, sofern der bestehende Archiv-Schutz
eine automatische Rücknahme überhaupt erlaubt. Das Schema wird nie zurückgedreht; Migrationen müssen deshalb zur
vorherigen Anwendung kompatibel bleiben.

**Nach Migration 023 ist ein Rückbau auf ein älteres Backend-Image kein gangbarer Rollback.**
`app.offline_archive_contract_version` erzwingt den versionierten Archivvertrag; ein älteres
Image verweigert die Offline-Ingestion bewusst. Weder ein unverändertes `current-version` noch
ein manueller Containerstart heben diesen Zaun auf. Bei einem Fehler den archivfähigen Stand
vorwärts reparieren und erneut geprüft ausliefern, statt das ältere Image zu starten.

Der Controller nimmt nach einem fehlgeschlagenen Backend-Start keine automatische
Backend-Rücknahme vor: Jeder erreichbare Start folgt bereits auf Archiv-Cutover oder aktiven
Archivvertrag. Bei aktivem Vertrag meldet er
`[7/7] Archivvertrag ist aktiv; keine automatische Rücknahme auf das alte Backend.`
Hat nur der Cutover begonnen, meldet er
`[7/7] Archiv-Cutover begonnen; das alte Backend bleibt zur Verlustvermeidung gestoppt.`
Vollständige Ausgabe sichern, keine Container von Hand starten,
Ursache beheben und den Deploy kontrolliert wiederholen. Der ältere automatische Vor-Archiv-Zweig
ist im T-035-Ablauf nicht erreichbar.

Bricht der Prozess nach der Migration, aber vor dem Start ab, bleibt `current-version`
unverändert. War der Archivvertrag bereits aktiv, kann der alte archivfähige Container
weiterlaufen. Beim erstmaligen Archiv-Cutover bleibt das alte Backend dagegen bewusst gestoppt;
ein manueller Start würde wieder eine vorzeitige Quittung ermöglichen. Der nächste Deploy-Aufruf
probt erneut, erkennt die Migrationen als bereits angewendet und setzt den sicheren Weg fort.
Für einen späteren manuellen Compose-Start müssen Anwendungsversion **und** ausgewähltes
PostgreSQL-Volume ausdrücklich aus ihren Zustandsdateien gesetzt werden; der normale Weg bleibt
der Deploy-Controller:

```sh
postgres_volume=taptime-postgres-data
if test -f /var/lib/taptime-deploy/postgres-volume; then
  postgres_volume="$(cat /var/lib/taptime-deploy/postgres-volume)"
fi
TAPTIME_VERSION="$(cat /var/lib/taptime-deploy/current-version)" \
TAPTIME_POSTGRES_VOLUME="$postgres_volume" \
docker compose --file /opt/taptime/source/infrastructure/docker-compose.server.yml up --detach
unset postgres_volume
```

## Betreiber-Zugang (ab Migration 032)

Nach erfolgreichem Deploy wird ein eigenes Supabase-Konto ohne aktive Betriebsmitgliedschaft
verwendet. Root führt in der Konsole zuerst `/usr/local/sbin/taptime-operator-db-login` aus,
danach `/usr/local/sbin/taptime-operator-grant <Supabase-UUID>` mit der UUID dieses Kontos.
Ein bereits vorhandener Datenbanklogin wird nicht erneut angelegt; für einen bewussten
Passwortwechsel gilt `--rotate` wie unten beschrieben.

Anschließend öffnet der Betreiber `https://betreiber.tb-infra.de`, meldet sich mit E-Mail und
Passwort an und richtet beim ersten Mal TOTP ein: QR-Code mit der Authenticator-App scannen
oder den angezeigten Schlüssel von Hand übernehmen, dann den aktuellen Code bestätigen.
Bei späteren Anmeldungen wird der vorhandene Faktor abgefragt. Erst nach serverbestätigtem
zweiten Faktor erscheinen Betriebsdaten. Zur Verhaltensabnahme Übersicht, Protokoll und
Betriebszustand prüfen und abmelden. Die Sitzung bleibt nur im Tab-Speicher und endet auch
nach 30 Minuten ohne Aktivität; ein Neuladen setzt diese Frist nicht zurück.

Die Operations-Dateien installieren `taptime-operator-db-login` und `taptime-operator-grant`
root-eigen mit Modus 0700. Root ruft sie nach dem freigegebenen Deploy in der Konsole auf;
der Deploy ruft sie nicht auf. Ohne Betreiber-Datenbankzugang startet das Backend normal,
Betreiber-Routen melden `503 operator_not_configured`.

`/usr/local/sbin/taptime-operator-db-login` legt den separaten Login an. `--rotate` erneuert
sein Passwort, auch nach einem Restore. Das Werkzeug liest nur die eindeutige root:root/0600
`.env`, erwartet die installierte Compose-Datenbank `database:5432/taptime`, erzeugt das Passwort
intern, übergibt es ausschließlich auf PostgreSQL-stdin und ersetzt `.env` atomar. Ein vorhandener
Login oder Konfigurationsschlüssel wird ohne `--rotate` niemals überschrieben. Fehler vor dem
Dateitausch rollen die Datenbanktransaktion zurück. Bei einem unklaren Transaktionsabschluss
oder fehlgeschlagenem Neustart meldet es einen Fehler; root gleicht ausdrücklich mit `--rotate`
ab. Nur `backend-api` wird mit seinem derzeit laufenden Abbild neu erstellt und die Betreiber-
Session geprüft. Weder Shell-Tracing noch das Ausgeben oder Kopieren der `.env` ist erforderlich.

`/usr/local/sbin/taptime-operator-grant <Supabase-UUID>` schaltet ein bereits vorhandenes
Supabase-Konto frei; `--revoke <Supabase-UUID>` entzieht es. Der Aussteller kommt aus
`SUPABASE_ISSUER`. Aktive Mitgliedschaft und Betreiber-Freigabe schließen sich in der Datenbank
aus. Jede tatsächliche Änderung erhält einen unveränderlichen Eintrag mit `root@<Rechner>`
und dem betroffenen Betreiber-Datensatz. Erneutes Freischalten nach Entzug erzeugt einen neuen
Datensatz; die vorherige Freigabe und ihr Protokoll bleiben erhalten.

Zum vollständigen Abschalten entzieht root zunächst die Betreiber-Freigaben, entfernt den
Schlüssel `TAPTIME_OPERATOR_DATABASE_URL` atomar aus der root:root/0600-Konfiguration und erstellt
nur `backend-api` mit derselben Version neu. Danach entfernt root den Login in einer lokalen
PostgreSQL-Sitzung mit `DROP ROLE taptime_operator_runtime`; die NOLOGIN-Fähigkeit und die
Audit-Historie bleiben bestehen. Eine spätere Anlage erfolgt wieder mit dem argumentlosen
Werkzeug. Die Skripte selbst werden mit dem Operations-Stand installiert bzw. zurückgenommen.

## Was dieser Weg weiterhin nicht aktualisiert

| Bestandteil | Wie er heute auf den Server kommt | Folge eines veralteten Stands |
|---|---|---|
| `/opt/taptime/.env` und Dateien unter `/opt/taptime/secrets` | getrennte Verwahrung und bewusste Installation durch den Product Owner | Anwendung startet mit alten Zugangsdaten oder nach einer Rotation gar nicht; eine automatische Verteilung wäre selbst ein Geheimnisweg |
| `/usr/local/sbin/taptime-deploy`, `taptime-status` und dessen argumentlose sudoers-Regel | gemeinsamer Konsolenschritt aus dem exakten Operations-Abbild | der Controller kann sich nicht sicher selbst ersetzen; Diagnosezugang und Controller bleiben an die ausdrücklich installierte Fassung gebunden |
| `/etc/taptime-backup/config`, Borg-Schlüssel und Passphrase-Datei | getrennte Verwahrung und bewusste Installation durch den Product Owner | Sicherung oder Restore können ohne betriebliche Zugangswerte nicht laufen; ein Operations-Abbild darf sie nicht enthalten |
| `/etc/taptime-monitor/*.curl` | getrennte geheime Einrichtung nach `MONITORING.md` | Alarmziele fehlen oder zeigen auf alte Endpunkte; sie dürfen nicht in Git oder einem öffentlichen Abbild stehen |
| SSH-Härtung, Deploy-Schlüssel und sudoers-Regel | bewusster Konsolen-/Root-Schritt nach dieser Anleitung | verlorene oder zu breite Zugänge bleiben bestehen; ein automatisches Deploy darf diese Rückwege nicht selbst verändern |

**T-083:** Die neuen `taptime-status`-Zeilen erscheinen erst nach dem nächsten Konsolenschritt
(voraussichtlich mit T-024); Sicherung, Archivierer und Wächter (A–C) wirken sofort mit dem Deploy.

Diese Grenze ist ausdrücklich inventarisiert. Backend, Admin-Web, Betreiber-Web, Backup- und Monitoring-Skripte,
deren Einheiten, journald-Grenzen, Compose und Caddy kommen dagegen ausschließlich über die vier
gleich markierten Abbilder.

## T-024: Geheimnisse rotieren

**Teil A ist das Werkzeug und dieses Runbook. Es kommt erst mit Deploy 7 nach dem
Implementierungs-Commit, nicht mit Deploy 6.** Teil B führt ausschließlich der PO nach separater
Produktionsfreigabe aus, begleitet vom TL. Codex liest keine Server-Geheimnisse und führt diese
Schritte nicht aus. Vorher die alte vollständige `.env` nach
[„`.env` verschlüsselt im Passwortmanager verwahren“](#env-verschlüsselt-im-passwortmanager-verwahren)
sichern; keine Geheimnisse in Chat, Fotos, Befehlsargumente oder Deploy-Protokolle übernehmen.

1. **Neuer Deploy-Schlüssel am Mac.** Mit `ssh-keygen` interaktiv eine Passphrase setzen und
   im Passwortmanager verwahren. Den öffentlichen Teil dem eigenen GitHub-Konto hinzufügen
   (Settings → SSH and GPG keys); den privaten Teil niemals hochladen. Fingerabdruck am Mac:

   ```sh
   ssh-keygen -t ed25519 -f ~/.ssh/taptime-deploy-new
   ssh-keygen -lf ~/.ssh/taptime-deploy-new.pub
   ssh-add ~/.ssh/taptime-deploy-new
   ```

2. **Root an der Hetzner-Konsole.** Jede Zeile einzeln tippen oder einfügen und vor Enter lesen
   (US-Tastatur und unzuverlässiges Einfügen, siehe „Zugang und Berechtigung“).
   `Tim180201` ist das GitHub-Konto des PO; bei einem anderen Konto entsprechend ersetzen.
   Alle geladenen Fingerabdrücke mit der Ausgabe am Mac vergleichen. Erst danach die Zeile
   des neuen Schlüssels auswählen: `n` auf deren tatsächliche Zeilennummer setzen, nicht raten.

   ```sh
   umask 077
   cd /root
   curl -fsS https://github.com/Tim180201.keys -o t024.keys
   ssh-keygen -lf t024.keys
   cat -n t024.keys
   cd /home/taptime-deploy/.ssh
   cp -p authorized_keys /root/t024-authorized_keys
   ```

   Danach `n=<geprüfte Zeilennummer>` eingeben, dann:

   ```sh
   sed -n "${n}p" /root/t024.keys >> authorized_keys
   chown taptime-deploy:taptime-deploy authorized_keys
   chmod 600 authorized_keys
   ssh-keygen -lf authorized_keys
   ```

3. **Neuen SSH-Zugang belegen.** Am Mac in einer zweiten Sitzung mit
   `ssh -i ~/.ssh/taptime-deploy-new -o IdentitiesOnly=yes taptime-deploy@46.225.58.30`
   anmelden und `sudo -n /usr/local/sbin/taptime-status` aufrufen. Die Konsole offen halten.
   Für Deploy 7 in Schritt 4 ausschließlich diesen Schlüssel verwenden. War Deploy 6 schon
   mit dem neuen Schlüssel erfolgreich, ist dessen Deploy-Nachweis bereits erbracht.

4. **Werkzeug ausliefern.** Deploy 7 muss den freigegebenen Implementierungs-Commit enthalten.
   Weil sich Dateiliste und Prüfung des Controllers erweitern, vorher den Controller aus
   genau diesem Operations-Abbild über den Abschnitt „Deploy-Controller installieren oder
   aktualisieren“ erneuern. Danach regulär Deploy 7 ausführen. Der Deploy installiert
   `taptime-runtime-rotate` root-eigen mit Modus 0700 sowie seine Rollenquelle
   `server-runtime-logins.sql`. Nach erfolgreichem Deploy und erneutem Statusaufruf den alten
   Schlüssel entfernen: an der Konsole in `/home/taptime-deploy/.ssh` mit `nano authorized_keys`
   ausschließlich die am Fingerabdruck erkannte alte Zeile löschen, Rechte beibehalten und die
   neue Mac-Sitzung nochmals prüfen. Erst danach die temporären öffentlichen Dateien und die
   Sicherung entfernen:

   ```sh
   rm /root/t024.keys
   shred -u /root/t024-authorized_keys
   ```

   Anschließend startet der PO das Rotationswerkzeug an der Root-Konsole:


   ```sh
   taptime-runtime-rotate
   ```

   Nur bei Exit 0 fortfahren. Erfolg nennt jede Laufzeit-Rolle und den Cursor-Schlüssel mit
   „rotiert“, keine Werte. Das Werkzeug liest `.env` als Daten (Literalwerte, optional einfach
   oder doppelt eingefasst; keine Interpolation, Inline-Kommentare oder Escape-Sequenzen).
   Jeder LOGIN aus der ausgelieferten SQL-Quelle muss genau einem `*_DATABASE_URL` entsprechen,
   jeder URL auf `database:5432/taptime` zeigen. Abweichungen, doppelte Schlüssel, andere
   Eigentümer/Rechte, mehrere Container oder belegte Deploy-/Betreiber-Sperren stoppen vor
   einer Änderung. Der Betreiber-Zugang bleibt ausgenommen.

   Neue Passwörter und Cursor-Schlüssel enthalten je 32 Zufallsbytes (base64url ohne Auffüllung).
   Erst nach vollständiger Vorbereitung ersetzt das Werkzeug `.env` atomar und schreibt alle
   Passwortänderungen in einer Datenbanktransaktion fest. Es erstellt nur das Backend mit dem
   bereits laufenden Abbild neu und prüft dessen Gesundheit, öffentliche API und Admin-Version
   wie das Deploy-Tor. Offene Kalender-Cursor verlieren ihre Gültigkeit; neu laden.
   Bei einem anschließenden Fehler stellt es alte Passwörter, `.env` und Backend wieder her und
   endet mit Fehler. Nach Erfolg oder gelungenem Rückweg überschreibt und entfernt es seine
   geschützten Arbeitsdateien. Das Operations-Abbild liefert und aktualisiert das Werkzeug;
   entfällt es in einem späteren Abbild, ist es nach dessen Aktivierung nicht mehr verfügbar.

   **Bei Fehler:** nicht mit dem nächsten Rotationsschritt fortfahren. Der TL prüft die feste
   Fehlermeldung. Bei „alte Zugänge und Konfiguration wiederhergestellt“ ist der Rückweg beendet.
   Misslingt auch dieser, bleibt das ausgegebene root-eigene Arbeitsverzeichnis (0700, Dateien
   0600) für die Wiederherstellung durch PO/TL erhalten. Ebenso kann es nach Stromausfall oder
   SIGKILL zurückbleiben; Datenbank und Dateisystem haben keinen gemeinsamen atomaren Commit.
   Ohne Abgleich durch den TL weder erneut starten noch diese Altkopie löschen. Nach belegter
   Wiederherstellung entfernt der PO die darin enthaltenen Dateien mit `shred -u`, dann das leere
   Verzeichnis mit `rmdir`. Keine Arbeitsdatei oder Konfiguration an den Chat übergeben.

5. **Betreiber-Zugang separat rotieren und prüfen.**

   ```sh
   taptime-operator-db-login --rotate
   taptime-status
   ```

   Bei einem Fehler stoppen und dem TL die geheimnisfreie Fehlermeldung geben. Danach im Web
   anmelden, eigene Zeiten laden und den Betreiber-Bereich prüfen. Die neue vollständige `.env`
   einschließlich `SUPABASE_PUBLISHABLE_KEY` nach
   [„`.env` verschlüsselt im Passwortmanager verwahren“](#env-verschlüsselt-im-passwortmanager-verwahren)
   neu sichern; die verwahrte Kopie anhand der Schlüsselnamen auf Vollständigkeit prüfen.
   Erst danach die überholte Server-Kopie löschen:

   ```sh
   shred -u /root/env-0410.bak
   ```

6. **Alarmziel und Supabase.** ntfy-Thema nach „T-024: ntfy-Thema erneuern“ in
   `MONITORING.md` erneuern, Telefon und Healthchecks-Down-Webhook umstellen und eine Testmeldung
   empfangen. Im Supabase-Dashboard nach D-139 die Mindestlänge 10 setzen, „Rate limit for
   sign-ups and sign-ins“ und „Rate limit for token verifications“ je auf 100; „Rate limit for
   token refreshes“ bleibt 150 (Details unten). Mit Supabase Pro zusätzlich den Schutz vor
   geleakten Passwörtern einschalten. Der PO bestätigt diese Schritte dem TL.

## Supabase-Einladungen und Wiederherstellung (T-094, T-094b)

Vor der separat freigegebenen Auslieferung prüft der Product Owner: Selbstregistrierung aus, E-Mail-Bestätigung an, „Email OTP Expiration“ **3600 s**. Für den Wechsel auf die Site URL `https://portal.taptura.de` ohne abschließenden Schrägstrich und den Einladungs-Redirect `https://portal.taptura.de/willkommen` ohne Wildcard gilt die [Reihenfolge für Stufe 2](#umzug-auf-tapturade-stufe-2). App und Web setzen Passwörter über dieselbe Site URL; keine Recovery-App-Schemata. Der PO legt diese Einstellungen und die Redirect-Liste an, pflegt sie bei Domain-/Projektwechsel und entfernt obsolete Einträge nach Ablösung. Betreff und HTML für neue Zugänge stehen in der [Einladungsvorlage](../docs/mail/Einladung.md).

**Versand und Einladung einrichten.** Der PO prüft Absenderdomain, DNS, Link-Tracking und Versandgrenze nach
der [SMTP-Anleitung](SMTP.md). Unter Authentication → Email Templates → Invite user übernimmt er Betreff und
HTML mit allen Platzhaltern.

**Backend anbinden.** Der PO hinterlegt `SUPABASE_SERVICE_ROLE_KEY` ausschließlich in der root-eigenen Datei
`/opt/taptime/.env` mit Modus `0600`. Der Schlüssel gehört weder in Bauargumente noch in Befehlsargumente,
Protokolle oder Bildschirmfotos. In derselben Datei setzt er
`TAPTIME_EMPLOYEE_INVITATION_REDIRECT_URL=https://portal.taptura.de/willkommen`. Compose liest die Werte zur
Laufzeit. Der Redirect muss auch nach einem Domainwechsel genau dem Eintrag bei Supabase entsprechen,
ohne Query oder Fragment. Der PO rotiert den Schlüssel und entfernt abgelöste Werte.

**Einladung am Gerät prüfen.** Nach der freigegebenen Auslieferung einen Mitarbeiter an ein echtes
Postfach einladen, die Mail am Handy öffnen und das Passwort setzen. „App laden“ antippen und die
Bezugsseite prüfen. Fehlt für das Gerät ein Store-Link, steht dort „Die App erhalten Sie von Ihrer Verwaltung.“
Anschließend die installierte App öffnen und anmelden. Die Mitgliedschaft muss ohne Code verfügbar sein.
Ist die Einladung abgelaufen, kann die Verwaltung in der Personenansicht „Einladung erneut senden“ wählen.
Für den ersten Administrator steht die Aktion dem Betreiber in seiner Betriebsübersicht zur Verfügung.
Zwischen zwei Versandversuchen müssen zehn Minuten liegen. Bei einem bereits angenommenen Konto nutzt die Person „Passwort vergessen“.

**Wenn die Aufnahme unklar bleibt.** Nach einem Abbruch kann das Konto bereits bestehen und die Mail
unterwegs sein. Die Aufnahme erneut versuchen. Bei `succeeded_existing_account` informiert der
Administrator die Person über Anmeldung oder „Passwort vergessen“. Bleibt die Bindung unklar, klärt der
Betreiber den Fall mit dem TL anhand der Korrelations- oder Konto-ID. Für den Zugriff auf Produktionsdaten
ist eine eigene Freigabe nötig. Bestehende Konten dabei weder löschen noch neu zuordnen.

**T-119 / D-139, vor den ersten echten Konten, zusammen mit T-024:** Der Product Owner
setzt im Supabase-Dashboard unter Authentication → Sign In / Providers → Email die
Passwort-Mindestlänge („Minimum password length“) auf **10 Zeichen**, gleich der gemeinsamen
Quelle `shared/authPolicy.ts`. Sie gilt beim Setzen und Ändern eines Passworts; bestehende
kürzere Passwörter melden sich weiter an (Supabase liefert dann nur den Hinweis `weak_password`).
Unter Authentication → Rate Limits setzt der PO **„Rate limit for sign-ups and sign-ins“** und
**„Rate limit for token verifications“** je **auf 100** je 5 Minuten und IP-Adresse (Standard
jeweils 30). Ein Einladungs- oder Rücksetzlink zählt in beiden: Prüfen des Links unter „token
verifications“, Setzen des Passworts unter „sign-ups and sign-ins“. So wird ein Standort hinter
einer gemeinsamen Internetadresse am Einführungstag nicht ausgebremst. Die Anmeldung mit Passwort
zählt dagegen unter **„Rate limit for token refreshes“** (Standard 150 je 5 Minuten und IP,
zusammen mit den Sitzungserneuerungen); diesen Wert nicht senken (D-139, Nachtrag 22.10.). Sonst
bleibt auf beiden Seiten alles unverändert. Mit der Gewerbeanmeldung stellt der PO auf
**Supabase Pro** um (D-130) und aktiviert unmittelbar danach den **Schutz vor bekannten
geleakten Passwörtern**, ebenfalls vor den ersten echten Konten. Der PO prüft und pflegt diese
Einstellungen bei späteren Richtlinien- oder Projektwechseln und entfernt die alten
Einstellungen mit der Ablösung des Projekts. Die Anmeldung geht weiter direkt von den Clients
an Supabase; im Pilot gibt es kein CAPTCHA. Vor der Ausweitung bewerten PO und TL den Schutz
erneut. Diese Dashboard-Schritte sind keine automatischen Schritte des Deploys.

**Erst nach dem erfolgreichen Deploy von T-094b:** Der Product Owner setzt Betreff und HTML aus
der [Rücksetzvorlage](../docs/mail/Passwort_zuruecksetzen.md) unter Authentication → Email Templates → Reset Password ein.
Der Link führt direkt zu `/passwort-neu`, mit `token_hash` und `type=recovery` im Anker; die Seite
prüft den Link erst beim Absenden des neuen Passworts. Site URL ohne abschließenden Schrägstrich
prüfen, **Redirect-Liste unverändert lassen**. Der PO pflegt die Vorlage bei Änderungen und entfernt
sie bei Ablösung; Link-Tracking bleibt abgeschaltet. Danach neue Rücksetz-Mail aus App und Web
anfordern, am Handy Passwort setzen, anmelden und einen erneuten Versuch mit demselben Link prüfen.
Vor der Umstellung verschickte `access_token`-Links funktionieren weiter; verbrauchte Links zeigen
an der Anmeldung den Hinweis, einen neuen Link anzufordern.

Der Backend-Prozess benötigt zusätzlich den **öffentlichen** `SUPABASE_PUBLISHABLE_KEY` in seiner Konfiguration. Der PO übernimmt ihn aus dem Projekt, aktualisiert ihn bei Rotation und entfernt ihn bei Projektablösung. Beim Start und vor jedem Einladungsversand liest der Prozess damit `/auth/v1/settings`. Nur `disable_signup=true` und `mailer_autoconfirm=false` erlauben Einladungen. Fehlende, unlesbare oder unsichere Einstellungen liefern `account_creation_not_configured`, mit Korrelations-ID und Ursache im Serverprotokoll; andere Funktionen laufen weiter. Das Backend ändert keine Supabase-Einstellungen. Den geheimen service-role-Schlüssel weiterhin ausschließlich nach D-049 verwahren.

### T-149a · Marke eines Betriebs einrichten

Nach Migration 073 öffnet der Betreiber mit zweitem Faktor den Betrieb unter „Übersicht“ und
wählt „Marke ändern“. Für hellen und dunklen Hintergrund jeweils ein unbewegtes PNG vorbereiten
(höchstens 768 × 256 Pixel und 64 KiB je Datei) und die Akzentfarbe als `#RRGGBB` eintragen.
Die Vorschau zeigt beide Varianten. Farbe auf Fläche und Schrift auf Farbe müssen mindestens
4,5 zu 1 erreichen. Grund angeben und speichern. Unter „Protokoll“ stehen Farben und
SHA-256-Prüfsummen. Zum Ersetzen erneut beide Varianten angeben, zum Zurücksetzen „Marke entfernen“
mit Grund wählen. Pausieren erhält die Marke. Die Daten liegen in PostgreSQL und gehören zur
regulären Sicherung und Wiederherstellung.

Mit einem Mitglied dieses Betriebs im Web anmelden und beide Farbschemata prüfen. Kopfband und
mobile Kopfzeile zeigen das Logo für dunklen Hintergrund und „von Taptura“. Nach dem Abmelden
erscheint die Taptura-Anmeldung.

### T-149b · Marke am Gerät prüfen

Die App verwendet das additive lokale Schema 11. Nach dem ersten Start keine ältere App über
diesen Datenbestand installieren. Wartende Belege müssen auch nach dem Update sichtbar sein.

Am Gerät mit eingerichtetem Testbetrieb anmelden. In „Erfassen“, „Meine Zeiten“ und „Übertragung“
Logo, „von Taptura“ und Akzent in beiden Farbschemata prüfen. Ohne Netz neu starten und die Marke
im ersten angemeldeten Bild sowie im Offline-Kopf kontrollieren. Nach dem Abmelden und bei Anmeldung
mit einem anderen Testkonto muss dessen eigener Markenstand erscheinen. Die Anmeldung trägt Taptura.

### T-147a/b · Eigene Zeiten in Web und App

Unter „Meine Zeiten“ können alle Rollen abgeschlossene Zeiten des laufenden Monats nachtragen,
ändern und löschen. Maßgeblich ist der Beginn in deutscher Ortszeit. Eine eigene ältere Zeit
kann nur ein Administrator in der Personenverwaltung mit Grund bearbeiten. Beim Löschen wählt
er einen der vorhandenen Gründe. Unter „Zeiten prüfen“ zeigt „Selbst geändert“ die Änderungen
je Monat, für die Standortleitung im eigenen Bereich. Die Liste erfordert keine Freigabe.

Zuerst den Server aus T-147a mit Migration 074 ausrollen, danach die App-Builds aus T-147b
bereitstellen. Ein Zielwechsel in der App benötigt die Korrekturroute v3.

Geräteprüfung auf iPhone und Android mit Testkonten und abgeschlossenen Testzeiten:

1. Unter „Meine Zeiten“ im laufenden Monat einen Eintrag nachtragen. „Ändern“ öffnen und
   Beginn, Ende und über die Suche den Kunden oder das Projekt ändern. Bei eingeschaltetem
   „Online / vor Ort“ auch den Modus wechseln. Ohne Grund speichern und den neuen Stand nach
   dem Aktualisieren prüfen. Anschließend den Testeintrag ohne Grund löschen.
2. Den letzten Tag des Vormonats und den ersten dieses Monats öffnen. Im Vormonat den
   Verwaltungshinweis prüfen, am Monatsersten die drei Aktionen. Beim Nachtragen und Ändern
   einen Beginn im Vormonat eingeben und die Meldung direkt am Datumsfeld prüfen.
3. Unter „Mitarbeiter“ die eigene Person öffnen. Die Standortleitung sieht bei älteren Zeiten
   den Hinweis. Als Administrator einen älteren Eintrag mit Grund nachtragen und ändern.
   Beim Löschen erst ohne Auswahl bestätigen, dann einen Grund wählen und bestätigen.
4. Im Web unter „Zeiten prüfen“ → „Selbst geändert“ die Nachträge, Änderungen und Löschungen
   der Testperson mit den Geräteaktionen abgleichen.

Mit dem App-Build zu T-158 zusätzlich auf beiden Geräten prüfen:

1. Beim Ändern einer eigenen Zeit ein anderes Ziel zweimal antippen. Das bisherige Ziel muss wieder erscheinen und nach dem Speichern einer geänderten Uhrzeit erhalten bleiben.
2. Als Administrator unter „Mitarbeiter“ den Beginn einer eigenen Zeit vom laufenden Monat in den Vormonat tippen und zurück. Das Grundfeld darf erst beim jeweils vollständigen, gültigen Datum wechseln.
3. Meldet der Server beim Löschen `reason_required`, muss im Dialog „Bitte wähle einen Grund aus.“ erscheinen.
4. Unter „Übertragung“ bei mehr als 50 offenen Wiederaufnahme-Fällen prüfen, für wie viele offene Fälle der Server keine Details liefert. Bei einem Fall erscheint der Hinweis in der Einzahl, bei mehreren mit ihrer Anzahl in der Mehrzahl.
5. Im App-Kopf ein quadratisches und ein breites Markenlogo prüfen. Das quadratische steht linksbündig, das breite passt vollständig in den Kopf.

## Geräteprüfung des Namens in der App (T-177, gemeinsamer Test-Build nach dem Deploy)

Der Product Owner prüft auf iPhone und Android mit Testkonten und bestehender Netzverbindung.

1. Anmelden und prüfen, ob oben in der App der im Portal hinterlegte Name steht.
2. Den Namen im Portal ändern, die App vollständig beenden und neu öffnen. Oben steht der neue Name.
3. Zu einem Konto ohne hinterlegten Namen wechseln. Oben steht die E-Mail-Adresse dieses Kontos.

## Geräteprüfung der Zeiteingabe (T-174, gemeinsamer Test-Build und Portal)

Der Product Owner prüft mit Testdaten auf iPhone und Android sowie im Portal.

1. In der App eine Zeit nachtragen, eine bestehende Zeit ändern und eine laufende Zeit beenden.
   Alle drei Vorgänge einmal nur mit der Zifferntastatur und einmal nur mit den Rädchen ausführen.
2. Im Portal dieselben Vorgänge jeweils mit der Tastatur, den Pfeiltasten und dem Mausrad prüfen.
   Zusätzlich unter „Zeiten prüfen“ einen Prüffall mit Zeiteingabe bearbeiten.
3. Nach jedem Speichern den Eintrag erneut öffnen. Beginn und Ende müssen mit den eingegebenen
   Zeiten übereinstimmen, auch wenn das Ende am nächsten Tag liegt.

## Geräteprüfung zur Erfassung (T-172, gemeinsamer Test-Build nach T-073d)

Der PO prüft auf Android und iPhone je einmal online und im Flugmodus. Zeit starten, Pause starten und beenden,
dann die Zeit beenden. Dazu Karten, Knöpfe der laufenden Zeit und „Manuell erfassen“ verwenden.

- Pro Schritt genau eine Bestätigung mit Vibration und neuem Zustand. Ring und Text bleiben an ihrem Platz.
  Mit reduzierter Bewegung bleibt der Haken ruhig. VoiceOver und TalkBack sagen das Ergebnis einmal an.
  Auf dem Sperrbildschirm bleibt der Zustand sichtbar.
- Bei normaler Erfassung bleibt die Anzeige oben rechts während der ersten zehn Sekunden ohne Gelb.
  Im Flugmodus nach zehn Sekunden „Übertragung“ öffnen. Die Erfassungen warten, „Jetzt senden“ fehlt.
- Flugmodus ausschalten. Nach wenigen Sekunden sind die Erfassungen angenommen und die Anzeige oben rechts
  ist wieder grün. Es folgt keine zweite Bestätigung. Zeiten und Pause unter „Meine Zeiten“ prüfen.

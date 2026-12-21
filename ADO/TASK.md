# Aktuelle Aufgabe

> **Stand 21.12.2026:** Die Aufgaben davor sind auf den Zweigen bis `engineering/t152` umgesetzt (D-210), ihre Briefe stehen in
> `git log -p -- ADO/TASK.md`.

## T-180 · Sicherheits-Updates und Betrieb

**Für:** Development (Astra, Extra High) · **Risiko:** hoch, Server und Auslieferung · **Zeitbox:** eine Sitzung · **Zweig:**
`engineering/t180` auf `engineering/t152`. Vorher lesen: `AGENTS.md`, `ADO/ARCHITECTURE.md`.

**Ziel:** Bekannte Lücken sind geschlossen, neue werden gemeldet, und der Server hält vielen gleichzeitigen Nutzern stand.

### Umfang

1. Versionen anheben (1 bis 4), überall gleichzeitig, auch in CI, Tests, Beispielkonfiguration und Unterlagen. Prüfe zuerst, ob
   inzwischen neuere Sicherheitsausgaben derselben Hauptversion erschienen sind, und nimm dann diese. npm-Pakete darfst du im
   Arbeitsordner installieren. Images und Programme auf dem Mac nicht laden; was dadurch ungeprüft bleibt, steht im Bericht als
   Pflichtprüfung für die CI. PostgreSQL: Versionshinweise auf Nacharbeiten lesen und in `infrastructure/DEPLOY.md` festhalten.
2. Dependabot und wöchentlicher Audit-Lauf (5), CI-Minuten klein halten.
3. Verbindungen (6): Grenze aus der Konfiguration ableiten, Summe aller Pools unter dem Wert der Datenbank mit Reserve für
   Betrieb und Sicherung, ein Test hält beides zusammen. Kleiner Lasttest gegen das lokale PostgreSQL.
4. Anfragegrenze (7): angemeldete Anfragen je Konto zählen, je Adresse höher; Schutz vor unangemeldeten Anfragen bleibt.
5. Sechste Meldung bei gehäuften Serverfehlern (9), nur Route und Anzahl.
6. Kompression nur für statische Dateien (11), HTTP/3 abschalten statt den Port zu öffnen (12).

### Funde aus der Verbesserungsliste (Stand `a450b2d`, nur gelesen, Zeilen können verschoben sein)

#### 1. PostgreSQL 17.10 auf 17.12
Fundstelle: infrastructure/docker-compose.server.yml:5, dazu RESTORE_IMAGE in backup.conf.example.
Risiko: 17.12 schließt viele Lücken. Eine betrifft die Mandantentrennung direkt: INSERT … ON CONFLICT kann Zeilen trotz Zeilenschutz (RLS) lesbar machen (CVE-2026-120154, Stufe 4,3). Die schwereren Lücken setzen meist einen Datenbankzugang voraus. Die Datenbank hängt nur im internen Netz, das senkt das Risiko.
Vorschlag: Server- und Wiederherstellungs-Image gemeinsam anheben. Vorher die Versionshinweise zu 17.11 und 17.12 auf Nacharbeiten prüfen und eine Wiederherstellungsprobe fahren.
Quelle: 
PostgreSQL Security

#### 2. Node 24.17.0 auf 24.24.0
Fundstelle: alle Dockerfiles unter infrastructure/, die CI und die lokale Version.
Risiko: Seit 24.17.0 gab es vier Sicherheitsausgaben: 24.18.1, 24.22.1, 24.22.3 und 24.24.0. Viele Lücken betreffen HTTP/2 und TLS. Beides übernimmt bei Taptura Caddy, deshalb ist nur ein Teil erreichbar. Der Server nutzt TLS aber ausgehend zu Supabase.
Vorschlag: Version überall gleichzeitig anheben.
Quelle: 
Node-24-Änderungen

#### 3. Caddy 2.10.2 auf 2.11.9
Fundstelle: infrastructure/docker-compose.server.yml:90.
Risiko: Caddy ist der einzige Dienst, der direkt im Internet steht. Seit Februar wurden dort zahlreiche Lücken geschlossen. Viele betreffen Funktionen, die Taptura nicht nutzt, etwa PHP oder forward_auth. Einige betreffen Pfadregeln und Dateiprüfungen, und solche Regeln schützen Startseite und Betreiber-Web.
Vorschlag: Auf 2.11.9 anheben und die vorhandenen Caddy-Tests laufen lassen. Ob eine Lücke bei euch ausnutzbar ist, haben wir nicht getestet.
Quelle: 
Caddy Security Advisories

#### 4. vite, shell-quote und vitest
Fundstelle: package.json:20 und :24, dazu die package.json von Portal, Betreiber-Web und Website.
Risiko: npm audit meldet 30 betroffene Pakete, davon 3 kritisch und 11 hoch. Bei vite 8.1.3 geht es um den Entwicklungsserver, also um die Rechner der Entwicklung und nicht um das ausgelieferte Portal. shell-quote 1.9.0 wird nur in einem CI-Test benutzt. Die übrigen Meldungen stammen überwiegend aus den Bauwerkzeugen der App.
Vorschlag: vite auf 8.4.4, shell-quote auf 1.12.0 und vitest auf 4.1.12. Bis dahin den vite-Server nicht mit --host im Netz freigeben. Danach npm audit neu bewerten.
Quelle: 
vite-Meldung, 
shell-quote-Meldung, eigener Lauf von npm audit am 19.12.2026

#### 5. Sicherheitslücken automatisch melden
Fundstelle: .github/dependabot.yml überwacht nur github-actions. In der CI gibt es keinen npm audit und keine Prüfung der Images.
Risiko: Lücken wie in den Punkten 1 bis 4 meldet im Repository nichts automatisch. Ob bei GitHub eigene Warnungen eingeschaltet sind, haben wir nicht geprüft.
Vorschlag: Dependabot um npm, docker und docker-compose erweitern, gebündelt und wöchentlich. Dazu einen wöchentlichen Audit-Lauf, der meldet, aber keine Auslieferung blockiert.
Quelle: 
Dependabot-Optionen

#### 6. Datenbankverbindungen begrenzen
Fundstelle: apps/backend-api/src/runtime.ts:353. Es gibt 18 Verbindungspools mit je höchstens 10 Verbindungen und einen für die Gesundheitsprüfung, zusammen bis zu 181.
Risiko: Der PostgreSQL-Standard sind 100 Verbindungen, und im Repository steht kein anderer Wert. Unter Last könnten neue Anfragen scheitern, auch die Gesundheitsprüfung. Das ist gerechnet, nicht gemessen.
Vorschlag: SHOW max_connections auf dem Server prüfen. Dann die Pools nach Bedarf verkleinern oder den Wert bewusst setzen, mit einem kleinen Lasttest.
Quelle: 
PostgreSQL: Verbindungen

#### 7. Anfragegrenze bei gemeinsamer Internetadresse
Fundstelle: apps/backend-api/src/RequestRateLimiter.ts:5 und BackendHttpServer.ts:428. Erlaubt sind 300 Anfragen je Minute und Internetadresse.
Risiko: Ein Betrieb teilt sich oft eine Adresse, und Mobilfunkanbieter legen teils viele Kunden auf eine Adresse (unbelegt). Wenn morgens viele zugleich stempeln, könnten Unbeteiligte gebremst werden. Die App speichert Erfassungen offline, verloren gehen sollte dadurch nichts.
Vorschlag: Anfragen je App-Start und Stempelung messen. Danach für angemeldete Nutzer je Konto zählen und die Grenze je Adresse höher setzen.
Quelle: eigene Durchsicht des Codes

#### 9. Alarm bei gehäuften Serverfehlern
Fundstelle: infrastructure/MONITORING.md, Abschnitt „Genau fünf Meldungen“.
Risiko: Überwacht werden Erreichbarkeit, Sicherung und Platte. Scheitert nur das Stempeln, während /health grün bleibt, kommt kein Alarm. Die nötigen Angaben stehen schon im Protokoll (error_class, route).
Vorschlag: Eine sechste Meldung, wenn die Fehler je Route in wenigen Minuten eine Schwelle überschreiten. Sie enthält nur Route und Anzahl.
Quelle: eigene Durchsicht

#### 11. Portal komprimiert ausliefern
Fundstelle: infrastructure/caddy/Caddyfile enthält kein encode.
Risiko: Gemessen am 19.12.2026: Die Startdatei des Portals kommt mit 646 KB an. Mit gzip wären es 173 KB. Am Handy dürfte der erste Aufruf dadurch länger dauern (Ladezeit nicht gemessen, unbelegt).
Vorschlag: encode zstd gzip nur für die statischen Dateien von Portal, Betreiber-Web und Website. API-Antworten vorerst auslassen, weil Kompression zusammen mit vertraulichen Inhalten eigene Risiken hat.
Quelle: 
Caddy: encode

#### 12. HTTP/3 öffnen oder abschalten
Fundstelle: Caddy bietet HTTP/3 an (alt-svc: h3), die Compose-Datei gibt Port 443 aber nur für TCP frei.
Risiko: Browser versuchen einen Weg, der nicht funktioniert, und fallen dann zurück. Das kostet vermutlich nur etwas Zeit (unbelegt).
Vorschlag: 443:443/udp samt Firewall öffnen oder HTTP/3 in Caddy abschalten.
Quelle: eigene Abfrage, 
Caddy: protocols

### Nicht-Ziele und Git

Nichts unter `ADO/`, keine Änderung an `AGENTS.md` und `acceptance.yml`. Kein Commit und kein Push, kein Deploy, kein App-Build.
Nur Testdaten. Nichts anfassen, was nicht zur Aufgabe gehört. Die Vorschläge der Liste sind Vorschläge: Findest du einen
kleineren oder sichereren Weg, nimm ihn und begründe ihn. Lässt sich ein Fund nicht nachstellen, ändere nichts daran und berichte.
Unabhängige Tests laufen gleichzeitig, höchstens drei Läufe zugleich und nie zwei gegen dieselbe Datenbank.

### Belege

Je Fund zuerst ein roter Test. Typecheck und Tests jedes berührten Workspace, Zahlen vorher und nachher. Schwächungsprobe je
neuer Sperre. Eigener kritischer Durchgang über den ganzen Diff. `CHANGELOG.md`: eine Zeile je sichtbarer Änderung, aus
Nutzersicht, ohne Kennung. Bericht nach AGENTS 8, höchstens eine Seite, auf Deutsch, mit Schritten für die Prüfung durch den PO.

# Taptura

Taptura erfasst Arbeitszeiten für Kunden und Projekte. Wer eine NFC-Karte antippt, löst ein Arbeitsereignis aus.
Die Business Engine entscheidet anhand des bisherigen Verlaufs, ob eine Zeit beginnt oder endet.
Die App kann Erfassungen ohne Netz festhalten und später übertragen. Im Web lassen sich Zeiten prüfen,
korrigieren und exportieren. Eine Korrektur erhält den ursprünglichen Verlauf.

Der Produktname steht in [shared/product.json](shared/product.json). Das Repository und der npm-Namensraum
verwenden den technischen Namen `taptime`.

## Bestandteile

| Ordner | Aufgabe |
|---|---|
| [.codex/](.codex/) | Definiert die Agenten für Umsetzung und unabhängiges Review. |
| [.github/](.github/) | Enthält die CI, die Veröffentlichung der Container-Abbilder und die Pull-Request-Vorlage. |
| [ADO/](ADO/) | Hält Produktentscheidungen, Architektur, Aufgaben und Projektstand fest. |
| [apps/](apps/) | Enthält die mobilen und webbasierten Oberflächen sowie die serverseitigen Workspaces. |
| [apps/mobile/](apps/mobile/) | Erfasst Zeiten auf iOS und Android und überträgt lokal gespeicherte Belege. |
| [apps/admin-web/](apps/admin-web/) | Zeigt eigene Zeiten und ermöglicht Verwaltung, Prüfung und Export im erlaubten Bereich. |
| [apps/operator-web/](apps/operator-web/) | Gibt dem Betreiber Zugriff auf Betriebe, deren Einstellungen und das Betreiberprotokoll. |
| [apps/landing-web/](apps/landing-web/) | Liefert die Startseite sowie die Einstiegsseiten für Karten und App-Downloads. |
| [apps/backend-api/](apps/backend-api/) | Nimmt HTTP-Anfragen entgegen und verbindet sie mit den zuständigen Backend-Funktionen. |
| [apps/backend-schema/](apps/backend-schema/) | Verwaltet PostgreSQL-Migrationen, Datenbankrollen und Zugriffsregeln. |
| [apps/backend-identity/](apps/backend-identity/) | Prüft Anmeldetoken und ermittelt die Mitgliedschaft für eine Anfrage. |
| [apps/backend-bootstrap/](apps/backend-bootstrap/) | Legt über ein Betreiberwerkzeug einen Betrieb mit seinem ersten Administrator an. |
| [apps/backend-administration/](apps/backend-administration/) | Verwaltet unter anderem Mitarbeiter, Kunden, Standorte und Einladungen. |
| [apps/backend-read-model/](apps/backend-read-model/) | Liest Betriebsdaten im Berechtigungsumfang der anfragenden Person. |
| [apps/backend-mobile-work/](apps/backend-mobile-work/) | Liefert Arbeitsziele für die App und verarbeitet Änderungen an Projekten. |
| [apps/backend-lifecycle/](apps/backend-lifecycle/) | Verarbeitet Arbeitsereignisse und speichert die daraus abgeleiteten Zeiten. |
| [apps/backend-offline-sync/](apps/backend-offline-sync/) | Vergibt Offline-Berechtigungen und gleicht nachgereichte Erfassungen mit dem Server ab. |
| [apps/backend-time-review/](apps/backend-time-review/) | Verarbeitet Korrekturen und protokolliert Entscheidungen zu Prüffällen. |
| [apps/backend-time-export/](apps/backend-time-export/) | Erzeugt Einzelzeiten-Exporte und Monatsübersichten für berechtigte Nutzer. |
| [packages/](packages/) | Bündelt die Fachlogik und die gemeinsamen Datenverträge für Apps und Server. |
| [packages/core/](packages/core/) | Enthält das Domänenmodell und die Regeln der Business Engine. |
| [packages/administration-contract/](packages/administration-contract/) | Definiert gemeinsame Formate und Prüfungen für Verwaltungsdaten. |
| [packages/mobile-work-contract/](packages/mobile-work-contract/) | Definiert die Datenformate für Arbeitsziele und deren Suche. |
| [packages/offline-sync-contract/](packages/offline-sync-contract/) | Beschreibt die Formate für Offline-Berechtigungen, Belege und Übertragung. |
| [packages/time-entry-export-contract/](packages/time-entry-export-contract/) | Definiert Exportformate und erzeugt CSV-Daten für Zeiteinträge. |
| [packages/time-review-contract/](packages/time-review-contract/) | Definiert die Formate für Zeitkorrekturen und Prüfentscheidungen. |
| [docs/](docs/) | Enthält die Mailvorlagen und die Unterlagen für die App-Stores. |
| [infrastructure/](infrastructure/) | Enthält Konfiguration, Werkzeuge und Anleitungen für Auslieferung, Sicherung und Wiederherstellung. |
| [research/](research/) | Enthält interne Marktrecherche. |
| [scripts/](scripts/) | Enthält Browserprüfungen und den Generator für Store-Texte. |
| [shared/](shared/) | Stellt unter anderem Produktnamen, Markenmaterial und gemeinsame Anmelderegeln bereit. |
| [tests/](tests/) | Enthält workspaceübergreifende Prüfungen für Pilotgröße und Sicherungsvolumen. |

## Voraussetzungen

Lokal und in der [CI](.github/workflows/ci.yml) gilt Node.js 24.24.0 mit npm (siehe [.nvmrc](.nvmrc)).
Für die datenbankfreien Tests wird Docker mit dem Caddy-Abbild `caddy:2.11.9-alpine` benötigt.
Die Server-Tests laufen in der CI gegen PostgreSQL 17.12
mit ICU, UTF-8 und der Erweiterung `pgcrypto`. Dafür einen eigenen lokalen Testcluster verwenden. Die Tests legen Datenbanken und
clusterweite Rollen an und ersetzen Testdaten.

## Erste Schritte

Alle Befehle laufen im Hauptordner. Zuerst die Abhängigkeiten aus dem Lockfile installieren, dann den
Kern und die Vertragspakete bauen. Die Apps importieren die gebauten Verträge.

```sh
npm ci
npm run build --workspace=@taptime/core
npm run build:contracts
```

Typecheck und Tests für Kern, mobile App und die drei Weboberflächen laufen ohne PostgreSQL.

```sh
npm run typecheck
npm test
```

Für den Schema-Workspace die TCP-Verbindungsadresse einer leeren Datenbank im Testcluster mit einem
PostgreSQL-Superuser als Umgebungsvariable `B3_DATABASE_URL` setzen. Dann das Schema anlegen und prüfen.

```sh
(
  : "${B3_DATABASE_URL:?Adresse der lokalen Testdatenbank setzen}"
  npm run migrate --workspace=@taptime/backend-schema &&
    npm test --workspace=@taptime/backend-schema
)
```

Die Startseite läuft ohne Anmeldedienst. Vite gibt die lokale Adresse im Terminal aus. Strg+C beendet es.

```sh
npm run dev --workspace=@taptime/landing-web
```

Für iOS, Android und die Laufzeitkonfiguration siehe [Anleitung zur mobilen App](apps/mobile/README.md).
Weitere Skripte im [Hauptpaket](package.json) sind `build` für die vorhandenen Build-Skripte der Workspaces,
`test:layout` für die Layoutprüfungen und `test:browser` für Layouts und die Browserprüfung der Startseite.

## Wegweiser

- [Architektur](ADO/ARCHITECTURE.md) und [Entscheidungen](ADO/DECISIONS.md)
- [Projektstand](ADO/STATUS.md) und [aktuelle Aufgabe](ADO/TASK.md)
- [Mitarbeiten](CONTRIBUTING.md) und [Änderungsliste](CHANGELOG.md)
- [Auslieferung](infrastructure/DEPLOY.md), [Überwachung](infrastructure/MONITORING.md) und [Wiederherstellung](infrastructure/RESTORE.md)

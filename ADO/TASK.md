# Aktuelle Aufgabe

> **Stand 01.12.2026:** T-147b ist auf main (`7c92580`, Pull Request #12). Jetzt T-154, danach T-156 und T-146, dann
> der gemeinsame Deploy (D-175).

## T-154 · Hinweis bis zum Prüfabschluss nach einer Wiederherstellung (D-162)

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Ein neuer Leseweg für eigene personenbezogene Daten ·
**Zeitbox:** zwei Sitzungen. Reißt sie, entfällt zuerst die Gesamtzahl (Punkt 2) und wird gemeldet (AGENTS 3).

**Grundlage:** D-162 und die Zeile zu T-055d in BEKANNTE. Heute zeigt die App „Wird nach Wiederherstellung geprüft“
nur aus ihren lokalen Belegen (`readRestoreReviews`, Tabelle `offline_restore_delivery`). Ist die Eingangsquittung
extern archiviert und die Kopie am Handy gelöscht, verschwindet der Hinweis, obwohl der Fall im Web noch offen ist
und der Server neue Erfassungen der Person weiter in die Prüfung legt (`has_open_restore_recovery_v1`, 071).

### Umfang

1. **Lesefunktion (Migration 075):** die offenen Wiederaufnahme-Fälle der angemeldeten Person, also Belege in
   `restore_recovery_evidence` ohne Zeile in `restore_recovery_resolutions`, gebunden an Betrieb, Person und Zugang
   wie in `has_open_restore_recovery_v1`. Aufruf nur mit der Rolle `taptime_identity_resolver`, nur für einen nicht
   entzogenen Zugang in einem aktiven Betrieb, nach dem Muster von `read_latest_restore_recovery_v1` (069). Keine
   Laufzeitrolle liest die Tabellen direkt.
2. **Antwort:** je Fall die Kennung der Erfassung (`claimed_work_event_id`) und ihr Zeitpunkt (`occurredAt` aus dem
   Beleg), älteste zuerst, höchstens 50, dazu die Gesamtzahl. Kein Ziel, kein Name, kein Grund.
3. **Route:** ein eigener Leseweg `GET /v1/restore-recovery/reviews` mit der Sitzung wie bei
   `GET /v1/restore-recovery`, mit `Cache-Control: no-store`. `GET /v1/restore-recovery` und alle anderen Verträge
   bleiben byte-gleich.
4. **App:** Der Hinweis zeigt lokale Belege und Fälle vom Server zusammen, jede Erfassung einmal (gleiche
   `workEventId`). Die App liest den neuen Weg nach dem Start mit Netz und nach jedem Synchronisationslauf. Der
   Hinweis bleibt, solange der Server den Fall nennt, und verschwindet spätestens mit dem nächsten Lauf nach dem
   Abschluss im Web. Bei mehr als 50 Fällen steht darunter, wie viele weitere offen sind.
5. **Unabhängig vom Erfassen:** Scheitert der Leseweg (kein Netz, 404 nach einem Rollback, 5xx, unlesbare Antwort),
   bleiben Erfassen und Übertragen unberührt. Die App zeigt dann die lokalen Belege und den letzten Stand dieser
   Sitzung. Aus diesem Weg entsteht nie „Bitte App aktualisieren“.
6. **Bindung an die Person:** Der Stand vom Server liegt nur im Arbeitsspeicher, gebunden an Betrieb, Person und
   Zugang. Abmelden, Kontowechsel und erzwungene Abmeldung leeren ihn. Kein lokales Schema.
7. **`infrastructure/DEPLOY.md`:** bei T-055d zwei Sätze ergänzen. Eine Geräteprüfung gibt es nicht, weil sie eine
   Wiederherstellung bräuchte; der Nachweis sind die Tests.

### Tests und Nachweis

- **Server:** Ein offener eigener Fall erscheint, ein geschlossener nicht. Fälle einer anderen Person und eines
  anderen Betriebs erscheinen nicht. Eine gefälschte Kombination aus Betrieb, Person und Zugang liest nichts, ebenso
  ein entzogener Zugang und ein pausierter Betrieb. Ohne die Rolle kein Aufruf; Laufzeitrollen lesen die Tabellen
  nicht direkt. Grenze 50 mit Gesamtzahl, Reihenfolge.
- **HTTP:** ohne Sitzung 401; die Antwort hat genau die vereinbarten Schlüssel; `GET /v1/restore-recovery` antwortet
  unverändert.
- **App:** lokale Kopie gelöscht und Fall offen: Hinweis bleibt. Fall geschlossen: Hinweis weg nach dem nächsten
  Lauf. Dieselbe Erfassung lokal und vom Server: eine Zeile. Abmelden und Kontowechsel leeren den Stand. 404, 5xx
  und fehlendes Netz lassen Erfassen und Übertragen unberührt.
- **Schwächungsprobe (AGENTS 4),** Liste aus dem Diff: jede Bedingung der Lesefunktion einzeln, das Recht (`GRANT`),
  die Bindung an die Person in der App, die Unabhängigkeit vom Erfassen.
- **Rot zuerst.** Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t154-review/`. **Bericht:** `.t154-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t154` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Kein neuer Schreibweg. Keine Änderung an Erfassen, Übertragen, Sperrbildschirm, Web und Mindest-Builds. Kein
  lokales Schema, keine neue Abhängigkeit, nichts unter `ADO/`. Fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht ändern, nicht committen,
  nicht löschen.

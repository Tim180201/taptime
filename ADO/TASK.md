# Aktuelle Aufgabe

> **Stand 01.12.2026:** T-154 ist auf main (`fe88f24`, Pull Request #13). Jetzt T-156, danach T-146, dann der
> gemeinsame Deploy (D-175).

## T-156 · Nutzungszahlen je Monat (D-170, D-176)

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Die Zahl ist die Grundlage der Rechnung, und der
Betreiber liest über Betriebe hinweg · **Zeitbox:** zwei Sitzungen. Reißt sie, entfällt zuerst die Anzeige im Web des
Kunden (Punkt 4) und wird gemeldet (AGENTS 3).

**Grundlage:** D-170, D-176, D-087. Heute gibt es nur die Zugänge: `organization_access_usage_v1` (048) liefert dem
Betreiber Paket, aktive Zugänge und den Höchstwert des laufenden und des vorigen Monats (`read_operator_overview_v4`,
Spalte „Paket und Zugänge“). Der Administrator des Kunden sieht unter „Mitarbeiter“ die Zahl der Zugänge und das
Paket (`read_organization_package_v1`). Wer wirklich Zeiten erfasst hat, zählt nirgends.

### Umfang

1. **Zählregel (D-170):** Je Kalendermonat in Europe/Berlin die Zahl der verschiedenen Personen eines Betriebs mit
   mindestens einer wirksamen, nicht gelöschten Zeit, deren wirksamer Beginn im Monat liegt. Quelle ist dieselbe wie
   bei den Monatsstunden (`effective_time_records_v2`, 047). Nachgetragene und laufende Zeiten zählen, jede Rolle
   zählt, ein später entzogener Zugang zählt in seinem Monat weiter. Nichts wird gespeichert (D-176).
2. **Umfang der Zahlen:** der laufende Monat und die drei Monate davor, dazu der Durchschnitt der drei abgeschlossenen
   Monate mit einer Nachkommastelle. Er fehlt, solange der Betrieb nicht alle drei Monate vollständig bestand.
3. **Betreiber-Bereich:** neue Fassung der Übersicht mit den Zahlen je Betrieb, in der Spalte „Paket und Zugänge“
   unter den Höchstwerten. Neue Vertragsfassung nach dem Muster von T-148a und T-149a (eigener `Accept`-Wert); die
   Fassungen v1 bis v4 antworten byte-gleich. Zweite Stufe und Protokoll wie heute.
4. **Web des Kunden:** Der Administrator mit Sicht auf den ganzen Betrieb sieht dieselben Zahlen unter „Mitarbeiter“
   bei den Zugängen. Standortleitung und Mitarbeiter bekommen sie nicht, auch nicht vom Server. Neue Vertragsfassung;
   die bestehenden antworten byte-gleich.
5. **Rechte:** Keine Laufzeitrolle bekommt ein neues Tabellenrecht. Jedes neue Recht eines Funktionseigentümers
   steht im Bericht.
6. **Tempo:** Die Übersicht des Betreibers läuft mit acht Sekunden Zeitgrenze über alle Betriebe. Der Bericht belegt
   die Dauer bei frogs-Größe (200 Personen, vier Monate, etwa 20.000 Zeiten in einem Betrieb).
7. **Nachzug aus T-154 (App):** Der Archivabgleich im `OfflineSyncScheduler` meldet alle 60 Sekunden seinen Abschluss
   (`completedListeners` in `reconcileArchives`), auch wenn nichts wartet, und der `OfflineCaptureCoordinator` liest
   dann jedes Mal `GET /v1/restore-recovery/reviews`. Künftig liest die App nach einem Archivabgleich nur, wenn
   lokale Wiederaufnahme-Belege da sind, der Abgleich gerade einen gelöscht hat, der letzte Serverstand offene Fälle
   nennt oder in dieser Sitzung noch kein Serverstand gelesen wurde. Nach Sitzungsbeginn und nach jedem
   Übertragungslauf liest sie weiter immer.
8. **`infrastructure/DEPLOY.md`:** wo die Zahlen stehen, wie gezählt wird, und dass eine spätere Änderung an Zeiten
   die Zahl eines Monats ändert, bis der Monatsabschluss (T-152) sie festhält.

### Tests und Nachweis

- **Zählung:** eine Person mit vielen Zeiten zählt einmal; eine gelöschte Zeit zählt nicht; eine Person mit nur
  gelöschten Zeiten zählt nicht; eine geänderte Zeit zählt im Monat ihres wirksamen Beginns, auch über die
  Monatsgrenze; laufend, nachgetragen und entzogen zählen. Monatsgrenze auf die Sekunde, auch in den Monaten der
  Zeitumstellung.
- **Durchschnitt:** drei volle Monate mit Rundung auf eine Stelle; weniger als drei volle Monate ohne Wert.
- **Trennung:** Zeiten eines anderen Betriebs zählen nie. Der Administrator liest nur den eigenen Betrieb;
  Standortleitung, Mitarbeiter und ein Administrator eines anderen Betriebs lesen nichts. Der Betreiber nur mit
  zweiter Stufe.
- **Verträge:** alte Fassungen byte-gleich; die neue mit genau den vereinbarten Schlüsseln.
- **App (Punkt 7):** eine Stunde Leerlauf ohne Fälle löst aus dem Archivabgleich keinen Lesevorgang aus; mit offenem
  Fall liest die App weiter, bis der Server ihn nicht mehr nennt; die vier Ausnahmen je einzeln.
- **Schwächungsprobe (AGENTS 4),** Liste aus dem Diff: jede Bedingung der Zählung und der Lesefunktionen, jedes
  Recht, die Bedingungen aus Punkt 7.
- **Rot zuerst.** Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t156-review/`. **Bericht:** `.t156-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t156` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Keine gespeicherte Zahl, keine Rechnung, kein Preis, kein Export. An der App nur Punkt 7. Keine neue
  Abhängigkeit, kein lokales Schema, nichts unter `ADO/`. Fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht ändern, nicht committen,
  nicht löschen.

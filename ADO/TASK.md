# Aktuelle Aufgabe

> **Stand 30.11.2026:** T-149b ist auf main (`1e77e90`, Pull Request #10). Jetzt T-147a. Danach T-147b (App), dann
> ein Deploy und die App-Builds (D-166).

## T-147a · Eigene Zeiten ändern: Server und Web (D-163, D-172)

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Berechtigungen, Personendaten und Zeiten, aus denen Lohn
wird · **Zeitbox:** drei Sitzungen. Reißt sie, wird die Liste „Selbst geändert“ (Punkt 6) zuerst auf Person, Tag
und Art gekürzt und gemeldet (AGENTS 3).

**Grundlage:** D-163, D-172, D-131. Heute: `backfill_time_record_v2` (Mitarbeiter: laufender und voriger Monat),
`correct_time_record_v2` (nur Administrator und Standortleitung), `void_time_record_v1` (ohne Monatsgrenze).

### Umfang

1. **Laufender Monat:** Maßgeblich ist der Beginn des Eintrags in Europe/Berlin. Die Grenze prüft der Server.
2. **Eigene Zeiten im laufenden Monat, jede Rolle, ohne Grund:** nachtragen, eine abgeschlossene Zeit ändern (Beginn,
   Ende, Kunde oder Schüler, online oder vor Ort) und löschen. Neu ist das Ändern für Mitarbeiter. Auch nach der
   Änderung liegt der Beginn im laufenden Monat. Laufende Zeiten werden wie bisher beendet, nicht geändert.
3. **Ältere Monate:** Bei eigenen Zeiten lehnt der Server Nachtragen, Ändern und Löschen ab, auch für die
   Standortleitung. Nur ein Administrator darf es für eigene Zeiten, mit Grund. Zeiten anderer Personen ändern
   Administrator und Standortleitung wie heute mit Grund, ohne Zeitgrenze.
4. **Bestehende Sperren bleiben:** Überschneidung, höchstens 24 Stunden, nichts in der Zukunft, nichts nach dem
   Austritt, offene Prüfung, offener Wiederaufnahme-Fall, erlaubtes Ziel der Person, Kommando-Quittung, Revision mit
   unverändertem Original. Die Historie zeigt „selbst“.
5. **Alle Vertragsversionen:** Die Grenzen gelten auch für die alten Routen. Eine ausgelieferte App bekommt für den
   Vormonat `outside_window`. Development prüft, wie sie eine Ablehnung beim Löschen anzeigt, und meldet es.
6. **Liste „Selbst geändert“ (Web, „Zeiten prüfen“):** je Monat alles, was Personen an eigenen Zeiten selbst
   nachgetragen, geändert oder gelöscht haben: Person, Tag, Art, vorher und nachher, Zeitpunkt. Nur lesen, keine
   Freigabe. Der Administrator sieht den Betrieb, die Standortleitung ihren Bereich, ein Mitarbeiter nichts. Eigener
   Leseweg auf dem Server mit der Berechtigung der Zeiten verwalteter Personen; Seiten wie bei den anderen Listen.
7. **Web „Meine Zeiten“:** „Ändern“ an eigenen abgeschlossenen Zeiten des laufenden Monats, mit den Feldern des
   Nachtragens. Nachtragen und Löschen bieten nur noch den laufenden Monat an. Bei älteren Zeiten steht statt der
   Knöpfe: „Zeiten aus früheren Monaten ändert die Verwaltung.“ Der Administrator ändert eigene ältere Zeiten
   weiter dort, wo er heute Zeiten ändert, mit Grund.
8. **Nachzug aus T-149b (nur Tests in der App):** Eine von Schema 8, 9 und 10 gehobene Datenbank speichert, liest und
   löscht eine Marke. Eine erzwungene Abmeldung löscht die Marke.
9. **`infrastructure/DEPLOY.md`:** was sich für Mitarbeiter und Leitung ändert, in wenigen Sätzen für die Einführung.

### Tests und Nachweis

- **Berechtigung:** Ein Mitarbeiter ändert, löscht und trägt nach nur für sich: nie für andere, nie in einem anderen
  Betrieb. Die Standortleitung ändert eigene ältere Zeiten nicht, der Administrator nur mit Grund.
- **Monatsgrenze** für Nachtragen, Ändern und Löschen je einzeln: letzter Tag des Vormonats abgelehnt, erster Tag des
  laufenden Monats angenommen; eine Änderung, die den Beginn in den Vormonat legt, abgelehnt. Mit fester Uhr rund um
  den Monatswechsel und um die Zeitumstellung.
- **Ohne Grund** bei eigenen Zeiten, auch wenn sich online oder vor Ort ändert; mit Grund bei fremden.
- **Revision:** Das Original bleibt, vorher und nachher sind lesbar, die Wiederholung desselben Kommandos ändert
  nichts.
- **Liste:** zeigt alle drei Arten. Die Standortleitung sieht nur ihren Bereich, ein fremder Betrieb nichts. Eine
  Änderung der Leitung an fremden Zeiten erscheint nicht.
- **Alte Routen:** dieselben Grenzen.
- **Schwächungsprobe (AGENTS 4)** für jede Sperre aus den Punkten 2, 3 und 6.
- **Abnahme:** Die drei unter LK-10 in `acceptance.yml` genannten Tests behalten ihren Namen. Ändert sich ihr Inhalt
  wegen der Monatsgrenze, steht das im Bericht. Neue Tests für das Ändern nennt der Bericht mit Namen.
- **Rot zuerst.** Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t147a-review/`. **Bericht:** `.t147a-review/bericht.md`; die vier Punkte daraus sind der Text des Pull Requests.

### Ablauf (AGENTS 7)

Zweig `task/t147a` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- An der App nur die zwei Tests aus Punkt 8. Kein Monatsabschluss (T-152), keine neue Abhängigkeit, nichts unter
  `ADO/`. Fehlt etwas, melden statt erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht ändern, nicht committen,
  nicht löschen.

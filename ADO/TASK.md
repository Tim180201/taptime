# Aktuelle Aufgabe

> **Stand 30.11.2026:** T-148a ist auf main (`5a1b666`). Jetzt T-148b, die erste Aufgabe über einen Pull Request
> (AGENTS 7, D-167). Danach T-149, T-147, dann ein Deploy und die App-Builds (D-166).

## T-148b · Online oder vor Ort: App (D-164)

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Es geht um Belege auf dem Gerät, eine neue Belegversion
und die Wiederaufnahme nach einem Restore · **Zeitbox:** zwei Sitzungen. Reißt sie, wird zuerst Punkt 6 abgetrennt
und gemeldet (AGENTS 3).

**Grundlage:** D-164, D-166, die Wiederaufnahme aus T-055d und die Verträge aus T-148a. Die App nutzt davon: Sitzung
Version 4 (`workModeEnabled`), Belegversion 4 über `/v5/lifecycle-events/offline`, `/v2/lifecycle-events/manual`,
`/v2/time-records/backfill`, `/v2/administration/time-records/correct`, `/v2/restore-recovery/evidence` und den
Accept-Typ `work-mode.v1`.

### Umfang

1. **Schalter:** Die App fragt die Sitzung in Version 4 an und liest den Schalter daraus; ohne Netz gilt der zuletzt
   bekannte Stand. Ältere Antwortformen bleiben gültig, der Schalter gilt dann als aus. Ist er aus, bleibt alles wie
   heute: keine Auswahl, keine Anzeige, Belege und alle Anfragen außer der Sitzungsanfrage unverändert.
2. **Manuell starten:** Bei eingeschaltetem Schalter wählt die Person mit zwei großen Knöpfen „Vor Ort“ oder „Online“
   (PO 29.11.). Es gibt keine Vorauswahl, ohne Wahl keinen Start. Das gilt für jeden Weg, auf dem die App einen
   manuellen Start auslöst, auch für den Wechsel auf ein anderes Ziel. Karte, Pause, Weiter, Stopp und der
   Sperrbildschirm fragen nicht.
3. **Beleg:** Ein Beleg bekommt Version 4 genau dann, wenn er eine Angabe trägt, und geht an `/v5/…`. Alle anderen
   Belege behalten Version und Weg. Die Angabe gilt mit und ohne Netz gleich; die vorläufige Anzeige (D-158) zeigt
   sie sofort aus dem eigenen Beleg.
4. **Nachtragen:** Die Auswahl ist Pflicht, für eigene und für fremde Zeiten.
5. **Anzeigen:** Wo die App Zeiteinträge zeigt und der Server die Angabe schon liefert (laufende Erfassung, eigene
   Zeiten, Kalender, Zeiten verwalteter Personen), steht sie als Text: „Vor Ort“, „Online“ oder „Nicht angegeben“.
6. **Ändern:** Wer in der App Zeiten korrigieren darf, kann die Angabe dabei ändern wie im Web: freiwillig, und eine
   Änderung braucht einen Grund.
7. **Wiederaufnahme (T-055d):** Belege der Version 4 gehen mit Vertragsversion 2 und `encodeRestoreEvidenceV2` an
   `/v2/restore-recovery/evidence`, alle anderen wie bisher. Gemischte Bestände laufen weiter in Gerätefolge. Heute
   scheitert ein Beleg der Version 4 an der Prüfung in `OfflineRestoreEvidence.ts` und hielte das Gerät an.
8. **Grenzfälle, so entschieden:**
   - Hält die App eine Zeit für laufend, der Server aber nicht, entsteht ein Eintrag ohne Angabe. Das bleibt so: Eine
     Erfassung wird nie wegen fehlender Angabe abgewiesen oder aufgehalten.
   - Wird der Schalter ausgeschaltet, während Belege mit Angabe warten, werden sie unverändert übertragen.
   - Kennt der Server `/v5` nicht (Rollback vor T-148a), wartet der Beleg. Er wird nie gelöscht und nie herabgestuft.
9. **Gerätedatenbank:** eine Migration nur, wenn nötig, dann additiv und mit getestetem Aufstieg von Schema 9.
10. **Lebenszyklus (AGENTS 1.5):** Die Angabe entsteht mit dem Beleg, wird auf dem Gerät nie geändert und
    verschwindet mit ihm.
11. **`infrastructure/DEPLOY.md`:** Der Betreiber schaltet einen Betrieb erst ein, wenn die Mindest-Builds die neue
    App verlangen; aus älteren Apps bleiben manuelle Starts „nicht angegeben“. Dazu das Verhalten nach einem Rollback.

### Tests und Nachweis

- **Schalter aus und ältere Sitzungsform:** Belege und Anfragen sind bytegleich zu heute (außer der Sitzungsanfrage),
  die App arbeitet weiter.
- **Start:** ohne Wahl unmöglich, auch beim Zielwechsel; mit Wahl ein Beleg der Version 4 mit dem Wert, mit und ohne
  Netz, nach einem App-Neustart unverändert. Stopp, Pause und Karte erzeugen weiter die bisherige Version.
- **Ende zu Ende:** der echte App-Code gegen den echten Server: Start „Online“ ergibt einen Zeiteintrag mit dieser
  wirksamen Angabe; dasselbe für einen Nachtrag und eine Änderung.
- **Wiederaufnahme:** ein Beleg der Version 4 allein und im gemischten Bestand, bis zum Archivnachweis.
- **Grenzfälle** aus Punkt 8, jeder mit einem Test.
- **Anzeige:** Texte, Vorlesetexte für beide Knöpfe, große Schrift.
- **Rot zuerst** gegen den Stand vor der Änderung. Lokal laufen Typecheck und Tests der berührten Workspaces und die
  Offline-Suite; die volle CI läuft auf dem Pull Request. Ein unabhängiges Review (AGENTS 4).
- **Bericht:** `.t148b-review/bericht.md`; die vier Punkte daraus sind der Text des Pull Requests.

### Ablauf (AGENTS 7)

Zweig `task/t148b` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Keine Server-Änderung, nichts unter `ADO/`, nichts Natives (Swift, Kotlin). Fehlt dem Server etwas, melden statt
  erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht ändern, nicht committen,
  nicht löschen.

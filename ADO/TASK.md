# Aktuelle Aufgabe

> **Stand 01.12.2026:** T-147a ist auf main (`13f5772`, Pull Request #11). Jetzt T-147b. Danach ein Deploy und die
> App-Builds (D-166).

## T-147b · Eigene Zeiten ändern: App (D-163, D-172, D-173)

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Die App zeigt und sendet nur; jede Grenze prüft der
Server seit T-147a · **Zeitbox:** zwei Sitzungen. Reißt sie, entfällt zuerst die Zielwahl beim Ändern (AGENTS 3).

**Grundlage:** D-163, D-172, D-173, D-131, D-134. Vorbild ist das Web aus T-147a
(`apps/admin-web/src/TimeEditingControls.tsx`, `TimeVoidControls.tsx`). Heute in `apps/mobile/src/timeEditing/`:
„Ändern“ sehen nur Administrator und Standortleitung. Nachtragen und Löschen eigener Zeiten gehen in jedem geladenen
Monat. Die Korrektur sendet v1 oder v2 und kennt die Antworten `outside_window`, `overlap` und `review_open` nicht.

### Umfang

1. **Laufender Monat:** „Heute“ ist in „Meine Zeiten“ der Stand des Servers (`windowEndedAt` der eigenen Zeiten), in
   der Ansicht einer Person unter „Mitarbeiter“ die Uhr des Geräts, beides in Europe/Berlin, wie im Web. Maßgeblich
   ist der Beginn des Eintrags. Die App blendet nur aus; es entscheidet der Server.
2. **„Ändern“ an eigenen abgeschlossenen Zeiten des laufenden Monats, in jeder Rolle,** in „Meine Zeiten“ und an der
   eigenen Person unter „Mitarbeiter“. Felder: Beginn, Ende, online oder vor Ort (wenn eingeschaltet), Kunde oder
   Projekt mit der Suche des Nachtragens. Ohne neue Wahl bleibt das Ziel; das Formular zeigt das bisherige oder das
   gewählte. Kein Feld für den Grund, auch nicht beim Wechsel von online und vor Ort. Mit Ziel sendet die App
   `/v3/administration/time-records/correct` (`validateTimeRecordCorrectionRequestV3`), sonst wie heute v1 oder v2.
3. **Nachtragen und Löschen eigener Zeiten nur im laufenden Monat.** An Tagen früherer Monate fehlt „Zeit hinzufügen“.
   An eigenen älteren Zeiten steht statt „Ändern“ und „Zeiteintrag löschen“: „Zeiten aus früheren Monaten ändert die
   Verwaltung.“ Ein Datum außerhalb des laufenden Monats meldet das Formular am Feld. Bei eigenen Zeiten zählt nur
   der Monat, nicht der Verwaltungsbereich der Standortleitung.
4. **Administrator, eigene ältere Zeiten:** nur an der eigenen Person unter „Mitarbeiter“. Grund ist Pflicht beim
   Nachtragen und Ändern, beim Löschen die Auswahl eines Grunds. Die Standortleitung hat auch dort keine Knöpfe.
5. **Fremde Zeiten bleiben wie heute (D-134, D-173):** Standortleitung mit Grund, Administrator ohne, Wechsel von
   online und vor Ort mit Grund, keine Zielwahl beim Ändern.
6. **Antworten des Servers:** `outside_window`, `overlap`, `review_open` und `reason_required` zeigen beim Ändern,
   Nachtragen und Löschen ihren eigenen Text, nicht „konnte nicht bestätigt werden“. Neuer Text für `outside_window`:
   „Das geht nur für Zeiten im laufenden Monat. Ältere Zeiten ändert die Verwaltung.“ Jeder Text der App, der den
   Vormonat verspricht, wird angepasst; den Hinweis zu nicht übertragenen Belegen in „Meine Zeiten“ dabei prüfen.
7. **Nachzug aus T-147a (nur ein Test):** Wechselt die Sitzung in `unauthenticated` oder `enrollment_only`, löscht
   `MobileSessionCoordinator.setState` die Marke (`void this.branding?.signOut()`). Dafür fehlt ein Test. Der Test
   aus T-147a deckt nur die Abmeldung durch den Anbieter.
8. **`infrastructure/DEPLOY.md`:** den Abschnitt zu T-147a um die App ergänzen, mit den Schritten der Geräteprüfung
   für den PO. Die App braucht den Server aus T-147a (Reihenfolge Server, dann Apps).

### Tests und Nachweis

- **Sichtbarkeit** für Mitarbeiter, Standortleitung (mit und ohne Bereich) und Administrator an eigenen Zeiten:
  laufender Monat mit „Ändern“ und „Zeiteintrag löschen“, Vormonat mit dem Hinweis und ohne Knöpfe, „Zeit hinzufügen“
  nur an Tagen des laufenden Monats. Dazu der Monatswechsel: letzter Tag des Vormonats, erster Tag des laufenden.
- **Ändern eigener Zeit:** v3 mit dem gewählten Ziel, ohne Wahl v1 oder v2, `reason: null` auch beim Wechsel von
  online und vor Ort. Eingaben bleiben nach einer Ablehnung; die Wiederholung nutzt dasselbe Kommando.
- **Administrator an eigener älterer Zeit** unter „Mitarbeiter“: Pflichtgrund, beim Löschen Pflichtauswahl.
  **Fremde Zeiten:** Die bestehenden Tests bleiben unverändert grün.
- **Antworten:** je ein Test für `outside_window`, `overlap`, `review_open` und `reason_required` am Weg des Änderns
  (HTTP 422 mit `error.code`) und für den neuen Text.
- **Schwächungsprobe (AGENTS 4):** Die Liste entsteht aus dem Diff: jede neue Bedingung, die einen Knopf ausblendet,
  ein Feld zur Pflicht macht oder den Weg (v1, v2, v3) wählt. Dazu Punkt 7.
- **Abnahme:** Die drei Tests zu LK-10 liegen in `apps/mobile/tests/time-editing/T066Controls.test.ts` und behalten
  ihren Namen. Ändert sich ihr Inhalt, steht das im Bericht. Neue Tests nennt der Bericht mit Namen.
- **Rot zuerst.** Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t147b-review/`. **Bericht:** `.t147b-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t147b` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Nur `apps/mobile` und `infrastructure/DEPLOY.md`. Kein Server, keine Migration, nichts in `packages/`, kein Web,
  kein lokales Schema, keine neue Abhängigkeit, nichts unter `ADO/`. Fehlt am Server etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht ändern, nicht committen,
  nicht löschen.

# Aktuelle Aufgabe

> **Stand 06.12.2026:** Produktion läuft seit dem 01.12. auf `a81de55`. Vor den neuen App-Builds kommen fünf
> Kleinigkeiten der App und eine Korrektur in `DEPLOY.md` (D-179). Danach baut der PO die Apps.

## T-158 · Kleinigkeiten in der App vor dem Build (D-179)

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig. Nur Anzeige und Texte der App; kein Server, kein Web,
keine Datenbank · **Zeitbox:** eine Sitzung. Reißt sie, entfällt zuerst Punkt 5 und wird gemeldet (AGENTS 3).

**Grundlage:** fünf P3-Befunde aus den Reviews von T-147b, T-149b und T-154 (`ADO/BEKANNTE_KLEINIGKEITEN.md`) und
ein Befund vom Deploy am 01.12. Die Apps werden danach einmal gebaut und am Gerät abgenommen.

### Umfang

1. **Gewähltes Ziel wieder abwählen** (`apps/mobile/src/timeEditing/TimeEditingControls.tsx`, Zielwahl beim Ändern
   eigener Zeiten): Ein zweites Antippen des gewählten Kunden oder Projekts hebt die Wahl auf, wie bei den Gründen im
   Lösch-Dialog. Die Zeile über den Feldern zeigt dann wieder das bisherige Ziel, und die Änderung geht ohne Ziel
   an den Server (derselbe Weg wie heute ohne Wahl). Beim Nachtragen bleibt das Ziel Pflicht.
2. **Grundfeld flackert nicht** (dieselbe Datei, Entscheidung über den Pflichtgrund aus dem getippten Datum):
   Solange das Datum im Feld kein vollständiges gültiges Datum ist, gilt die Entscheidung des letzten gültigen
   Datums, am Anfang die des gespeicherten Tages. Das Feld „Grund der Änderung“ erscheint und verschwindet nicht
   mehr während des Tippens.
3. **Text beim Löschen** (`TimeVoidControls.tsx`): Antwortet der Server mit `reason_required`, zeigt der
   Lösch-Dialog „Bitte wähle einen Grund aus.“ Der bisherige Text mit „1 bis 500 Zeichen“ bleibt in den anderen
   Formularen.
4. **Hinweis bei mehr als 50 offenen Fällen** (`screens/RestoreReviewNotice.tsx`): statt „Die Serverauskunft
   zählt … ohne Einzeldaten mit.“ künftig „Dazu kommt 1 weiterer offener Fall.“ und „Dazu kommen 8 weitere offene
   Fälle.“
5. **Logo im Kopf** (`navigation/AppNavigator.tsx`, Stil `tenantLogo`, heute fest 96 × 32): Die Breite folgt dem
   Seitenverhältnis des PNG bei Höhe 32, höchstens 96. Ein fast quadratisches Logo steht dann linksbündig ohne
   leeren Rand; breite Logos sehen aus wie heute. Die Maße stehen im PNG-Kopf; `packages/core/src/domain/branding.ts`
   liest ihn schon. Die Prüfung dort bleibt unverändert.
6. **`infrastructure/DEPLOY.md`:** An drei Stellen steht `~/.ssh/taptime-deploy` (Zeilen 373, 498, 603). Der
   Schlüssel heißt seit T-024 `~/.ssh/taptime-deploy-new`. Den Namen dort richtigstellen und beim Abschnitt
   „Ausliefern“ einen Satz ergänzen: Ist kein Schlüssel im Agenten, lädt `ssh-add ~/.ssh/taptime-deploy-new` ihn.
   Dazu je Punkt 1 bis 5 eine Zeile für die Geräteprüfung beim Abschnitt zu T-147.

### Tests und Nachweis

- Je Punkt 1 bis 5 mindestens ein Test, der ohne die Änderung rot ist. Punkt 1 belegt auch den Weg an den Server
  ohne Ziel. Punkt 5 mit einem quadratischen, einem 3 : 1 und einem sehr breiten Test-PNG.
- **Kein bestehender Testname ändert sich.** Die Namen aus `acceptance.yml` und aus `.t146-review/zuordnung.yml`
  übernimmt der PO gerade in seine Abnahme.
- Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t158-review/`. **Bericht:** `.t158-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t158` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Nur `apps/mobile` und `infrastructure/DEPLOY.md`; für Punkt 5 höchstens eine neue exportierte Hilfsfunktion in
  `packages/core`. Kein Server, kein Web, keine Migration, keine neue Abhängigkeit, kein lokales Schema, nichts
  unter `ADO/`. Keine weiteren Kleinigkeiten aus der Liste. Fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

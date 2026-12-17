# Aktuelle Aufgabe

> **Stand 17.12.2026:** T-174 (#37), T-176 (#36) und T-178 (#38, Rechtstexte, Auftrag nur als Prompt) sind gemergt;
> die früheren Briefe stehen in `git log -p -- ADO/TASK.md`. Der gemeinsame Deploy mit `1773f99` (D-208) und der
> gemeinsame Test-Build folgen; T-177 kommt mit, wenn es rechtzeitig abgenommen ist.

## T-177 · Name statt E-Mail oben in der App

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Sitzungsroute (Anmeldung) und App-Kopfzeile, keine
Migration · **Zeitbox:** eine Sitzung. Parallel läuft T-178 (Rechtstexte, andere Dateien; `CHANGELOG.md` beim Merge
angleichen). Ziel: Server-Teil im nächsten Deploy, App-Teil im gemeinsamen Test-Build. Deploy und Test-Build warten
nicht auf T-177.

**Ziel (Wunsch des PO):** Die Kopfzeile der App zeigt den Namen der angemeldeten Person statt der E-Mail, wie er im
Betrieb gepflegt ist (`memberships.display_name` der aktuellen Mitgliedschaft). Ohne Namen, mit älterem Server oder
ohne Netz bleibt es bei der E-Mail wie heute.

### Umfang

1. **Server:** neue Darstellung `MOBILE_SESSION_V5` auf `GET /v1/session` (Muster wie v2 bis v4 in
   `handleSession`): alle Felder von v4 und zusätzlich `displayName` (Text oder `null`), nur der Name der eigenen,
   aktuell aufgelösten Mitgliedschaft, gelesen im selben autorisierten Weg wie heute (`B4SessionAuthorityResolver` und
   der vorhandene Projektionsweg), keine zusätzliche offene Abfrage. v1 bis v4 bleiben Byte für Byte gleich
   (installierte Apps lehnen zusätzliche Felder ab). Keine Migration. Den Namen nie protokollieren.
2. **App:** `TapTimeSessionApiClient` fragt v5 an und fällt bei älteren Servern auf v4 und weiter wie heute zurück
   (ältere Server antworten auf unbekannte Typen mit v1). Strenge Prüfung von v5 (genaue Schlüssel, `displayName`
   höchstens so lang wie im Schema erlaubt). `MobileSessionCoordinator` setzt `identityLabel` auf den Namen, sonst
   die E-Mail. Kein neuer Speicherort: Ohne Netz zeigt die App, was sie heute zeigt.
3. **Merkliste (BEKANNTE, T-073c):** `SunLink` entfernt beim Speichern eines neuen Fingerabdrucks abgelaufene
   Einträge (älter als 24 Stunden) aus allen Seiten, nicht nur aus der beschriebenen. Verhalten sonst unverändert.
4. **Unterlagen:** README der API (v5), `infrastructure/DEPLOY.md` Geräteprüfung (unten), CHANGELOG ein Eintrag.

### Belege

- Server mit echtem PostgreSQL:
  - v5 liefert den eigenen Namen und `null` ohne Namen;
  - v1 bis v4 unverändert (Vergleich der Antworten vor und nach der Änderung);
  - entzogene Mitgliedschaft → 401 wie bisher;
  - pausierter Betrieb → 403 wie bisher.
  - **Angriffsbeispiel als Pflichttest:** Eine Person mit Mitgliedschaften in zwei Betrieben erhält je Sitzung nur den
    Namen der Mitgliedschaft, die die Sitzung auflöst, nie den einer anderen Person oder eines anderen Betriebs.
- App:
  - Kopfzeile mit Namen, ohne Namen mit E-Mail, mit älterem Server (v1-Antwort) mit E-Mail;
  - v5 mit zusätzlichem Feld oder falschem Typ wird abgelehnt;
  - Wechsel des Kontos zeigt den neuen Namen.
- Merkliste: abgelaufene Einträge auf anderen Seiten verschwinden beim nächsten Speichern; ein noch gültiger Eintrag
  bleibt und meldet „Schon erfasst“.
- Schwächungsproben, je einzeln → Tests rot:
  - Name einer anderen Mitgliedschaft;
  - zusätzliches Feld in v4;
  - App übernimmt v5 mit Zusatzfeld;
  - Merkliste bereinigt nur die beschriebene Seite.
- Unabhängiges Review durch den Zweitprüfer vor dem Bericht; CI grün. Prüfnachweise (auch `gh pr checks`) zusätzlich
  im Hauptordner unter `.t177-review/`. Vor dem App-Build blockiert auch ein sichtbarer P2 (D-199).

**Geräteprüfung des PO** (in DEPLOY.md, gemeinsamer Test-Build nach dem Deploy): Oben in der App steht der Name;
nach Umbenennen im Portal und erneutem Öffnen der neue Name; ein Konto ohne Namen zeigt die E-Mail.

### Nicht-Ziele und Git

Keine Änderung an Portal, Sperrbildschirm, Rollen oder Rechten, keine Migration. Keine neue Abhängigkeit, nichts
installieren, keine Image-Pulls, kein manueller Workflow-Start, kein Deploy, kein EAS-Build. `/opt/taptime/.env` nie
lesen. `acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen. Eigener Worktree und Branch `task/t177`, PR
gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen je Workspace vorher und nachher, Belege,
Ergebnis des Zweitprüfers, ob ein Konsolenschritt für den Deploy nötig ist (erwartet: nein).

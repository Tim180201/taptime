# Aktuelle Aufgabe

> **Stand 01.12.2026:** T-156 ist auf main (`ceb72e2`, Pull Request #14). Jetzt T-146 mit dem Nachzug aus T-156,
> dann der gemeinsame Deploy (D-175, D-177).

## T-146 · Abnahmekriterien mit Tests verknüpfen, Nachzug aus T-156 (D-175, D-177)

**Für:** Development (Astra, Extra High) · **Risiko:** Teil A niedrig (nur Tests), Teil B hoch (die Zahl für die
Rechnung) · **Zeitbox:** zwei Sitzungen. Reißt sie, wird Teil B fertig und der Rest von Teil A gemeldet (AGENTS 3).

**Grundlage:** `acceptance.yml` (Format 0.2, gehört dem PO) nennt 34 Kriterien. Fünf sind mit Tests belegt (LK-10,
SL-3, SL-4, GR-2, DS-4; zusammen 13 Testnamen). 13 tragen den Satz „automatische Prüfung über zugeordnete Tests ist
vorgesehen“: LK-4, LK-5, LK-6, LK-9, SL-1, GR-1, GR-3, DS-1, DS-2, DS-5, DS-6, DS-7, DS-10. Das Werkzeug des PO
prüft, ob jeder genannte Testname im JUnit-Bericht des abgenommenen Commits genau so vorkommt und bestanden ist.
Heute trägt kein Testname eine Kriterien-ID.

### Teil A · Tests je Kriterium (nur Tests)

1. **Je Kriterium der 13** mindestens ein Test, dessen Name mit `Abnahme <ID>: ` beginnt, zum Beispiel
   `Abnahme LK-4: …`. Passende vorhandene Tests bekommen den Vorsatz. Ist eine Aussage aus Titel oder Beschreibung
   des Kriteriums nicht belegt, kommt ein neuer Test dazu. Zusammen belegen die Tests eines Kriteriums jede Aussage,
   die sich ohne Gerät prüfen lässt.
2. **Was am Gerät bleibt,** nennt der Bericht je Kriterium (etwa die Ladezeit am Handy bei LK-9, das Bild des
   Sperrbildschirms bei DS-6). LK-9 belegt die Summen gegen die Einzelbuchungen und die Lesedauer am Server für
   einen Monat mit 200 Buchungen. DS-1 belegt die Trennung auch für direkte Anfragen an den Server.
3. **Die 13 schon genannten Testnamen bleiben byte-gleich,** auch die aus Vorlagen (`it.each`, zusammengesetzte
   Namen). Filtert ein Workflow oder Skript einen umbenannten Test per Namen, zieht die Stelle mit.
4. **LK-10 ist überholt** (D-163, D-172: jede Rolle ändert eigene Zeiten im laufenden Monat). Der Bericht schlägt
   dafür Tests mit dem Vorsatz `Abnahme LK-10: ` vor. Den Text des Kriteriums passt der PO an.
5. **Nachweis:** `.t146-review/zuordnung.yml` nennt je ID den Workspace, die Datei und den vollständigen Namen aus
   dem JUnit-Bericht (mit den `describe`-Stufen, getrennt durch ` > `), fertig zum Übernehmen in `acceptance.yml`.
   Ein Skript im selben Ordner erzeugt die JUnit-Berichte nach `.t146-review/junit/` (`vitest run
   --reporter=junit`) und belegt: Jeder Name der Zuordnung und jeder der 13 alten Namen kommt in den aufgezeichneten
   Workspaces genau einmal vor und ist bestanden. Der PO zeichnet heute `core`, `mobile`, `backend-api`,
   `backend-lifecycle` und `backend-time-review` auf; jeden weiteren Workspace nennt der Bericht mit dem Befehl.

### Teil B · Nachzug aus T-156 (Migration 077)

6. **Die Zählung liest nur das Fenster.** `organization_monthly_usage_v1` (076) vergleicht die Monate als
   Join-Bedingung. PostgreSQL liest deshalb alle Zeiten des Betriebs und nutzt die Monatsindizes aus 063 nicht.
   Messung TL: 120.000 Zeiten, davon 20.000 im Fenster, 0,35 bis 0,5 s je Aufruf; mit festen Grenzen für das ganze
   Fenster 0,07 s. Migration 077 stellt die Abfrage um. Signatur, Ergebnis, Eigentümer und Rechte bleiben gleich;
   076 bleibt unverändert.
7. **Zwei fehlende Tests:** Ein Abruf in der ersten Stunde eines Monats (Berlin) zeigt diesen Monat als laufenden.
   Über `read_operator_overview_v5` hat ein junger Betrieb keinen Durchschnitt, ein alter daneben schon.
8. **Messung im Bericht, kein Dauertest:** ein Betrieb mit 200 Personen und 24 Monaten (120.000 Zeiten), vorher und
   nachher auf derselben Maschine, je mit Plan. Ziel: höchstens die halbe Dauer, und der Plan liest die Zeiten des
   Fensters über den Monatsindex.

### Tests und Nachweis

- **Teil A:** das Skript aus Punkt 5 grün. Bestehende Prüfungen in den Tests bleiben, wie sie sind; geändert werden
  nur Namen, dazu kommen neue Tests. Die Zahl der Tests je Workspace sinkt nicht.
- **Teil B:** `T156MonthlyUsage.test.ts` und `T156Upgrade.test.ts` bleiben bis auf die neuen Tests unverändert und
  grün. Ein Upgrade-Test vergleicht die Ergebnisse vor und nach 077 (mehrere Betriebe und Abrufzeitpunkte, auch am
  Monatswechsel) und alle Rechte. **Schwächungsprobe (AGENTS 4),** Liste aus dem Diff: jede Bedingung der neuen
  Abfrage, dazu das Fenster in UTC und ein festes Gründungsdatum in der Übersicht.
- Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t146-review/`. **Bericht:** `.t146-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t146` vom aktuellen `main`, Teil A und Teil B in getrennten Commits, Pull Request gegen `main`. Die
Meldung an den TL nennt Zweig, Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor
`APPROVED`.

### Grenzen

- Teil A ändert keine Laufzeitdatei. Teil B ändert nur die Migration 077 und Tests. Keine neue Abhängigkeit, kein
  lokales Schema, nichts unter `ADO/`. Fehlt etwas: melden statt erweitern.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen. Eigene JUnit-Berichte liegen nur unter `.t146-review/junit/`.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.

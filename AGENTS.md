# TapTim.e — Arbeitsanweisung

> **One Tap. One Decision.**
> Jede Nutzerinteraktion erzeugt genau ein fachliches Ereignis. Die Business Engine
> interpretiert es — nicht der Nutzer.

Diese Datei gilt verbindlich für alle Agenten in diesem Repository. Sie ersetzt die
vorherige Fassung vollständig.

**Vor Arbeitsbeginn zu lesen (zusammen ~10 Seiten, das ist das gesamte Gedächtnis):**
`ADO/STATUS.md` · `ADO/PLAN.md` · `ADO/ARCHITECTURE.md` · `ADO/TASK.md` · `ADO/DECISIONS.md`

---

## 1. Vision-Check — die erste Frage bei jeder Aufgabe

Bevor irgendetwas gebaut wird, muss die Aufgabe diesen Test bestehen:

1. **Reduziert es Entscheidungen für den Nutzer?** Wenn eine Änderung dem Nutzer eine
   Entscheidung *hinzufügt*, ist sie im Zweifel falsch.
2. **Bleibt die Kette intakt?** `Trigger → WorkEvent → BusinessEngine → TimeEntry`.
   Ein Trigger erzeugt nie direkt einen fachlichen Datensatz.
3. **Bleibt es nachvollziehbar?** Korrekturen überschreiben niemals die Original-Historie.
4. **Bleibt die Domäne trigger-agnostisch?** NFC ist der erste Auslöser, nicht die Domäne.

5. **Entsteht, ändert und verschwindet es?** Führt eine Aufgabe ein neues Ding ein — eine
   Tabelle, eine Datei auf dem Server, eine Rolle, ein Merkmal —, muss sie benennen, **wer es
   anlegt, wer es ändert und wer es entfernt**. Fehlt einer der drei, ist die Aufgabe
   unvollständig, auch wenn alles Beschriebene gebaut ist. Diese Regel entstand aus vier
   Befunden in zwei Tagen (D-029, D-030, D-032, D-033): jedes Mal war beschrieben, was ein Ding
   sein soll, und nicht, wie es in die Welt kommt.
6. **Prüft die Bedingung statt einer Zahl?** Eine Prüfung vergleicht nie gegen eine fest
   hineingeschriebene Zahl, sondern gegen eine Bedingung, die aus der Quelle abgeleitet wird.
   Wer `37/37` schreibt, prüft nicht die Sicherheit, sondern das Alter der Datei. Zulässig ist:
   Für jede vorhandene Anwendungstabelle muss RLS eingeschaltet und erzwungen sein.

Besteht eine Aufgabe diesen Test nicht, wird sie **nicht implementiert**, sondern als
Produktfrage an den Product Owner gemeldet.

Maßstab bleibt `ADO/01_Architecture/Product_Vision.md` und `Product_Principles.md`.

---

## 2. Rollen

| Rolle | Wer | Entscheidet über |
|---|---|---|
| **Product Owner** | Tim | Produkt, Preis, Recht, Geld, Kunden. **Verhaltensabnahme**: benutzt das Produkt und sagt, ob es das Richtige tut. Go/No-Go bei Deploy, Store-Release, erstem Kunden. |
| **Technical Lead** | Claude | Architektur, Aufgabenzuschnitt, Risiko, **technische Abnahme**. Reviewt jeden Diff vor dem Merge. Schreibt die Briefings. |
| **Development** | Codex | Implementiert genau den Scope aus `ADO/TASK.md`. Führt Tests und Builds aus. Committet auf dem Aufgabenzweig, merged nach Freigabe (Abschnitt 7). |

**Der Product Owner autorisiert niemals Commit-Hashes, Trees oder Baselines.**
Er beurteilt Produktverhalten und Geschäft. Technische Abnahme liegt beim Technical Lead.

Fehlende oder widersprüchliche Vorgaben werden als offene Frage gemeldet, nicht durch
Annahmen ersetzt.

---

## 3. Arbeitsweise

- **Codex ist der einzige Schreiber.** Nie zwei Agenten gleichzeitig im Repository.
- **Genau eine Aufgabe gleichzeitig.** Sie steht in `ADO/TASK.md`. Nichts außerhalb dieses
  Scopes wird angefasst.
- Der ausgeführte Code hat Vorrang vor der Dokumentation. Abweichungen werden benannt.
- Änderungen bleiben klein und am Diff nachvollziehbar.
- Unverwandte Dateien und bestehende Nutzeränderungen werden nicht verändert.
- Auf dem Rechner des Product Owners wird nichts installiert oder heruntergeladen (Werkzeuge, SDKs, Simulatoren,
  Pakete außerhalb des Repositorys) ohne seine ausdrückliche Freigabe im Auftrag. Fehlt ein Werkzeug, wird es gemeldet.
- **Jede Aufgabe hat eine Zeitbox.** Reißt sie, wird der Scope geschnitten — nicht die Zeit
  verlängert. Das wird gemeldet, nicht still gelöst.

---

## 4. Verifikation — verhältnismäßig

| Änderung | Erforderlich |
|---|---|
| Dokumentation | Lesbarkeit, keine falsche Aussage. Kein Testlauf. |
| Normaler Code | Typecheck + Tests des betroffenen Workspace grün. CI grün. |
| Auth, Mandantentrennung, personenbezogene Daten, Geld | Zusätzlich ein unabhängiges Review durch einen zweiten Agenten. |
| Release | Zusätzlich Smoke-Test am echten Gerät durch den Product Owner (`ADO/04_Operations/Smoke_Test_Checkliste.md`). |

- Ein Typecheck heißt nur dann „tests-inklusive", wenn die ausgeführte Konfiguration die
  Testdateien nachweislich einschließt.
- Ein grüner Wiederholungslauf ist kein grüner Lauf. Jeder vorherige Fehlschlag bleibt ein
  Warnsignal, wird untersucht und bei nicht blockierenden Ursachen als P2 festgehalten.
- **`[skip ci]` ist bei Code-Änderungen verboten.** Nur bei reinen Dokumentänderungen erlaubt.
- Nicht ausgeführte Prüfungen werden mit Grund gemeldet.
- „Dokumentation: kein Testlauf“ gilt nur, wenn kein Test die geänderte Datei liest. Vorher mit `grep` nach Lesern
  suchen; gefundene Tests laufen (T-134: `T109DeliverySources.test.ts` liest `docs/store/`).
- Nachgebaute Fremdwerkzeuge in Tests (Borg, Docker, tar) folgen der dokumentierten Semantik
  der produktiv installierten Version. Ein Test, der dem Skript sein eigenes falsches Muster
  bestätigt, prüft nichts — am 18.09. hat genau das drei Produktions-Deploys gekostet.
- **Schwächungsprobe für Sperren.** Jede neue Sperre (Mandantenbindung, Rolle, Größen- oder Mengengrenze) wird für den
  Bericht einmal probeweise entfernt: Mindestens ein Test muss dann rot werden. Bleibt alles grün, fehlt der Test.
  In T-149a waren vier von fünf Bedingungen einer Lesefunktion ohne Test; das kostete eine Review-Runde.
  Die Liste der Sperren entsteht aus dem Diff, nicht aus dem Brief: jede neue Bedingung, die ablehnt oder filtert,
  auch ein Recht (`GRANT`, Prüfung der Datenbankrolle). In T-147a fehlten so zwei Sperren; das kostete eine Runde.

---

## 5. Review — die Abbruchregel

Zulässige Ergebnisse: `APPROVED` oder `CHANGES REQUIRED`.

- **Blockieren darf nur P0 und P1.** P0 = kaputt, Datenverlust, Sicherheitsloch.
  P1 = falsches Verhalten im Normalfall.
- **P2 und P3 werden notiert, nicht wiederholt.** Sie landen als Zeile in
  `ADO/BEKANNTE_KLEINIGKEITEN.md` und blockieren nichts.
- **Maximal zwei Review-Runden pro Aufgabe.** Danach entscheidet der Technical Lead:
  liefern oder Scope schneiden. Es gibt keine dritte Runde.
- Die Zwei-Runden-Regel gilt ausschließlich für Review-Befunde. Eine rote Prüfstrecke wird
  repariert; Wiederholungen oder das Ende der Review-Runden ersetzen keinen grünen Lauf.

Diese Regel existiert, weil ein Reviewer immer noch ein P2 findet. Ohne sie terminiert
kein Arbeitspaket.

Findings, die eine neue Produkt-, Geschäfts- oder Architekturentscheidung erfordern,
stoppen den Kreislauf und gehen an den Product Owner.

---

## 6. Dokumentation — harte Obergrenzen

| Datei | Max | Regel |
|---|---|---|
| `ADO/STATUS.md` | 1 Seite | **Überschreiben, nie anhängen.** |
| `ADO/BEKANNTE_KLEINIGKEITEN.md` | keine | Je Befund eine Zeile, erledigte entfernen. |
| `ADO/PLAN.md` | 2 Seiten | Überschreiben. |
| `ADO/ARCHITECTURE.md` | 3 Seiten | Überschreiben. |
| `ADO/TASK.md` | 1 Seite | Pro Aufgabe überschreiben. |
| `ADO/DECISIONS.md` | 10 Zeilen je Eintrag | Append-only. |
| `ADO/01_Architecture/ADR/` | 2 Seiten je ADR | Eine Entscheidung, ein ADR. |

**Verboten:** Korrektur-Abschnitte anhängen („Correction 2 supersedes Correction 1").
Das Dokument wird editiert. Git ist die Historie.

**Verboten:** SHA-256-Manifeste, versiegelte Evidence-Verzeichnisse, Attempt-Zähler,
Baseline-Hashes in Fließtext. Git ist bereits ein unveränderlicher Hash-Baum.

Was nicht mehr gilt, wird gelöscht. Git ist die Historie; das frühere Archiv liegt am Tag `archiv/2026-12-06`.

---

## 7. Commits und Freigaben

- CI und Image-Workflow laufen automatisch und werden nicht unterbrochen. Deploy bezeichnet
  ausschließlich die Ausführung von `infrastructure/deploy` auf dem Server; der automatische
  Image-Bau samt GHCR-Bereinigung und Veröffentlichung ist kein Deploy.
- Kein Commit, Push, PR oder Merge ohne ausdrücklichen Auftrag. Der Brief in `ADO/TASK.md` ist
  der Auftrag für Zweig, Commits und Pull Request seiner Aufgabe, nicht für den Merge.
- **Jede Umsetzung läuft über einen Pull Request (D-167).** Auf `main` wird Umsetzung nie
  direkt gepusht.
  1. **Zweig:** `task/<aufgabe>` vom aktuellen `main`, etwa `task/t148b`. Development committet
     und pusht dort. Der Zweig ändert nichts unter `ADO/` und nicht diese Datei.
  2. **Pull Request** gegen `main`, sobald die eigenen Prüfungen und, wo Abschnitt 4 es
     verlangt, das unabhängige Review bestanden sind. Sein Text ist der Abschlussbericht
     (Abschnitt 8), ohne Namen, Geheimnisse und Inhalte aus Prüfordnern. Die CI läuft auf dem
     Pull Request. Jeder Pull Request ergänzt eine Zeile in `CHANGELOG.md` unter
     „Unveröffentlicht“, aus Nutzersicht und ohne Aufgaben-Kennung (D-180).
  3. **Meldung an den Technical Lead:** Zweig, Commit-SHA, Nummer des Pull Requests sowie
     Lauf-ID und Ergebnis der CI für genau diesen Commit. Die Ausgabe von `gh pr checks` zu
     diesem Commit liegt im Review-Ordner. Der Technical Lead holt den Zweig selbst und prüft
     nach Risiko (D-171): immer den Diff am Quelltext; bei Anmeldung, Mandantentrennung,
     personenbezogenen Daten, Geld und Umbau der Datenbank zusätzlich eigene Tests der
     betroffenen Workspaces und Stichproben der Schwächungsproben. Den vollen Nachbau der CI
     nur vor einem Deploy, nach einem roten Lauf oder wenn die Aufgabe die CI selbst ändert.
  4. **Nachbesserungen** sind weitere Commits auf dem Zweig: kein Amend, kein Rebase, kein
     Force-Push. Neues von `main` kommt als Merge in den Zweig.
  5. **Merge** nur, wenn `APPROVED` für genau den Kopf-Commit vorliegt und dessen CI grün ist
     (`gh pr checks`). Squash-Merge mit der Nachricht des Technical Lead, gebunden an den
     geprüften Commit (`gh pr merge --squash --match-head-commit <sha>`), danach den Zweig
     löschen. Gemeldet werden Commit-SHA sowie Ergebnis und Lauf-ID von CI und Image-Workflow
     auf `main`.
  6. **Schlusszeilen** in STATUS, PLAN und BEKANNTE schreibt der Technical Lead mit dem
     nächsten Dokumentations-Commit. P2 und P3 aus dem unabhängigen Review stehen dafür im
     Abschlussbericht.
- **Produktion, Produktionsdaten, Deployment, Store-Veröffentlichung und alles, was Geld
  kostet, brauchen immer eine separate ausdrückliche Freigabe des Product Owners.**
- „Kein Merge vor `APPROVED`" in `ADO/TASK.md` bezieht sich auf die **Umsetzung**. Ein
  **Dokumentations-Commit**, den der Technical Lead ausdrücklich beauftragt, ist davon
  ausgenommen: Er geht ohne Pull Request direkt auf `main` und wird **vor** der Umsetzung
  erstellt, getrennt von ihr. Begründung: Diese Dateien sind die Anweisung selbst — der
  Technical Lead hat sie geschrieben, es gibt daran nichts abzunehmen. Sie zusammen mit dem
  Code zu committen, vermischt Auftrag und Ergebnis.
- Ein Dokumentations-Commit berührt **ausschließlich** Dateien unter `ADO/` sowie diese Datei,
  `AGENTS.md`. Berührt er irgendetwas anderes, ist er keiner.
- Ein Dokumentations-Commit wird sofort gepusht. Er ist wertlos, solange er
  auf einem einzigen Rechner liegt — dreimal in einer Woche ist nicht mehr
  Zufall.
- Dass `AGENTS.md` dazugehört, ist Absicht: Ein Regelwerk, das sich selbst nicht ändern lässt,
  ist eine Sackgasse. Diese Zeile existiert, weil die erste Fassung genau das war.
- Dokumentationsstände des Technical Lead kommen als Patch-Datei: Prüfsumme vergleichen, mit
  `patch -p1` einspielen (nicht `git apply`), nur die betroffenen Dateien committen, `[skip ci]`,
  pushen, Patch-Datei löschen.
- Prüf- und Analyseordner (`.tXXX-review/`, `.audit-*`) werden nie committet.
- Fotos für das Review liegen im Prüfordner. Ohne Verbindung zum Mac legt Codex sie auf einem
  verwaisten Zweig `review/<aufgabe>-fotos` ab, der nach `APPROVED` gelöscht wird (19.10.).
- Roter Lauf: Auf dem Aufgabenzweig behebt Development Fehler aus der eigenen Änderung selbst,
  vor der Meldung an den Technical Lead. Liegt die Ursache außerhalb der Änderung (Runner,
  Werkzeugversion, fremder Test), wird gemeldet statt umgangen. Nach `APPROVED` und auf `main`
  wird ein roter CI- oder Image-Lauf gemeldet; eine Nachbesserung folgt erst nach Rückfrage
  beim Technical Lead, auch eine reine Test- oder Stilkorrektur (04.10.), und läuft wieder
  über einen Pull Request.
- Vor jedem Deploy fragt der Technical Lead den Product Owner die PO-Schritte aus
  `infrastructure/DEPLOY.md` für alle enthaltenen Aufgaben ab. Am 04.10. fehlte deshalb ein
  Schlüssel in `/opt/taptime/.env`, und Einladungen scheiterten bis zum zweiten Deploy.
- Ein Deploy wird aus einer interaktiven Terminalsitzung des Product Owners gestartet
  (SSH-Agent geladen, `caffeinate`, Ausgabe per `tee` in eine Log-Datei außerhalb des
  Repositorys). Codex' Werkzeugumgebung beendet Hintergrundprozesse beim Ende eines Befehls und
  ist dafür ungeeignet; Codex liest hinterher das Log. Root-Arbeiten laufen über die Hetzner-
  Konsole mit US-Tastaturbelegung und ohne Einfügefunktion — kurze Befehle, Foto als Beleg.
- Betriebsdokumentation wie `infrastructure/DEPLOY.md`, `RESTORE.md` oder `MONITORING.md`
  gehört **nicht** in einen Dokumentations-Commit, sondern zur Umsetzung. Grund: Sie
  beschreibt, wie sich das System verhält. Vorab committet beschreibt sie ein Verhalten,
  das noch nicht existiert — ein Runbook, das lügt, ist schlimmer als keins. In T-035 hat
  der Technical Lead genau das angewiesen; die Regel steht hier, damit es nicht von
  seinem Gedächtnis abhängt.

## 8. Abschlussbericht

Vier Punkte, mehr nicht:

1. Geänderte Dateien
2. Ausgeführte Verifikation (und was ausgelassen wurde, mit Grund)
3. Verbleibende Risiken oder offene Fragen
4. Empfohlener nächster Schritt

Nennt der Bericht eine Entscheidung des Product Owners oder des Technical Lead, steht die Quelle dabei: Brief,
D-Nummer, Review-Datei oder die Antwort im Chat mit Datum und Person. Fragt Development den Product Owner im Chat etwas
zum Umfang, stehen Frage und Antwort unter Punkt 3. In T-147a schrieb der Bericht eine Antwort des Product Owners dem
Technical Lead zu.

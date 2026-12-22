# Taptura — Entscheidungen

Append-only. Ein Eintrag pro echter Entscheidung, maximal zehn Zeilen.
Kein Verlauf, keine Korrektur-Abschnitte — bei Änderung wird ein neuer Eintrag ergänzt,
der den alten mit `Ersetzt:` benennt.

Architekturentscheidungen mit Tragweite bekommen zusätzlich ein ADR unter
`ADO/01_Architecture/ADR/`.

---

## D-001 · Automatisierter Hardware-Testlauf eingestellt · 22.08.2026 · Tim + Claude

**Entscheidung:** `apps/synthetic-android-e2e` wird eingefroren. Der V5-Hardware-Gate wird
durch eine manuelle Checkliste ersetzt (`ADO/04_Operations/Smoke_Test_Checkliste.md`).

**Warum:** Der Harness war mit 42.744 Zeilen das größte Modul im Repository — größer als die
Mobile-App. In drei Wochen erzeugte er 13 Anläufe, keinen abgeschlossenen Testlauf und keinen
einzigen Produktfehler (`Product finding: NONE` im gesamten Ereignisprotokoll). Bei einem
Test, dessen Orakel ohnehin ein Mensch mit einem NFC-Chip ist, kostet die Automatisierung
mehr als sie einbringt.

**Folge:** Code bleibt liegen, wird nicht weiterentwickelt. Kein Rückbau nötig.

---

## D-002 · Review blockiert nur bei P0/P1 · 22.08.2026 · Tim + Claude

**Entscheidung:** Ein Review darf nur bei P0- und P1-Findings blockieren. P2/P3 werden in
`STATUS.md` notiert. Maximal zwei Runden pro Aufgabe.

**Warum:** Ein LLM-Reviewer findet immer noch ein P2. In Kombination mit der alten Regel
„nach jeder Korrektur ein neues Review" konnte kein Arbeitspaket strukturell terminieren.
Genau das ist bei DA5 über fünf Runden passiert, mit Findings wie „prejournal creation
identity was not persisted before fallible initial realpath/readback" — Fehler im Prüfwerkzeug,
nicht im Produkt.

---

## D-003 · Rollen neu geschnitten · 22.08.2026 · Tim + Claude

**Entscheidung:** Der Product Owner autorisiert keine Commit-Hashes, Trees oder Baselines
mehr. Er entscheidet über Produkt, Geschäft und Verhaltensabnahme. Die technische Abnahme
liegt beim Technical Lead (Claude), der jeden Diff prüft.

**Warum:** Tim hat keine Programmiererfahrung. Die Freigabe exakter Hashes war ein Stempel
ohne Prüfung. Die Agenten haben diesen Hohlraum mit immer aufwendigerer Selbstverifikation
gefüllt — daher die 778.000 Wörter Dokumentation.

---

## D-004 · Begrenztes Projektgedächtnis · 22.08.2026 · Tim + Claude

**Entscheidung:** Fünf Dateien mit harter Obergrenze (`STATUS`, `PLAN`, `ARCHITECTURE`,
`TASK`, `DECISIONS`, zusammen ~10 Seiten) sind das gesamte laufende Projektgedächtnis.
Alles Bisherige wandert nach `ADO/99_Archive/` und wird nicht mehr gelesen.

**Warum:** Codex und Claude haben kein Gedächtnis zwischen Sitzungen. Jeder Agent hat
defensiv alles aufgeschrieben, was ein Nachfolger brauchen könnte — das skaliert ins
Unendliche. Ein begrenztes Gedächtnis, das in zwei Minuten lesbar ist, löst dasselbe Problem
und bleibt aktuell.

---

## D-005 · Kein Controlling vor dem ersten Kunden · 22.08.2026 · Tim + Claude

**Entscheidung:** Controlling, Stundensätze, Budgets und Auswertungen werden jetzt **nicht**
gebaut. Stattdessen werden drei Invarianten gehalten (`ARCHITECTURE.md`, I1–I3):
`work_targets` als einzige Dimensionstabelle, Append-only bei fachlicher Wahrheit,
versionierter Export.

**Warum:** Erweiterbarkeit entsteht nicht durch vorgezogene Felder, sondern durch ein
Datenmodell, das später additiv wächst. Ein ungenutztes Feld ist Datenschutz-Ballast.
Die drei Invarianten sind bereits vorhanden und müssen nur gehalten werden.

---

## D-006 · Hosting bei Hetzner in Deutschland · 22.08.2026 · Claude (TL)

**Entscheidung:** Der Backend-Container läuft bei Hetzner Cloud, Standort Deutschland
(Nürnberg oder Falkenstein). Supabase bleibt wie in ADR-0008 entschieden, in der EU-Region.

**Warum:** Deutsche Firma, deutsches Recht, Server in Deutschland — im B2B-Verkaufsgespräch das
stärkste Argument auf die Frage „wo liegen unsere Daten?". Rund 8 € netto im Monat.
Der Mehraufwand gegenüber einer PaaS entfällt praktisch, weil Backup, Restore und Healthcheck
für den B2B-Verkauf ohnehin selbst beherrscht werden müssen.

**Offen für den Anwalt:** Supabase ist eine US-Firma, auch mit EU-Region.

---

## D-007 · Erst System fertig, dann offiziell · 22.08.2026 · Tim

**Entscheidung:** Das Produkt wird vollständig fertiggestellt und selbst getestet, bevor
Firmengründung, Anwalt und Store angegangen werden.

**Warum:** Der Anwalt beschreibt dann ein fertiges Produkt statt eines geplanten — billiger,
schneller, präziser. Verzeichnis und TOM müssen nicht zweimal geschrieben werden.

**Grenze:** Recht wird zwingend, sobald echte Beschäftigte eines fremden Betriebs ihre echten
Zeiten stempeln. Eigener Test, Freunde und erfundene Daten sind rechtlich frei.

**Preis:** Ein bis drei Wochen mehr, weil die Anwaltszeit seriell statt parallel läuft.

---

## D-008 · Standorte und Standortleiter kommen in Phase 1 · 22.08.2026 · Tim

**Entscheidung:** ADR-0020 (DA6-L01…L11) wird in Phase 1 umgesetzt. Der Standortleiter erhält
**volle Administration begrenzt auf seinen Standort**.

**Warum:** Bei einem Betrieb mit mehreren Filialen ist ein einzelner Administrator ein
Flaschenhals und ein Ausfallrisiko. Der Zweck ist Delegation der Mitarbeiterverwaltung.

**Architektur:** Der Standort ist eine **Berechtigungsdimension**, keine Buchungsdimension.
`work_targets` bleibt unangetastet — Invariante I1 hält. Die Trennung muss auch per RLS in der
Datenbank durchgesetzt werden, nicht nur im Anwendungscode. Risikoklasse R3 mit verpflichtendem
unabhängigem Review.

**Ersetzt** die frühere Einschätzung des Technical Lead, Standorte nach dem ersten Kunden zu
bauen. Sie beruhte auf der falschen Annahme, kein Zielkunde brauche sie.

---

## D-009 · Taptura bleibt generisch · 22.08.2026 · Tim

**Entscheidung:** Es wird nicht für einen konkreten Kunden oder eine Branche gebaut. Jede
Anforderung wird auf einen allgemeinen Begriff abgebildet, den das Modell bereits kennt.

**Beispiel:** Ein Nachhilfeschüler ist ein **Projekt**. Eine Filiale ist ein **Standort**.
Beides existiert bereits generisch.

**Warum:** Diese Regel steht schon in ADR-0020 selbst. Sie wird hier festgeschrieben, damit sich
keine branchenspezifische Annahme unbemerkt in den Code schleicht.

---

## D-010 · PostgreSQL selbstbetrieben, Supabase nur für Auth · 23.08.2026 · Claude (TL)

**Entscheidung:** Die Produktdatenbank läuft als PostgreSQL-Container auf dem eigenen
Hetzner-Server in Deutschland. Supabase bleibt ausschließlich Authentifizierungsanbieter.
Ausführlich in `ADO/01_Architecture/ADR/ADR-0021`.

**Warum:** Sechs Berechtigungshürden in einer einzigen Aufgabe, alle aus derselben Ursache —
das Schema wurde für einen Superuser gebaut, Supabase gibt keinen. Die Fehlerrate nahm nicht ab.
Hürde 5 und 6 hätten Eingriffe in die Rollengraph-Normalisierung verlangt, also in genau den
Code, der die Mandantentrennung absichert. Umgebungszwänge sind das schlechteste Motiv für
solche Eingriffe.

**Möglich, weil:** Das Schema ist vollständig anbieterunabhängig. `identity_bindings` speichert
nur `issuer` und `subject`, keine Referenz auf Supabases `auth`-Schema.

**Nebeneffekte:** Produktion verhält sich exakt wie CI. Personenbezogene Produktdaten liegen in
Deutschland statt bei einem US-Anbieter. Rund 8 € statt 32 € im Monat.

**Preis:** Wir betreiben die Datenbank selbst. Bekannte Einschränkung: Datenbank und Anwendung
zunächst auf demselben Server — vor dem ersten zahlenden Kunden neu zu bewerten.

**Ersetzt** die frühere Empfehlung des Technical Lead, auf Supabase weiterzupatchen.

---

## D-011 — Gründung und Recht laufen als getrennte Uhr neben dem Bau

**Datum:** 23.08.2026 · **Entschieden von:** Tim, vorbereitet vom Technical Lead

**Entscheidung:** D-007 („erst System, dann Firma") bleibt bestehen, wird aber in zwei Uhren
geteilt. Reine Wartezeiten — Markenrecherche, Markenanmeldung, Notartermin, Handelsregister,
Finanzamt, D-U-N-S — starten sofort und laufen neben dem Bau. Bindendes — Anwaltspaket
beauftragen, echte Kundenverträge — wartet auf den eigenen Zweiwochen-Test.

**Warum:** Der Engpass ist nicht mehr die Entwicklung. Die Uhren, die den ersten zahlenden
Kunden bestimmen, laufen bei Dritten: Steuernummer 4–8 Wochen, D-U-N-S bis 30 Tage,
Anwaltspaket 4–8 Wochen, Marke über sechs Monate bis zur Eintragung plus drei Monate
Widerspruchsfrist. Nacheinander kosten sie rund sieben Wochen mehr als nebeneinander.

**Preis:** Rund 400 € Gründungskosten und einige Monate Buchhaltung früher als nötig.

**Nicht verhandelbar:** Zwischen Beurkundung und Handelsregistereintragung haftet der Gründer
für Geschäfte der UG i. G. persönlich. Erste echte Kundenverträge deshalb erst nach der
Eintragung.

---

## D-012 — Die Aufgabenkette wird nach Betriebsfähigkeit sortiert, nicht nach Ausbaustufe

**Datum:** 24.08.2026 · **Entschieden von:** Technical Lead

**Entscheidung:** Vollständige Prüfung aller 21 ADRs, der Vision, der Prinzipien, des Domänen-
und Rollenmodells sowie der drei archivierten Roadmaps gegen den echten Quelltext. Ergebnis:
Die Aufgabenkette wird neu sortiert und um sieben Aufgaben erweitert. `T-001` bis `T-006`
bleiben unverändert, alles danach ist neu nummeriert. Siehe `ADO/PLAN.md`.

**Warum:** Der Produktkern ist belastbar — Mandantentrennung, append-only Historie, Idempotenz,
Offline-Warteschlange und die Kette `Trigger → WorkEvent → Engine → TimeEntry` sind gebaut und
getestet, ohne Umgehungspfad. Was fehlte, war ausnahmslos Betrieb mit echten Menschen. Die alte
Kette hätte Standorte und Oberflächen gebaut, während ein Kunde weiterhin niemanden aussperren
und niemand einen Ausfall bemerken kann.

**Die vier Befunde, die die Sortierung bestimmen:**

1. **Eine Eskalation verschwindet spurlos.** Die Engine eskaliert bei sieben
   Konsistenzverstößen, zwei davon im Alltag erreichbar. Es entsteht kein Zeiteintrag — richtig.
   Die Abstimmzeile wird aber mit `result_status = 'synchronized'` geschrieben, das Gerät
   quittiert, und `read_time_review_items_v1` wählt nur `review_pending`. Folge: Die Arbeitszeit
   ist weg, die Warteschlange leert sich sauber, und kein Administrator sieht den Fall. Die App
   verspricht dem Beschäftigten dabei eine Prüfung, die nie stattfindet. → **T-010**

   *Korrektur des Technical Lead:* Der erste Befundbericht nannte dies richtig. Ich habe ihm
   widersprochen — auf Basis der empfangenden Seite (`OfflineSyncScheduler.ts`) statt der
   sendenden. Auf dem Offline-Weg ist die Hülle immer `synchronized`; `escalation_required` ist
   darin nur die Entscheidung. Für Befunde, die eine Aufgabe auslösen, werden ab jetzt beide
   Enden geprüft.

2. **Kein Weg, jemanden auszusperren.** Die Datenbank kann es und ist dafür getestet; es gibt
   keine Route, keinen Coordinator, keine Oberfläche. Migration 014 hat das ungenutzte Recht
   folgerichtig entzogen. → **T-009**

3. **Im Betrieb entsteht kein einziger Logeintrag.** Das Diagnoseschema mit Allowlist existiert,
   aber `main.ts` ruft `createBackendApiRuntime` ohne `onDiagnostic`. Einzige Laufzeitausgabe:
   eine Zeile auf stderr, wenn der Server nicht startet. → **T-008**

4. **Der Export übersteht keine Prüfung.** Keine Pausen, keine lokale Zeitzone, keine
   garantierte Personenkennung — der Anzeigename darf leer sein —, kein Korrekturhinweis. Eine
   nachträglich verschobene Zeit sieht in der CSV aus wie eine Originalzeit. → **T-012**, **T-013**

**Was ausdrücklich in Ordnung ist:** RLS auf 29 von 29 Tabellen mit `ENABLE` und `FORCE`,
Mandantenkontext transaktionslokal mit Nicht-Leckage-Tests über wiederverwendete Verbindungen,
26 Isolationstests für Lesen und Schreiben, erzwungene Korrekturbegründung, Administrator-
Vorbehalt für Korrekturen, protokollierter und mandantensicherer Export, serverseitige
Idempotenz.

**Nachgetragen:** Sieben Tabellen tragen keine Policy und hängen allein an den Prädikaten ihrer
`SECURITY DEFINER`-Funktionen; darunter `time_record_revisions`, auf der ein `UPDATE`-Recht
liegt, dessen Unveränderlichkeits-Trigger ungetestet ist. Kein akutes Risiko, aber die zweite
Verteidigungslinie fehlt dort. → aufgenommen als bekannte Kleinigkeit, Prüfung in **T-019**.

---

## D-013 — Die Standortleitung verwaltet Beschäftigte an ihrem Standort

**Datum:** 24.08.2026 · **Entschieden von:** Tim, vorbereitet vom Technical Lead

**Entscheidung:** Eine Standortleitung darf Beschäftigte **an ihrem Standort einladen und
aussperren**. ADR-0020, DA6-L05 wird entsprechend überarbeitet, bevor T-015 gebaut wird.

**Warum:** ADR-0020 verbot der Standortleitung ausdrücklich `Memberships` und `invitations`.
Damit hätte sie genau das nicht gekonnt, wofür der Product Owner Standorte eingeführt hat —
D-008: „damit die Verwaltung der Mitarbeiter nicht nur auf den Admin fällt". Der Engpass wäre
geblieben. In einem Nachhilfebetrieb liefe jede neue Lehrkraft zu Semesterbeginn weiter über
eine einzige Person.

**Die Sicherheitsgrenze bleibt unverändert.** Eine Standortleitung darf nicht:

- eine Rolle vergeben — weder Standortleitung noch Administrator. Keine Rechteausweitung.
- jemanden an einen fremden Standort holen oder dort aussperren.
- die eigene Mitgliedschaft oder die eines Administrators verändern.

Alles Übrige aus DA6-L05 bleibt wie beschrieben, insbesondere: niemals die eigene Arbeitszeit
korrigieren, niemals die eigene Prüfung entscheiden, kein organisationsweiter Export.

**Folge für die Reihenfolge:** `T-009` baut Einladen und Aussperren für den Administrator.
Das muss von vornherein so gebaut werden, dass `T-015` es auf einen Standort einschränken kann —
also Berechtigung serverseitig aus Mitgliedschaft und Zuständigkeit ableiten, nicht aus der
Rolle allein. Sonst wird die Fähigkeit zweimal gebaut.

**Offen bis T-015:** ADR-0020 überarbeiten. Der Technical Lead bereitet den Änderungsvorschlag
vor; DA6-L05 und die Ausschlussliste in Abschnitt 5 sind betroffen.

---

## D-014 — Der NFC-Scan ist der Beweis. Alles andere ist eine Behauptung und braucht Freigabe.

**Datum:** 24.08.2026 · **Entschieden von:** Tim, vorbereitet vom Technical Lead

**Entscheidung:** Jede Arbeitszeit, die **nicht** per NFC-Scan entstanden ist, wird als
geändert beziehungsweise manuell **gekennzeichnet** und muss **freigegeben** werden.

**Die Freigabekette:** Immer die nächsthöhere Instanz.

| Wessen Zeit | Wer gibt frei |
|---|---|
| Beschäftigter | Standortleitung, falls vorhanden — sonst Administrator |
| Standortleitung | Administrator |
| Administrator | niemand. Die Kette endet hier. |

**Was Freigabe braucht:** ein Eintrag, dessen Beginn oder Ende `manual` ist, sowie jede
Korrektur. Ein Eintrag kann per Scan beginnen und von Hand enden — dann greift die Regel,
weil die Kennzeichnung pro Grenze gilt, nicht pro Eintrag.

**Was keine Freigabe braucht:** Beginn und Ende beide per NFC-Scan. Auch offline erfasst —
offline ist kein Mangel an Beweis, es ist nur verzögerte Zustellung.

**Warum das die Produktidee stärkt:** Der Tag ist der Beweis. Wer ihn scannt, war körperlich
dort. Alles andere ist eine Aussage über die Vergangenheit und wird von einem Menschen
bestätigt. Damit ist NFC nicht mehr nur der bequemste Weg, sondern der **einzige ohne
Zusatzaufwand** — ein echter Grund für einen Kunden, Tags aufzuhängen.

**Verhältnis zur Vision:** „One Tap. One Decision." bleibt unberührt. Der Beschäftigte tippt
weiterhin genau einmal und entscheidet nichts. Die Freigabe passiert danach und woanders.

**Ersetzt** die Vorüberlegung aus ADR-0020, der Standortleitung die Korrektur eigener Zeiten zu
verbieten. Verbieten war das falsche Mittel — sichtbar machen und bestätigen lassen ist das
richtige. Damit darf auch der Administrator seine eigene Zeit korrigieren; heute kann er das
ohnehin, nur unsichtbar.

**Folgen:**

- Neue Dimension am Zeiteintrag: *bestätigt / wartet auf Bestätigung / abgelehnt*. `time_entries`
  kennt heute nur `started` und `stopped`. Braucht eine eigene ADR.
- `T-013` kennzeichnet im Export. Die Daten liegen bereits vor: `started_via` und `stopped_via`
  aus Migration 013.
- **`T-020`** baut die Freigabekette. Nach `T-015`, weil die Kette die Standortleitung als
  Instanz voraussetzt.
- Der Export bleibt **vollständig** und weist Unbestätigtes in einer eigenen Spalte aus. Eine
  vergessene Freigabe darf nicht dazu führen, dass jemandem Geld auf der Abrechnung fehlt.
  Vom Technical Lead entschieden, vom Product Owner überstimmbar.

---

## D-015 — Erst die Content-Security-Policy, dann die bequemere Sitzung

**Datum:** 24.08.2026 · **Entschieden von:** Tim, vorbereitet vom Technical Lead

**Entscheidung:** In `T-017` werden zwei zusammengehörige Dinge gemeinsam geändert:

1. Eine **strikte Content-Security-Policy** für `admin.tb-infra.de`. Heute gibt es keine — weder
   in Caddy noch in der Seite.
2. Die Anmeldung wandert von „nur im Arbeitsspeicher" auf **`sessionStorage`**: Sie überlebt das
   Neuladen der Seite und endet mit dem Schließen des Tabs.

**Die Reihenfolge ist Teil der Entscheidung.** Ohne CSP wird 2 nicht gebaut.

**Warum:** ADR-0015, DA4-P10 hält Token bewusst nur im Arbeitsspeicher — „Reload starts signed
out". Der Gedanke ist richtig, aber die Wirkung begrenzt: Wer Fremdcode in der Seite ausführen
kann, erreicht auch den Arbeitsspeicher. Was solchen Code verhindert, ist eine CSP. Wir haben
bisher die unbequeme Hälfte des Schutzes und nicht die wirksame.

**Der Preis der heutigen Lösung** trägt ausgerechnet die Person, die am meisten mit dem System
arbeitet. Ein Standortleiter, der F5 drückt, den Laptop zuklappt oder dessen Tab abstürzt, meldet
sich neu an — bei täglicher Nutzung der Unterschied zwischen Werkzeug und Zumutung.

**Warum `sessionStorage` und nicht `localStorage`:** Die Sitzung endet mit dem Tab. Ein
vergessener Rechner im Betrieb hält keine offene Sitzung über Nacht.

**Offen bis T-017:** ADR-0015, DA4-P10 überarbeiten. Der Technical Lead bereitet den
Änderungsvorschlag vor.

---

## D-016 — Die Pause ist ein Auslöser, kein Knopf

**Datum:** 25.08.2026 · **Entschieden von:** Tim, vorbereitet vom Technical Lead

**Entscheidung:** Pausen werden über einen **eigenen Auslöser** erfasst — NFC-Tag oder Eintrag in
der App. Nicht aus Lücken berechnet und nicht automatisch abgezogen.

**Warum nicht aus Lücken:** Eine Lücke ist mehrdeutig. Zwischen zwei Schülern liegen Fahrzeit,
Vorbereitung oder Wartezeit — je nach Vertrag bezahlte Arbeitszeit. Das System kann das nicht
unterscheiden, ein Mensch schon. Ein Lückenmodell hätte laufend Nacharbeit erzeugt. Eindeutige
Daten sind für einen Nachweis mehr wert als zwei gesparte Antippen.

**Warum nicht automatisch abziehen:** Das dokumentiert eine Pause, die vielleicht nie
stattgefunden hat. Bei einer Prüfung ist das ein falscher Nachweis.

### Zwei Festlegungen, die nicht verhandelbar sind

**1. Kein „Pause starten"-Knopf.** Der Beschäftigte meldet ein Ereignis — „Pause" — und die
Engine entscheidet, was es bedeutet:

- Arbeit läuft → Pause beginnt
- Pause läuft → Pause endet
- nichts läuft → ablehnen oder eskalieren

Dieselbe Kette wie beim NFC-Scan: `Trigger → WorkEvent → Engine → Ergebnis`. Sonst entscheidet
wieder der Benutzer, und die Vision ist an der Stelle durchbrochen, an der sie zählt.

**2. Der Zeiteintrag bleibt während der Pause offen.** Die Pause ist ein eigenes Intervall
**innerhalb** des laufenden Eintrags. Würden wir stattdessen stoppen und neu starten, müsste der
Beschäftigte danach erneut auswählen, für wen er arbeitet — genau die Reibung, die das Produkt
vermeidet.

### Keine Bewertung, nur Aufzeichnung

Das System hält fest, was war, und urteilt **nicht** über § 4 ArbZG. Die Prüfung auf Verstöße —
über sechs Stunden ohne 30 Minuten Pause — ist ein starkes Verkaufsargument und additiv
nachrüstbar. Sie wird nach dem Pilotbetrieb entschieden, wenn wir wissen, ob Kunden sie wollen.

**Bauvorgabe dafür:** Das Datenmodell muss die Auswertung später erlauben, ohne Umbau. Also
Pausenintervalle mit Beginn, Ende und Auslöserart, nicht nur eine Minutensumme am Eintrag.

**Folgen:**

- Berührt `packages/core` und die Entscheidungsmenge der Engine — der am stärksten geschützte
  Teil. Entsprechend sorgfältig und mit unabhängigem Review.
- Nach **D-014** gilt: per NFC ausgelöste Pause = Beweis, manuell erfasste Pause = Kennzeichnung
  und Freigabe.
- `T-013` nimmt die Pausen in den Export auf.
- Ein vergessenes Pausenende verhält sich wie ein vergessener Stopp — bekannte Einschränkung,
  korrigierbar.

---

## D-017 — Der Export trägt alle Daten, aber keine Einstellungen

**Datum:** 25.08.2026 · **Entschieden von:** Tim, vorbereitet vom Technical Lead · **Gilt für:** T-013

**Entscheidung:** Der Export enthält **jedes Feld**, das eine Lohnbuchhaltung brauchen könnte —
Personenkennung, Datum, Beginn, Ende, Pausen, Ziel, Kennzeichnung manuell erfasst, Kennzeichnung
korrigiert, Zeitzone. Etwa zwölf Spalten.

Er bekommt **keinen Spaltenwähler, keine Vorlagen, keine kundenspezifische Konfiguration.**

**Die Unterscheidung, um die es geht:** Vollständigkeit der Daten ist nicht dasselbe wie
Einstellbarkeit des Formats. Wer weniger Spalten braucht, löscht eine in Excel. Eine Einstellung
dagegen muss gebaut, getestet, dokumentiert, migriert und jedem Kunden erklärt werden.

**Warum jetzt keine Konfigurierbarkeit:** Wir wissen noch nicht, was Kunden brauchen. Das ist
eine Unsicherheit, die sich mit einem Gespräch beim Steuerberater auflöst, nicht mit einem
Feature. Der Export ist bereits **versioniert** — ein DATEV-Format oder was der erste Kunde
verlangt, kommt später additiv dazu, ohne Umbau.

**Offene Nutzerfrage vor T-013:** Was muss drinstehen, damit eine Lohnbuchhaltung damit arbeiten
kann? Steuerberater oder Pilotbetrieb fragen. Echte Nutzerforschung, keine Formalie.

---

## D-018 — Löschklassen jetzt, Aufbewahrungsdauern einstellbar

**Datum:** 25.08.2026 · **Entschieden von:** Tim, vorbereitet vom Technical Lead · **Gilt für:** T-016

**Entscheidung:** `T-016` baut die **Fähigkeit** zu löschen, nicht eine bestimmte Frist. Jede
Datenart bekommt eine **Aufbewahrungsklasse** — Arbeitszeiten, Protokolle, Prüfposten,
Mitgliedschaften, Einladungen. Die Dauer je Klasse ist eine **Einstellung**, keine Migration.

**Was sich später nicht ändern lässt, ist die Einteilung.** Fehlt sie oder ist sie falsch, muss
sie auf Bestandsdaten nachgezogen werden — mühsam und fehleranfällig. Also: Klassen jetzt
richtig, Zahlen später verstellbar.

**Korrektur an „gesetzliche Untergrenzen":** Es gibt keine freie Wahl nach oben. Zu kurz
aufbewahren verstößt gegen Arbeitszeit- und Steuerrecht, zu lang aufbewahren gegen die
Speicherbegrenzung nach Art. 5 DSGVO. Für jede Datenart gibt es eine richtige Dauer, keine
Bandbreite.

**Gesichert:** Arbeitszeitaufzeichnungen **zwei Jahre** — § 16 Abs. 2 ArbZG und § 17 MiLoG.
**Noch zu prüfen:** Fristen für Lohn- und Buchungsunterlagen nach der Abgabenordnung. Dort hat
sich zuletzt etwas geändert; der Technical Lead recherchiert frisch, wenn T-016 geschrieben wird,
statt veraltete Zahlen in eine Aufgabe zu schreiben.

**Nicht vergessen — die Sicherungen.** Stündliche Borg-Archive, bis zu sechs Monate Aufbewahrung.
Verlangt jemand Löschung nach Art. 17 DSGVO und die Daten leben in vierzig Archiven weiter, ist
die Löschung unvollständig. Die anerkannte Antwort ist, dass die Löschung mit dem Ablauf der
Sicherungen nachzieht — aber das muss **beschrieben** sein, sonst ist es beim Anwalt zu erklären.

---

## D-019 — Der Pilotkunde rückt die Firmengründung auf den kritischen Pfad

**Datum:** 25.08.2026 · **Entschieden von:** Tim, eingeordnet vom Technical Lead

**Lage:** Ein Nachhilfebetrieb steht als Pilotkunde bereit — warmer Kontakt, der Inhaber ist von
der Idee überzeugt. Er will **so schnell wie möglich mit echten Daten** arbeiten.

**Einordnung, damit die Erwartung stimmt:** „Begeistert von der Idee" ist Zustimmung zum Konzept,
keine Zusage zur Einführung und keine Aussage über Zahlungsbereitschaft. Wertvoll ist der
Zugang zu einem echten Betrieb mit echtem Personal — nicht der Beweis, dass jemand zahlt.

**Entscheidung:** Der Pilot läuft **zweistufig**.

| Stufe | Inhalt | Voraussetzung |
|---|---|---|
| **Trockenlauf** | Der Inhaber klickt sich durch, erfundene Schüler, erfundene Lehrkräfte | keine — startet sofort |
| **Echtbetrieb** | Echte Beschäftigte stempeln echte Zeiten | UG eingetragen **und** AVV unterschrieben |

**Warum:** Mit der ersten echten Arbeitszeit einer fremden Beschäftigten wird Taptura
Auftragsverarbeiter nach Art. 28 DSGVO. Ohne Firma haftet der Product Owner dafür mit seinem
Privatvermögen.

**Folge für D-011:** Die Firmengründung war dort eine Optimierung — sieben Wochen sparen. Sie ist
jetzt eine **Voraussetzung**. Rechtsform und Notartermin gehören in diese Woche, nicht nach dem
Selbsttest.

**Vorbereitung durch den Technical Lead:** AVV, Verarbeitungsverzeichnis und TOM als Entwürfe,
damit der Anwalt prüft statt schreibt. Spart Wochen und mehrere hundert Euro.

**Offene Nutzerfragen an den Inhaber, vor T-013 und T-017:**

1. Wie werden die Zeiten heute erfasst — und wird für etwas bezahlt?
2. Was passiert heute, wenn jemand vergisst einzutragen?
3. Was braucht der Steuerberater am Monatsende? (löst die offene Frage aus D-017)

---

## D-020 — Befund aus dem Pilotgespräch: Wettbewerb und der eigentliche Schmerz

**Datum:** 25.08.2026 · **Festgehalten vom Technical Lead** · **Kein Beschluss, ein Befund**

Der Pilotbetrieb hat zwei Dinge mitgeteilt, die die Lage verändern.

### 1. Der Betrieb nutzt bereits Jibble — und Jibble bietet NFC kostenlos an

Jibble bewirbt einen „100 % KOSTENLOSEN NFC-Anwesenheitstracker". Der Zielkunde hat die
Kernfunktion also bereits, ohne dafür zu zahlen.

**Folge: NFC ist kein Unterscheidungsmerkmal.** Die Frage „Warum sollte ein Betrieb wechseln?"
hat keine Antwort mehr, die auf Technik beruht. Zu prüfen sind die Grenzen des kostenlosen
Tarifs — und vor allem, was am bestehenden Werkzeug stört.

### 2. Die Bezahlung hängt an einem monatlichen Einreichvorgang

Wörtlich: *„Lehrer werden erst bezahlt, wenn alle Stunden des Monats korrekt eingereicht sind."*

Es gibt also einen **monatlichen Abschluss mit Prüfung**, an dem die Auszahlung hängt. Das ist
echter finanzieller Schmerz — bei den Beschäftigten und beim Inhaber, der hinterherläuft.

**Vergleich mit dem, was wir gebaut haben:** Die Freigabekette aus D-014 arbeitet **pro Eintrag
und laufend**. Der reale Prozess arbeitet **pro Person und pro Monat**. Dieselbe Bedürfnislage,
andere Form. Durch Nachdenken haben wir sie nicht getroffen.

### Konsequenz für den Bau

D-009 bleibt: Wir bauen generisch, kein Nachhilfe-Produkt. **Aber generisch ist nicht dasselbe
wie geraten.** Wer nicht fragt, baut trotzdem für einen Betrieb — nur für einen ausgedachten.

„Monatsabschluss mit Freigabe, an dem die Abrechnung hängt" ist kein Nachhilfe-Merkmal. Zeitarbeit,
Pflege, Handwerk und Reinigung kennen dasselbe. Das Muster wird generisch gebaut, nicht der
Einzelfall.

**Zu entscheiden vor T-020:** Ob die Freigabekette um einen **Monatsabschluss je Person**
ergänzt wird — oder ob er sie ersetzt. Erst nach der offenen Frage unten.

### Offen — die wichtigste Frage an den Inhaber

**„Was nervt Sie an Jibble?"**

Ohne Antwort darauf gibt es keine Positionierung. Hat er keine, ist die Begeisterung Höflichkeit
und der Pilot kein Marktbeleg.

---

## D-021 — Anrede und ein verbindliches Regelwerk für Oberflächen

**Datum:** 25.08.2026 · **Entschieden von:** Tim, vorbereitet vom Technical Lead

**Entscheidung 1 — Anrede:** Das **Admin-Web siezt**, die **App duzt**, die **Landing Page
siezt**. Innerhalb einer Oberfläche wird nie gemischt.

**Begründung:** Im Web handelt man im Namen des Betriebs über andere Menschen — deutsche
Betriebssoftware siezt, und der Käufer ist der Inhaber. In der App geht es um die eigene
Arbeitszeit, zehnmal am Tag. Die App duzt heute bereits konsequent; das Web sprach bisher
niemanden an.

**Entscheidung 2 — Regelwerk:** `ADO/01_Architecture/UI_Leitlinien.md`. Codex baut bei jeder
Oberflächenaufgabe dagegen. Abweichungen sind erlaubt, aber im Bericht zu begründen.

**Warum ein eigenes Dokument:** Sonst entscheidet jede Aufgabe die Oberfläche neu, und nach drei
Aufgaben sieht das Produkt aus wie von drei Leuten gebaut.

**Zwei eigene Entwürfe des Technical Lead wurden dabei widerlegt:**

- **Reiter oben** waren falsch. Ab fünf Bereichen gehört eine Seitenleiste hin, und wir haben
  fünf. Reiter kosten über 20 % der Fläche, eine Seitenleiste rund 6 %.
- **Kartenansicht auf schmalen Bildschirmen** war falsch. Der Zweck einer Tabelle ist der
  Vergleich zwischen Zeilen; Karten zerstören ihn. Richtig ist eingefrorene erste Spalte plus
  seitliches Scrollen.

**Verbindlicher Wortschatz:** *Betrieb* statt Organisation, *Beschäftigte* statt Mitarbeiter,
*Arbeitsziel* als Oberbegriff für Kunde, Projekt und Allgemeine Arbeitszeit. Keine englischen
Begriffe in der Oberfläche. Vollständige Liste im Regelwerk.

---

## D-022 — Ein Standort wird nie rückwirkend vergeben

**Datum:** 26.08.2026 · **Entschieden vom Technical Lead** · **Ausarbeitung:** `ADR-0025`

Laufende Zeiteinträge und Pausen blockieren das Einschalten **nicht** und bleiben ohne Standort.
Wiederhergestellte Zeiten erhalten ihn nur aus eindeutiger eigener Evidenz, nie aus dem heutigen
Standort von Kunde, Projekt oder NFC-Zuordnung.

**Warum:** Ein vergessener Stopp würde das Einschalten sonst dauerhaft blockieren, und ein
nachgetragener Standort schreibt Geschichte um. „Kein Standort" ist wahr, „der heutige
Standort" ist falsch und sieht wie ein Messwert aus — dieselbe Linie wie D-014.

**Folgen:** Ergänzt ADR-0020 DA6-L01, schärft DA6-L06. T-015a vergibt an keinen Bestands- oder
Wiederherstellungsdatensatz einen Standort; die Regel wird in T-015b umgesetzt.

---

## D-023 — Berechtigung liefert einen Umfang, keinen Wahrheitswert

**Datum:** 27.08.2026 · **Entschieden vom Technical Lead** · **Korrigiert:** ADR-0022

`has_membership_management_authority_v1` antwortet künftig mit dem erlaubten **Umfang** statt mit
wahr oder falsch — mit ausdrücklichem `scope_kind` (`organization` oder `location`), damit `NULL`
nie als betriebsweite Freigabe durchgeht. Die fachliche Entscheidung bleibt an einer Stelle; die
Leseprojektion filtert mit dem gelieferten Umfang.

Einladungen tragen den Standort im Datensatz **und** im Idempotenz-Digest, werden bei der
Einlösung erneut autorisiert und legen in derselben Transaktion den Heimatstandort an.

**Warum:** ADR-0022 behauptete, nur der Körper einer Funktion sei zu ändern. Falsch — aus einem
Kommentar geschlossen statt aus dem Aufrufweg gelesen. Ein Wahrheitswert kann ein Ergebnis nicht
zuschneiden; eine Standortleitung hätte die Beschäftigten **aller** Standorte gesehen. ADR-0020
DA6-L08 verlangte *scoped result truth* von Anfang an.

**Folgen:** T-015b wächst von drei auf fünf Arbeitssitzungen und umfasst Coordinator,
Einladung, Einlösung und Leseprojektion. Wird nicht geteilt — eine halb gebaute Berechtigung
ist schlimmer als eine große Aufgabe.

---

## D-024 — Befund: Unser NFC-Modell gibt es, aber Jibble hat es nicht

**Datum:** 27.08.2026 · **Recherchiert vom Technical Lead** · **Kein Beschluss, ein Befund**

**TimeTac** und **TimO** bieten unser Modell seit Jahren an: Tag am Objekt, Scan mit dem eigenen
Smartphone, Tag trägt eine Aufgabe. TimO kostet 4,49–4,99 € je Nutzer und Monat. Dazu ein ganzer
Schwarm Branchenlösungen für Gebäudereinigung. **Das NFC-Verfahren ist kein Alleinstellungsmerkmal.**

**Jibble arbeitet anders:** Der Tag ist die Karte des Beschäftigten, gescannt wird an einem
geteilten Kiosk-Gerät. Wer zum Kunden fährt, kann damit nicht stempeln — er trägt nach.

**Folge für die Positionierung:** Nicht „wir haben NFC", sondern **„bei uns muss niemand
nachtragen"**. Zu prüfen im Pilotgespräch: *„Wie stempeln Ihre Lehrkräfte, wenn sie beim Schüler
zu Hause sind?"* Bestätigt D-009 und D-020.

Quellen: `play.google.com` (studio.cocreation.taptime), `timetac.com/de/nfc-tags-und-timetac`,
`timo24.de/nfc-zeiterfassung`, `jibble.io/help/how-to-use-jibbles-nfc-time-tracking-kiosk`.

---

## D-025 — Befund: Der Hebel ist Enge und Vertrieb, nicht Funktionsumfang

**Datum:** 27.08.2026 · **Technical Lead auf Frage des Product Owners** · **Kein Beschluss, ein Befund**

Zu Urlaubsanträgen, Controlling und Abrechnung: **Funktionen anzubauen ist der schwächste
Hebel.** Wettbewerber haben sie; auf Breite verliert ein Einzelgründer sicher.

- **Urlaub:** später, kein Verkaufsargument, aber ein Fass (Abwesenheitsarten, Resturlaub, Teilzeit)
- **Abrechnung: niemals selbst bauen.** Reguliert und haftungsbehaftet. Gebraucht wird der
  **Export**, der beim Steuerberater ohne Nacharbeit durchläuft — DATEV, Lexware
- **Controlling:** einziges der drei mit echter Zahlungsbereitschaft, aber erst nach dem Pilot

**Die drei wirklichen Hebel:** enger werden statt breiter (mobile Dienstleister mit wechselnden
Einsatzorten) · den **Monatsabschluss** zur Hauptsache machen, denn dort hängt Geld (D-020) ·
**Vertrieb ist der Engpass**, nicht Entwicklung — ein empfehlender Steuerberater ist mehr wert
als jede Funktion.

**Der unbequeme Teil:** Es gibt noch keinen zahlenden Kunden. Der wertvollste nächste Schritt
ist, den Pilotkunden nach dem Testmonat zahlen zu lassen — auch nur 20 € — weil sich ab dann
ändert, was wir über das Produkt lernen.

---

## D-026 — Befund: Der Administrator prüft sich selbst

**Datum:** 27.08.2026 · **Gefunden bei der Rolleninventur zu T-015b** · **Kein Beschluss, ein Befund**

`012:764` und `012:1071`: Nach der Administratorprüfung fehlt der Selbstausschluss. **Ein
Administrator kann seine eigene Arbeitszeit korrigieren und seine eigene Prüfung entscheiden.**
Bestand seit Migration 012, nicht durch T-015b entstanden.

ADR-0020 verlangt „niemals die eigene Arbeitszeit korrigieren, niemals die eigene Prüfung
entscheiden" — der Satz stand dort für die Standortleitung und wurde für den Administrator nie
umgesetzt.

**Warum das nicht einfach „ein Fehler zum Beheben" ist:** Verbietet man es, kann in einem Betrieb
mit **einem** Administrator dessen eigene vergessene Stempelung nie mehr korrigiert werden —
dieselbe Sackgasse wie bei D-022. Das Vier-Augen-Prinzip lässt sich nicht erzwingen, wo es nur
zwei Augen gibt.

**Entschieden von Tim am 26.08.2026: erlauben, aber kennzeichnen.** Der Administrator darf sich
selbst korrigieren und freigeben — jede Selbstkorrektur und jede Selbstfreigabe wird jedoch
ausdrücklich als solche markiert, trägt in den Export und erscheint in der Übersicht. Ein Prüfer
sieht ohne Nachfrage, wer sich selbst freigegeben hat.

**Warum so:** Das Vier-Augen-Prinzip lässt sich nicht erzwingen, wo es nur zwei Augen gibt. Ein
Verbot hätte den Pilotbetrieb sofort ausgesperrt. Dieselbe Linie wie D-014: markieren statt
verbieten — das System urteilt nicht, es macht sichtbar.

**Umsetzung in T-020**, nicht in T-015b.

---

## D-027 — Der Sitzungsvertrag wird versioniert, nicht aufgeweicht

**Datum:** 27.08.2026 · **Entschieden vom Technical Lead** · **Umsetzung:** T-015c

Die erweiterte Sitzungsantwort kommt als **`/v2/session`**. `/v1/session` bleibt unverändert,
bis das Admin-Web in T-015d gewechselt ist.

**Warum nicht den Parser tolerant machen:** Das Admin-Web weist unbekannte Felder ab. Das ist
eine bewusste Eigenschaft, keine Nachlässigkeit — sie wird nicht per Anweisung aufgeweicht. Ein
versionierter Endpunkt hält sie intakt, macht den Wechsel atomar und erlaubt, die Oberfläche
zurückzunehmen, ohne die Schnittstelle anzufassen.

**Zweite Festlegung — eine Quelle je Bereich.** Die Liste der offenen Bereiche wird **nicht** aus
einer einzigen Funktion abgeleitet. Jeder Bereich wird von **der Autorität** beantwortet, die
dort ohnehin entscheidet: Beschäftigte aus `has_membership_management_authority_v1`, Export,
Prüfungen, Arbeitszeiten und Einrichtung aus ihren eigenen bestehenden Prüfungen. Ein Bereich
ohne aufrufbare Autorität ist ein **Befund**, keine Einladung, eine zu erfinden.

**Warum:** Eine Liste, die einen Bereich als offen ausweist, ohne dessen echte Autorität gefragt
zu haben, ist eine zweite Wahrheit — genau das, was D-023 verhindern sollte.

---

## D-028 — Die Übersicht ist eine Zusammensetzung, kein Bereich
**Datum:** 27.08.2026 · **Entschieden vom Technical Lead** · **Grundlage:** Befund aus T-015c, D-027

Die Übersicht bekommt **kein** eigenes Merkmal in der Sitzung. Sie ist keine Ressource mit
eigener Autorität, sondern aus anderen Bereichen zusammengesetzt. Ein `overview_available` wäre
die von D-027 ausgeschlossene zweite Berechtigungswahrheit.

**Die Regel, allgemein:** Der Server benennt **Bereiche**. Zusammengesetzte Ansichten leiten sich
daraus ab und erfinden kein eigenes Recht. Eine Kachel wird nur gezeichnet, wenn ihr Bereich offensteht.
**Folge für T-015d:** Das Admin-Web lädt heute alle vier Projektionen ungefragt und zeichnet Abweisungen als Kachel mit `0` und Wiederholen-Knopf. T-015d lädt nur offene Bereiche und zeichnet nur geladene Daten.

---

## D-029 — Standorte stehen hinter einem eigenen Aufruf, nicht in der Sitzung

**Datum:** 27.08.2026 · **Entschieden vom Technical Lead** · **Befund aus T-015d** · **Umsetzung:** `T-015e`

`managementScope` trägt im Fall `organization` **keine** Standortliste und bekommt auch keine.
Ein Administrator mit eingeschalteten Standorten wählt den Heimatstandort einer Einladung aus
einem **eigenen, blätterbaren Aufruf**.

**Warum nicht in die Sitzung:** Die Antwort ist auf 256 KiB begrenzt. Gemessen in T-015d: sie
trägt **488** maximal lange Standortnamen, ab 489 nicht mehr. Eine Sitzung, die ab einer
bestimmten Betriebsgröße als „nicht verfügbar" gilt, ist ein Fehler, den niemand versteht. Der
Verwaltungsumfang einer Standortleitung bleibt in der Sitzung — er ist klein und begrenzt; die
Liste **aller** Standorte eines Betriebs ist es nicht.

**Sperre bis dahin:** Die Standort-Funktion darf in **keinem** Betrieb eingeschaltet werden,
bevor `T-015e` steht. Sonst kann ein Administrator niemanden mehr einladen — die Einladung
verlangt seit T-015b einen Heimatstandort, den die Oberfläche nicht anbieten kann.

**Aufgehoben am 28.08.2026 mit T-015e** — und zwar erst **nach dessen Auslieferung**. Solange die
Produktion den Stand nicht trägt, gilt die Sperre dort unverändert weiter.

---

## D-030 — Befund: Die Oberfläche wurde nie ausgeliefert

**Datum:** 27.08.2026 · **Gefunden vom Product Owner beim ersten Blick in die Produktion** · **Umsetzung:** `T-026`

`infrastructure/deploy` liefert **ausschließlich das Backend-Abbild** aus. Caddy bedient das
Admin-Web aus `/opt/taptime/admin-web` — einem Verzeichnis, das **kein Skript, keine CI und keine
Compose-Datei im Repository jemals beschreibt.** Dort liegt, was bei T-006 von Hand hinkopiert
wurde.

**Folge: T-017a und T-015d sind nie in Produktion angekommen.** Der Technical Lead hat beide als
„ausgeliefert" gemeldet, ohne zu prüfen, ob der Auslieferungsweg die Oberfläche mitnimmt. Der
Befund kam vom Product Owner, im ersten Bildschirm, an einem Text, den es im Quelltext nicht
mehr gibt.

**Dieselbe Ursache wie T-022:** ein Schritt, der nur in jemandes Händen existierte.

**Die Lehre, verbindlich:** Ein Deployment ist erst bewährt, wenn der Gesundheitstest die
ausgelieferte Version **belegt** — für Backend *und* Oberfläche. Ein Tor, das nur prüft, ob
etwas antwortet, hätte diesen Fehler nie gefunden. `T-026` schließt beides.

---

## D-031 — Dunkle Oberfläche als einziges Farbschema

**Datum:** 27.08.2026 · **Entschieden von Tim** · **Vorbereitet vom Technical Lead** · **Umsetzung:** `T-027`

Das Admin-Web und die App werden **dunkel**. Ein Farbschema, kein Umschalter. Grundlage sind die
Entwürfe vom 23.08.; das Farb- und Abstandsraster steht in `UI_Leitlinien.md`.

**Warum kein Umschalter:** Jede Farbe müsste zweimal stimmen und zweimal geprüft werden — und es
wäre genau die Art Entscheidung, die wir dem Nutzer abnehmen wollen (Vision).

**Preis, bewusst getragen:** In hellen Räumen ist ein dunkler Bildschirm schlechter lesbar. Und
ein Ausdruck braucht eigene Regeln — schwarze Schrift auf Weiß, kein Farbverlauf. Das gehört zu
`T-027`, nicht später.

**Was ausdrücklich NICHT entschieden ist:** Der **Inhalt** der Übersicht. Die Entwürfe zeigen
Kacheln wie „6 manuell erfasste Zeiten warten auf Freigabe" — das ist T-020 und T-023 und beruht
auf einer Vermutung des Technical Lead, nicht auf einer Aussage des Pilotbetriebs (D-020).
`T-027` ändert **nur das Aussehen**, keinen Inhalt.

---

## D-032 — Befund: Auch die Betriebsskripte werden nicht ausgeliefert

**Datum:** 27.08.2026 · **Gefunden durch die abgebrochene Generalprobe von T-026** · **Umsetzung:** `T-028`

Die auf dem Server installierte `taptime-restore-verify` erwartet `32/32` RLS-Tabellen; seit
Migration 019 sind es `37`. Das Repository ist seit T-015a richtig — die Datei kam nie dorthin.
Ebenso von Hand installiert und still alternd: `taptime-backup`, die Monitoring-Skripte, die
systemd-Einheiten und der Caddyfile. Derselbe Fall wie **D-030**, eine Schicht tiefer.

**Belegt, nicht gefolgert:** genau **ein** Fehlschlag, im Deploy selbst ausgegeben (27.08.,
zwischen 16:05 und 16:37 UTC). Letzte erfolgreiche Sicherung 16:05 UTC. Der wöchentliche Prüftimer
hatte seinen ersten Termin noch nicht (30.08., 03:35 UTC), der Tagesmonitor läuft erst am 28.08.
— eine Alarmierung war noch nicht fällig, sie ist nicht ausgeblieben.

**Die Probe brach vor Sicherung, Migration und Aktivierung ab.** Das Tor hat gehalten.

**Regel:** Was auf dem Server läuft, kommt aus einer versionierten Auslieferung.

---

## D-033 — Befund: Standorte lassen sich nicht anlegen, nicht zuweisen, nicht einschalten

**Datum:** 28.08.2026 · **Gefunden vor dem Schreiben von T-015e** · **Umsetzung:** `T-015e`

Migration 019 hat Tabellen, Auslöser und Berechtigungsregeln. Es gibt aber **keine Funktion, die
einen Standort anlegt**, keine, die einer bestehenden Zugehörigkeit einen Heimatstandort zuweist,
und keine, die eine Arbeits- oder Verwaltungszuweisung vergibt. Nur T-015b schreibt einen
Heimatstandort — und nur für **neue** Einladungen.

**Folge:** Die Funktion ist unerreichbar. Das Einschalten verlangt für **jede** aktive
Zugehörigkeit einen Heimatstandort, auch für den Administrator selbst. Den kann ihr niemand
geben. D-029 beschrieb das Loch als fehlende Auswahl — tatsächlich fehlt der ganze Weg.

**Ursache, benannt:** T-015a hat beschrieben, **was** ein Standort ist, und ausdrücklich verlangt,
dass sich nichts verhält. Niemand hat gefragt, **wie einer entsteht**. Vierter Befund dieser
Bauart in zwei Tagen (D-030, D-032, D-029, dieser). Gegenmaßnahme: neue Regel in `AGENTS.md`.

---

## D-034 · Befund: Ein gesperrtes Telefon kann nicht stempeln

28.08. — Die App startet beim Scannen von selbst; Tag-Dispatch ueber ACTION_TECH_DISCOVERED ist
gebaut (ADR-0017, DA5-T08). Android liefert bei gesperrtem oder dunklem Bildschirm aber
grundsaetzlich keine NFC-Tags an Apps aus. Keine Einstellung, kein Geraet, keine Version aendert
das — es ist eine Entscheidung von Google. „Gesperrt scannen, dann entsperren, Zeit laeuft" ist
von niemandem baubar. Unser Ablauf: entsperren, dranhalten, Zeit laeuft — drei Sekunden, kein
Menue. Die Alternative waere die Bezahlkarten-Technik mit einem Lesegeraet je Einsatzort, also
das Kiosk-Modell, das wir nach D-024 bewusst nicht bauen. Fuer den Vertrieb ist das die Antwort auf eine Frage, die jeder Kunde stellen wird.

---

## D-035 · Das Muster sagt, was wirklich passiert ist

29.08. — Ohne Netz weiss das Geraet noch nicht, ob aus dem Scan Beginn, Ende oder Pause wird.
Wurde der Scan abgelegt, hat er geklappt: das Fehlermuster waere gelogen und verleitet zum
zweiten Stempel, das Startmuster waere geraten. Dafuer gibt es ein fuenftes Muster „aufgenommen,
noch nicht bestaetigt“ — kurz, neutral in der Tonhoehe, hoerbar unfertig, nicht mit dem
Fehlermuster verwechselbar. Wurde der Scan nicht abgelegt, ist er fehlgeschlagen und bekommt das
Fehlermuster. Trifft die Entscheidung spaeter ein, gibt es keinen nachtraeglichen Impuls; der
aufgenommene Scan bleibt sichtbar, bis er bestaetigt oder abgelehnt ist.

---

## D-036 · Befund: Ein erfundener Testablauf hat einen Fehlschlag versteckt

29.08. — Die Rückmeldung ordnete jedem nicht aufgezählten Zustand das Fehlermuster zu. Der
Zustand `server_decision`, mit dem in der Produktion JEDER erfolgreiche Scan mit Netz endet, war
nicht aufgezählt: ein gelungenes Einstempeln haette 400 ms tief gebrummt. 1.320 gruene Tests
sahen das nicht, weil der Test eine Zustandsfolge nachspielte, die kein Produktionscode
veroeffentlicht. Daraus zwei Regeln: Eine Zuordnung ueber einen Vertragstyp wird vollstaendig
ausgeschrieben und endet an einem `never`-Zweig, nie an einem Auffangzweig mit Bedeutung. Und ein
Test ueber Zustandsfolgen faehrt die Folgen, die der Produktionscode wirklich veroeffentlicht.

---

## D-037 · Auf dem iPhone gehört die Bestätigung dazu

15.09. — iOS liest Tags im Hintergrund nur ueber einen NDEF-Datensatz mit Universal Link und
liefert die Daten erst, wenn die Person die Mitteilung antippt; bei gesperrtem Geraet wird vorher
zum Entsperren aufgefordert (Apple, Core NFC: „Adding Support for Background Tag Reading"). Auf
iOS ist es damit ein Tap plus eine Bestaetigung. Der Product Owner hat das ausdruecklich
akzeptiert: lieber ein Tap mehr als kein iPhone. „One Tap. One Decision." bleibt der Massstab;
die Bestaetigung ist die Ausnahme, die benannt wird statt verschwiegen. iOS ist ein festes Ziel,
kein Vielleicht.

---

## D-038 · Öffentliche Schlüssel dürfen ins Abbild, geheime nie

15.09. — Das Admin-Web braucht Supabase-Adresse und oeffentlichen
Anwendungsschluessel schon beim Bauen, weil Vite sie einbackt. Beide sind
oeffentlich: derselbe Schluessel steht bereits in eas.json im Repository und
geht an jedes Telefon. Sie duerfen deshalb Bauargumente sein. Ein Bauargument
landet aber in den Metadaten des Abbilds und ist fuer jeden lesbar, der es
zieht. Fuer den service-role-Schluessel und jedes andere Geheimnis ist dieser
Weg deshalb verboten — die gehoeren in Dateien mit Modus 0600 auf dem Server,
nie in ein Abbild, nie in argv. Fehlt einer der beiden oeffentlichen Werte,
bricht der Bau ab, statt eine startunfaehige App zu erzeugen.

---

## D-039 · Befund: Der pausierte Anmeldedienst sah aus wie ein falsches Passwort

15.09. — Supabase pausiert Gratis-Projekte nach sieben Tagen ohne
Aktivitaet. Heute traf es unser Projekt: Website und App konnten niemanden
mehr anmelden. Die Oberflaeche meldete dabei „E-Mail-Adresse oder Passwort
stimmen nicht", weil SupabaseMemoryAuth.signIn() einen booleschen Wert
liefert und jeden Fehlschlag darauf abbildet. Der Ausfall war also total und
die Erklaerung falsch — der Product Owner suchte sein Passwort, waehrend der
Dienst nicht lief. Zwei Folgen: Supabase Pro gehoert vor den ersten zahlenden
Kunden, und eine Anmeldung muss die Ursache nennen. Dritter Vorfall der
Bauart „ein Wahrheitswert kann keinen Grund tragen" nach D-023 und T-032.

---

## D-040 · Befund: Der lokale Speicher wurde nie angelegt

15.09. — Das Schema der verschluesselten Geraetedatenbank enthaelt einen
SQL-Syntaxfehler: in offline_lease_generations folgt nach einer Tabellen-Bedingung noch die
Spalte generation_state (OfflineCaptureDatabase.ts:1903). SQLite bricht mit „near
generation_state: syntax error" ab, die App faengt das als migration_failed ab und meldet
„Ausstehender Vorgang geschuetzt". Der Offline-Weg hat damit auf keinem Geraet je funktioniert;
ein Scan ohne Netz war nie moeglich. 1.323 gruene Tests sahen es nicht, weil sie gegen
MemoryOfflineDatabase und ein SQLite-Fake laufen. Regel daraus: Ein Schema gilt erst als
geprueft, wenn eine echte SQLite-Maschine es vollstaendig ausgefuehrt hat. Ein Fake, der
ungueltiges SQL annimmt, ist kein Test.

---

## D-041 · Befund: Die Aufstiegspfade der Geraetedatenbank sind unerreichbar

15.09. — Weil das V4-Schema nie fehlerfrei ausgefuehrt wurde (D-040), gibt es
auf keinem Geraet eine Datenbank der Staende v1, v2 oder v3. Die
Migrationsbloecke in OfflineCaptureDatabase.ts sind damit heute toter Code:
sie koennen nicht ausloesen und sind entsprechend nie gegen echte SQLite
gelaufen. Der neue Echttest deckt nur OFFLINE_SCHEMA_V4 ab. Das ist
vertretbar, solange kein Geraet einen aelteren Stand tragen kann — aber es
ist eine bewusste Luecke, keine Vollstaendigkeit. Vor der ersten
Schemaaenderung nach dem Pilotbetrieb muss entschieden werden: entweder die
Aufstiegspfade in denselben Echttest aufnehmen oder sie entfernen.

---

## D-042 · Befund: Die Kette traegt, der Weg der Vision nicht

15.09. — Erster vollstaendiger Geraetetest (T-033), SM-A336B, Android 15, APK 486ad76.
Zehn von elf Schritten bestanden: Tag einrichten, ein- und ausstempeln, Pause, Erfassung ohne
Netz samt Abgleich, Fehlerfall, Blindtest der fuenf Rueckmeldungsmuster, eigene Zeiten und die
Zeile in der CSV. Der Offline-Weg lief zum ersten Mal ueberhaupt, nach der Behebung aus D-040;
die drei kurzen Impulse fuer „aufgenommen" waren spuerbar unterscheidbar. Gescheitert ist allein
der Weg, fuer den das Produkt gebaut ist: bei geschlossener App fragt Android, welche App den
Scan nutzen soll, mit mehreren Kandidaten bei nur einer installierten App. „One Tap. One
Decision." ist auf Android heute nicht erfuellt.

---

## D-043 · Befund: Ein Test hat den Fehler beglaubigt

15.09. — Bei geschlossener App startete ein Tag Taptura, erzeugte aber keinen Stempel: die
Erfassung entsteht vor der Laufzeitinitialisierung und wird von der danach gesetzten
Authority-Grenze als zu alt verworfen (TapTimeNfcIngressModule.kt:23,
OfflineCaptureCoordinator.ts:243, DefaultProductMobileRuntime.ts:187).
NativeNfcIngress.test.ts:103 erwartete dieses Verhalten ausdruecklich und war gruen. Fuenfter
Vorfall dieser Bauart nach D-036. Regel daraus: Ein Test, der eine Erwartung festschreibt, muss
begruenden, WARUM sie richtig ist — sonst haelt er fest, was gerade passiert, statt was passieren
soll. Bei einer Sicherheitsgrenze gehoert diese Begruendung in den Test.

---

## D-044 · Eine Geraeteabnahme kommt nach dem Commit, nicht davor

16.09. — „Nicht committen vor APPROVED" liess sich bei Mobilaufgaben nicht
einhalten: ein APK entsteht nur aus einem Commit, und die Abnahme findet am
Geraet statt. Bei T-045 stand beides gleichzeitig im Auftrag. Aufloesung:
Wo die Abnahme nur am Geraet moeglich ist, heisst APPROVED „freigegeben zum
Committen und Bauen", und die Geraeteabnahme folgt danach. Scheitert sie,
wird gemeldet und zurueckgenommen oder nachgebessert — aber nicht aus einem
schmutzigen Arbeitsverzeichnis gebaut. Ein Abbild, das keinem Commit
entspricht, ist nicht nachvollziehbar und darf nie auf ein Geraet.

---

## D-045 · Befund: Eine strenge Pruefung ohne Nahttest bricht leise

16.09. — Der Bereich Einrichtung war unbenutzbar, sobald ein Pausen-Tag
existierte: das Backend liefert ihn als zugeordnet ohne Kunden
(AdminWriteSessionCoordinator.ts:763-776), der Parser im Admin-Web verlangt
fuer zugeordnete Tags einen Kunden (AdminWebApiClient.ts:786), und ein
einziger nicht lesbarer Tag verwirft die gesamte Projektion. Eingefuehrt mit
Migration 017, unbemerkt bis zum ersten Geraetetest. Der Client prueft
Antworten auf exakte Feldmengen — damit ist keine additive Aenderung
vertraeglich, und es gab keinen Test, der Backend-Antwort und Parser
gegeneinander haelt. Regel daraus: Wo zwei Seiten einen Vertrag teilen, muss
ein Test die Naht pruefen, nicht jede Seite nur sich selbst.

---

## D-046 · Der Arbeitstag wird in zwei Stufen freigegeben

16.09. — Ein Zeitdatensatz kennt heute nur started und stopped
(contracts.ts:86); eine Freigabe gibt es nicht. Sie wird eingefuehrt, je
Arbeitstag, in zwei Stufen: Der Beschaeftigte gibt seinen Tag frei, danach
Standortleitung oder Administrator. Ein Tag ohne Zeiten oder mit laufender
Erfassung ist nicht freigebbar, ebenso wenig einer mit offenem Prueffall.
Abgelehnt wird mit Begruendung, die der Beschaeftigte sieht. Freigegeben
heisst auf normalem Weg gesperrt; der Administrator kann wieder oeffnen, aber
nur mit Begruendung in der Korrekturhistorie. Die Benachrichtigung ist
zunaechst ein Zaehler in der Oberflaeche, keine Mail.

---

## D-047 · Pausen werden nicht gestempelt, sondern nach Gesetz abgezogen

16.09. — Der Pausen-Tag entfaellt; damit verschwinden ein Tag-Typ, eine
Scan-Art und ein Rueckmeldungsmuster aus dem Produkt. Stattdessen zieht das
System nach § 4 ArbZG ab: 30 Minuten bei mehr als sechs bis zu neun Stunden,
45 Minuten bei mehr als neun Stunden. Bei exakt neun Stunden sind es 30.
Abgezogen wird immer, auch wenn keine Luecke vorlag; der Beschaeftigte sieht
davon nichts. Im Datensatz steht dann aber ein Feld fuer den Abzug ohne
Luecke, und die CSV bekommt dafuer eine eigene Spalte. Der Abzug veraendert
die Scan-Aufzeichnung nicht — er ist eine berechnete Schicht darueber (D-014).

---

## D-048 · Befund: Niemand kann sich registrieren

16.09. — Der Anmeldeweg der App kennt nur signInWithPassword
(SupabaseEmailPasswordAuthAdapter.ts:31); ein signUp gibt es nicht. Und
/v1/employee-enrollment/redeem verlangt bereits ein gueltiges Zugangstoken —
der Beschaeftigte muss also schon angemeldet sein, bevor er die Einladung
einloesen kann. Ein Konto entsteht damit nur, wenn jemand es von Hand im
Supabase-Dashboard anlegt. Unbemerkt geblieben, weil alle bisherigen Konten
genau so entstanden sind. Dieselbe Bauart wie D-030 und D-033: gebaut, aber
nicht erreichbar — hier fehlte sogar der erste Schritt.

---

## D-049 · Der Server darf Konten anlegen — D-038 wird dafuer erweitert

16.09. — Bisher galt: der Supabase service-role-Schluessel verlaesst das Konto
des Product Owners nie. Das trug, solange das Backend Token nur prueft. Fuer
die Aufnahme von Beschaeftigten legt es kuenftig Konten an und loest die
Einladungsmail aus; dafuer braucht es den Schluessel. Die Folge wird benannt
statt verschwiegen: Wer den Produktionsserver hat, kann Konten im
Supabase-Projekt anlegen. Auflagen: ausschliesslich in /opt/taptime/.env,
Modus 0600, root-eigen, nie in einem Abbild, nie in einem Bauargument, nie in
argv — D-038 gilt unveraendert. Benutzt fuer genau eine Aufgabe, das
Einladen, und jede Verwendung wird protokolliert. Der Product Owner traegt
ihn selbst ein.

---

## D-050 · Der Universal Link braucht keine neue Domain

16.09. — Fuer Android genuegt jede Adresse auf dem Tag; das Vergleichsprojekt
frogs-zeiterfassung belegt das mit einem eigenen Schema. Fuer iOS verlangt
Apple einen https-Universal-Link auf einer Domain, die wir kontrollieren und
die Apple verifizieren kann; eigene Schemata akzeptiert Apple ausdruecklich
nicht. Eine solche Domain haben wir bereits: tb-infra.de. Das Tag-Format wird
deshalb auf einer Adresse unter tb-infra.de festgelegt, statt auf taptura.de
zu warten. Eine App darf mehrere Domains beanspruchen — kommt taptura.de
spaeter dazu, bleiben ausgegebene Tags gueltig und muessen nicht neu
beschrieben werden. Der Domainkauf blockiert damit weder T-043 noch T-030; er
entscheidet nur, wie das Produkt heisst.

---

## D-051 · Quittung folgt externer Archivierung · 16.09.2026 · Tim
**Entscheidung:** RPO 0 fuer bestaetigte WorkEvents bei einem Server- oder Datentraegerausfall;
RTO vier Stunden ab Alarm. Das Telefon loescht erst nach nachgewiesener externer Archivierung.
PostgreSQL erhaelt physische Basissicherungen und fortlaufend extern archiviertes WAL.
**Warum nicht Weg C:** Ein synchroner Standby koppelt Schreiben an einen zweiten Server und
vergroessert Failover, Failback und Ueberwachung, obwohl nur der Gruender den Betrieb beherrscht.
Weg C wird richtig, sobald eine weitere Person Stoerfaelle unabhaengig beherrschen kann.
**Betrieb:** Rueckstand folgt aus Archivbedarf und konfigurierter Taktung, nie aus einer Pruefzahl.
**Nachweis:** Zeitpunkt-Restore; unarchiviert bestaetigte Ereignisse bleiben auf dem Telefon.

---

## D-052 · Die Hand bestaetigt sofort, das Telefon loescht spaeter · 16.09.2026 · Tim
**Entscheidung:** Der Server gibt seine Entscheidung sofort zurueck; sie wird im selben Tap
gezeigt und gefuehlt. Die FIFO-Zeile verschwindet weiter erst nach Archivnachweis (D-051 gilt).
**Warum:** T-035 koppelte beides. Dadurch zeigte jeder gesunde Scan ein bis drei Minuten lang
"Sicher lokal gespeichert" statt "Arbeitszeit gestartet" — genau der Moment, fuer den es das
Produkt gibt.
**Warum es sicher bleibt:** Die Kopie auf dem Telefon bleibt liegen. Verliert der Server das
Ereignis vor der Archivierung, spielt das Telefon es nach der Wiederherstellung erneut ein. Die
gezeigte Entscheidung ist vorlaeufig, nie falsch. RPO bleibt 0.
**Fehler:** Die Vermischung stand in meiner Aufgabenbeschreibung zu T-035, nicht im Code.

---

## D-053 · Der eingefrorene Pruefapparat wird zurueckgebaut · 17.09.2026 · Tim
**Entscheidung:** `apps/synthetic-android-e2e`, die DA5-Auslaeufer unter `apps/mobile` und der
`backend-b1-spike` werden aus dem aktiven Projekt entfernt, einschliesslich Bauanbindung und
CI-Job. Rund 70.000 Zeilen Hilfs- und Testcode.
**Warum D-001s "Kein Rueckbau noetig" falsch war:** Einfrieren hat den Apparat aus einem CI-Pfad
genommen, nicht aus dem Projekt. `build --workspaces` baut ihn weiter, die Mobile-Testauswahl
fuehrt seine Tests weiter aus, und jede kuenftige Aenderung muss ihn mitschleppen.
**Was verloren geht:** Ein historisches Pruefverfahren, sofort ausfuehrbar. Keine Produktfunktion.
Die Geschichte bleibt in Git.
**Grenze:** Die produktive Android-Baustrecke fuer die APK bleibt. Sie ist kein Teil des Apparats.

---

## D-054 · D-014s Anwesenheitsbehauptung wird zurueckgenommen · 17.09.2026 · Tim
**Korrektur:** D-014 sagt "Wer ihn scannt, war koerperlich dort". Das folgt aus dem umgesetzten
UID-Modell nicht. ADR-0009 sagt selbst, dass die UID kopierbar ist und weder Anwesenheit noch
Echtheit beweist. Die Entscheidungen sind append-only; D-014 bleibt stehen, diese Zeile begrenzt
seinen Anspruch.
**Was bleibt:** NFC als Bedienweg ist unberuehrt. Ein Tag am Ort ist der schnellste Ausloeser,
den es gibt, und genau dafuer ist er da.
**Was nicht bleibt:** Die Zusicherung, erfasste Zeit sei ein Anwesenheitsnachweis. Sie darf in
keinem Verkaufstext, keinem Angebot und keiner Auftragsverarbeitung stehen.
**Offen fuer den Product Owner:** Ob das Produkt einen echten Anwesenheitsnachweis braucht.

---

## D-055 · "Vorlaeufig, nie falsch" wird zurueckgenommen · 17.09.2026 · Tim
**Befund:** Der in T-052 geforderte Nachweis an echtem PostgreSQL ist gescheitert. Beim Restore
auf den letzten Archivpunkt kann eine erst danach ausgestellte Lease fehlen; das erhaltene
Telefonereignis wird dann mit `lease_binding_conflict` abgewiesen, obwohl der Server denselben
Start zuvor bestaetigt hatte.
**Was gilt weiter:** Die sofort gezeigte Entscheidung bleibt richtig, und das Ereignis geht nicht
verloren — es liegt auf dem Telefon, der Konflikt ist sichtbar, nicht still.
**Was nicht mehr gilt:** Die Zusage, dass sich die Entscheidung nach einem Wiederanlauf von
selbst wieder einstellt. Bis T-055 ist sie keine Betriebszusage.
**Eiserne Grenze:** Niemals eine neue Lease-ID in erhaltene Evidenz schreiben. Das faelschte
Herkunft, um eine Statistik zu retten.
**Fehler:** Die Zusage stand in meiner Formulierung von D-052, nicht im Code.

---

## D-056 · Eine Zeitzone: Europe/Berlin · 17.09.2026 · Tim
**Entscheidung:** Alle fachlichen Zeitgrenzen — Monat, Tag, Exportfenster, Anzeige — gelten in
`Europe/Berlin`. Die Zone ist eine benannte Konstante an genau einer Stelle in `packages/core`,
von Backend und Web gemeinsam benutzt. Kein Datenbankfeld, keine Migration.
**Warum:** Der Markt ist Mitteleuropa; jedes Nachbarland ausser UK und Portugal liegt in derselben
Zone. Ein Feld, das heute niemand anders belegt, ist Vorratsbau — die Lehre aus dem Audit.
**Was es ersetzt:** Die Browser-Zeitzone im Admin-Web. Ein Lohnbuchhalter im Urlaub sieht
dieselben Zahlen wie am Schreibtisch; Bildschirm und CSV stimmen ueberein.
**Rueckweg:** Braucht ein Kunde eine andere Zone, wird die Konstante ein Feld mit Standardwert.
Eine Migration, kein Umbau.

---

## D-057 · Mails verschickt Supabase ueber Brevo, nicht unser Backend · 17.09.2026 · Tim
**Entscheidung:** Supabase bekommt Brevo als eigenen SMTP-Versand (Custom SMTP). Einladung,
Passwort-Zuruecksetzung und alle kuenftigen Anmelde-Mails laufen damit ueber Brevo, ohne dass
unser Backend eine Zeile Mailcode enthaelt. Vorlagen werden im Supabase-Dashboard gepflegt.
**Warum:** Die Zwei-Mails-pro-Stunde-Grenze von Supabase gilt nur fuer den eingebauten Versand.
Eigener Mailcode im Backend haette die Zuruecksetzung aus T-009 nicht mitgeheilt; so heilt sie
mit. Weniger Code, ein Weg, die Lehre aus dem Audit.
**Zwei Geheimnisse, zwei Orte:** Der Brevo-SMTP-Schluessel liegt im Supabase-Dashboard und nie
auf unserem Server. Der service-role-Schluessel (D-049) liegt in `/opt/taptime/.env` und nie im
Dashboard-Umfeld. Beide traegt der Product Owner selbst ein.

---

## D-058 · Das Handy ist fuer alle Rollen das Werkzeug, die Navigation folgt der Rolle · 18.09.2026 · Tim
**Entscheidung:** Die App beginnt bei jeder Rolle mit *Erfassen*. Mitarbeiter: Erfassen, Manuell,
Meine Zeiten. Administrator und Standortleitung: Erfassen, Manuell, Mitarbeiter, Tags.
Der Abgleich ist kein Reiter, sondern ein Statuspunkt oben rechts (mint: alles bestaetigt,
bernstein mit Zahl: etwas wartet), der die Abgleich-Seite oeffnet. „NFC-Einrichtung" heisst Tags.
Der Moment nach dem Tap ist ein eigener Bildschirm: Entscheidung, Uhrzeit, Ziel, „vom Server
bestaetigt", dann sofort wieder bereit; ohne Netz dieselbe Szene in Bernstein mit „wird nachgereicht".
**Massstab:** der klickbare Entwurf vom 18.09. (ADO/01_Architecture/Mobile_Entwurf) und die
Scan-Animation des Vergleichsprojekts frogs-zeiterfassung. Farben bleiben die heutigen Tokens.
**Warum:** Der Product Owner will die App vor der naechsten APK fertig sehen; ein Handy, das
Fuehrungskraefte nicht benutzen, ist fuer einen Fuenf-Personen-Betrieb keine Fuehrung.

---

## D-059 · Standortleitung ist Administrator im eigenen Standort · 18.09.2026 · Tim
**Entscheidung:** Eine Standortleitung darf im eigenen Standort alles, was ein Administrator darf:
Mitarbeiter einladen, sehen, pruefen, Tags zuordnen. Sie darf keine Standortleitungen und keine
Administratoren anlegen und sieht keinen anderen Standort. Ein Betrieb mit einem Standort merkt
den Unterschied nur an der Rollenauswahl.
**Was es ersetzt:** T-046 gab der Standortleitung Lesen und Pruefen im eigenen Standort; Einladen
(T-047) und Tag-Zuordnung blieben Administratoren vorbehalten. Beides wird auf den Standort
begrenzt geoeffnet — in der Datenbank (RLS, SECURITY DEFINER), nicht nur in der Oberflaeche.
**Grenze:** Mandantentrennung und Standortgrenze brauchen den Rotnachweis ueber die Grenze hinweg
und ein unabhaengiges Review; die Oberflaeche zeigt nur, was die Datenbank erlaubt.

---

## D-060 · Das Web gehoert allen Rollen und spricht dieselbe Sprache wie die App · 18.09.2026 · Tim
**Entscheidung:** Das Admin-Web bekommt die Gestaltung der App (Tokens, Manrope, Kacheln, Karten)
in der Sie-Form. Administrator: Uebersicht, Beschaeftigte, Pruefungen, Einrichtung, Lohnexport.
Standortleitung: dasselbe fuer den eigenen Standort (D-059). Mitarbeiter bekommen erstmals einen
Web-Zugang: Meine Zeiten und Manuell erfassen, sonst nichts. Die Uebersicht zeigt zuerst, was
laeuft und was eine Entscheidung braucht; die Entscheidung steht am Fall, nicht in einem Formular.
**Massstab:** der Entwurf vom 18.09. (ADO/01_Architecture/Web_Entwurf). Er ersetzt die Reiter-
Beschreibung in T-049; die Einzelbefunde dort bleiben.
**Warum:** Eine Oberflaeche aus einem Guss ist billiger zu bauen und zu erklaeren als zwei; ein
Mitarbeiter ohne Web-Zugang muss fuer jede Frage zur Standortleitung. Reihenfolge: nach T-058.

---

## D-061 · Die Tag-Adresse: tb-infra.de zum Testen, die offizielle Domain vor dem ersten Pilot-Tag · 18.09.2026 · Tim
**Entscheidung:** Auf die Tags wird eine NDEF-URI `https://<Host>/tag` geschrieben (T-043). Bis zum
Pilot ist der Host `tb-infra.de`. Vor dem ersten Tag beim Pilotkunden legt der Product Owner die
offizielle Domain fest und sichert sie (INWX); danach werden neue Tags mit ihr beschrieben.
**Bauweise:** Die Hostliste steht an genau einer Stelle in der App; Manifest und App lesen sie
gemeinsam, und die App nimmt mehrere Hosts an. Tags werden nicht schreibgeschuetzt. So bleibt die
Einbahnstrasse aus D-037 vermeidbar: Ein Domainwechsel ergaenzt einen Host, statt jeden Tag zu
entwerten. Die Tag-Identitaet bleibt die UID-Evidenz; die URI ist nur der Android-Dispatch.
**Grenze:** iOS braucht spaeter einen von Apple verifizierten https-Host (D-037) — jeder eigene
Host erfuellt das, tb-infra.de eingeschlossen.

---

## D-062 · Fremde Zeiten liest ein Zugang, den Handy und Web teilen · 18.09.2026 · Claude (TL), bestaetigt Tim
**Entscheidung:** Die Zeiten einer anderen Person liest genau ein neuer Serverzugang
(`read_managed_person_time_v1`, Migration 028), begrenzt durch
`has_membership_management_authority_v1`: Administrator im Betrieb, Standortleitung in ihrem
Standort. Seine Antwortform ist die der eigenen Zeiten, damit Handy-Kalender (T-059) und
Web-Personenseite (T-049) dieselben Bausteine benutzen. Dazu eine Zusammenfassung der
laufenden Buchungen je Umfang fuer die Kachel „x / y gerade aktiv".
**Warum:** Heute liest fremde Zeiten nur der administrator-only, betriebsweite Pruefweg
(`read_effective_time_records_v2`); fuer eine Standortleitung gibt es keinen. Zwei getrennte
Loesungen fuer Handy und Web waeren zwei Mandantengrenzen zum Pruefen statt einer.
**Grenze:** Kein Lesen ueber den eigenen Umfang hinaus, Fenster wie 025 begrenzt, keine
Personendaten in Fehlermeldungen; Rotnachweis ueber die Standortgrenze und ein zweiter Betrieb.

---

## D-063 · Der Pilot laeuft ueber zwei Monate; die Tagesfreigabe kommt zum zweiten · 18.09.2026 · Tim
**Entscheidung:** Monat 1 laeuft ohne Tagesfreigabe: Tippen, Zeiten, CSV und eine bewiesene
Wiederherstellung im echten Betrieb. Waehrend Monat 1 werden T-048 (Freigabe, Backend) und
T-050 (Pausenabzug) gebaut und zu Monat 2 zugeschaltet; der Pilotkunde probiert die Freigabe
dann real aus. Den Abschluss von Monat 1 macht der Product Owner selbst ueber die CSV.
**Warum:** Freigegeben heisst gesperrt (D-046) — eine falsche Regel im ersten Monat blockiert
die Lohnabrechnung eines echten Betriebs. Ausserdem aendert T-050 die Stunden je Tag; wer
vorher freigibt, gibt eine Zahl frei, die das System neu rechnet. Zugleich laesst sich am
Schreibtisch nicht beurteilen, ob Menschen ihren Tag abends freigeben — das sagt nur ein
echter Betrieb. Zwei Monate loesen beides.
**Grenze:** Vor dem Zuschalten wird der Pilotkunde gefragt; die Freigabe gilt erst ab einem
vereinbarten Stichtag, nie rueckwirkend fuer schon abgerechnete Tage.

---

## D-064 · Pruefen im eigenen Standort kommt mit T-062, nicht mit dem Web · 18.09.2026 · Claude (TL), bestaetigt Tim
**Entscheidung:** D-059 bleibt unveraendert gueltig — eine Standortleitung darf im eigenen
Standort auch pruefen. Gebaut wird das als eigene Aufgabe **T-062** (serverseitige Autoritaet
mit Standortgrenze, nach dem Muster von T-060), terminiert in Pilotmonat 1 neben T-048 und
T-050. T-049 aendert keine Pruefautoritaet und zeigt den Bereich weiterhin nach dem, was die
Sitzung nennt.
**Warum:** Eine Berechtigungsaenderung gehoert nicht in eine Oberflaechenaufgabe; sie braucht
Rotnachweise ueber die Standortgrenze und ein eigenes Review. Ausserdem sind Standorte
standardmaessig ausgeschaltet (Migration 019) — ohne Standorte gibt es keine Standortleitung,
und der Pilotbetrieb startet mit Administrator und Mitarbeitern. Der Bereich erscheint im Web
von selbst, sobald T-062 ihn oeffnet.
**Grenze:** Wird im Pilotbetrieb doch eine Standortleitung gebraucht, rueckt T-062 vor den
Pilotstart; die Reihenfolge ist eine Entscheidung des Product Owners, nicht des Technical Lead.

---

## D-065 · Zeitbudget der Archivierung und Abholtakt · 20.09.2026 · Claude (TL)
**Entscheidung:** Der ungünstigste Weg vom Tap bis zum bestätigten externen Archivnachweis
muss unter **70 %** des Alarmfensters bleiben (`WAL_ARCHIVE_INTERVAL_SECONDS *
WAL_ARCHIVE_MISSED_CYCLES`). Erreicht wird das über zwei Schrauben: `archive_timeout=15s` in
beiden Compose-Dateien und ein zusätzlicher Spool-Durchlauf des Archivierers je halber Pause.
Gemessen: 58,7 s = 48,9 %.
**Warum:** Das Fenster und der Konfigurationswert sind Betriebsversprechen; an ihnen wird nicht
gedreht, um eine Rechnung passend zu machen. Eine feste Reserve macht Messungen entscheidbar.
**Grenze:** Der Konfigurationswert bleibt die gesamte Pause zwischen zwei vollen Durchläufen;
das Alarmfenster wird weiter unverändert aus Intervall mal verpassten Zyklen berechnet.

---

## D-066 · Kein archive_timeout; die Sicherung pausiert die Archivierung begrenzt · 21.09.2026 · Claude (TL)
**Entscheidung:** Berichtigt D-065. `archive_timeout` entfällt wieder; den Segmentwechsel
fordert der Archivierer selbst an, in jedem Durchlauf, sobald eine offene Anforderung im noch
offenen Segment liegt. Die 70-%-Regel bleibt. Neu: Während der Basissicherung ruht die
Archivierung gewollt; der Wächter zählt ab dem späteren von Anforderung und Sicherungsende und
alarmiert, wenn eine Sicherung länger als zehn Minuten läuft oder wartet.
**Warum:** `archive_timeout` ließ den Archivierer seine eigenen Quittungen archivieren, rund
200 Archive je Stunde ohne Taps; die Durchläufe wuchsen auf Stunden (Journal 20./21.09.).
**Grenze:** Eine Messung gilt erst, wenn sie auch den stundenlangen Leerlauf abdeckt.

---

## D-067 · Zeit nachtragen und Kommentar · 21.09.2026 · Tim (PO), vorbereitet Claude (TL)
**Entscheidung:** Ein Mitarbeiter trägt Zeiten nach (Arbeitsziel, Datum, von–bis, optional
Kommentar), im laufenden Monat und im Vormonat. Nachgetragenes zählt sofort und ist überall
als „nachgetragen" markiert; Administrator und Standortleitung sehen es und korrigieren mit
Grund. Beide dürfen ohne Zeitgrenze nachtragen, immer mit Grund. Jeder Zeiteintrag kann einen
Kommentar des Mitarbeiters tragen; frühere Fassungen bleiben erhalten; der Kommentar steht im
Export. Kommt vor dem Pilotstart (T-066).
**Warum:** Ein vergessener Tag ist heute von niemandem reparierbar. Der Tap bleibt der
Normalfall; alles andere ist sichtbar die Ausnahme.

---

## D-068 · Betreiber-Bereich vor dem Pilot · 21.09.2026 · Tim (PO), vorbereitet Claude (TL)
**Entscheidung:** Vor dem Pilot entsteht ein Betreiber-Bereich über allen Betrieben: Betrieb
anlegen samt Einladung des ersten Administrators, Betrieb pausieren, Übersicht über alle
Betriebe. Getrennt vom Kunden-Web, eigene Autorität (keine Rolle innerhalb eines Betriebs),
zweiter Faktor, jede Aktion protokolliert.
**Grenze:** Der Betreiber sieht über einen Betrieb (Status, Zahlen, letzte Aktivität,
Betriebszustand), nie hinein: keine Namen, keine Arbeitszeiten von Mitarbeitern der Kunden.
**Warum:** Einen Kunden als eigenen Betrieb anzulegen geht heute nur mit dem C3B-Werkzeug
`taptime-bootstrap`, das in keinem Produktionsabbild steckt und keine aktuelle Anleitung hat.

---

## D-069 · Administrator und Standortleitung ändern jeden Zeiteintrag · 21.09.2026 · Tim (PO)
**Entscheidung:** Ergänzt D-067. Der Administrator (ganzer Betrieb) und die Standortleitung
(eigener Standort) ändern jeden Zeiteintrag jedes Mitarbeiters in ihrem Umfang, nicht nur
Nachgetragenes — append-only, immer mit Grund. Der Administrator kann das heute im Web (DA3);
Standortleitung und App folgen mit T-062.
**Grenze (TL):** Das Original bleibt erhalten, und der Mitarbeiter sieht an seinem Eintrag,
dass, wann und warum geändert wurde.

---

## D-070 · Nachgetragene Zeit ist kein WorkEvent · 21.09.2026 · Claude (TL)
**Entscheidung:** Ein nachgetragener Eintrag entsteht als Revision 1 eines neuen Zeiteintrags
ohne kanonischen Eintrag, mit dauerhaft gespeicherter Herkunft „nachgetragen". Er durchläuft
weder Trigger noch WorkEvent noch Business Engine.
**Warum:** Der Weg `Trigger → WorkEvent → Engine → TimeEntry` beschreibt, was in dem Moment
geschah, in dem es geschah. Eine Zeit, die jemand später aufschreibt, ist eine andere Art von
Beleg und muss als solche erkennbar bleiben — in App, Web und Export. Das Modell trägt solche
Einträge schon (Migration 012/013); sie bekommen nur ihre eigene Herkunft.
**Grenze:** Nachgetragenes überschneidet sich nie mit einem anderen wirksamen Eintrag derselben
Person und liegt nie in der Zukunft.

---

## D-071 · Ändern heißt abgeschlossene Einträge ändern · 21.09.2026 · Claude (TL)
**Entscheidung:** Präzisiert D-069. Administrator und Standortleitung ändern abgeschlossene
Einträge; ein laufender Eintrag wird zuerst beendet (Tap oder von Hand), dann korrigiert.
Dass die Verwaltung eine laufende Zeit selbst beendet, ist eine Änderung am Lebenszyklus und
eine eigene Aufgabe (T-069). Überschneidungen, die nach dem Nachtragen entstehen, werden
markiert, nicht gesperrt.
**Warum:** Die bestehende Korrektur und die Leser der Engine kennen nur geschlossene
Revisionen; ein laufender Eintrag hat seine Wahrheit im Lebenszyklus, nicht in einer Revision.


## D-072 · Der Archivierer ruht billig, der Wächter lässt nach der Sicherung Luft · 22.09.2026 · Claude (TL)
Ein Durchlauf ohne Arbeit fragt die Storage Box nicht: nur Datenbank und Spool. Den Vollabgleich
(Archivliste, Basis, Lückenprüfung) macht er, sobald Arbeit ansteht, sonst höchstens alle 15 Minuten.
Der Wächter behält 120 Sekunden für Herzschlag und Datenalter; nach dem Ende einer Sicherung
bekommt das Nachholen einmalig bis zu fünf Minuten. Jede Journalzeile nennt die Dauer je Phase.
**Warum:** Am 22.09. dauerte ein Leerlauf-Durchlauf 67–68 s bei 120 s Alarmfenster; jede Verzögerung
der Storage Box löste über 20 Alarme aus, obwohl nichts fehlte (08:13 Nachholen nach Sicherung: 451 s).

## D-073 · Die Verwaltung beendet eine laufende Zeit als WorkEvent · 22.09.2026 · Claude (TL)
Der Administrator beendet die laufende Zeit eines Mitarbeiters mit Endzeit und Grund. Das ist ein
WorkEvent der Quelle „Verwaltung" im Namen des Mitarbeiters; die Engine entscheidet wie bei jedem
Tap (Stopp, `stopped_via='administration'`). Endzeit nach Beginn, nicht in der Zukunft, höchstens
24 h nach Beginn. Ein Gerätetrigger derselben Person, der danach eintrifft und zeitlich vor der
Aktion der Verwaltung liegt, erzeugt keinen Eintrag, sondern einen Prüffall. Standortleitung mit T-062.
**Warum:** Ein Weg durch die Engine hält die Kette Trigger → WorkEvent → Engine → TimeEntry; ein
spät eintreffender Offline-Tap war als Stopp gemeint und darf nicht still eine neue Zeit starten.

## D-074 · Betreiber sind keine Mitglieder und melden sich nur mit zweitem Faktor an · 22.09.2026 · Claude (TL)
Betreiber sind eigene Supabase-Konten ohne Mitgliedschaft in einem Betrieb; beides schließt die
Datenbank gegenseitig aus. Freigeschaltet wird nur als root auf dem Server (`taptime-operator-grant`),
nie über HTTP. Jede Betreiber-Route außer der Sitzungsabfrage verlangt `aal2` (TOTP). Eigene Adresse
`betreiber.tb-infra.de`, eigene App, eigenes Protokoll; Caddy leitet `/v1/operator/*` nur dort weiter.
Betreiber-Funktionen liefern Zählungen, nie Namen, E-Mails oder einzelne Zeiten (D-068).
**Warum:** Wer alle Betriebe sieht, braucht eine stärkere Anmeldung als jeder Kunde und darf
nicht zugleich in einen Betrieb hineinschauen können. Entwurf: `ADO/01_Architecture/Betreiber_Entwurf`.

## D-075 · Pausieren sperrt den Zugang, nicht die Daten · 22.09.2026 · Claude (TL)
Ein pausierter Betrieb erhält an der zentralen Auflösung (`resolve_request_actor`/`lock_request_actor`)
`organization_paused`; App und Web zeigen „Ihr Betrieb ist pausiert". Nichts wird gelöscht,
Offline-Taps bleiben auf dem Gerät und werden nach dem Fortsetzen normal abgeglichen. Pausieren und
Fortsetzen nur mit Grund, beides im Betreiber-Protokoll.
**Warum:** Pausieren ist eine vertragliche Maßnahme; sie muss vollständig umkehrbar sein.

## D-076 · Verwaltungsstopp bei offener Pause und kurzer Endzeit · 22.09.2026 · Claude (TL)
Präzisiert D-073 nach dem Befund von T-069. Läuft beim Beenden durch die Verwaltung eine Pause, schließt
dasselbe WorkEvent erst die Pause, dann die Zeit, beide zur gewählten Endzeit. Die Endzeit darf nicht
vor der letzten Pausengrenze liegen (sonst Abweisung; früher geht danach über die Korrektur). Das
Duplikatfenster von fünf Sekunden gilt nur für Gerätetrigger, nie für die Verwaltung.
**Warum:** Wer die Pause vergisst, vergisst meist auch den Stopp; genau dann muss die Verwaltung
beenden können. Das Duplikatfenster schützt vor doppeltem Scannen, nicht vor bewussten Eingaben.

## D-077 · Alte Apps sehen einen Verwaltungsstopp als „manuell" · 22.09.2026 · Claude (TL)
Gespeichert wird die wahre Herkunft `administration`. Wer keine neue Version aushandelt (ältere APKs),
bekommt `manual` und beim späten Gerätetrigger den bestehenden allgemeinen Prüfgrund; das Format
bleibt bytegleich. `time-details.v2` ist noch nicht ausgeliefert und trägt die neue Herkunft samt
Marke „Beendet durch Verwaltung". Das Admin-Web wird mit dem Server ausgeliefert und zeigt alles.
**Warum:** Ein unbekannter Wert ließe den Kalender alter Apps nicht mehr laden. „Manuell" ist aus Sicht
des Mitarbeiters wahr (nicht per Tag beendet); die volle Wahrheit steht in Daten, Audit und neuen Clients.

## D-078 · Auch der Verwaltungsstopp wird erst nach externer Archivierung bestätigt · 22.09.2026 · Claude (TL)
Der Verwaltungsstopp (D-073) ist ein WorkEvent ohne Gerätekopie; D-051 gilt ohne Ausnahme. Der Server
registriert nach dem COMMIT den Archivbedarf, gebunden an Befehl, WorkEvent und Zielperson. Die
Oberfläche meldet „Gespeichert" erst bei externem Archivnachweis, vorher „Wird gesichert …"; die
Wiederholung mit derselben Befehlskennung ist idempotent. Nachtragen und Korrektur (kein WorkEvent,
D-070) bleiben vorerst ohne diesen Nachweis; offen als P2 bis T-016.
**Warum:** Die D-052-Ausnahme trägt nur, weil das Telefon eine Kopie behält. Die Verwaltung hat keine.

## D-079 · Der Betreiber-Zugang zur Datenbank wird erzeugt, nicht verwahrt · 22.09.2026 · Claude (TL)
Der Betreiber-Bereich bekommt ein eigenes Datenbank-Login (`taptime_operator_runtime`, nur Mitglied von
`taptime_platform_operator`). Sein Passwort erzeugt ein Root-Werkzeug auf dem Server im Prozess, setzt es in
Datenbank und `/opt/taptime/.env` (0600) und zeigt es nie an. Es ist jederzeit neu erzeugbar (`--rotate`),
deshalb muss es nicht gesondert verwahrt werden; nach einer Wiederherstellung läuft das Werkzeug erneut.
Fehlt die Angabe, antworten die Betreiber-Routen `503 operator_not_configured`, alles andere läuft normal.
**Warum:** Ein Laufzeit-Login schützt keine Daten wie die Borg-Passphrase; was jederzeit neu entstehen kann,
braucht keinen zweiten Aufbewahrungsort und kann nicht über Chat oder Screenshot auslaufen.

## D-080 · Pausieren gilt auch für den Offline-Abgleich · 22.09.2026 · Claude (TL)
Ergänzt D-075 nach dem Befund von T-068a: Auch `lock_offline_active_actor_v1` und
`lock_offline_historical_actor_v1` weisen einen pausierten Betrieb ab; bei aktivem Betrieb bleibt ihr
Verhalten unverändert, einschließlich entzogener Mitgliedschaften im historischen Weg. Die Antwort ist
dieselbe wie überall (`organization_paused`) und gilt als vorübergehend: Kein Gerät darf deswegen
etwas aus seiner Warteschlange löschen — auch ältere APKs nicht; das ist nachzuweisen.
**Warum:** Ein pausierter Betrieb darf keine neuen Buchungen aufnehmen, egal über welchen Weg.
Die Taps der Mitarbeiter bleiben auf dem Gerät und kommen nach dem Fortsetzen vollständig an.

## D-081 · Das iPhone kommt in zwei Stufen · 23.09.2026 · Claude (TL), auf Wunsch Tim (PO)
Stufe 1 vor dem Pilot (T-072): Die App läuft auf dem iPhone; gescannt wird in der offenen App über eine
Core-NFC-Sitzung, die die Seriennummer des Tags liest — dieselbe Identität wie auf Android, ohne Umbau an
Server, Datenmodell oder Tags. Stufe 2 nach dem Pilot (T-073): Tippen ohne geöffnete App nach D-037;
das braucht eine eigene Adresse je Tag, weil iOS im Hintergrund nur die Adresse liefert, nie die
Seriennummer (Widerspruch zu D-061 „Identität ist die UID" wird dort gelöst).
**Warum:** Stufe 1 ist der kürzeste Weg aufs iPhone und ändert nichts, was Android trägt. Stufe 2
berührt die Tag-Identität und gehört nicht in die Woche vor dem ersten Kunden.

## D-082 · Die iPhone-Uhr erfüllt denselben Vertrag, im Zweifel zur Prüfung · 23.09.2026 · Claude (TL)
iOS liefert keine Bootzählung wie Android. Das iOS-Uhrmodul bildet `bootMarker` so: Beim ersten Sample
eine zufällige Kennung erzeugen und mit Bootzeit (`kern.boottime`) und fortlaufender Uhr
(`mach_continuous_time`, zählt im Schlaf weiter) nativ speichern. Dieselbe Kennung gilt weiter, solange
die Bootzeit höchstens um eine Toleranz abweicht (höchstens 120 s und immer kleiner als die zuletzt
gesehene Laufzeit) und die fortlaufende Uhr nicht zurückspringt; sonst neue Kennung. App-Neustart behält
sie, Geräte-Neustart wechselt sie, eine Änderung der Uhrzeit über die Toleranz wechselt sie ebenfalls.
Folge ist das bestehende Verhalten: Erfassungen landen als `review_only` in der Prüfung, nie verloren.
**Warum:** Kein Fehlalarm darf eine falsche Zeit als geprüft ausgeben; ein Fehlalarm zur Prüfung ist
hinnehmbar. Die Offline-Zusage für Mitarbeiter bleibt unverändert, nur die Quelle ist plattformeigen.

## D-083 · Die Startseite geht zuerst hinter einem Passwort online · 23.09.2026 · Tim (PO), vorbereitet vom TL
Die Startseite (T-031) läuft vorerst unter `tb-infra.de` hinter Benutzername und Passwort, die Tim an
Interessenten gibt. Öffentlich wird sie erst mit Impressum, Datenschutzhinweisen, Anfrage-Adresse und
Pilotbedingungen (T-031b). Frei erreichbar ist nur `/tag` als Hilfeseite für Tags, die außerhalb der App
angetippt werden. Keine Cookies, kein Tracking, keine fremden Server (Schriften selbst ausgeliefert),
`noindex` bis Name und Domain feststehen. Schwerpunkt ist NFC („One Tap. One Decision.“); die manuelle
Erfassung für Büro und Ausnahmen wird gezeigt, eine Freigabe (D-014) wird nicht versprochen.
**Warum:** Eine öffentliche Seite braucht Impressum und Datenschutzhinweise (§ 5 DDG, Art. 13 DSGVO); hinter
einem Passwort können Pilot-Interessenten sie schon jetzt sehen, ohne private Anschrift und Abmahnrisiko.

## D-085 · Caddy hat einen eigenen Rückweg, unabhängig vom Archivvertrag · 23.09.2026 · Claude (TL)
Befund T-031: Der Deploy erneuert den gemeinsamen Caddy; bei aktivem Archivvertrag gibt es danach keinen
automatischen Rückweg — auch nicht für Caddy, dessen Konfiguration mit dem Archiv nichts zu tun hat. Ab jetzt
prüft der Controller neue Caddy-Konfiguration vorab mit denselben Einbindungen wie im Betrieb, sichert vor dem
Umschalten die laufende Konfiguration und stellt sie wieder her, wenn api, admin oder betreiber danach nicht wie
erwartet antworten — unabhängig vom Archivvertrag; der Deploy endet dann mit Fehler. Das Backend bleibt bei der
Vorwärtsreparatur (`DEPLOY.md`), die Archivvertragssperre unverändert. Neue Oberflächen fallen gesperrt aus,
nie offen und nie so, dass Caddy nicht lädt.
**Warum:** Eine neue Webseite darf api, Verwaltung und Betreiber-Bereich nie mitreißen; die Sperre schützt
Arbeitszeitdaten, nicht eine Proxy-Konfiguration.

## D-086 · Jede Webseite ist am Handy so gut wie am PC · 23.09.2026 · Tim (PO), vorbereitet vom TL
Startseite, Verwaltung und Betreiber-Bereich sind ab 360 px Breite vollständig und professionell
bedienbar: gleiche Funktionen wie am PC, kein seitliches Scrollen, Tabellen als Karten, Menü unten,
Bestätigungen als Blatt von unten, Tippflächen mindestens 44 px, Eingabefelder mit 16 px Schrift. Am PC
bleibt die Oberfläche unverändert. Maßstab ist der Entwurf `ADO/01_Architecture/Mobil_Entwurf/` (PO-Abnahme
23.09.). Nachweis durch einen Layouttest im echten Browser bei 360, 390, 768 und 1440 px und Bildschirmfotos
jeder Ansicht. Der nächste Deploy wartet darauf (T-074).
**Warum:** Administratoren im Außeneinsatz und eingeladene Beschäftigte öffnen die Webs auf dem Handy; eine
Oberfläche, die dort eng oder abgeschnitten wirkt, kostet beim ersten Kunden Vertrauen.

## D-087 · Pakete mit weicher Grenze, gezählt werden alle aktiven Zugänge · 23.09.2026 · Tim (PO)
Betriebe buchen ein Paket mit einer Zahl von Zugängen. Gezählt werden alle aktiven Zugänge: Administrator,
Standortleitung und Beschäftigte. Über dem Paket wird nichts gesperrt; die Verwaltung sieht einen Hinweis,
der Betreiber-Bereich markiert den Betrieb, und für die Rechnung zählt die höchste Zahl aktiver Zugänge im
Monat. Die Paketgröße setzt der Betreiber beim Anlegen und ändert sie protokolliert. Preise und Paketgrößen
sind eine eigene Entscheidung des PO (Vorschlag: Preisrahmen vom 23.09.). Umsetzung als T-075 in Pilotmonat 1.
**Warum:** Ein neuer Mitarbeiter muss am ersten Tag erfasst werden können, sonst landet seine Zeit auf Papier;
die Abrechnung braucht trotzdem eine verlässliche Zahl.

## D-088 · Am Einsatzort hängt eine NFC-Karte; im Produktivbetrieb fälschungssicher · 23.09.2026 · Tim (PO)
Der Tag am Einsatzort ist eine NFC-Karte im Scheckkartenformat, auf Wunsch mit dem Logo des Kunden und dem Namen
des Einsatzorts bedruckt. Im Pilot mit NTAG213 (heutige Identität über die Seriennummer, D-061). Ab dem
Produktivbetrieb nach dem Pilot NTAG 424 DNA mit SUN: Jede Berührung liefert einen einmaligen, vom Server
geprüften Code; eine Kopie der Seriennummer genügt dann nicht mehr. Dieselbe Adresse auf der Karte trägt das
Erfassen ohne geöffnete App auf dem iPhone (T-073). Direkt auf Metall: robuster Tag oder Halter mit Abstand.
**Warum:** Die Seriennummer eines NTAG213 lässt sich mit Spezial-Tags nachbauen; „war vor Ort“ braucht
einen kryptografischen Nachweis. Die bedruckte 424-DNA-Karte kostet kaum mehr als die einfache.

## D-089 · Das Repository bleibt vorerst öffentlich · 24.09.2026 · Tim (PO)
`Tim180201/taptime` bleibt öffentlich; die Container-Images sind es ohnehin dauerhaft (öffentliches GHCR-Paket,
ohne Geheimnisse nach D-049). Schnellprüfung der gesamten Historie am 24.09. (787 Commits): keine Passwörter,
Schlüssel oder Storage-Box-Adresse, nur Test- und Platzhalterwerte. Folgen: Ins Repository kommen weiterhin
keine Geheimnisse, keine personenbezogenen Daten und keine Kundennamen; T-024 (Zugangsdaten rotieren,
Deploy-Schlüssel mit Passphrase) bleibt Pflicht vor dem Pilot. Neu prüfen vor dem ersten Kundenvertrag.
**Warum:** Öffentlich bleibt CI kostenlos und am Deploy ändert sich nichts; das Restrisiko ist die öffentliche
Liste offener Sicherheitsaufgaben, und die erledigt T-024.

## D-090 · Administrator und Standortleitung haben in der App auch „Meine Zeiten" · 24.09.2026 · Tim (PO)
In der App bekommen Administrator und Standortleitung zusätzlich zum Reiter „Mitarbeiter" den Reiter
„Meine Zeiten" mit dem eigenen Monatskalender, wie Beschäftigte ihn haben. Reihenfolge: Erfassen, Meine Zeiten,
Mitarbeiter, Tags (Tags nur, wenn die Sitzung sie erlaubt). Die eigene Person bleibt zusätzlich in der
Mitarbeiterliste. Das ändert D-058 („Mitarbeiter ersetzt Meine Zeiten"). Nur App; Umsetzung als T-077,
zusammen mit T-076 in einem App-Build.
**Warum:** Wer selbst stempelt, will seine Zeiten mit einem Tipp sehen, statt sich erst in der Liste zu suchen.

## D-091 · Die Standortleitung kann vor dem Pilot alles im eigenen Standort, T-062 rückt vor · 24.09.2026 · Tim (PO)
Die Standortleitung braucht im Pilot dieselben Möglichkeiten wie der Administrator, begrenzt auf den eigenen
Standort (D-059): Zeiten nachtragen und ändern mit Grund (D-067, D-069), laufende Zeiten beenden (D-073),
Prüffälle entscheiden (D-064), dazu weiterhin sehen, einladen und Tags zuordnen. Deshalb rückt T-062 vor den
nächsten App-Build; die Reihenfolge lautet T-062 → Deploy mit Migration 033 → App-Build → T-024 → Pilot. Nicht
enthalten bleiben Arbeitsziele, Standorte, Lohnexport und das Anlegen von Administratoren oder Standortleitungen;
die Grenze entscheidet wie bei T-060 die Datenbank, nie nur die Oberfläche.
**Warum:** Der PO hat die Standortleitung im Pilotbetrieb fest eingeplant; eine Führungskraft, die ihre eigenen
Zeiten nicht nachtragen kann, wäre am ersten Tag ein Fehler.

## D-092 · Beim Nachtragen für andere zählen die Arbeitsziele der Zielperson · 24.09.2026 · Claude (TL)
Wer für eine andere Person nachträgt, wählt aus den Arbeitszielen, die diese Person selbst erfassen darf: aktive
Ziele, bei eingeschalteten Standorten nur die an einem ihrer Arbeitsstandorte. Die Rechte der handelnden Person
zählen dafür nicht; ob sie die Person verwalten darf, entscheidet vorher die Standortgrenze aus Migration 033. Die
Datenbank prüft beim Speichern erneut; die Auswahl in App und Web ist nur Anzeige. Auch der Administrator sieht nur
noch die Ziele der Person, gewollt. Ändern wählt kein Ziel und prüft deshalb nur die Standortgrenze: Bestehende
Einträge bleiben korrigierbar, auch wenn ihr Ziel inzwischen deaktiviert oder die Person ausgeschieden ist.
**Warum:** Eine nachgetragene Zeit muss aussehen, als hätte die Person selbst gestempelt. Wer aber im Monatsabschluss
einen Eintrag eines stillgelegten Kunden berichtigt, darf nicht daran scheitern (T-062, Review-Runde 1, TL-Abnahme).

## D-093 · Kundensicht vor dem Pilot, danach ein Deploy und ein App-Build · 24.09.2026 · Tim (PO)
Ein externes Review vom 24.09. prüfte das Produkt aus Kundensicht (12 Punkte); der TL hat jeden Punkt am Code
nachgeprüft. Die Code-Punkte kommen als T-079 vor den Pilot: Erfolg nicht mehr als Fehler anzeigen, Kalender mit
Pausenabzug wie im Export, verständliche Texte und Fehlermeldungen, Export-Beschriftung, Willkommensseite mit
nächstem Schritt, Zeiteingabe in der App, ehrliche Aussagen auf der Startseite. Reihenfolge: T-062 → T-078 →
T-079 → ein Deploy (Migrationen 033 und 034) → ein App-Build für iPhone und Android → T-024 → Pilot. Kontaktweg
und Ausrichtung der Startseite entscheidet der PO; der Kalender über Monatsgrenzen kommt später.
**Warum:** Eine rote Meldung nach erfolgreichem Speichern führt zu doppelten Einträgen, und die App soll nur
einmal gebaut und an die Pilot-Beschäftigten verteilt werden.

## D-094 · Container-Abbilder werden ohne GitHub-Actions-Cache gebaut · 24.09.2026 · Claude (TL)
`Release container images` exportiert nicht mehr in den GHA-Cache und liest nicht mehr daraus; jeder Bau-Schritt
hat eine eigene Zeitgrenze (T-078). Ein Ersatz-Cache (Registry) kommt nur, wenn der Bau ohne Cache messbar zu
lange dauert, und dann als eigene Entscheidung.
**Warum:** Am 24.09. brach der Image-Lauf für `130d115` nach 20 Minuten ab, weil der Cache-Export hing, nicht der
Bau. Ein geprüfter Stand muss sein Abbild bekommen; eine Beschleunigung darf das nicht verhindern.

## D-095 · Kalender summiert Datenbanksekunden, Tage verteilen nur die Anzeige · 25.09.2026 · Claude (TL)
Der neue Kalenderzweig liefert je Eintrag Arbeits- und Pausendauer in ganzen Sekunden nach der Exportformel
(floor der Zeitspanne minus Summe floor je zugeschnittener Pause, mindestens null), Intervalle und eine
Antwortzeit aus transaction_timestamp. Laufende Einträge und Pausen verwenden dieselbe Antwortzeit.
Die Monatssumme addiert die gelieferten Werte für Einträge mit Beginn im Monat; Clients rechnen sie nie nach.
Tag und Woche verteilen die Gesamtdauer proportional zu den ungerundeten Tagesanteilen nach Pausen;
ganze Sekunden, Rest nach größtem Nachkommarest, bei Gleichstand früherer Tag. Innerhalb eines Tags alles dort.
JSON-Millisekunden beeinflussen nur die Verteilung, nie Gesamtdauern; Tagesanteile erhalten die Gesamtsumme.
Monatsgrenzen bleiben außerhalb von T-079. Nachweis mit dem Rundungsbeispiel 7.200 Sekunden und PostgreSQL.
**Warum:** Zwei getrennte Abrundungen je Tag ergaben im Beispiel 7.201 statt 7.200 Sekunden; Kalender und Lohnabrechnung dürfen sich nie um eine Sekunde unterscheiden.

## D-096 · Der Pausen-Knopf bleibt, der Pausen-Tag geht, die gesetzliche Pause kommt dazu · 25.09.2026 · Tim (PO)
Ergänzt D-047. Pausen bleiben ein Ereignis (D-016), erfasst über einen Knopf direkt auf dem Erfassen-Bildschirm:
sichtbar nur bei laufender Arbeitszeit, „Pause starten“ wird zu „Pause beenden“, dazu „Pause läuft seit …“. Der
Pausen-Tag entfällt wie in D-047 mit T-050. Läuft eine Pause länger als 45 Minuten, erinnert die App daran; zuerst
nur bei geöffneter App und beim nächsten Öffnen, Benachrichtigungen bei geschlossener App sind ein eigener Schritt.
Die gesetzliche Pause nach § 4 ArbZG (D-047) wird abgezogen, wenn erfasste Pausen unter dem Minimum liegen; erfasste
Pausen über dem Minimum zählen exakt. Export und Kalender weisen beides getrennt aus.
**Warum:** Eine gestempelte Pause ist genauer als der Mindestabzug, und der Knopf auf dem Erfassen-Bildschirm
kostet keinen zweiten Bildschirm; der Pausen-Tag war der unhandliche Teil, nicht das Ereignis (PO, Geräteabnahme 25.09.).

## D-097 · Kunden-Reiter mit Stunden, Monatskontingent, Kunde am Handy, Kalender springt · 28.09.2026 · Tim (PO)
Reiter „Kunden“ in App und Web, laufender Monat vorgewählt, andere Monate wählbar; Summe nach der Kalenderformel
(D-095). Administrator: alle Kunden mit allen dort geleisteten Stunden je Person. Standortleitung: Kunden ihres
Standorts, ebenso mit allen dort geleisteten Stunden. Mitarbeiter: Kunden seines Standorts (ohne Standorte alle),
nur eigene Stunden, sonst 0. Optionales Monatskontingent in Stunden am Kunden; eintragen dürfen Administrator und
Standortleitung (eigener Standort); ab 90 % Markierung und Hinweis in App und Web nur für diese beiden, keine
Push-Nachricht. Kunden anlegen dürfen Administrator und Standortleitung (eigener Standort), auch am Handy in
„Tag zuordnen“; bei eingeschalteten Standorten immer mit Standort in derselben Transaktion. Tippen auf einen
Kalendertag springt zu dessen Zeiten. Nur intern, Kunden sehen nichts. Alles vor dem Pilotstart (T-084 bis T-087).
**Warum:** Der Betrieb will je Kunde sehen, was geleistet wurde und wann ein Kontingent knapp wird, und neue Kunden
dort anlegen, wo der Chip hängt; die Grenzen folgen den vorhandenen Standortregeln (D-059, T-060) (PO, 28.09.).

## D-098 · Zeiteinträge löschen heißt stornieren, jede Rolle in ihrem Umfang · 28.09.2026 · Tim (PO)
Ergänzt D-069. Am beendeten Zeiteintrag gibt es in App und Web „Zeiteintrag löschen“. Administrator: alle Einträge
des Betriebs; Standortleitung: eigene und die ihres Standorts (Grenze wie beim Ändern, 033); Mitarbeiter: nur
eigene. Sofort wirksam, kein Prüffall. Grund ist Pflicht: „Doppelt erfasst“, „Fehlscan“ oder „Sonstiges“ mit
kurzem Text. Löschen ist eine Stornierung, append-only: Der Eintrag zählt danach nirgends mehr (Kalender, Summen,
Kunden-Stunden, Kontingent, Export), bleibt aber mit wann, wer und Grund in der Historie sichtbar. Laufende Einträge
erst stoppen. Vor dem Pilotstart (T-088).
**Warum:** Fehlscans und doppelte Einträge muss jede Rolle selbst bereinigen können (PO, 28.09.); physisches
Löschen würde die Nachweisbarkeit der Arbeitszeit und das append-only-Modell aufgeben (TL).

## D-099 · Inaktive Kunden im Reiter „Kunden“: letzte Bindung, heutige Zuständigkeit · 28.09.2026 · Claude (TL)
Ergänzt D-097 für Kunden, die inaktiv sind, aber im gewählten Monat Stunden haben. Administrator: sieht sie immer.
Standortleitung: maßgeblich ist die jüngste Standortbindung des Kunden (auch wenn beendet), geprüft gegen ihre
heutigen Verwaltungszuweisungen; hatte der Kunde nie eine Bindung, sieht ihn nur der Administrator. Mitarbeiter:
sieht einen inaktiven Kunden, wenn er dort im Monat eigene Stunden hat, unabhängig vom Standort, denn es sind nur
seine eigenen Zeiten (wie in „Meine Zeiten“). Kein historischer Standort der einzelnen Einträge.
**Warum:** Heute gilt überall die aktuelle Zuständigkeit (033: heutiger Heimatstandort); die jüngste Bindung ist die
einzige eindeutige Zuordnung eines stillgelegten Kunden, und eigene Stunden darf jeder immer sehen.

## D-100 · Welcher offene Prüffall das Löschen eines Zeiteintrags sperrt · 28.09.2026 · Claude (TL)
Ergänzt D-098. Ein Zeiteintrag lässt sich nicht stornieren (`review_open`), solange für dieselbe Person ein offener
Prüffall besteht, dessen Ereigniszeit im Intervall des Eintrags liegt, Beginn und Ende eingeschlossen. Offene
Prüffälle derselben Person außerhalb des Intervalls sperren nicht. Maßgeblich ist das wirksame Intervall nach
Korrekturen. Die Prüfung liegt in SQL in derselben Transaktion wie die Stornierung.
**Warum:** Nur ein Prüffall in diesem Zeitraum kann den Eintrag noch verändern; ein alter, unentschiedener Fall an
einem anderen Tag darf nicht jedes Löschen blockieren.

## D-101 · Zugang entziehen beendet eine laufende Zeit · 28.09.2026 · Tim (PO)
Wird der Zugang einer Person entzogen, während bei ihr eine Arbeitszeit (oder Pause) läuft, beendet derselbe Vorgang
sie zum Entzugszeitpunkt als Verwaltungsstopp (D-073): eigenes Verwaltungs-WorkEvent, gleiche Kette, im Kalender und
Export als „durch Verwaltung beendet“ erkennbar. Die Bestätigung beim Entziehen nennt das vorher. Danach bleibt die
Person im Austrittsmonat für Administrator und Standortleitung sichtbar und korrigierbar (Audit F-004, F-066).
**Warum:** Heute bleibt eine solche Zeit offen, ist im Produkt nicht mehr beendbar und wächst im Export weiter; der PO
will beim Austritt keinen zusätzlichen Handgriff (PO, 28.09., Variante b).

## D-102 · Standortmodus ist Pilotpflicht; Allgemeine Arbeitszeit ist standortfrei · 28.09.2026 · Claude (TL)
frogs hat mehrere Standorte (PO, 28.09.). Alle Audit-Befunde zum Standortmodus blockieren deshalb den Pilot (F-005
Projekt, F-006, F-008, F-024, F-074). Allgemeine Arbeitszeit ist standortfrei wie in ADR-0020 DA6-L06: keine
Standortbindung nötig, für jede Person wählbar und nachtragbar; der Standort des Ereignisses ist der Heimatstandort.
Pausen übernehmen den Standort der laufenden Zeit; ohne laufende Zeit entscheidet die Engine, nicht der Trigger.
Die Offline-Freigabe enthält nur Ziele der eigenen Standorte.
**Warum:** Die Implementierung behandelt Allgemeine Arbeitszeit wie ein gebundenes Ziel und widerspricht damit ADR-0020
und sich selbst (Trigger vs. Katalog); mit mehreren Standorten ist das der Normalfall, nicht ein Randfall.

## D-103 · Audit 28.09.: Bericht und Befundliste bleiben außerhalb des Repositorys · 28.09.2026 · Claude (TL)
Die Code-Analyse vom 28.09. (191 Befunde, F-001 bis F-191) enthält Angriffswege; das Repository ist öffentlich (D-089).
Vollständiger Bericht und Triage-Liste (jede F-Nummer mit Aufgabe, „später“ oder „verworfen“) liegen im nicht
versionierten Ordner `.audit-2026-09/` im Repo-Wurzelverzeichnis, wie die Review-Ordner nie committet. In ADO stehen nur
Aufgaben mit F-Nummern, neutral formuliert. Ein sicherheitsrelevanter Befund wird erst nach seiner Behebung in ADO
beschrieben.
**Warum:** Nichts aus der Analyse darf verloren gehen, und nichts davon darf vor der Behebung öffentlich werden.

## D-104 · Kunden entstehen im Reiter „Kunden“, mit oder ohne Tag · 28.09.2026 · Tim (PO)
Im Reiter „Kunden“ der App gibt es für Administrator und Standortleitung „+ Kunde hinzufügen“: Name (bei mehreren
Standorten auch Standort), dann „NFC-Tag zuordnen“ (anlegen und direkt den Tag beschreiben) oder „Nur anlegen“. Im Reiter
„Tags“ entfällt „+ Neuer Kunde“; dort bleiben Zuordnen und Ändern von Tags für bestehende Kunden sowie Pausen-Tags.
Mitarbeiter sehen den Knopf nicht. Vor dem Pilot, zusammen mit T-081 und D-105 (T-100).
**Warum:** Das Erste, was ein Betrieb tut, ist Kunden anlegen und Tags zuordnen; das gehört an eine Stelle, nicht in
die Tag-Einrichtung versteckt.

## D-105 · „Beschäftigte“ zeigt die Stunden des laufenden Monats · 28.09.2026 · Tim (PO)
In „Beschäftigte“ (App und Web) steht je Person die Summe des laufenden Monats: nur beendete Einträge, Pausen
abgezogen, stornierte nicht, nach derselben Formel wie Kalender, Kunden-Stunden und Export (036). Der Server rechnet die
Summen je Seite in einer Abfrage. Sichtbar wie die Liste selbst (Administrator alle, Standortleitung ihr Standort).
**Warum:** Überblick ohne jede Person zu öffnen; laufende Zeit steht schon als „seit …“ daneben, die Zahl springt nicht.

## D-106 · Aufräumen der Sicherung schützt eine geprüfte Basis, die Borg ohnehin behält · 29.09.2026 · Claude (TL)
Die Sonntagsprüfung prüft nicht mehr die neueste Basis, sondern die letzte Basis des Vortags; die behält Borgs
Tagesregel 14 Tage. Das Aufräumen (täglich und sonntags) läuft, wenn nach der Vorschau mindestens die neueste geprüfte
Basis bleibt, die Borg ohnehin behält; es löscht nie eine Basis außerhalb von `borg prune`. Bleibt keine geprüfte Basis,
wird ausgesetzt wie heute. Die Sonntagsprüfung scheitert wieder, wenn ihr eigenes Aufräumen scheitert oder das Aufräumen
seit mehr als 8 Tagen nicht „ok“ war; die Meldung ist die bestehende „Wiederherstellungsprüfung fehlgeschlagen“, es
bleibt bei fünf Meldungen (Audit F-007, F-067).
**Warum:** Die sonntags geprüfte 03:05-Basis fällt nach 24 h aus allen Keep-Regeln; deshalb setzte das tägliche
Aufräumen an sechs von sieben Tagen aus und Fehler blieben still.

## D-107 · Standortleitung ändert Zeiten aller Personen ihres Standorts, auch des Administrators · 29.09.2026 · Tim (PO)
Die Standortleitung ändert, trägt nach und beendet Zeiten jeder Person, deren Heimatstandort ihr Standort ist, auch
eines Administrators. Standortleitungen anderer Standorte sieht sie nicht. So gebaut seit 033; keine Änderung (Audit
F-014).
**Warum:** Die Standortleitung führt ihren Standort vollständig; wer dort arbeitet, wird dort korrigiert.

## D-108 · Kunden löschen heißt deaktivieren; umbenennen ist möglich · 03.10.2026 · Tim (PO)
Administrator und Standortleitung (eigener Standort) können Kunden in App und Web umbenennen und löschen. Löschen
deaktiviert: Der Kunde verschwindet aus Listen und Auswahlen, sein Tag wird frei, geleistete Stunden bleiben in
Kalender, Kunden-Stunden und Export. Läuft auf dem Kunden eine Zeit, ist Löschen gesperrt („Erst die laufende Zeit
beenden“). Im Reiter „Tags“ gibt es „Tag prüfen“: Tag scannen, die App zeigt den zugeordneten Kunden, ohne etwas zu
ändern. Teil von T-100 (Audit F-069 teilweise).
**Warum:** Ohne Löschen und Umbenennen ist die Kundenliste nach wenigen Wochen nicht mehr pflegbar; ohne „Tag prüfen“
ist die Zuordnung nicht nachvollziehbar.

## D-109 · Pflichtfelder zeigen sich am Feld · 03.10.2026 · Tim (PO)
Fehlt eine Pflichteingabe, wird das Feld rot markiert und direkt darunter steht, was fehlt („Bitte Bezeichnung
eingeben“), in App und Web, in jedem Formular. Eine Sammelmeldung oben allein genügt nicht. T-101.
**Warum:** Beim Einrichten von Tags war nicht erkennbar, warum „Zuordnen“ nichts tat.

## D-110 · Passwort und Einladung laufen über die Webseite · 03.10.2026 · Claude (TL)
„Passwort vergessen“ in der App fordert dieselbe Wiederherstellung an wie das Web; der Link öffnet die Webseite, dort
wird das Passwort gesetzt, danach meldet man sich in der App an. Die App wertet keine Wiederherstellungslinks mehr
selbst aus. Für Personen, die eine Einladung nie angenommen haben, gibt es „Einladung erneut senden“ (App und Web,
Administrator und Standortleitung im eigenen Bereich). Linkdauer in Supabase 24 h (PO-Einstellung). T-094.
**Warum:** Der feste App-Link (`taptime://`) passt nicht zur installierten Testvariante und auf keinem Gerät ohne App;
eine Webadresse funktioniert überall. Ohne erneutes Senden bleibt eine abgelaufene Einladung eine Sackgasse.

## D-111 · Fälschungssichere Tags im Laufe des Pilots · 03.10.2026 · Tim (PO)
T-073 (NTAG 424 DNA, jeder Scan beweist den echten Chip) kommt im Laufe des Pilots, nicht zum Start. Empfehlung an
frogs: Chips gleich als NTAG 424 DNA kaufen, damit später nichts getauscht wird.
**Warum:** Nachweis der echten Anwesenheit ist gewünscht, blockiert aber den Start nicht.

## D-112 · Erfassen zeigt, was läuft, und beendet mit einem Klick · 03.10.2026 · Tim (PO)
In App („Erfassen“) und Web („Manuell“) steht oben, was gerade läuft („Läuft seit 08:12 · Kunde X“ oder „Pause seit
10:30“), mit den Knöpfen „Zeit beenden“, „Pause starten“ bzw. „Pause beenden“; ohne laufende Zeit Ziel wählen und „Zeit
starten“. Nach jeder Aktion eine eindeutige Rückmeldung mit Ziel, Uhrzeit und bei Ende der Dauer. Die Knöpfe erzeugen
dieselben manuellen Ereignisse wie heute; die Engine entscheidet weiter. T-082 geht darin auf. T-103, vor dem Pilot.
**Warum:** „Ob Start oder Stopp erkennt Taptura selbst“ ist beim Tap richtig, im Formular aber nicht nachvollziehbar;
eine laufende Zeit zu beenden darf keine Auswahl verlangen.

## D-113 · Linkdauer eine Stunde (ersetzt die 24 h aus D-110) · 03.10.2026 · Claude (TL), Tim (PO)
„Email OTP Expiration“ in Supabase bleibt 3600 s, wie Supabase empfiehlt; das gilt für Einladung, Passwort-Reset und
Bestätigung. Eine abgelaufene Einladung löst „Einladung erneut senden“ (T-094); die Einladungsmail nennt die Stunde.
**Warum:** Ein 24 h gültiger Link im Postfach öffnet ein Konto zu lange; mit erneutem Senden ist die kurze Frist kein
Hindernis mehr.

## D-114 · Laufende Zeit auf dem Sperrbildschirm · 03.10.2026 · Tim (PO)
Läuft eine Zeit oder Pause, zeigt das Handy sie außerhalb der App: iPhone als Live-Aktivität (Sperrbildschirm, Dynamic
Island), Android als laufende Benachrichtigung, jeweils Ziel und mitlaufende Dauer. Antippen öffnet „Erfassen“ (T-103);
auf Android dürfen „Beenden“ und „Pause“ direkt in der Benachrichtigung sitzen, als dieselben manuellen Ereignisse.
Ändert sich der Zustand außerhalb des Geräts (z. B. Verwaltungsstopp), korrigiert die App die Anzeige beim nächsten
Öffnen; Aktualisierung per Push später. Im Laufe des Pilots, nach T-103 (T-104).
**Warum:** Wer eine laufende Zeit sieht, ohne die App zu öffnen, vergisst seltener das Beenden.

## D-115 · Ausgeschiedene bleiben bis zum Ende des Folgemonats sichtbar · 03.10.2026 · Claude (TL)
Ergänzt D-101: Eine ausgeschiedene Person bleibt für Administrator und die Standortleitung ihres letzten
Heimatstandorts bis zum Ende des Monats nach dem Austritt in „Beschäftigte“ (Abschnitt „Ausgeschieden“) mit
Personenansicht sichtbar. Ändern, Nachtragen und Prüfen sind möglich für Zeiten bis zum Austrittszeitpunkt; danach
nichts. Export enthält sie wie heute. Ein Widerruf, solange noch eine Zeit läuft, ist technisch ausgeschlossen: der
Entzug beendet sie vorher als Verwaltungsstopp (D-073), sonst wird er abgelehnt.
**Warum:** Der Lohn des Austrittsmonats wird im Folgemonat abgerechnet; bis dahin muss die Verwaltung den Monat noch
vervollständigen können.

## D-116 · Pilot als Einzelunternehmer; Preisrahmen für frogs · 04.10.2026 · Tim (PO)
Ändert D-019: Der Pilot läuft über ein Einzelunternehmen des PO, nicht über eine UG. Voraussetzungen für echte Daten:
Gewerbeanmeldung, unterschriebener AVV mit Haftungsbegrenzung soweit zulässig, Betriebshaftpflicht mit Vermögensschaden-
und Cyber-Baustein. Trägt der Pilot, gründet der PO mit einem Partner eine GmbH, die die Software übernimmt (Verkauf oder
Sacheinlage, mit Steuerberater vorher klären); bis dahin bleiben alle Rechte allein beim PO. Preisrahmen frogs: kostenlos
bis zum ersten erfolgreichen Monatsabschluss, höchstens zwei Monate; danach im ersten Jahr 1 € je aktivem Zugang und
Monat; der Preis ab Monat 13 steht schon im Vertrag. Kleinunternehmerregelung prüfen (frogs vermutlich
umsatzsteuerbefreit, dann ohne Umsatzsteuer günstiger).
**Warum:** Schneller und günstiger Start; die GmbH kommt erst, wenn der Pilot zeigt, dass es sich lohnt.

## D-117 · „Zeit beenden“ aus der Pause beendet erst die Pause, dann die Zeit · 04.10.2026 · Claude (TL)
Ergänzt D-112. Läuft eine Pause, sendet „Zeit beenden“ zwei manuelle Ereignisse nacheinander: zuerst das Pausen-Ereignis,
und nur nach bestätigtem Pausenende das Ereignis für das laufende Ziel. Jede andere Antwort beendet die Folge mit ihrer
eigenen Meldung. Die Engine-Regel „kein Arbeitsereignis während einer Pause“ bleibt unverändert. T-103.
**Warum:** Eine laufende Zeit zu beenden darf keinen zweiten Schritt verlangen (D-112), und zwei gewöhnliche Ereignisse
halten Engine, Historie und Export so, wie sie heute sind.

## D-118 · Eine nicht übertragbare Erfassung hält die nächsten nicht auf · 04.10.2026 · Claude (TL)
Lehnt der Server ein Ereignis dauerhaft ab oder versteht die App seine Antwort fachlich nicht, bleibt der Beleg auf dem
Gerät erhalten (Quarantäne), wird sichtbar („1 Erfassung konnte nicht übertragen werden“, mit Ziel und Uhrzeit, in
„Meine Zeiten“ als „nicht übertragen“), und die folgenden Erfassungen werden weiter gesendet; die Engine entscheidet sie
wie immer. Antwortet der Server mit „App veraltet“ oder einer unbekannten Vertragsversion, stoppt die Übertragung
dagegen sichtbar mit „Bitte App aktualisieren“, weil dann jede weitere Antwort ebenso unverständlich wäre. Ein
nachgeholter Eintrag erfolgt über „Nachtragen“ (T-066). T-095.
**Warum:** Im Pilot heisst eine blockierte Warteschlange: ein Lehrer kann tagelang nicht stempeln und sieht nur „Sicher
lokal gespeichert“. Ein einzelner sichtbarer Fehler mit Nachtragen ist besser als ein stiller Stillstand.

## D-119 · Tags hängen an unserer Domain, nicht am App-Namen · 05.10.2026 · Claude (TL), Tim (PO)
Der endgültige App- und Store-Name steht noch nicht fest (PO, 04.10.). Damit die Tags bei frogs nach einer Umbenennung
nicht neu beschrieben werden müssen, tragen neu beschriebene Tags nur noch die Adresse auf unserer Tag-Domain
(`tagHosts.json`), keinen Android-Paketnamen (Application Record) mehr. Android öffnet die App über einen geprüften App
Link; die Domain veröffentlicht dafür `/.well-known/assetlinks.json` mit allen gültigen Paketnamen und Signaturen (Test-
und spätere Store-App), auch hinter dem Passwortschutz der Startseite erreichbar. Ein Namenswechsel ändert nur diese
Datei. iPhone nutzt dieselbe Adresse (T-073). Vor dem ersten Pilot-Tag, mit T-096.
**Warum:** 500 Tags neu zu beschreiben kostet einen Tag Arbeit bei frogs und Vertrauen; eine Datei auf dem eigenen
Server zu ändern kostet eine Minute.

## D-120 · Abmelden wartet, bis die eigenen Erfassungen gesichert sind · 05.10.2026 · Tim (PO)
Ergänzt D-118 und T-076. Sind beim Abmelden alle Erfassungen gebucht, aber noch nicht extern gesichert, zeigt die App
„Deine Erfassungen werden noch gesichert. Abmelden ist gleich möglich.“, fragt den Nachweis bei geöffneter App alle
30 s ab und meldet nach dem Nachweis von selbst ab. „Trotzdem abmelden“ bleibt möglich; dann gilt für das nächste
Konto der bisherige Hinweis „Vorgänge eines anderen Kontos offen“. Nicht gebuchte oder nicht übertragbare Erfassungen
behalten ihre eigenen Hinweise. T-095.
**Warum:** Kontowechsel am selben Gerät ist selten (Test, Vertretung); ohne Sackgasse für das nächste Konto ist der
kurze Halt vor dem Abmelden der einfachste Weg (PO, 05.10.).

## D-121 · Eine Gerätesequenz wird nur mit Beleg beim Server übersprungen · 05.10.2026 · Claude (TL)
Ergänzt D-118. Der Server nimmt Ereignisse eines Geräts nur lückenlos an (`letzte + 1`). Eine Erfassung, die das Gerät
in die Quarantäne legt, ohne dass der Server sie gebucht hat, hält deshalb die Nachfolger weiter auf. Der Lückenschluss
kommt als eigene Aufgabe T-095b: Das Gerät meldet dem Server die übersprungene Sequenz mit Grund, Zeitpunkt, Ziel und
Prüfsumme des Belegs; der Server bucht keine Zeit, hält die Lücke fest, rückt die Sequenz weiter und legt einen
Prüffall für die Verwaltung an („Erfassung konnte nicht verarbeitet werden · Person · Ziel · 08:12“). Bis dahin zeigt
die App ehrlich „Übertragung angehalten“ statt eines Fortschritts.
**Warum:** Belege werden nie umnummeriert oder gelöscht; die Lücke bleibt nachvollziehbar und wird von der Verwaltung
geklärt statt still auf einem Handy zu liegen.

## D-122 · Korrektur und Prüfentscheidung höchstens 24 Stunden · 06.10.2026 · Tim (PO)
Ein Zeiteintrag, den Administrator oder Standortleitung korrigieren oder in einer Prüfentscheidung festlegen, dauert
höchstens 24 Stunden und endet nicht in der Zukunft; dieselbe Grenze gilt schon für Nachtragen und Verwaltungsstopp.
Der Server weist Verstöße mit eigenem Status und klarer Meldung ab, nicht als Serverfehler (T-106, Befunde F-016, F-062).
**Warum:** Ein Tippfehler im Datum („Ende eine Woche später“) darf keine Arbeitszeit von Tagen erzeugen; längere echte
Einsätze kommen bei frogs nicht vor.

## D-123 · Dauern überall als Stunden:Minuten · 06.10.2026 · Tim (PO)
App und Web zeigen jede Dauer als Stunden:Minuten („9:54 h“): Einträge, Tage, Wochen, Monate, Pausen, Personen- und
Kundenstunden. Bei Kontingenten erscheint die verbrauchte Zeit ebenso, das Kontingent selbst wie eingegeben in Stunden
(„32:30 von 40 h“). Der Lohnexport bleibt unverändert. Umsetzung in T-107.
**Warum:** Heute stehen „9,9 h“ und „0:00 h Pause“ auf derselben Karte; Dezimalstunden runden auf sechs Minuten und
sind für Lehrkräfte schwerer zu lesen.

## D-124 · Das Erfassungsmedium heißt „Karte“ · 06.10.2026 · Tim (PO)
Sichtbare Texte in App, Web, Hilfeseite und Mails nennen das Medium beim ersten Auftreten „NFC-Karte“, danach „Karte“
(„Karte scannen“, „Karte einrichten“, „Karte prüfen“, Reiter „Karten“). Ersetzt die sichtbare Bezeichnung „Tags“ aus
D-058; Code, Verträge und Datenmodell behalten ihre Namen. Umsetzung in T-108.
**Warum:** „Tag“ ist im Deutschen zugleich der Kalendertag und steht in der App direkt neben dem Kalender; bei frogs
hängt ohnehin eine Karte (D-088).

## D-125 · Überall „Mitarbeiter“ · 06.10.2026 · Tim (PO)
App und Web nennen Personen eines Betriebs einheitlich „Mitarbeiter“ (Reiter, Überschriften, Texte); „Beschäftigte“
entfällt in sichtbaren Texten. Ausgeschiedene heißen „Ausgeschiedene Mitarbeiter“. Umsetzung in T-108.
**Warum:** Zwei Wörter für dieselbe Gruppe kosten neue Nutzer Zeit; „Mitarbeiter“ ist kurz und passt in die Leiste.

## D-126 · „Zeiten prüfen“ statt „Prüfungen“ · 06.10.2026 · Tim (PO)
Der Bereich mit ungeklärten Erfassungen heißt in App und Web „Zeiten prüfen“, mit dem Satz „Diese Erfassungen konnten
noch keiner Arbeitszeit sicher zugeordnet werden.“ Umsetzung in T-108.
**Warum:** In einer Nachhilfeschule bedeutet „Prüfung“ eine Klassenarbeit.

## D-127 · „Übertragung“ statt „Abgleich“, Konto sichtbar · 06.10.2026 · Tim (PO)
Die Seite hinter dem Statuspunkt der App heißt „Übertragung“ und hat einen eigenen Bereich „Konto“ mit „Abmelden“.
Ersetzt die sichtbare Bezeichnung aus D-058; der Statuspunkt bleibt. Umsetzung in T-108.
**Warum:** Neue Lehrkräfte verstehen „Abgleich“ nicht und finden das Abmelden dort nicht.

## D-128 · Monatswähler in der Mitarbeiterliste · 06.10.2026 · Tim (PO)
Die Mitarbeiterliste in App und Web bekommt einen Monatswähler wie die Kundenliste; die Spalte zeigt die Stunden des
gewählten Monats nach D-105. Sichtbar wie die Liste selbst (Administrator alle, Standortleitung ihr Standort).
**Warum:** Die Standortleitung prüft am Monatsende die Stunden aller Lehrkräfte; den Lohnexport hat sie nicht (D-091).

## D-129 · Beide Apps zum Pilotstart im Store · 06.10.2026 · Tim (PO)
Zum Pilotstart liegen die Apps im App Store (als „unlisted“, nur per Link) und bei Google Play (Organisationskonto mit
D-U-N-S). Nach dem Passwortsetzen und in der Einladungsmail führen Knöpfe direkt in den passenden Store. Bis die Stores
freigegeben sind, steht TestFlight bzw. ein geschlossener Google-Play-Test als gleichwertiger Link bereit. Der App-Name
steht an genau einer Stelle und wird später festgelegt. Umsetzung in T-109.
**Warum:** Lehrkräfte sollen die App ohne Hilfe aus dem gewohnten Store laden; Updates kommen dann automatisch.

## D-130 · Supabase Pro mit der Gewerbeanmeldung · 06.10.2026 · Tim (PO)
Der Wechsel auf Supabase Pro (25 US-Dollar im Monat, Abo-Umstellung im Dashboard, dasselbe Projekt) erfolgt, sobald
Taptura offiziell wird, also mit der Gewerbeanmeldung. Weil echte Pilotdaten nach D-116 erst danach kommen, liegt Pro
damit vor den ersten echten Konten. Präzisiert D-039.
**Warum:** Der kostenlose Tarif pausiert nach einer Woche ohne Aktivität (Vorfall 15.09.) und sichert die Konten nicht.

## D-131 · Eigene Zeiten ohne Grund · 07.10.2026 · Tim (PO)
Wer eigene Zeiten nachträgt oder ändert, braucht keinen Grund, gleich in welcher Rolle; ein Kommentar bleibt freiwillig.
Die eigene laufende Zeit beendet man wie bisher unter „Erfassen“ bzw. „Manuell“, ohne Grund. Wer Zeiten einer anderen
Person nachträgt, ändert oder beendet, gibt weiter einen Grund an (D-122). Löschen und „Zeiten prüfen“ bleiben mit Grund.
Nachvollziehbar bleibt jede Änderung über Zeitpunkt, Urheber und das unveränderte Original; ohne Grund speichert der
Server „Selbst nachgetragen“ bzw. „Selbst geändert“, die Historie zeigt „selbst“. Umsetzung in T-113.
**Warum:** Der Grund erklärt der betroffenen Person eine fremde Änderung. Bei eigenen Zeiten gibt es niemanden, dem er
etwas erklärt; er ist nur eine zusätzliche Hürde.

## D-132 · Signal erst bei echtem Erfolg · 08.10.2026 · Tim (PO)
Vibration und Ton der App bestätigen nur ein abgeschlossenes Ergebnis. Beim Einrichten einer Karte erst, wenn sie
geprüft beschrieben und beim Server gespeichert ist; das Apple-Fenster schließt erst dann mit „Karte zugeordnet“. Beim
Erfassen per Karte wie bisher je Ergebnis (gestartet, beendet, Pause, sicher gespeichert, Fehler), jetzt auch am iPhone.
Beim bloßen Erkennen der Karte gibt die App kein Signal; Android liest dafür ohne Systemton, wo die App selbst liest. Das
eigene Signal von Apple beim Erkennen lässt sich nicht abschalten. Umsetzung in T-112.
**Warum:** Ein Signal beim Erkennen verleitet dazu, das Handy wegzunehmen, bevor die Karte beschrieben ist (PO-Test
07.10., etwa jede fünfte Einrichtung scheiterte).

## D-133 · Kein Fehler beim Öffnen braucht einen Neustart · 08.10.2026 · TL (Befund PO)
Ein Fehler beim Öffnen der App ist nie endgültig: Die App versucht es bei jeder Rückkehr in den Vordergrund und per Knopf
erneut. Unter iOS gleicht die App nur im Vordergrund ab; einen Hintergrundauftrag gibt es dort nicht mehr, und ein Start
ohne Vordergrund wartet, bis die App sichtbar ist. Im Hintergrund erneuert die App unter iOS keine Anmeldung und schreibt
nichts in den Schlüsselbund. Scheitert das Speichern eines erneuerten Tokens, bleibt die Sitzung gültig und das Speichern
wird wiederholt; Anmeldung, Abmelden und Kontowechsel bleiben streng, enden aber nie in einem Zustand ohne Ausweg. Die
Schutzklasse des Schlüsselbunds bleibt „nur entsperrt“. Umsetzung in T-115.
**Warum:** iOS startet die App für den Hintergrundauftrag meist bei gesperrtem Handy. Der Schlüsselbund ist dann
gesperrt, und die App blieb bis zum Beenden bei „derzeit nicht verfügbar“ (PO 08.10.). Abgleichen konnte sie in dieser
Lage ohnehin nicht.

## D-134 · Grund nur bei fremden Zeiten durch die Standortleitung · 09.10.2026 · Tim (PO)
Löschen braucht in keiner Rolle einen Grund, ob eigene oder fremde Zeit; eine Rückfrage schützt vor Versehen. Eigene
Zeiten ändert und trägt jede Rolle ohne Grund nach (D-131). Fremde Zeiten ändert, trägt nach oder beendet die
Standortleitung mit Grund, der Administrator ohne. Wo der Grund nicht Pflicht ist, bleibt ein freiwilliges Feld; ohne
Angabe speichert der Server „Selbst …“ bzw. „Kein Grund angegeben“. „Zeiten prüfen“ bleibt unverändert. Präzisiert
D-122 und D-131. Umsetzung in T-116.
**Warum:** Der Administrator verantwortet den Betrieb; ein Pflichtgrund bremst ihn nur. Die Historie zeigt weiter
Zeitpunkt, Urheber und Original.

## D-135 · Kunden und Projekte Mitarbeitern zuordnen, ohne Sperre · 10.10.2026 · Tim (PO)
Administrator und Standortleitung (eigener Bereich) können Kunden und Projekte einzelnen Mitarbeitern zuordnen; das ist
freiwillig. Zugeordnete stehen für den Mitarbeiter oben als „Meine Kunden/Projekte“. Alle übrigen findet jeder über die
Suche, etwa für Vertretungen; ohne Zuordnung bleibt alles wie heute. Sichtbar bleibt nur, was die Standortgrenzen heute
erlauben (D-102). Karten erfassen unabhängig von der Zuordnung. Umsetzung in T-118 nach der Suche (T-117).
**Warum:** Kurze Listen und weniger Fehlbuchungen, ohne Vertretungen zu blockieren. Datenschutz bringt diese Form nicht;
ein strenger Modus je Betrieb bleibt auf demselben Datenmodell möglich, falls frogs ihn verlangt.

## D-136 · Systemicon „Funk-Zifferblatt“, ohne Namen · 13.10.2026 · Tim (PO)
Das Zeichen des Produkts ist Entwurf G der Icon-Runde 2: ein Zifferblatt in Mint, das oben rechts in Lime übergeht und
in zwei Funkwellen ausläuft; die Zeiger stehen auf 10:08, der Minutenzeiger zeigt auf das Signal. Es enthält keinen
Buchstaben und keinen Namen und übersteht so eine Namensänderung; der Name steht als Text daneben (`shared/product.json`).
Quelle ist `shared/brand/`: Geometrie in `mark.json`, Variante „full“ ab 48 px, „compact“ darunter. Bilddateien werden
nur daraus abgeleitet, nie von Hand nachgezeichnet. Farben: Mint #7EE0C0 und Lime #C9F24D auf Grund #0E1512; einfarbig
nur, wo das System es verlangt (Android-Themensymbol, iOS getönt). Kein Schriftzug im Zeichen und im Startbild. Einsatz:
App-Symbol, Startbild, Favicons, Markenzeichen in Verwaltung, Betreiber-Bereich und Startseite, `/app` und `/tag`,
Anmeldung und Kopf der App. Umsetzung in T-120. Vor dem Eintrag in die Stores klärt der PO mit dem Anwalt die
Ähnlichkeit zu bestehenden Zeichen, besonders zum Kontaktlos-Zeichen der Kartenzahlung.
**Warum:** Ein Zeichen zeigt, was das Produkt tut: Antippen startet die Zeit. Bisher hatte jede Oberfläche ein anderes
Platzhalterzeichen („T“ in der Verwaltung, Ringe auf Startseite und im Betreiber-Bereich, Expo-Vorgaben in der App).

## D-137 · Karte entfernen, Offline-Zeiten davor bleiben gültig · 13.10.2026 · TL
Eine Karte wird entfernt, indem ihre aktive Zuordnung endet (`valid_to`). Karte, Verlauf und Zeiten bleiben; eine
laufende Zeit läuft weiter und wird in der App beendet. Berechtigt sind der Administrator (App und Web) und die
Standortleitung in ihrem Bereich (App), ohne Grund, mit Rückfrage. Offline vor dem Ende einer Zuordnung erfasste Zeiten
bleiben gültig, gleich ob die Zuordnung durch Entfernen, Umhängen oder Kundenlöschung endete; erst Erfassungen ab
`valid_to` werden Prüffälle. Andere Geräte erfahren das Entfernen mit ihrer nächsten Freigabe (höchstens 12 h).
Umgesetzt in T-116a (Migration 054).
**Warum:** Eine verlorene oder falsch zugeordnete Karte muss sich sofort stilllegen lassen, ohne Zeiten zu verlieren oder
gültige Offline-Zeiten in „Zeiten prüfen“ zu schicken.

## D-138 · Suche und Seiten auf dem Server · 14.10.2026 · TL
Listen und Auswahlen in App und Web suchen und blättern auf dem Server: Teilzeichenfolge ohne Groß-/Kleinunterschied im
Namen (ICU; Umlaute werden getippt), sortiert nach Name und Kennung, Cursor an Suche und Filter gebunden. Eine Seite endet
bei höchstens 50 Einträgen oder früher, damit die Antwort 14 KiB nicht überschreitet; die 16-KiB-Grenze der App bleibt.
Kundenstunden kommen als Seiten mit Summen, Personen bzw. Tage je Kunde im Detail, ebenfalls geblättert. Die Suche findet
nur, was ohne Suche sichtbar ist (D-102); Suchbegriffe werden nicht geloggt. Alte Wege bleiben für installierte Apps.
Umgesetzt in T-117a (Migration 056), genutzt ab T-117b.
**Warum:** Bei frogs-Größe (500 Kunden, 200 Personen) passen vollständige Listen weder in die App noch in eine Auswahl;
die Kundenliste wäre an der 16-KiB-Grenze der App gescheitert.

## D-139 · Anmeldung: Schutz bei Supabase, keine eigene Vorschaltstelle · 14.10.2026 · TL
Die Anmeldung geht weiter direkt von App und Web an Supabase (D-010). Eine eigene Ratenbegrenzung davor hieße, Passwörter
über unseren Server zu leiten; das vergrößert die Angriffsfläche mehr, als es schützt. Stattdessen: Passwörter mit
mindestens 10 Zeichen, aus einer Quelle in allen Clients und gleich im Dashboard; Anmeldegrenze je IP 100 in 5 Minuten,
damit ein Standort mit gemeinsamer Internetadresse alle Lehrer am selben Morgen anmelden kann; Schutz vor bekannten
geleakten Passwörtern ab Supabase Pro (D-130); eine klare Meldung „Zu viele Versuche“. Kein CAPTCHA im Pilot, vor der
Ausweitung neu bewerten. Umsetzung in T-119, Dashboard-Schritte durch den PO.
**Warum:** Ausreichender Schutz gegen Durchprobieren für den Pilot, ohne zusätzliche Datenwege und ohne zusätzliche Hürde
für Lehrer.
**Nachtrag 22.10. (TL):** Die Anmeldung mit Passwort zählt bei Supabase nicht unter „Rate limit for sign-ups and
sign-ins“, sondern unter dem Token-Weg, im Dashboard „Rate limit for token refreshes“ (Standard 150 je 5 Minuten und IP,
Spitze 30, zusammen mit den Sitzungserneuerungen; geprüft im Quellcode von supabase/auth, `token.go` und
`apilimiter.go`). Dieser Wert liegt schon über 100 und wird nicht gesenkt. Der Weg über den Einladungs- oder
Rücksetzlink zählt zweimal: das Prüfen des Links unter „Rate limit for token verifications“ (Standard 30), das Setzen
des Passworts unter „Rate limit for sign-ups and sign-ins“ (Standard 30, zählt auch Registrierung, Zurücksetzen und
Codes). Beide werden auf 100 je 5 Minuten und IP gesetzt, damit ein Standort hinter einer gemeinsamen Internetadresse am
Einführungstag seine Passwörter setzen kann. Bestehende kürzere Passwörter melden sich nach der neuen Mindestlänge
weiter an; Supabase gibt dann nur den Hinweis `weak_password` zurück, den die Clients nicht auswerten. Offen für T-099:
30 Mails je Stunde reichen für eine Einladung aller 200 Lehrer an einem Tag nicht (knapp sieben Stunden); vor einem
Start mit allen anheben oder die Einladungen staffeln.

## D-140 · Verwaltung im Browser und App mit hellem und dunklem Thema · 14.10.2026 · Tim (PO)
Web und App bekommen zwei Themen mit demselben Aufbau: dunkel wie heute und hell. Die Wahl folgt dem System, ein
Umschalter „Hell · Dunkel · Automatisch“ liegt im Konto-Block (Web) und bei „Übertragung“ (App), je Gerät gespeichert.
Dazu wird die Verwaltung aufgeräumt: ein Seitenkopf mit genau einer gefüllten Hauptaktion, Seitenleiste in zwei
Gruppen, Tabellen statt Karten, „Kunde anlegen“ im Reiter Kunden, „Manuell“ in zwei Schritten, Einrichtung mit
Reitern. Farbregel überall: Lime heißt „läuft“, Mint heißt „anklickbar“, Orange heißt „braucht Sie“. Das Startbild
der App bleibt dunkel. Entwurf und Regeln: `ADO/01_Architecture/Web_Entwurf_v2/`. Umsetzung in T-122a und T-122b.
**Warum:** Die Verwaltung wirkte grell und unaufgeräumt (PO-Abnahme 14.10.); Kunden sollen zwischen hell und dunkel
wählen können, ohne dass zwei Oberflächen gepflegt werden.
**Nachtrag 15.10. (PO, Web-Abnahme nach Deploy 6):** Die Ausnahme „Kopfbalken nur im hellen Thema“ aus dem Entwurf
entfällt. Der Balken mit Betrieb, Name · Rolle und „Abmelden“ steht in beiden Themen und bleibt beim Scrollen oben; der
Umschalter liegt unten in der Seitenleiste statt im Konto-Block. Monate wählt überall derselbe Monatsschalter
(‹ Monat ›, Klick öffnet die Monatsübersicht, kein Eingabefeld); der Lohnexport startet mit dem Vormonat, weil immer
ein fertiger Monat abgerechnet wird. Umsetzung in T-122c.

## D-141 · Ein Entzug bleibt endgültig; Wiederaufnahme ist eine eigene Aufgabe · 15.10.2026 · Tim (PO), Claude (TL)
Die Zugangsverwaltung im Web (T-105) wird vollständig gebaut, einschließlich Anmeldestand je Zugang und Filter, aber
ohne „entzogenen Zugang wieder aufnehmen“ (F-153). Heute gilt: ein entzogener Zugang wird nie wieder verändert, und
eine Person hat je Betrieb genau eine Mitgliedschaft; Offline-Berechtigungen, Belege und Archive bauen darauf.
Wiederaufnahme heißt, diese Regel bewusst zu lockern. Richtung für T-125 (Pilotmonat 1): derselbe Zugang wird wieder
aktiv, mit eigenem Protokolleintrag „MembershipReinstated“, keine zweite Mitgliedschaft, damit Stunden, Personalnummer
und Export bei einer Kennung bleiben; vorher jede Stelle prüfen, die „entzogen ist endgültig“ voraussetzt. Bis dahin
ist ein Entzug endgültig: eine Neueinladung derselben Person scheitert (`former_membership`, 040; eine Mitgliedschaft
je Betrieb, 001). Die Rückfrage sagt das („Das lässt sich nicht rückgängig machen.“, T-105).
**Warum:** Vor dem Pilot hat niemand einen Zugang verloren; die Lockerung ohne Not vor Deploy 6 wäre Risiko ohne Nutzen.

## D-142 · Namen von Zugängen sind änderbar · 15.10.2026 · Tim (PO), Claude (TL)
Ändert die Unveränderlichkeit aus C3E1 (Migration 008, ADR-0013) für Zugänge, wie D-108 es für Kunden getan hat: Der
Administrator ändert den Namen jedes aktiven Zugangs, die Standortleitung den aktiver Mitarbeiter ihres Bereichs; mit
Befehls-ID, Version und Protokolleintrag mit altem und neuem Namen wie bei Kunden (berichtigt 16.10.: zuerst stand hier
„ohne Namen“, das Kundenprotokoll aus Migration 046 enthält die Namen aber). Entzogene Zugänge bleiben unverändert (D-141). Ein Name lässt sich
nicht leeren. Exporte und Listen zeigen immer den aktuellen Namen; die feste Kennung je Person bleibt die
Zugangs-Kennung (später zusätzlich die Personalnummer, T-123). Fehlt ein Name, sagt die Verwaltung das deutlich.
Umsetzung in T-126.
**Warum:** Zugänge von vor T-107 haben keinen Namen und erscheinen im Lohnexport leer; ein Tippfehler bei der Einladung
bliebe sonst für immer in der Lohnabrechnung (PO 15.10.).

## D-143 · Gelöschtes und Entzogenes: Arbeiten nur mit Aktiven, Zahlen vollständig, sonst Archiv · 15.10.2026 · Tim (PO)
Gelöschte Kunden und Projekte und ehemalige Mitarbeiter erscheinen nicht mehr dort, wo gearbeitet wird (Übersicht,
Auswahlen, Zuordnen, Einrichtung, Zugänge, App-Listen). Wo Zahlen eines Monats stehen (Lohnexport, Kundenzeiten,
Mitarbeiter → Zeiten, Zeiten prüfen), erscheinen alle mit Zeit in diesem Monat, Ehemalige getrennt oder markiert. Alles
andere steht im Archiv der Verwaltung: Administrator alles, Standortleitung ihr Bereich nach dem letzten Standort.
Lesen ist dort ohne Frist erlaubt; Ändern, Nachtragen und Prüfen bleiben nach D-115. Ergänzt D-108, D-115 und D-141;
Umsetzung in T-127a (Server) und T-127b (Web). Aufbewahrung und endgültiges Löschen regelt später das Löschkonzept (B15).
**Warum:** Im laufenden Betrieb stören Ehemalige (etwa in „Gerade aktiv“), während Monatssummen sie brauchen; unter
Mitarbeiter → Zeiten fehlten sie in älteren Monaten bisher ganz (PO 15.10., Erhebung TL).

## D-144 · Stationäre Stempelpunkte als Produkt nach dem Pilot; Ankündigung schon jetzt · 15.10.2026 · Tim (PO)
Taptura bietet nach dem Pilot feste Stempelpunkte an: die Taptura-Karte in einem Halter für Wand oder Schreibtisch,
ohne Strom, Batterie und Netz; gestempelt wird mit dem Handy, das die Person ausweist. Zuerst die Prototypen Wandrahmen
und Tischkeil, gedruckt im eigenen 3D-Drucker; später mehrere Formen zur Wahl. Dafür darf eine Karte künftig auf jedes
Arbeitsziel zeigen, auch auf „Allgemeine Arbeitszeit“ und Projekte, beliebig viele je Ziel (T-128). Als Nachweis der
Anwesenheit nur mit fälschungssicheren Chips (NTAG 424 DNA, T-073, D-088, D-111); im Home-Office ist ein Punkt
Bequemlichkeit, kein Nachweis des Ortes. Die Startseite kündigt die Stempelpunkte schon jetzt als „Bald verfügbar“ mit
Entwurfsbildern an, ohne Preis und ohne Bestellmöglichkeit (T-129); echte Fotos ersetzen die Entwürfe, sobald es
Prototypen gibt.
**Warum:** Ein fester Punkt ohne Kabel macht Taptura für Büro, Empfang und mehrere Standorte so einfach wie am
Einsatzort; früh angekündigt hilft er im Gespräch mit Interessenten, ehrlich angekündigt schadet er nicht.

## D-145 · GHCR bewahrt ganze Releases auf; ein Deploy reserviert sein Ziel zuerst · 16.10.2026 · Claude (TL)
Ergänzt T-098c und den Schutzsatz in `infrastructure/DEPLOY.md`. Das Aufräumen in GHCR bewahrt die neuesten zehn
Releases vollständig auf (alle Abbilder einer Version samt Manifestgraphen) statt der neuesten zwanzig einzelnen
Paketversionen. Der Deploy trägt seine Zielversion vor dem ersten Abruf eines Abbilds als `pending_versions` in den
Schutzsatz ein; der Eintrag verschwindet erst mit der nächsten erfolgreichen Veröffentlichung. Das Aufräumen liest den
Schutzsatz unmittelbar vor dem Löschen erneut und löscht bei jeder Abweichung nichts. Erhalten bleiben auch die
Operations-Abbilder von current und previous. Jeder Lauf protokolliert Schutzsatz und Löschplan. Bis zur Umsetzung
(T-131) wird während eines Deploys nicht auf main gepusht.
**Warum:** Am 15.10. löschte ein Aufräumlauf während Deploy 6 die Abbilder der gerade ausgerollten Produktion, weil der
Schutzsatz erst am Ende des Deploys geschrieben wird und „zwanzig Paketversionen“ nur gut ein Release sind (T-130). Die
Abnahme von T-098c (TL) hatte diesen zeitlichen Fall übersehen.

## D-146 · Pause und Beenden direkt vom Sperrbildschirm · 19.10.2026 · Tim (PO), Claude (TL)
Ergänzt D-114 für beide Systeme: Die Anzeige außerhalb der App hat je nach Zustand „Pause“ und „Beenden“ oder „Weiter“
und „Beenden“ und wirkt sofort, ohne Entsperren und ohne die App zu öffnen. Dafür stellt der Server einen
Sperrbildschirm-Schlüssel aus, der nur für genau diese laufende Zeit gilt, nur pausieren, fortsetzen und beenden darf und
mit ihrem Ende verfällt; die Anmeldung bleibt nach D-133 „nur entsperrt“. Der Server prüft vor jeder Aktion den Zustand
(nie ein blinder Wechsel), bucht dieselben manuellen Ereignisse (aus der Pause nach D-117), und der Verlauf nennt „vom
Sperrbildschirm“. Ohne Netz oder unter iOS 16 öffnet der Knopf die App; eine neue Zeit startet nicht von außen. T-104a–c.
**Warum:** Ein Tipp ohne Entsperren ist der Gewinn (PO 19.10.). Dass jemand am gesperrten Handy eine laufende Zeit beendet,
bleibt sichtbar und korrigierbar; die Anmeldung zu lockern hätte den Fehler aus T-115 zurückgebracht.

## D-147 · Name des Ziels bleibt außerhalb der App sichtbar · 21.10.2026 · Tim (PO)
Bestätigt D-114 nach Rückfrage des TL zum Datenschutz: Die Anzeige außerhalb der App (Android-Benachrichtigung,
Live-Aktivität) nennt das Ziel auch auf dem gesperrten Bildschirm, obwohl Ziele bei frogs Schüler sind, oft minderjährig.
Die Android-Benachrichtigung ist deshalb öffentlich sichtbar; eine Ersatzfassung ohne Namen hätte dort keine Knöpfe.
T-104b, T-104c.
**Warum:** Entscheidung des PO am 21.10. Wer auf das gesperrte Handy schaut, kann den Namen lesen; B15 nimmt die Anzeige
in Datenschutzhinweise und Verzeichnis auf.

## D-148 · Sperrbildschirm im Taptura-Look, nur eine stille Anzeige · 21.10.2026 · Tim (PO), Claude (TL)
Android: die Standard-Meldung des Systems mit eigenem Symbol aus dem Funk-Zifferblatt, Akzent Mint, dem Ziel als Titel
und dem Zustand darunter; die Knöpfe heißen wie in der App („Pause starten“, „Pause beenden“, „Zeit beenden“). Ab
Android 16 zusätzlich als Live Update (Chip mit Uhr in der Statusleiste, auf dem Sperrbildschirm aufgeklappt). Kein
eigenes Layout. iPhone: Live-Aktivität und Dynamic Island ganz im Taptura-Design. Außerhalb der App gibt es nur diese
eine stille Anzeige: keine weiteren Mitteilungen, kein Ton, keine Vibration (PO 21.10.). T-104d, T-104c.
**Warum:** Eigene Layouts beschneidet Android und zeigt sie je Hersteller anders, ein Live Update ginge damit nicht; die
Standard-Meldung bleibt verlässlich und trägt trotzdem Zeichen, Farbe und Wortlaut der App.

## D-149 · Rechtstexte und Pilotgröße vor den Pilot ziehen · 22.10.2026 · Tim (PO), Claude (TL)
Solange T-132 auf die Messwerte des PO wartet, kommen zwei Aufgaben vor den Pilot: T-134 (B15) gleicht Verzeichnis,
AVV-Anlagen, Art.-13-Vorlage und Store-Datenschutzangaben an den gebauten Stand an; T-099a misst in frogs-Größe, ohne zu
reparieren, Behebungen folgen als T-099b. B12 (Zeitgrenzen und Totmannschalter der Sicherung) geht in T-132 ein, weil es
dieselben Skripte sind. Reihenfolge: T-134, dann T-099a; T-132 geht vor, sobald die Messwerte vorliegen. Codex arbeitet
an einer Aufgabe zur Zeit. Nicht vorgezogen: T-123 und T-124 (Antworten von frogs), T-125 (erst mit dem Fall), T-048 und
T-050 (D-063), T-073 (Chips mit frogs).
**Warum:** Das Recht ist die längste Uhr des PO; der Anwalt soll den gebauten Stand prüfen, nicht den von Migration 016.
Ob Lohnexport (fester Abbruch über 10.000 Zeilen), Antwortgrenzen und Zeitgrenzen bei frogs-Größe halten, ist nicht
belegt; das soll vor echten Daten feststehen, unabhängig davon, wie groß frogs startet.

## D-150 · Arbeitsbereich der Sicherung auf der Platte statt im RAM · 22.10.2026 · Tim (PO), Claude (TL)
Sicherung, Wochen- und Deploy-Probe und Wiederherstellung arbeiten in einem root-eigenen Ordner (0700) auf der Platte
statt im tmpfs `/run/taptime-backup` (382 MB). Jeder Lauf prüft vorher den Platz gegen die Alarmschwelle der Platte und
entfernt seinen Unterordner auch im Fehlerfall; Reste entfernen der nächste Lauf und der Systemstart. Verworfen: ein
größerer Server (Mehrkosten, der Bereich wächst nur mit dem RAM) und ein größerer RAM-Bereich (konkurriert mit der
Datenbank). Ersetzt die tmpfs-Pflicht aus der ersten Fassung der Sicherung (24.08.). T-132.
**Warum:** Die Probe am 18.10. brauchte für Basis, entpackte Basis und gut vier Stunden WAL mehr als 382 MB; mit
wachsender Datenbank scheitert auch die stündliche Sicherung. Auf der Platte sind 29 GB frei. Die Datenbank liegt
unverschlüsselt auf derselben Platte; eine kurzzeitige, root-eigene Arbeitskopie dort ist kein neuer Schutzbedarf.

## D-151 · Hetzner Cloud Backups bleiben an · 22.10.2026 · Claude (TL), Tim (PO)
Die täglichen Hetzner-Kopien der ganzen Serverplatte (sieben Plätze, Nürnberg) bleiben aktiv: ein schneller Rückweg für
den ganzen Server samt Einstellungen, ergänzend zur Borg-Sicherung der Datenbank. Sie enthalten Datenbank und
Zugangsdaten; alte Werte bleiben dort bis zu sieben Tage nach einer Rotation. Sie sind kein geprüfter Weg für einen
Datenbank-Restore. Rechtstexte (T-134) und Runbook (T-132) nennen sie. Empfehlung des TL, der PO hat am 22.10. nicht
widersprochen; Abschalten wäre ein PO-Schritt in der Hetzner-Konsole.
**Warum:** Bis zum 22.10. waren sie aktiv, aber nirgends dokumentiert (Fund des TL). Kosten: 20 % des Servertarifs.

## D-152 · Pilot erst nach T-099b; der Lohnexport liefert den ganzen Monat · 23.10.2026 · Claude (TL), Tim (PO)
Der Pilot startet erst, wenn T-099b ausgeliefert ist und das Werkzeug aus T-099a beide Profile ohne unerwartete Fehler
misst: alle Lesewege mit dem erwarteten Status, alle Exporte erfolgreich. Das gilt auch, wenn frogs mit wenigen Lehrern
beginnt. Der Lohnexport liefert einen ganzen Monat in einem Abruf; seine Grenze folgt aus der Pilotgröße und deckt
mindestens die doppelte frogs-Spitze (2 × 29.010 Zeitdatensätze). Alle Fristen eines Exports enden gemeinsam (F043);
über der Grenze kommt eine schnelle, verständliche Ablehnung statt 503. Fristen und Antwortgrenzen werden nicht als
Lösung hochgesetzt. Ändert die Einschränkung „vor dem Start nur, falls frogs mit allen beginnt“ in PLAN (T-099).
**Warum:** T-099a zeigt Ausfälle schon im erwarteten Profil, darunter den Kalender in der App für jede Rolle und den
Lohnexport in jedem Monat. Die Kalenderfunktion brauchte 15,8 s für 22 Datensätze; ihr Aufwand folgt nach erstem
Befund dem Gesamtbestand, nicht der angefragten Menge (in T-099b zu belegen). Ein kleiner Start wüchse also von Monat zu
Monat in den Fehler hinein. Fertig ist das Produkt erst,
wenn es einen vollständigen Monatsabschluss übersteht; ohne Lohnexport gelingt keiner.

## D-153 · Sperrbildschirm zeigt den neuen Zustand, solange die Sicherung aussteht · 26.10.2026 · Tim (PO), Claude (TL)
Ergänzt D-146: Ist eine Aktion vom Sperrbildschirm gebucht, aber ihr WAL noch nicht extern bestätigt, zeigt die Anzeige
sofort den neuen Zustand mit dem Zusatz „wird gesichert“ (etwa „Pause seit 16:49 · wird gesichert“); nach „Zeit
beenden“ verschwindet sie sofort (D-154). Die Knöpfe für den nächsten Schritt bleiben nutzbar; den Hinweis entfernt der
nächste Abgleich der App. Keine neue Buchung, keine automatische Wiederholung. Installierte Builds behalten ihr Verhalten. T-104e.
**Warum:** Am 23.10. zeigte der Sperrbildschirm nach jedem Tipp „Noch nicht bestätigt“, weil die externe Bestätigung in
der Produktion Minuten dauert; die Aktion war längst gebucht. Ein minutenlanges „Wird gesendet …“ verunsichert mehr, als
der Hinweis auf die laufende Sicherung (PO 26.10.).

## D-154 · Anzeige bleibt, solange eine Zeit läuft, und geht mit dem Ende · 26.10.2026 · Tim (PO), Claude (TL)
Ergänzt D-146 und D-148: Solange eine eigene Zeit läuft oder pausiert, lässt sich die Anzeige außerhalb der App so weit
wie die Systeme es erlauben nicht entfernen. Android: laufende Meldung; ab Android 14 kann man sie entsperrt
wegwischen, die App stellt sie dann sofort wieder her. iPhone: Apple lässt eine Live-Aktivität immer entfernen; die App
zeigt sie beim nächsten Öffnen wieder. Ist die Zeit beendet, verschwindet die Anzeige sofort (ersetzt die zehn Sekunden
„Zeit beendet“); nur bei einem Fehler bleibt sie mit „Erneut senden“ bzw. „Bitte App öffnen“. Wird die Zeit anderswo
beendet, merkt es das Handy erst beim nächsten Öffnen oder Tippen (keine Push-Nachrichten, D-133). T-104e.
**Warum:** Wunsch des PO am 26.10.: Die Anzeige soll zeigen, dass eine Zeit läuft, und nicht verschwinden, bevor sie endet.

## D-155 · Grenze v4/v3 im Export-Grenztest 1,50 · 26.10.2026 · Claude (TL)
Der Grenztest aus T-066 vergleicht Lohnexport v4 mit v3 auf 7.500 Zeilen. Seit Migration 063 sind beide etwa zehnmal
schneller; die drei Zusatzspalten von v4 (Herkunft, geändert, Kommentar) wiegen jetzt 2 bis 35 % je nach Rechner. Grenze
1,50 statt 1,30, Median aus fünf abwechselnden Läufen nach Aufwärmen (`1edb047`). Die krankhaften Pläne, für die der Test
entstand (Überschneidungssuche, Berechtigung je Zeile), kosten ein Vielfaches und scheitern weiter.
**Warum:** Nach zwei Review-Runden war die GitHub-CI rot (1,33), lokal lagen die Faktoren bei 1,02 bis 1,17. Die alte
Zahl beschrieb die Kostenverteilung vor 063, nicht das Risiko, das der Test abwehren soll.

## D-156 · Lohnexport: feste Formate für alle, nur Pflichtangaben statt Einstellungen · 28.10.2026 · Tim (PO), Claude (TL)
Lockert D-017 gezielt: Der Betrieb pflegt genau die Angaben, ohne die kein Lohnprogramm importiert, nämlich Personalnummer
je Person, Lohnart für Arbeitsstunden und für DATEV Berater- und Mandantennummer (mit T-123b). Weiter keine
Spaltenwähler, Vorlagen oder kundenspezifischen Formate. Feste Formate für alle Kunden: Einzelzeiten (bleibt),
Monatsübersicht (je Person und Monat, Stunden mit Dezimalkomma, deutsche Spalten) und je Lohnprogramm ein Importformat,
das erst mit dem ersten Kunden dieses Programms entsteht und mit einem echten Testimport abgenommen wird; zuerst
vermutlich DATEV (T-123b).
**Warum:** Alle Programme importieren im Kern Personalnummer, Monat, Lohnart und Wert. Ein ungetesteter Import ist
wertlos, DATEV hat allein zwei Formate (LODAS, Lohn und Gehalt). Formate je Kunde wären für einen Einzelgründer nicht
wartbar (PO 28.10.).

## D-157 · Fehlende Personalnummer bei Ehemaligen darf nachgetragen werden · 29.10.2026 · Tim (PO), Claude (TL)
Lockert D-141 für genau eine Angabe: Hat ein entzogener Zugang keine Personalnummer, darf der Administrator sie einmal
eintragen, mit demselben Protokoll wie bei Aktiven. Ändern und Entfernen bleiben bei Ehemaligen gesperrt (sie behalten
ihre Nummer, D-143); alles andere am entzogenen Zugang bleibt unverändert. Umsetzung mit T-123b, weil erst ein
Lohnprogramm-Import an einer fehlenden Nummer scheitert; bis dahin ordnet das Lohnbüro die Monatsübersicht selbst zu.
**Warum:** Wer kurz arbeitet und geht, bevor jemand seine Nummer pflegt, stünde sonst dauerhaft ohne Nummer in der
Lohnabrechnung (TL im Review T-123a). Die Personalnummer ist reine Lohnangabe; Offline-Berechtigungen, Belege und
Archive, für die D-141 gilt, hängen nicht an ihr.

## D-158 · Ohne Netz wie mit Netz: vorläufige Anzeige aus derselben Entscheidungslogik · 29.10.2026 · Tim (PO), Claude (TL)
Ohne Netz zeigt die App eine eigene Erfassung künftig wie mit Netz: laufende Zeit mit Uhr, Pause und Ende, in der App
und auf dem Sperrbildschirm. Der vorläufige Stand entsteht aus dem zuletzt bestätigten eigenen Stand und den noch nicht
übertragenen eigenen Erfassungen, ausgewertet mit derselben Business Engine wie auf dem Server, ohne zweite Logik. Ein
kleines Offline-Zeichen bleibt, bis der Server bestätigt; entscheidet er anders, zeigt die App das als Hinweis.
Verbindlich bleibt der Server; Verwaltung und Exporte zeigen nur seine Entscheidung. Stufe 1 (Anzeige) vor dem Pilot
(T-140), Stufe 2 (Sperrbildschirm-Knöpfe ohne Netz, T-140b) nach dem Pilot.
**Warum:** Offline sah eine gestartete Zeit aus wie nicht gestartet (PO-Test 29.10.). Lehrkräfte sollen nicht merken
müssen, ob Netz da ist; „One Tap. One Decision.“ bleibt, weil weiter der Server entscheidet.

## D-159 · Der bestätigte eigene Stand wird auf dem Gerät gespeichert · 29.10.2026 · Claude (TL)
Präzisiert D-158 und den T-140-Brief („nur im Speicher“): Damit die vorläufige Anzeige einen Neustart ohne Netz übersteht,
speichert die App den zuletzt vom Server bestätigten eigenen Stand (aktive Zeit-ID, Ziel mit Typ, ID und Anzeigename,
Beginn, Pausenbeginn, Bestätigungszeit). Er liegt als eine Spalte am vorhandenen Installationsbesitzer der verschlüsselten
Offline-Datenbank (lokales Schema 8), gebunden an Betrieb, Benutzer und Mitgliedschaft. Angelegt und überschrieben nur
nach einem Serverabruf ohne offene Erfassungen, mit Serverzeit als Bestätigungszeit. Entfernt bei Abmeldung, abgelehnter
Berechtigung, Wechsel von Konto, Mitgliedschaft oder Betrieb, Verwerfen des Offline-Kontexts und mit jeder neuen Quittung.
Unbekannt, fremd, abgelaufen oder älter als die Freigabe: keine vorläufige Uhr. T-140.
**Warum:** Rückfrage von Codex in T-140. Android beendet Apps im Hintergrund, ein Neustart ohne Netz ist also der
Normalfall. Kein Verlauf, keine neue Tabelle; den Namen enthält die Offline-Freigabe ohnehin.

## D-160 · Sperrbildschirm zeigt Kunden nur mit Initialen · 31.10.2026 · Tim (PO), Claude (TL)
Ersetzt D-147: Außerhalb der App (Android-Benachrichtigung, iPhone-Live-Aktivität samt Dynamic Island) erscheint ein Kunde
nur mit Initialen, zum Beispiel „M. K.“. Projekte und allgemeine Arbeit behalten ihren Namen, in der App bleibt der volle
Name. Das Gerät bildet die Initialen, bevor die Anzeige an das System geht; der volle Name erreicht das System nie. Die
Android-Benachrichtigung bleibt öffentlich sichtbar und behält ihre Knöpfe. T-141.
**Warum:** Kunden sind bei frogs Schüler, oft minderjährig, und den Sperrbildschirm sieht jeder, der das Handy sieht
(externes Review 30.10., P1). Initialen reichen der Lehrkraft, um die laufende Stunde zu erkennen (PO 31.10.).

## D-161 · iPhone: Sperrbildschirm-Knöpfe nur bei entsperrtem Gerät · 10.11.2026 · Tim (PO), Claude (TL)
Präzisiert D-146 für das iPhone: Pause, Weiter und Beenden in der Live-Aktivität wirken, sobald das iPhone entsperrt ist
(Face ID oder Code), auch auf dem Sperrbildschirm und bei geschlossener App; die App öffnet sich dabei nie. Ist das iPhone
gesperrt, verlangt iOS zuerst die Entsperrung. Android bleibt ohne Entsperren. Der Aktions-Intent läuft nur im
Hintergrund und holt nie etwas beim Öffnen der App nach (T-145).
**Warum:** Apple: Auf einem gesperrten Gerät sind Knöpfe in Widgets und Live-Aktivitäten inaktiv, bis man sich
authentifiziert (WidgetKit-Dokumentation, geprüft 10.11.). Am Gerät bestätigt (PO 10.11., iOS 26.5): Mit Face ID
wirken die Knöpfe sofort; wer auf das iPhone schaut, entsperrt es ohnehin.

## D-162 · Wiederaufnahme nach einem Restore: prüfen statt neu entscheiden · 11.11.2026 · Tim (PO), Claude (TL)
Ergänzt D-052 und D-055. Nach einer Wiederherstellung bietet die App ihre erhaltenen Belege unverändert erneut an (gleiche
IDs, Lease, Sequenz, Uhrbeleg). Kennt der Server das Ergebnis, gilt es unverändert. Fehlt es, weil Ereignis, Lease oder
Installation nach der Archivgrenze verloren gingen, bucht er nicht neu, sondern legt den Beleg mit benanntem Grund in die
Prüfung; die Lehrkraft sieht „wird nach Wiederherstellung geprüft“. Solange eine Person so einen Fall offen hat, gehen
auch ihre neuen Taps zur Prüfung. Abschluss durch Standortleitung (eigener Standort) oder Verwaltung, immer mit Grund; ein
Gerät, das nie zurückkommt, bleibt als unvollständig sichtbar. Keine neue Lease-ID in alter Evidenz (D-055). T-055a–d.
**Warum:** Der Entwurf T-055 zeigt, dass eine erneute Bewertung anders entscheiden kann als gezeigt: zwei Geräte, späte
Übertragung, geänderte Rechte. Ehrliche Prüfung ist sicherer als eine falsche Automatik (PO 11.11.). Lease nach
Archivnachweis, abgeleitetes Zeitfenster und signierte Kette folgen nach dem Pilotstart (T-055e).

## D-163 · Eigene Zeiten ändern und nachtragen, nur im laufenden Monat · 29.11.2026 · Tim (PO), Claude (TL)
Jede Person darf ihre eigenen abgeschlossenen Zeiten ändern und Zeiten nachtragen, aber nur im laufenden Kalendermonat
(Europe/Berlin). Für beides gilt dieselbe Grenze; das ersetzt den Vormonat aus D-067. Jede Änderung bleibt als Revision
nachvollziehbar und erscheint Standortleitung und Verwaltung als Hinweis, ohne Freigabepflicht. Ältere Monate ändert nur
die Verwaltung, wie bisher mit Grund. Umsetzung in T-147 vor dem Pilot.
**Warum:** Lehrkräfte berichtigen Tippfehler selbst, statt die Verwaltung zu belasten (PO im November). Die Monatsgrenze
verhindert, dass eine späte Änderung dem Monatsabschluss am Ersten widerspricht.

## D-164 · Online oder vor Ort ist eine Angabe am Zeiteintrag · 29.11.2026 · Tim (PO), Claude (TL)
Je Betrieb zuschaltbar; ohne Schalter bleibt alles wie heute. Eine Erfassung mit Karte gilt immer als „vor Ort“. Beim
manuellen Starten und beim Nachtragen wählt man „Vor Ort“ oder „Online“, in App und Web, ohne Vorauswahl. Die Angabe
gehört zum Zeiteintrag und lässt sich später mit Protokoll ändern; alte manuelle Einträge und alte Apps bleiben „nicht
angegeben“. Der Export bekommt eine eigene Spalte in den Einzelzeiten (neue Version, die alte bleibt), getrennte Summen
in der Monatsübersicht und dasselbe Feld für Business Central (T-124). Taptura rechnet keine Preise oder Löhne;
Lohnarten je Art folgen mit T-123b. Umsetzung in T-148.
**Warum:** frogs rechnet Online- und Präsenzstunden getrennt ab (PO 29.11.). Die zusätzliche Auswahl entsteht nur dort,
wo sie Geld betrifft, und nur für Betriebe, die sie brauchen (Vision-Check 1).

## D-165 · White Label: Logo und Farben je Betrieb, eingerichtet vom Betreiber · 29.11.2026 · Tim (PO), Claude (TL)
Nach der Anmeldung zeigen App und Web Logo und Farben des Betriebs; „von Taptura“ bleibt klein sichtbar. Store-Name,
App-Symbol, Anmeldeseite, Einladungsmail und Sperrbildschirm bleiben Taptura. Nur der Betreiber richtet das ein, als
Einmalleistung bei der Einführung. Zwei Stufen: „Marke“ (Logo und eine Akzentfarbe, T-149) und „Marke Plus“ (ganzes
Farbschema für hell und dunkel, erst mit dem ersten Auftrag). Unlesbare Kombinationen lehnt das System ab; die
Statusfarben „läuft“ und „braucht dich“ sind nur in „Marke Plus“ änderbar. Die Preise legt der PO fest (Vorschlag TL:
790 € und 1.490 € einmalig). Eine eigene Store-App gibt es nur auf Anfrage nach dem Pilot.
**Warum:** Wunsch von frogs und an alle Kunden verkaufbar (PO 29.11.). Apple lässt Vorlagen-Apps nur vom Inhaltsanbieter
einreichen (Richtlinie 4.2.6), und vor der Anmeldung kennt die App den Betrieb nicht. Die Einrichtung durch den
Betreiber spart den Datei-Upload für Kunden und hält die Lesbarkeit in einer Hand.

## D-166 · Der Betreiber schaltet „Online / vor Ort“; ein Deploy nach T-147 · 30.11.2026 · Tim (PO)
Ergänzt D-164: Den Schalter je Betrieb setzt nur der Betreiber im Betreiber-Bereich, wie beim White Label (D-165). Der
gemeinsame Deploy mit T-144 und T-055 wandert hinter T-147. Er liefert dann auch T-148, T-149 und T-147 aus, mit einem
App-Build für alles. Die Reihenfolge Server, Apps, Mindest-Builds aus DEPLOY.md bleibt.
**Warum:** Der Schalter ist eine Entscheidung bei der Einführung eines Kunden. Der PO ist derzeit nicht am Mac, und ein
Build statt mehrerer spart Geräteabnahmen. Bis zum Deploy kann der harmlose WAL-Fehlalarm aus T-144 erneut auftreten.

## D-167 · Jede Umsetzung läuft über einen Pull Request · 30.11.2026 · Tim (PO), Claude (TL)
Development arbeitet auf einem Zweig `task/<aufgabe>` und öffnet einen Pull Request gegen `main`; die volle CI läuft
dort, bevor etwas auf `main` liegt. Der TL holt den Zweig selbst und prüft einen bestimmten Commit. Gemergt wird nur
dieser, als Squash-Merge, nach `APPROVED` und mit grüner CI. Dokumentations-Commits des TL gehen weiter direkt auf
`main`. Der Ablauf steht in AGENTS 7. Stufe 2 (T-155) erzwingt ihn technisch mit einer Schutzregel für `main`.
**Warum:** Bisher lief die echte CI erst nach dem Push auf `main`. Am 29.11. war `main` zweimal rot (drei Ursachen,
keine im Diff), und ein roter Lauf blockiert den Image-Bau. Der TL kann Docker-Tests nicht selbst ausführen und bekam
den Stand nur über den Mac des PO. Mit dem Pull Request bleibt `main` auslieferbar, und der Review hängt nicht mehr an
der Verbindung zum Mac. Jede Aufgabe kostet dafür etwa einen CI-Lauf mehr.

## D-168 · Manueller Start in der App mit zwei Start-Knöpfen · 30.11.2026 · Tim (PO)
Ist „Online / vor Ort“ eingeschaltet, startet die App eine manuelle Erfassung mit „Vor Ort starten“ oder „Online
starten“: Ein Tipp wählt und startet. Im Offline-Bildschirm und in den Formularen für Nachtrag und Änderung bleibt es
bei „erst wählen, dann speichern“. Das Web behält vorerst seine Auswahlliste.
**Warum:** One Tap. One Decision. In der ersten Fassung stand die Auswahl hinter der Zielliste und der gesperrte
Startknopf fest darunter; bei langen Listen war die Auswahl nicht zu sehen (TL-Review T-148b).

## D-169 · White Label „Marke“: zwei Farbwerte, zwei PNG-Logos, eigener Leseweg · 30.11.2026 · Claude (TL)
Präzisiert D-165 für T-149. Die eine Akzentfarbe des Kunden hat zwei Werte, für die helle und für die dunkle
Darstellung. Das Logo gibt es für hellen und für dunklen Hintergrund, als PNG. Die Akzentfarbe ersetzt Akzent- und
Aktionsfarbe, sonst nichts. Der Server prüft beim Speichern Kontrast und Bilddaten und lehnt sonst ab. Web und App
holen die Marke über einen eigenen Leseweg mit Version; die Sitzung bleibt unverändert. „Marke Plus“ wird später eine
neue Vertragsversion mit weiteren Farben.
**Warum:** Eine Farbe, die auf Weiß lesbar ist, ist es auf Dunkel selten. PNG sieht in Web und App gleich aus und
braucht keine Bereinigung wie SVG. Die Sitzung wird bei jedem Start gelesen und soll klein bleiben; ein eigener Leseweg
lässt alte Apps unberührt. Die CSP des Web erlaubt Bilder als `data:` schon heute.

## D-170 · Preis für frogs nach tatsächlicher Nutzung · 30.11.2026 · Tim (PO)
Ersetzt den Preisrahmen für frogs aus D-116. Mit frogs vereinbart: Etwa drei Monate wird beobachtet, wie viele
Personen das System im Schnitt nutzen; daran hängt ein Festpreis. Gezählt werden je Monat nur Personen, die in diesem
Monat wirklich Zeiten erfasst haben, nicht alle aktiven Zugänge. Plan des PO, mit frogs noch zu verhandeln: Zahlung im
Voraus für je drei Monate, berechnet aus dem Durchschnitt der drei Monate davor, zuerst aus den Pilotmonaten.
Zählregel (TL): mindestens ein gültiger, nicht gelöschter Zeiteintrag mit Beginn im Kalendermonat (Europe/Berlin), auch
nachgetragen, Rolle egal; der Durchschnitt ist das Mittel der Monatszahlen. Offen: Pilotmonate kostenlos oder nicht,
Betrag je Person oder Staffeln, Mindestbetrag, Vertragstext (durch einen Anwalt prüfen). D-087 bleibt die Regel für
andere Kunden.
**Warum:** frogs zahlt für echte Nutzung, und beide Seiten rechnen an derselben Zahl nach (T-156).

## D-171 · Der TL prüft nach Risiko; voller CI-Nachbau nur noch im Paket · 30.11.2026 · Tim (PO), Claude (TL)
Seit D-167 läuft die echte CI vor dem Merge auf dem Pull Request. Der TL baut sie deshalb nicht mehr nach jeder
Aufgabe nach. Immer: den Diff am Quelltext lesen und das Ergebnis der CI prüfen; Development legt dafür die Ausgabe
von `gh pr checks` in den Review-Ordner. Bei Anmeldung, Mandantentrennung, personenbezogenen Daten, Geld und Umbau der
Datenbank zusätzlich: Tests der betroffenen Workspaces selbst ausführen und Stichproben der Schwächungsproben. Der
volle Nachbau läuft vor jedem Deploy, nach einem roten Lauf auf GitHub und wenn eine Aufgabe die CI selbst ändert.
Blockiert wird nur mit P0 oder P1 (AGENTS 5); fehlt ein im Brief verlangter Nachweis, ist das P1 und heißt auch so.
**Warum:** Der Nachbau (40 Minuten) hat in T-148b, T-149a und T-149b nichts gefunden, was die CI nicht zeigt. Gefunden
haben das Lesen und die eigenen Angriffe. In T-149a wurde wegen P2 eine Runde verlangt; das war unsauber eingestuft.

## D-172 · Eigene Zeiten: Grenzen für T-147 · 30.11.2026 · Tim (PO)
Präzisiert D-163. Im laufenden Kalendermonat (Europe/Berlin, nach dem Beginn des Eintrags) darf jede Person eigene
abgeschlossene Zeiten ändern, nachtragen und löschen, ohne Grund (D-131). Ändern heißt alles: Beginn, Ende, Kunde oder
Schüler, online oder vor Ort. Die Grenze gilt jetzt auch für das Löschen; bisher hatte es keine. In älteren Monaten
ändern Administrator und Standortleitung die Zeiten anderer Personen wie heute mit Grund. Eigene ältere Zeiten ändert
nur ein Administrator, mit Grund; eine Standortleitung fragt dafür einen Administrator. Was jemand selbst geändert,
nachgetragen oder gelöscht hat, steht im Web unter „Zeiten prüfen“ in einer Liste „Selbst geändert“, nur zum Lesen
und ohne Freigabe; die Standortleitung sieht ihren Bereich.
**Warum:** Eine Grenze für alle drei Wege, sonst umgehen Löschen und Nachtragen die Regel. Über Löschen und Nachtragen
ging „alles ändern“ schon; beim Ändern bleiben vorher und nachher sichtbar.

## D-173 · Fremde Zeiten: D-134 bleibt; das Ziel ändert man nur an eigenen Zeiten · 01.12.2026 · Claude (TL)
Berichtigt D-163 und D-172. Dort steht für Zeiten anderer Personen „wie heute mit Grund“. Richtig ist D-134: Die
Standortleitung ändert, trägt nach und beendet fremde Zeiten mit Grund, der Administrator ohne; Löschen braucht in
keiner Rolle einen Grund. Den Wechsel von online und vor Ort an einer fremden Zeit begründet jede Rolle (T-148). Neu
aus D-172 bleibt: Eigene ältere Zeiten ändert, trägt nach und löscht nur ein Administrator, mit Grund; beim Löschen
wählt er einen der vorhandenen Gründe. Kunde, Schüler oder Projekt lassen sich nur an eigenen Zeiten ändern; bei
fremden Zeiten bleibt es bei Beginn, Ende und online oder vor Ort (D-092). So ist T-147a gebaut (Migration 074).
**Warum:** Der TL hatte D-134 beim Schreiben von D-163, D-172 und des Briefs nicht gelesen. Development hat
nachgefragt. Seither sucht der TL vor jedem Brief alle Entscheidungen zum Thema, nicht nur die letzten.

## D-174 · „Selbst geändert“ zeigt keine Prüfentscheidungen · 30.11.2026 · Tim (PO)
Ändert eine Standortleitung oder ein Administrator eigene Zeiten über einen Prüffall oder eine Wiederaufnahme, steht
das nicht in der Liste „Selbst geändert“ (D-172). Die Monatsgrenze der Standortleitung gilt auch auf diesem Weg,
und die Entscheidung bleibt mit Grund in der Historie der Zeit. Gewählt vom PO im Chat mit Development während
T-147a; der TL hat den Schnitt im Review angenommen und hier am 01.12. festgehalten. Ob die Liste das später zeigt,
entscheidet der PO, am ehesten mit dem Monatsabschluss (T-152).
**Warum:** Die Liste zeigt, was ohne Grund und ohne Freigabe geändert wird. Eine Prüfentscheidung hat einen Grund und
einen eigenen Ablauf. Der Weg steht nur der Leitung offen, und die Zeitbox von T-147a war erreicht.

## D-175 · T-154, T-156 und T-146 kommen vor den gemeinsamen Deploy · 01.12.2026 · Tim (PO)
Ändert D-166: Der gemeinsame Deploy wandert hinter T-154, T-156 und T-146. Er liefert dann T-144, T-055, T-148, T-149,
T-147, T-154 und T-156 aus, mit einem App-Build für alles; T-146 ändert nur Tests. Die Reihenfolge Server, Apps,
Mindest-Builds aus DEPLOY.md bleibt. Den vollen CI-Nachbau (D-171) macht der TL unmittelbar vor dem Deploy.
**Warum:** Der PO ist weiter nicht am Mac. T-154 hat einen App-Teil; im selben Build spart das einen Build und eine
Geräteabnahme. Preis: Das Paket wird größer, eine Ursache beim Deploy ist schwerer einzugrenzen, und bis dahin kann der
harmlose WAL-Fehlalarm aus T-144 erneut auftreten.

## D-176 · Nutzungszahl je Monat: Anzeige, Durchschnitt, kein gespeicherter Wert · 01.12.2026 · Claude (TL)
Ergänzt die Zählregel aus D-170 für T-156. Gezeigt werden der laufende Monat und die drei Monate davor, je Betrieb im
Betreiber-Bereich und für den Administrator des Kunden im Web. Der Durchschnitt ist das Mittel der drei abgeschlossenen
Monate vor dem laufenden, mit einer Nachkommastelle; er erscheint erst, wenn der Betrieb alle drei Monate vollständig
bestand. Die Zahl wird bei jedem Aufruf aus den wirksamen Zeiten berechnet und nicht gespeichert. Wer später eine Zeit
nachträgt, ändert oder löscht, ändert damit die Zahl des betroffenen Monats, bis der Monatsabschluss (T-152) sie
festhält. Eine laufende Zeit zählt im Monat ihres Beginns. Empfehlung an den PO: Die Rechnung nennt den Tag, an dem
die Zahl abgelesen wurde. Wie gerundet und ab wann berechnet wird, regelt der Vertrag mit frogs.
**Warum:** Beide Seiten sollen dieselbe Zahl nachrechnen können (D-170). Eine gespeicherte Zahl könnte von den
sichtbaren Zeiten abweichen, und vor dem Monatsabschluss gibt es keinen Zeitpunkt, an dem ein Monat feststeht.

## D-177 · Nachzug aus T-156 kommt in T-146; Lastmessung künftig mit Historie · 01.12.2026 · Claude (TL)
Ändert D-175 in einem Punkt: T-146 ändert nicht nur Tests, sondern bringt die Migration 077 mit und gehört damit zum
gemeinsamen Deploy. 077 stellt die Zählung aus T-156 so um, dass sie nur die Zeiten des angezeigten Fensters liest;
die Ergebnisse bleiben gleich. Dazu kommen zwei Tests, die im Review von T-156 fehlten (Fenster am Monatswechsel,
junger Betrieb in der Betreiber-Übersicht). Jede Lastmessung verlangt der TL künftig mit zwei Jahren Historie je
Betrieb, nicht nur mit dem angezeigten Zeitraum. Die Monate bleiben in beiden Oberflächen als Zahl stehen
(`2026-12`); das hat der PO am 01.12. im Chat mit dem TL entschieden.
**Warum:** Die Abfrage aus 076 liest alle Zeiten eines Betriebs und filtert danach. Bei 120.000 Zeiten dauert ein
Aufruf 0,35 bis 0,5 Sekunden statt 0,07 (Messung TL). Der Brief zu T-156 verlangte die Messung nur mit vier Monaten
Daten, deshalb fiel es erst im Review auf. Ein eigener Pull Request würde einen CI-Lauf und eine Abnahme mehr kosten.

## D-178 · AVV auf Basis der EU-Standardvertragsklauseln · 02.12.2026 · Claude (TL)
Der Vertrag zur Auftragsverarbeitung mit Kunden nutzt die Standardvertragsklauseln der EU-Kommission für
Auftragsverarbeiter (Durchführungsbeschluss (EU) 2021/915) im amtlichen Wortlaut. Der eigene Text wählt nur die
vorgesehenen Optionen, ergänzt wenige Punkte und füllt die vier Anhänge. Gewählt: allgemeine Genehmigung der
Dienstleister mit 30 Tagen Vorlauf, Meldung von Verletzungen binnen 48 Stunden, Rückgabe und Löschung je binnen
30 Tagen nach Vertragsende. Alle Fristen stehen als Vorschlag in Klammern; der PO bestätigt sie mit frogs. Quelle
ist `ADO/06_Recht/AVV_Vertrag_Entwurf.md`; dieselbe Fassung liegt als Dokument zum Verschicken beim PO.
**Warum:** Den amtlichen Text muss der Kunde kaum verhandeln, und er deckt Art. 28 DSGVO vollständig ab. Der TL ist
kein Anwalt; die anwaltliche Prüfung bleibt Empfehlung und ist für den Pilot keine Voraussetzung (D-116). Offen
bleiben das Löschwerkzeug (T-016) und die Drittlandfrage beim Anmeldedienst (D-006).

## D-179 · Kleinigkeiten der App kommen vor den neuen App-Builds · 06.12.2026 · Tim (PO)
Vor den App-Builds zum Deploy vom 01.12. setzt Development fünf kleine Befunde der App um (T-158): gewähltes Ziel
wieder abwählen, Grundfeld ohne Flackern, Text beim Löschen, Hinweis bei mehr als 50 offenen Fällen, Logo im Kopf
nach Seitenverhältnis. Dazu kommt der richtige Schlüsselname in `DEPLOY.md`. Die Auswahl hat der TL getroffen: nur
App, nur Anzeige und Texte, kein Server. Builds und Geräteabnahme folgen danach einmal für alles.
**Warum:** Development hat bis zu den Antworten von frogs keinen Auftrag. Ein eigener Build nur für diese Punkte
würde später eine zweite Geräteabnahme kosten. Preis: Die Builds kommen etwa einen halben Tag später.

## D-180 · Qualitätsziel der Inventur und Regeln für ein einheitliches Bild · 06.12.2026 · Tim (PO), Claude (TL)
Ziel des PO: Ein fremder, erfahrener Entwickler bekommt den ganzen Projektordner und ist von Aufbau, Architektur,
Dokumentation und Arbeitsweise überzeugt. Regeln des TL dazu: (1) Dokumente auf Deutsch; Code, Bezeichner, Kommentare
und Commit-Nachrichten auf Englisch. (2) Dokumente nennen das Produkt wie `shared/product.json`; der technische Name
`taptime` bleibt, „TapTim.e“ entfällt. (3) Kommentare nennen den Grund, nicht die Entstehung; keine Aufgaben-Kennung
im Code, eine D-Nummer oder ein ADR nur, wenn sich die Regel nicht aus dem Code ergibt. (4) Dateien heißen nach ihrem
Inhalt. (5) Angewendete Migrationen bleiben unverändert, auch in Kommentaren. (6) Jeder Pull Request ergänzt eine
Zeile im CHANGELOG. (7) Mechanische Aufgaben belegen: gebaute Ausgabe und Testnamen gleich. Dafür ist ein Formatter
als Entwicklungs-Abhängigkeit erlaubt (T-157b).
**Warum:** Prüfbericht von Development (34 Befunde) und Prüfung des TL: starke Technik, aber Einstiegsdokumente aus
der Zeit vor dem ersten Code und Spuren der Entstehung im Code. Große Umbauten warten bis nach dem Pilotstart.

## D-181 · Entscheidungen des PO zur Inventur · 06.12.2026 · Tim (PO)
(1) Das Archiv `ADO/99_Archive` wird entfernt; der Stand davor trägt das Tag `archiv/2026-12-06`. (2) Alte Zweige,
Review- und Build-Ordner werden nach einer Liste des TL gelöscht. (3) Development trägt einmalig die belegten
Testnamen in `acceptance.yml` ein; die neuen Texte zu LK-10, DS-5 und DS-10 legt der TL dem PO vorher vor.
(4) Interne Unterlagen bleiben im Projekt, Fremde bekommen Zugang nur mit Vertraulichkeits-Vereinbarung. Alle
Unterlagen werden überarbeitet, Unnötiges wird gelöscht. Das gilt auch für dieses Protokoll: Es hält künftig nur
den geltenden Stand fest; Doppeltes, Überholtes und Widersprüchliches entfällt, Git bleibt die Historie. Die
Nummern bleiben auffindbar, weil Code und Migrationen sie nennen. Bis die neue Fassung vorliegt, gilt AGENTS 6
weiter. (5) Die großen Dateien werden erst nach dem Pilotstart aufgeteilt.
**Offen:** ob `tb-infra.de` auf Dauer die Tag-Domain bleibt (D-119) und D-061 damit entfällt; die Android-Kennung
vor dem ersten Play-Upload (die Play-App ist noch nicht angelegt). **Warum:** Im Projekt steht nur, was gilt.

## D-182 · Name Taptura; Kundenadressen auf taptura.de, Betreiber bleibt auf tb-infra.de · 06.12.2026 · Tim (PO)
Der Produktname ist Taptura. `taptura.de` ist registriert (INWX, 06.12.). Alles, was Kunden sehen, zieht dorthin:
`taptura.de` (Website, „App laden“, Adresse auf neuen Karten), `portal.taptura.de` (Web für alle Rollen, bisher
`admin.`), `api.taptura.de` (Apps) und der Absender der Mails. Der Betreiber-Bereich bleibt auf
`betreiber.tb-infra.de`, getrennt vom Kunden-Web. Die bisherigen Adressen gelten im Übergang weiter, Karten mit
`tb-infra.de` auch (D-050, D-119). Damit ist D-061 erfüllt. Ablauf: T-159a neue Adressen zusätzlich; T-159b Apps,
Links, Mails und Standardadressen mit neuen App-Builds; T-159c nach dem Pilotstart Weiterleitung der alten
Kundenadressen. Die Website wird erst mit Impressum und Datenschutzerklärung öffentlich, die Pflichtseiten für die
Stores zuerst (T-161). Die Android-Kennung für den Play Store wird vor dem ersten Upload neu festgelegt (T-160).
**Warum:** Vor dem ersten Kunden kostet der Umzug am wenigsten. Die Markenrecherche bleibt beim PO (PLAN, Phase 2);
eine Websuche des TL fand keinen gleichnamigen Anbieter, das ersetzt die Recherche nicht.

## D-183 · White Label kostet einmalig 499 €; „Marke Plus“ auf Anfrage · 07.12.2026 · Tim (PO)
Ersetzt den Preisvorschlag in D-165. „Marke“ (Logo für hellen und dunklen Hintergrund und eine Akzentfarbe) kostet
einmalig 499 €. „Marke Plus“ (ganze Farbgebung) gibt es auf Anfrage zu einem Preis je Auftrag; gebaut wird sie mit
dem ersten Auftrag. White Label ist in keinem Paket enthalten. Der Rest von D-165 gilt weiter.
**Warum:** Ein Einmalpreis passt zur Einmalleistung (D-165) und ist für Kunden einfach zu verstehen.

## D-184 · Neue Website nach dem Entwurf vom 07.12.; Stempelpunkte erst nach dem Pilot · 07.12.2026 · Tim (PO)
Die Startseite wird neu gebaut (T-161). Die Richtung des Entwurfs ist freigegeben (Artifact „Taptura Website –
Entwurf“, PO 07.12.: „ungefähr so“): der Ablauf als Animation zum Selbst-Tippen, Funktionen in vier Reitern, White
Label zum Ausprobieren, ein Preisrechner, Fragen zum Aufklappen. Von der Startseite führt ein Verweis ins Portal.
Die Website nennt Pakete nach D-087, nie das Modell für frogs (D-170). Ändert D-144: Die Stempelpunkte erscheinen
erst nach dem abgeschlossenen Pilot auf der Website; der Abschnitt „Bald verfügbar“ (T-129) entfällt mit der neuen
Seite. **Offen beim PO:** die Paketpreise (Vorschlag TL vom 07.12.: bis 5 Zugänge kostenlos, dann Staffeln von 25 €
bis 449 € im Monat bis 200 Zugänge), die Kontaktadresse und der Feinschliff der Texte.
**Warum:** Besucher sollen den Ablauf selbst erleben; angekündigt wird nur, was es schon gibt.

## D-185 · Jede Auslieferung bekommt ein Git-Tag · 07.12.2026 · Claude (TL)
Nach jedem erfolgreichen Deploy setzt der PO das Tag `deploy/<JJJJ-MM-TT>-<kurzer Commit>` auf den ausgelieferten
Commit und überträgt es. Erstes Tag: `deploy/2026-12-07-175c223`. Der Befehl kommt mit T-159b in die DEPLOY.md.
**Warum:** Was wann in Produktion ging, stand bisher nur in STATUS. Ein Tag macht es in Git selbst nachprüfbar.

## D-186 · Website: Preise, Kontaktweg und Darstellung · 07.12.2026 · Tim (PO)
Entscheidungen zum Prüfbericht von Development (T-161a) und zum Entwurf, Fassung 14. **Preise (ergänzt D-184, dort
nicht mehr offen):** bis 5 aktive Zugänge 0 €, bis 10: 25 €, bis 20: 49 €, bis 35: 85 €, bis 50: 119 €, bis 75: 175 €,
bis 100: 229 €, bis 150: 339 €, bis 200: 449 € im Monat, darüber auf Anfrage. Jedes Paket enthält alle Funktionen;
die Pakete unterscheiden sich nur in der Zahl der Zugänge (D-087). Die Steuerangabe zu den Preisen folgt mit der
Gewerbe-Bestätigung. **Kontakt:** Demo-Anfragen laufen über einen E-Mail-Knopf mit sichtbarer Adresse
`kontakt@taptura.de`, kein Formular. **Darstellung:** Überschrift „Ein Tippen. Zeit erfasst.“; der Ablauf spielt
einmal von selbst und lässt sich anhalten und neu abspielen; nur dunkel, kein Umschalter; die Demo ist mit „in etwa
20 Minuten“ angekündigt. Texte folgen dem Faktencheck des Prüfberichts.
**Warum:** Ein Besucher soll ohne Rückfrage sehen, was sein Betrieb zahlt. Eine sichtbare Adresse funktioniert auch
ohne eingerichtetes Mail-Programm und braucht keinen Formulardienst.

## D-187 · White Label „Marke“: Logo und zwei Farben · 07.12.2026 · Tim (PO)
Berichtigt den Wortlaut von D-183. „Marke“ umfasst das Logo für hellen und dunklen Hintergrund und zwei frei
wählbare Farben, eine für die helle und eine für die dunkle Ansicht (`light_accent` und `dark_accent`, Migration
073). Preis und alles Übrige aus D-183 gelten.
**Warum:** So ist es gebaut (T-149a) und mit dem PO besprochen. „Eine Akzentfarbe“ in D-183 war missverständlich.

## D-188 · Anbindung an bestehende Systeme nur auf Anfrage · 07.12.2026 · Tim (PO)
Die Website nennt die Anbindung an ein bestehendes System des Kunden als Leistung auf Anfrage, ohne Zusage:
„Anbindung an Ihr bestehendes System: auf Anfrage. Wir prüfen gemeinsam, was möglich ist.“ Stand im Code: Es gibt
keine Schnittstelle für Kunden, nur den CSV-Export. Die erste Anbindung ist T-124 (Business Central für frogs).
Gebaut und bepreist wird je Auftrag.
**Warum:** Interessenten fragen danach. Versprochen wird nur, was es gibt (D-184).

## D-189 · Android-Kennung `de.taptura.app` · 08.12.2026 · Tim (PO)
Die Android-App heißt technisch `de.taptura.app`, die Prüf-Varianten `de.taptura.app.productionvalidation` und
`de.taptura.app.validation` (bisher `com.tim180201.mobile` mit denselben Endungen). Das iPhone behält seine Kennung:
Sie erscheint in keinem Link, und ein Wechsel hieße eine neue App bei Apple. Umsetzung in T-160 vor den App-Builds
für den Pilot; `assetlinks.json` nennt im Übergang alte und neue Kennungen (D-119, T-160b).
**Warum:** Die Kennung steht im Play-Store-Link und in der Geräteverwaltung von Kunden und ist nach dem ersten Upload
fest. Die Play-App ist noch nicht angelegt, und die Apps werden ohnehin neu gebaut.

## D-190 · iPhone: Erfassen über die Mitteilung erst mit den neuen Karten · 08.12.2026 · Tim (PO)
Eine Zwischenstufe mit den heutigen Karten (die Mitteilung öffnet die App, die App scannt sofort selbst) wird nicht
gebaut. Das Erfassen ohne geöffnete App kommt mit T-073: NTAG 424 DNA mit einer einmaligen Adresse je Berührung; die
Person tippt auf die Mitteilung, die App öffnet sich und erfasst (D-037). Ein Musterset ist bestellt. Zuerst prüfen
TL und PO, ob die neuen Karten mit den heutigen Apps als gewöhnliche Karten funktionieren (BEKANNTE). Für T-073
schreibt der TL vor der Umsetzung einen Entwurf, unter anderem zum Fall ohne Netz.
**Warum:** Mit den heutigen Karten liefert das iPhone im Hintergrund nur die gemeinsame Adresse, nie die
Seriennummer. Die Zwischenstufe wäre ungetestet und mit T-073 wieder zu ersetzen.

## D-191 · Impressum und Datenschutzerklärung vor den App-Builds · 08.12.2026 · Tim (PO)
Impressum (§ 5 DDG) und Datenschutzerklärung erscheinen öffentlich unter `taptura.de/impressum` und
`taptura.de/datenschutz`, vor der neuen Startseite, die hinter dem Passwort bleibt. App, Portal und die öffentlichen
Seiten verlinken beide (T-164). Die Angaben fürs Impressum hat der PO am 08.12. genannt (Name, Anschrift, Telefon,
`kontakt@taptura.de`); eine Umsatzsteuer-ID folgt, falls vorhanden. Die Datenschutzerklärung entwirft der TL aus dem
Code und den Unterlagen in `ADO/06_Recht/`; vor echten Daten prüft sie ein Anwalt. Präzisiert D-182: Die
Pflichtseiten warten nicht auf die Gewerbe-Bestätigung.
**Warum:** Die Pflicht hängt am geschäftlichen Angebot, nicht an der Bestätigung (IHK Düsseldorf, Stand Januar
2026). Apple verlangt einen Link zur Datenschutzerklärung. Mit den Links in der App muss der Store-Build dafür nicht
mehr geändert werden.

## D-192 · Anmelde-Mails über das INWX-Postfach statt über Brevo · 09.12.2026 · Tim (PO)
Ersetzt: den Versandweg aus D-057; der Grundsatz bleibt (Supabase verschickt, unser Backend hat keinen Mailcode).
Supabase verschickt Einladungen und Passwort-Mails seit dem 09.12. über `smtp.webspace.bz:587` mit dem Postfach
`no-reply@taptura.de`. Dessen Passwort liegt nur im Supabase-Dashboard und im Passwortmanager des PO; Fehlermeldungen
gehen an `verwaltung@taptura.de` (D-193). Geprüft an einer Passwort-Mail: SPF, DKIM und DMARC bestanden, Link ohne
Umleitung. Brevo: Schlüssel gelöscht, das Konto schließt der PO nach einigen stabilen Tagen.
**Warum:** Brevo schaltet das Verfolgen von Klicks und Öffnungen bei Transaktionsmails nur im Enterprise-Tarif auf
Anfrage ab (im Konto des PO nur „anonym“) und leitet alle Links über eigene Server, auch Einladungs- und
Rücksetzlinks. INWX verfolgt nichts, steht in Berlin, der AVV ist unterschrieben, das Paket erlaubt 500 Mails je
Stunde und Domain. Nachteil: keine Zustellübersicht; Fehlermeldungen kommen als Mail an `verwaltung@`.

## D-193 · Eigenes Postfach `verwaltung@taptura.de` für Konten und Abos · 09.12.2026 · Tim (PO)
Konten und Abos von Taptura laufen künftig über `verwaltung@taptura.de`, ein eigenes Postfach getrennt von
`kontakt@` und `support@`. Kein Agent und kein Werkzeug des Agenten-Systems bekommt Zugriff darauf. Bestehende Konten
stellt der PO einzeln um, nicht alle auf einmal. Ausnahme: Das INWX-Konto bleibt auf der privaten Adresse des PO.
**Warum:** Mails zum Zurücksetzen von Passwörtern für Hetzner, GitHub oder Supabase dürfen nie in einem Postfach
liegen, das Agenten lesen. Bei INWX liegen Domain und Postfächer; fiele dort etwas aus, wäre das Konto sonst nur über
eben diese Postfächer zu retten.

## D-194 · Kundensupport über das Agenten-System: Regeln · 09.12.2026 · Tim (PO)
Das Agenten-System entwirft Antworten aus `support@taptura.de`; jeder Entwurf geht vor dem Versand an Tim. Maßgeblich
ist das Übergabepaket `taptura-support-katalog.md` des TL (beim PO, nicht im Repository), 89 Anfragen mit Stufen.
Preise nennt der Support erst, wenn sie auf der Website stehen und die Steuerangabe geklärt ist. Support-Zeiten
Mo–Fr 9–17 Uhr, Antwort in der Regel binnen eines Werktags; „sofort“-Fälle erreichen Tim auch außerhalb. Deutsch
und Englisch. Nie bestätigen, ob es zu einer Adresse ein Konto gibt. App-Links gibt nur Tim heraus. Verlorenes
Handy: neues Passwort, nie „Zugang entziehen“. Echte Kundenmails erst mit benanntem KI-Dienst (EU, AV-Vertrag,
kein Training, höchstens 30 Tage Speicherung) samt Eintrag in AVV und Datenschutzerklärung. Daraus T-165.
**Warum:** Empfehlungen des TL zu den 20 offenen Fragen des Katalogs, vom PO am 09.12. alle übernommen.

## D-195 · KI-Dienst im Support: Mistral AI, in AVV und Datenschutzerklärung · 09.12.2026 · Tim (PO)
Ergänzt D-194. Der KI-Dienst ist Mistral AI, Paris, nur über `api.mistral.ai` mit Chat Completions, mit Zero Data
Retention und abgeschaltetem Training (Verwaltungskonsole 09.12.2026, Fotos beim PO unter
`~/Dokumente/Taptura/Datenschutz/`). Vertrag: DPA vom 27.07.2026, per Verweis Teil der Vertragsbedingungen. Der
AVV-Entwurf mit frogs nennt Mistral in Anhang IV und beschreibt den Support in Ziffer 1.1, Anhang II und Anhang III
Abschnitt 10; Hetzner- und INWX-Zeile sind angepasst. Die Datenschutzerklärung bekommt einen Absatz in Abschnitt 4
und eine Zeile in Abschnitt 11 (T-166, Wortlaut in den Hinweisen der Datei). Der PO hat beide Fassungen am 09.12.
freigegeben; sie sind nicht anwaltlich geprüft. Vor der Unterschrift des AVV und vor echten Supportmails: Schwärzung
(C-015) und Löschung im Postfach (C-016) fertig und getestet, Konto unter den Commercial Terms von Mistral bestätigt,
Anhang III Abschnitt 10 am umgesetzten Ablauf geprüft.
**Warum:** D-194 verlangt einen benannten KI-Dienst mit AV-Vertrag, ohne Training und mit höchstens 30 Tagen
Speicherung. Mistral erfüllt das mit Zero Data Retention; Sitz in Frankreich, Rechenzentren für die Schnittstelle in
der EU und im EWR (Liste der Unterauftragsverarbeiter, 09.12.2026). Einzelne Dienstleister von Mistral sitzen in den
USA; das DPA erlaubt Übermittlungen nur mit Angemessenheitsbeschluss oder geeigneten Garantien (Ziffer 8.1).
Grundlage sind die Vorlagen des TL der Company AI Platform, vom TL am DPA, an der Liste und an der Konsole geprüft.

## D-196 · Betreibername „Tim Bartz - Software Solutions“ · 09.12.2026 · Tim (PO)
Taptura ist ein Angebot von „Tim Bartz - Software Solutions“, dem Einzelunternehmen von Tim Bartz, Hauptstraße 94, 56727 Mayen-Kürrenberg. So lautet der Name
laut PO in der Gewerbeanmeldung; der PO hat die Schreibweise mit Bindestrich am 09.12. bestätigt. Das Mistral-Konto
trägt denselben Namen. AVV-Entwurf samt Anlagen, Verzeichnis, Beschäftigten-Information und Store-Datenschutztext
nennen ihn ab heute, Impressum und Datenschutzerklärung mit T-167 (Text und Seiten zusammen). „Inhaltlich
verantwortlich“ im Impressum und die Unterschrift im AVV bleiben „Tim Bartz“. Nicht anwaltlich geprüft.
**Warum:** ein Name in allen Unterlagen. Bei einem Einzelunternehmen ohne Handelsregister muss der volle Vor- und
Nachname erkennbar sein; die Geschäftsbezeichnung ergänzt ihn (allgemeine Hinweise der IHK, nicht geprüft).
Vorschlag vom TL der Company AI Platform, vom TL gegen `main` geprüft und um die Website-Seiten ergänzt.

## D-197 · Anwaltliche Prüfung erst nach dem Pilot · 09.12.2026 · Tim (PO)
Ändert D-191 im Satz „vor echten Daten prüft sie ein Anwalt“. Der PO beauftragt eine anwaltliche Prüfung von AVV,
Datenschutzerklärung, Impressum und Verträgen erst nach dem Pilot. Bis dahin: Der Datenschutzbeauftragte von frogs
sieht AVV und Datenschutzerklärung vor der Unterschrift; offene Fragen zu Datenschutz, Vertragsbedingungen und
Preisangaben gehen an die IHK (Anfrage vom TL vorbereitet, 09.12.); bietet die Haftpflichtversicherung eine
Rechtsberatung, nutzt der PO sie. Alle Rechtstexte tragen den Vermerk „nicht anwaltlich geprüft“. Der PO trägt das
Restrisiko bewusst.
**Warum:** Für eine Prüfung fehlt vor dem Pilot das Kapital (PO, 09.12.). Die Texte sind am Quelltext und an den
Verträgen geprüft; offen bleibt vor allem die rechtliche Einordnung.

## D-198 · Preise netto zuzüglich 19 % Umsatzsteuer · 09.12.2026 · Tim (PO)
Ersetzt den Prüfauftrag zur Kleinunternehmerregelung in D-116. Der PO nutzt die Kleinunternehmerregelung bewusst
nicht. Preise auf der Website, in Angeboten und im Support stehen netto mit dem Zusatz „zzgl. 19 % USt.“. Die
Darstellung geht mit der IHK-Anfrage zur Bestätigung (D-197). Hinweis aus D-116: frogs ist vermutlich
umsatzsteuerbefreit und kann die Umsatzsteuer dann nicht als Vorsteuer abziehen; für frogs zählt der Bruttopreis.
**Warum:** Entscheidung des PO vom 09.12. Die Steuerangabe war die offene Frage für die Preise auf der Website
(T-161) und im Support (D-194).

## D-199 · Vor einem App-Build blockiert auch ein sichtbarer P2 in der App · 10.12.2026 · Tim (PO), Claude (TL)
Ergänzt D-171. Steht ein App-Build an, blockiert der TL auch einen P2, wenn er in der App sichtbar ist (Text, Knopf,
Ablauf, Geräteprüfung) und sich in einer kurzen Runde beheben lässt. Alles andere bleibt bei D-171: Blockiert wird
nur mit P0 oder P1, der Rest kommt nach BEKANNTE.
**Warum:** Ein Fehler in der App kostet zwei neue Builds, eine zweite Geräteabnahme und einen Deploy für die
Mindest-Builds; im Portal und auf dem Server fährt eine Korrektur beim nächsten Deploy mit. Anlass: T-165, Runde 2
(Knopf „Einladung erneut senden“ bei ausgeschiedenen Personen).

## D-200 · Fälschungssichere Karten vor dem Pilotstart · 10.12.2026 · Tim (PO)
Löst D-111 ab. T-073 (NTAG 424 DNA mit SUN, iPhone ohne geöffnete App) wird jetzt gebaut und ist Voraussetzung
für den Pilot. Die Karten für frogs werden einmal im endgültigen Format eingerichtet. Der kleine Deploy für die
Mindest-Builds entfällt; die Mindest-Builds kommen mit den T-073-Builds.
**Warum:** T-150 bis T-152 und T-123b warten auf frogs, Development hat sonst keinen Pilot-Auftrag. Später müsste
frogs jede Karte ein zweites Mal einrichten. Dazu der Befund vom 10.12.: Karten nur mit Web-Adresse lösen am
Android bis 15 „Taptura oder Chrome“ aus, ab Android 17 eine zusätzliche Mitteilung.

## D-201 · Kartenformat, Schlüssel und Prüfregeln für NTAG 424 DNA · 10.12.2026 · Tim (PO), Claude (TL)
Ergänzt D-119. Erster Datensatz ein eigener Typ `taptura.de:t`, zweiter die Adresse mit dem SUN-Nachweis, kein AAR.
Schlüssel nur auf dem Server; die App reicht beim Einrichten nur durch. Jeder Zähler einer Karte gilt einmal; ohne
Netz wird der Nachweis beim Abgleich geprüft. Fehlender, ungültiger oder wiederholter Nachweis bei einer SUN-Karte
ergibt einen Prüffall statt einer Ablehnung. Alte Karten bleiben gültig, bis sie getauscht sind. Einzelheiten in
ADR-0026. Bevor die Karten für frogs eingerichtet werden, wird das Format an Android und iPhone geprüft.
**Warum:** Empfehlungen des TL zum Entwurf vom 10.12., vom PO alle übernommen. Prüffall statt Ablehnung, damit
keine echte Zeit verloren geht.

## D-202 · iPhone: Stempeln mit einem Handgriff · 11.12.2026 · Tim (PO), Claude (TL)
Ergänzt D-190 und D-201. Ganz ohne Tipp lässt Apple das Lesen am iPhone nicht zu: In der App nur mit dem Fenster
des Systems, höchstens 60 Sekunden; ohne geöffnete App nur über eine Mitteilung des Systems, nicht im Flugmodus.
Deshalb: (1) Ein Tipp auf die Mitteilung öffnet Taptura und stempelt direkt, mit klarer Bestätigung (T-073c).
(2) Einstellung je Person „Beim Öffnen direkt scannen“, für Mitarbeiter an, für Leitungen aus (T-073c). (3) Knopf
„Stempeln“ als Steuerung ab iOS 18 für Kontrollzentrum, Sperrbildschirm und Aktionstaste; er öffnet Taptura mit
aktivem Leser (T-073d, nach T-073c und vor den gemeinsamen App-Builds). Keine Kurzbefehle-Automation mit NFC: Sie
liefert nach Kenntnis des TL den Echtheitsnachweis nicht, und jede Person müsste jede Karte selbst einrichten.
**Warum:** Wunsch des PO nach Stempeln ohne Umweg; Recherche des TL in den Unterlagen von Apple am 11.12. Ein
gemeinsamer Build für T-073b bis T-073d spart eine zweite Geräteabnahme.

## D-203 · Ruhige Erfassung in der App · 11.12.2026 · Tim (PO), Claude (TL)
Nach einem Scan sieht die Person nur den Erfolg: eine Animation und den neuen Zustand („Zeit läuft“, „Pause läuft“,
„Zeit beendet“ mit Dauer). Ob die Erfassung schon beim Server ist, zeigt die Scan-Ansicht nicht, auch ohne Netz.
Gelb wird nur ein echtes Problem, nicht ein normaler Scan. Oben rechts darf die Statusanzeige gelb werden, wenn ein
Fall bei der Verwaltung zur Prüfung liegt oder eine Erfassung zehn Sekunden nach dem Scan noch nicht beim Server ist,
nie direkt beim Scan; dort stehen die Einzelheiten. Ergänzungen des TL: „Beim Server“ heißt angenommen; das
Warten auf die externe Sicherung gilt erst nach 15 Minuten als Problem. Ein Knopf zum erneuten Senden erscheint nur
dort und nur, wenn er etwas bewirkt. Umsetzung in T-172, vor T-073c, damit T-073c und T-073d auf der neuen
Bestätigung aufbauen.
**Warum:** Praxistest des PO am 11.12.: viele hektische Wechsel beim Scannen, vor allem ohne Netz, und der Knopf
„Unveränderte Daten erneut senden“ wirkte nicht. One Tap. One Decision.

## D-204 · Erstes Einrichten der NTAG-424-Karten: Grenze offen benennen · 13.12.2026 · Tim (PO), Claude (TL)
Berichtigt D-201 und ADR-0026 Abschnitt 3. Neue Karten haben ab Werk öffentlich bekannte Schlüssel. Wer das erste
Einrichten mitschneidet, kann die neuen Schlüssel dieser Karte und den META-Schlüssel der Fassung berechnen; das
Hauptgeheimnis bleibt auf dem Server. Das gilt für jedes Einrichten über Funk und lässt sich nicht
wegprogrammieren. Entscheidung (Weg 3): (1) Bis nach dem Pilot richten Administratoren Karten mit der Taptura-App
ein (T-073b). (2) Der Kunde wird offen informiert: in der Einführung für den Pilot, mit einem kurzen Hinweis beim
ersten Einrichten in der App und einer Erklärung zum Nachlesen. (3) Später liefert Taptura auf Wunsch fertig
eingerichtete Karten (T-175); dann sieht kein Kundengerät Schlüssel. Die Wahl trifft der Kunde.
**Warum:** Vorabreview des Zweitprüfers vor T-073b (P0 gegen die Zusage „kein Schlüssel verlässt den Server“).
Praktisch gering: Wer einrichtet, ist Administrator und kann Zeiten ohnehin anlegen und ändern; Mitarbeiter richten
nie ein; mit dem META-Schlüssel lässt sich nichts fälschen. Der Fehler lag in ADR-0026 (TL).

## D-205 · Kartenschlüssel sind an den Betrieb gebunden · 13.12.2026 · Tim (PO), Claude (TL)
Ändert D-201 und ADR-0026 Abschnitt 2. Die Schlüssel einer NTAG-424-Karte werden aus Hauptgeheimnis, Fassung,
Schlüsselnummer, **Betrieb** und UID abgeleitet, nicht mehr aus der UID allein. Eine Karte funktioniert nur in dem
Betrieb, der sie eingerichtet hat. Ein anderer Betrieb bekommt bei derselben UID andere Schlüssel und kann eine fremd
eingerichtete Karte weder einrichten noch prüfen. Keine globale Bindungstabelle und keine Auskunft über andere
Betriebe. Gewöhnliche UID-Karten bleiben wie bisher. Umsetzung in T-073b Teil 1 samt Anpassung der Prüfung aus
T-073a; zulässig, weil in Produktion noch keine Karte eingerichtet ist.
**Warum:** Befund von Development vor der Umsetzung (13.12.): Mit der Ableitung nur aus der UID hätte ein
Administrator eines zweiten Betriebs mit einer nachgemachten Werkskarte gleicher UID den Signaturschlüssel einer
Karte des ersten Betriebs erhalten können. Die Frage von Development nach einer dauerhaften Bindung der UID an einen
Betrieb beantwortet diese Ableitung ohne zusätzliche Tabelle.

## D-206 · iPhone ohne Netz: ein zweiter Handgriff · 15.12.2026 · Tim (PO), Claude (TL)
Ergänzt D-202 und ADR-0026 Abschnitt 4. Beim Lesen im Hintergrund gibt das iPhone Taptura nur die Adresse der Karte,
nicht die Seriennummer. Mit Netz erkennt der Server die Karte aus dem Nachweis, ohne Netz kann die App das nicht.
Ohne Netz öffnet der Tipp auf die Mitteilung Taptura deshalb mit aktivem Leser, und die Person hält die Karte noch
einmal kurz an das iPhone; diese Berührung erfasst wie heute mit Seriennummer und Nachweis. Mit Netz bleibt es bei
einem Handgriff. Der Lese-Schlüssel (META) bleibt auf dem Server. Umsetzung in T-073c.
**Warum:** Empfehlung des TL beim Brief zu T-073c, vom PO gewählt: einfach und ohne Schlüssel auf den Geräten; ein
iPhone ohne Netz ist beim Stempeln selten. Die Alternative (META-Schlüssel in der App, kann Karten erkennen, aber
nicht fälschen) bleibt möglich, falls der Pilot anderes zeigt.

## D-207 · iPhone: Apple prüft vorab die heutige App · 15.12.2026 · Tim (PO)
Ergänzt D-199. Der erste Eintrag im App Store geht vorab mit einem Store-Build der heutigen App in die Prüfung,
Veröffentlichung manuell; dieser Build wird nie veröffentlicht. Nach T-073d ersetzt ihn der gemeinsame Build. Weil der
Vorab-Build an keine Nutzer geht, gilt D-199 für ihn nicht. Am 15.12. eingetragen: Eintrag, Datenschutzangaben,
Altersfreigabe, Preis (kostenlos, nur Deutschland) und Prüfhinweise mit einem Demo-Betrieb nur mit erfundenen Namen.
Google Play folgt, sobald das Konto geklärt ist: Es ist privat angelegt; Testpflicht prüfen, sonst in ein
Organisationskonto umwandeln (D-U-N-S). Dafür braucht der PO das Android-Gerät.
**Warum:** Rückfragen von Apple (Demo-Konto, Datenschutzangaben, Löschweg für Konten) zeigen sich so zwei bis drei
Wochen früher. Empfehlung des TL, vom PO gewählt.

## D-208 · Ein gemeinsamer Deploy nach T-073c · 15.12.2026 · Tim (PO)
Die Server-Änderungen aus T-173 und T-073b (Migrationen 079 bis 081) und aus T-073c (Route
`/v3/scan-context/resolve`, vollständiger Beleg auf `/v2/lifecycle-events`, Apple-Datei
`/.well-known/apple-app-site-association` im Image der Startseite) gehen mit einem Deploy in Produktion, nach dem
Merge von T-073c und vor dem gemeinsamen Test-Build. T-172 und T-073d ändern nur die App und hängen nicht davon ab.
Kein Konsolenschritt für den Deploy-Controller (Inventar unverändert, Caddyfile darin enthalten). Vorher voller
CI-Nachbau des TL auf dem Merge-Stand (D-171). Die Vorprüfung bei Apple (D-207) wartet auf diesen Deploy; ob dann ein
Vorab-Build oder gleich der gemeinsame Build eingereicht wird, entscheidet der PO nach T-073d.
**Warum:** Ein Deploy statt zwei spart dem PO einen Termin am Mac. Der TL hatte den früheren Deploy der fertigen Teile
empfohlen (kleinere Schritte, Vorprüfung bei Apple früher); der PO hat sich für das Warten entschieden.

## D-209 · iPhone: Kartenadresse ohne Nachweis öffnet den Leser · 15.12.2026 · Claude (TL), PO informiert
Ergänzt D-202 und ADR-0026. Mit dem Universal Link öffnet die Mitteilung auch bei alten UID-Karten
(`https://taptura.de/tag` ohne Nachweis) Taptura. Eine solche Adresse, ebenso eine beschädigte SUN-Adresse, führt zu
keiner Anfrage an den Server und keinem Eintrag in der Merkliste; die App wechselt zu „Erfassen“ und startet den Leser
genau einmal, auch wenn „Beim Öffnen direkt scannen“ aus ist. Abgemeldet zeigt sie nur den Anmeldehinweis. Umgesetzt
in T-073c (#34); T-073d nutzt denselben Weg für den Knopf „Stempeln“.
**Warum:** Befund des TL im Review von T-073c: Sonst entstand eine Schleife aus Mitteilung und Hinweis ohne
Erfassung. Wer die Karte ans iPhone hält, will stempeln; deshalb gilt die Einstellung hier nicht.

## D-210 · Das Team der Company AI Platform baut auf eigenen Zweigen weiter · 21.12.2026 · Tim (PO)
Das Team der Company AI Platform setzt die offenen Aufgaben und seine Verbesserungsliste (34 Punkte, Stand `a450b2d`)
in einer eigenen lokalen Kopie um, je Aufgabe ein Zweig `engineering/t…`, aufeinander aufbauend. Kein Push, kein Merge,
kein Deploy und kein App-Build, bis der Technical Lead von Taptura geprüft und der PO zugestimmt hat. Dokumentiert wird
wie bisher: Brief in TASK, Zeile in PLAN, Entscheidungen hier, Änderungen aus Nutzersicht in `CHANGELOG.md`. Aufgaben ab
T-179 und Entscheidungen ab D-210 hat dieses Team vergeben.
**Warum:** Der PO erwartet, dass das Produkt so schneller fertig wird. Die Verbesserungsliste soll mit abgearbeitet
werden.

## D-211 · Monatsabschluss: Regeln für T-152 · 21.12.2026 · Tim (PO), Team der Company AI Platform
Ein Administrator schließt einen vergangenen Monat für den ganzen Betrieb ab. Laufende Zeiten und offene Prüffälle sperren
den Abschluss, Überschneidungen werden nur genannt (D-071). Danach ändert nur ein Administrator, immer mit Grund, und jede
Änderung steht in der Korrekturliste. Späte Erfassungen werden Prüffälle. Kein Wiederöffnen. Schärft D-134 und D-172 für
abgeschlossene Monate.
Die Grundregeln hat der PO am 21.12. bestätigt („passt so!“); Reihenfolge der Monate und Umgang mit späten
Erfassungen hat das Team festgelegt.
**Warum:** Der Abschluss muss feststehen, ohne dass Zeiten verloren gehen. Die Antworten von frogs („Wer schließt wann
ab?“) fehlen noch; die Regeln sind deshalb allgemein gehalten (D-009).

## D-212 · Supabase bleibt vorerst; eigene Anmeldung erst, wenn der Rest läuft · 21.12.2026 · Tim (PO)
Die Anmeldung bleibt bei Supabase (ADR-0021, D-130). Der Umzug auf eine eigene Instanz des freien Programms
`supabase/auth` auf dem Hetzner-Server folgt erst, wenn die übrigen Aufgaben laufen („Das machen wir wenn der Rest
läuft! Also vorerst bleiben wir bei Supabase!“). Vorher nichts daran bauen.
**Warum:** Der Umzug spart 25 US-Dollar im Monat und eine US-Firma, bringt aber Ausfälle und schnelle Sicherheitsupdates
in die eigene Verantwortung. Zu beachten: Die Adresse der Anmeldung steckt fest in den Apps; ein Umzug nach den
Pilot-Builds verlangt neue Builds und eine neue Anmeldung aller Personen.

## D-213 · Strenge Zuordnung: Karte eines nicht zugeordneten Kunden wird ein Prüffall · 21.12.2026 · Team der Company AI Platform
Bei eingeschalteter strenger Zuordnung (T-150) nimmt der Server die Karte eines nicht zugeordneten Kunden an und legt einen
Prüffall mit eigenem Grund an. Die App zeigt den Namen des Kunden dabei nicht. Allgemeine Arbeit, Pause und das Beenden
einer laufenden Zeit gehen immer. Der Schalter gilt nur für die Rolle Beschäftigte. Schärft D-135.
Der PO hat das am 21.12. bestätigt („Ja!“). Es gilt, bis frogs die Frage zur Vertretung beantwortet hat.
**Warum:** Eine Vertretung darf keine Zeit verlieren, und eine fremde Karte darf nicht ohne Prüfung als Arbeitszeit zählen.

## D-214 · Startseite: „Kostenlos starten“ per E-Mail, Bezahlung per Rechnung · 17.12.2026 · Tim (PO)
Der Knopf „Kostenlos starten“ öffnet eine vorbereitete E-Mail an `kontakt@taptura.de`. Der PO legt den Betrieb im
Betreiber-Web an, der Kunde erhält die Einladung und richtet selbst ein. Bezahlte Pakete laufen per Rechnung. Ein
Online-Abo mit Zahlung kommt nach dem Pilot als eigene Aufgabe. Umgesetzt mit T-161b (#41).
**Warum:** Kunden sollen direkt beginnen können, ohne dass vor dem Pilot eine Bezahlstrecke entsteht.

## D-215 · Die Karten liefern wir · 17.12.2026 · Tim (PO)
Kunden bekommen die Karten von uns. Den Preis je Karte legt der PO fest, bis dahin steht auf der Startseite „Preis auf
Anfrage“.
**Warum:** So ist sicher, dass jede Karte mit der App und dem Echtheitsnachweis (T-073) funktioniert.

## D-216 · T-179 bis T-184: ein Pull Request, ein Deploy · 22.12.2026 · Claude (TL), Tim (PO) einverstanden
Abweichend von einem Pull Request je Aufgabe kamen die aufeinander aufbauenden Zweige mit einem Squash-Merge auf `main`
(#42, `715a46d`). Statt der drei vorgeschlagenen Schritte gibt es einen Deploy, zusammen mit T-162, T-153, der Website
und T-185. Kein eigenes Wartungsfenster, solange kein Betrieb mit echten Daten arbeitet (D-116); während des Deploys
stempelt niemand. Ablauf und Rücknahme: DEPLOY.md, „Einspielung von T-179 bis T-184 in einem Deploy“.
**Warum:** Der Deploy sichert selbst und probt die Wiederherstellung vor und nach den Migrationen. Drei Deploys hätten
ohne echte Nutzer nur mehr Handarbeit an der Konsole gebracht.

## D-217 · Antworten des PO zu den offenen Fragen aus T-179 bis T-184 · 22.12.2026 · Tim (PO)
Nach Empfehlung des TL („Alles nach deinen Empfehlungen“):
1. Vertretung bei strenger Zuordnung bleibt ein Prüffall (D-213), bis frogs geantwortet hat.
2. Schaltet ein Betrieb die strenge Zuordnung aus, gilt für noch nicht übertragene Karten die Regel vom Moment des
   Antippens. So ist es gebaut.
3. Verlässt jemand die Scanansicht, nachdem die Karte gelesen ist, speichert die App sie trotzdem und sagt es (T-185).
4. Vor dem Monatsabschluss kommt eine Rückfrage (T-185).
5. Kein Wartungsfenster für PostgreSQL 17.12 (D-216).
6. Gleichnamige Kunden unterscheidet die App beim Einrichten einer Karte an der Kennung. Das reicht für den Pilot.
**Warum:** Keine Erfassung soll verloren gehen, und ein Abschluss, den niemand zurücknehmen kann, darf nicht mit einem
versehentlichen Klick passieren.

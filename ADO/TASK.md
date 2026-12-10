# Aktuelle Aufgabe

> **Stand 10.12.2026:** Produktion läuft seit dem 09.12. auf `c2763f8`; auf `main` liegt zusätzlich T-167 (`72c11f0`,
> Betreibername auf den Pflichtseiten). Diese Datei enthält T-168 und T-169, je ein eigener Chat und ein eigener PR,
> nacheinander im selben Arbeitsordner: zuerst T-168. Der Brief für T-165 folgt; T-166 wartet auf C-015 und C-016.

## T-168 · Einrichten und Prüfen einer Karte stempeln nie (Android)

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Erfassungsweg, natives Android-Modul, Prüffälle. Unabhängiges
Review und zweite Abnahme nach AGENTS · **Zeitbox:** eine Sitzung. Reißt sie oder liegt die Ursache woanders als unten
vermutet: melden, bevor umgebaut wird.

**Befund (PO, 10.12.2026, Test-Betrieb):** Android-App im Einsatz aus `5ba70b8`, alte Karten (NTAG21x) und neue
(NTAG 424 DNA) verhalten sich gleich.

1. „Karte prüfen“ in der App startet eine Zeit für die prüfende Person.
2. „Karte einrichten“ erzeugt sofort einen Prüffall mit `historical_configuration_not_valid` für die einrichtende Person,
   mit dem Zeitpunkt des Einrichtens, auch wenn die Karte sofort entfernt wird. Ein danach bewusst gestempeltes
   Ereignis wird `predecessor_requires_review`. Die Uhr des Handys wich nur 1,1 s ab.

**Vermutung des TL (belegen, nicht ungeprüft übernehmen):** Android liefert die Karte zusätzlich als Intent an
`modules/taptime-nfc-ingress` (`activity_delivery_intent`, Filter aus `plugins/withNfcTagDispatch.js`), während die
Verwaltung sie über den Leser liest. `ExclusiveNfcCaptureArbiter.scan()` verbraucht den Ingress-Eintrag nur für den
Eigentümer `lifecycle`; für `administration` bleibt er liegen, und der Lebenszyklus verarbeitet ihn danach wie
„Stempeln ohne Antippen“. Beim Einrichten liegt dieser Zeitpunkt vor dem Beginn der neuen Zuordnung, deshalb meldet
`OfflineLifecycleIngestionCoordinator.ts` (um Zeile 1046) `historical_configuration_not_valid`.

### Umfang

1. **Ursache belegen**, mit Datei:Zeile, und mit Tests, die vor der Änderung rot sind: Einrichten und Prüfen, während ein
   Ingress-Eintrag derselben Karte eintrifft (vor, während und kurz nach dem Lesen der Verwaltung).
2. **Beheben in der App:** Ein Kartenvorgang der Verwaltung (Einrichten, Prüfen und jeder andere Lese- oder Schreibvorgang
   der Verwaltung) besitzt die Karte allein. Ingress-Einträge, die während des Vorgangs oder kurz danach für dieselbe Karte
   eintreffen, werden verworfen und werden nie zu einer Erfassung. Das Fenster danach begründest du im Bericht.
   Normales Stempeln, auch ohne Antippen und bei geschlossener App, bleibt unverändert.
3. **Keine Serveränderung**, es sei denn, die Ursache verlangt sie. Dann zuerst melden.
4. **iPhone:** Prüfen, ob es dort einen vergleichbaren Weg gibt, auf dem Einrichten oder Prüfen eine Erfassung auslöst.
   Nur berichten.
5. **Tests:** Die neuen Tests sind nach der Änderung grün, die bestehenden Tests zu Ingress, „ohne Antippen“ und Einrichten
   bleiben grün. Die mobile Testsuite ist vollständig grün.
6. **DEPLOY.md**, Abschnitt Geräteprüfung: drei Schritte für den PO am Android. Karte einrichten ergibt keinen Prüffall
   und keine Zeit. Karte prüfen ergibt keine Zeit. Stempeln bei geschlossener App startet und beendet eine Zeit.
7. **CHANGELOG.md:** ein Eintrag.

### Nicht-Ziele

Keine Änderung an Prüfregeln, Leases oder Prüffällen auf dem Server. Keine neue Abhängigkeit, nichts installieren, keine
Image-Pulls, kein manueller Workflow-Start. `logcat` und `adb` nur nach Freigabe des PO. Nicht mergen, nicht deployen.

### Abnahme

Bericht mit: Ursache mit Datei:Zeile (bestätigt oder widerlegt, dann die echte), Tests rot vorher und grün nachher mit
Namen, Diff-Statistik, Befund zum iPhone, Head-SHA, PR-Nummer, CI-Lauf mit Ergebnis. Die Geräteprüfung am Handy macht
der PO nach dem App-Build.

### Git

Eigener Branch `task/t168`, Pull Request gegen `main`.

## T-169 · Prüffälle derselben Person der Reihe nach (Portal)

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig. Nur Admin-Web, keine Serveränderung · **Zeitbox:** eine
kurze Sitzung. Start erst nach dem Merge von T-168.

**Befund (PO und TL, 10.12.2026):** Zwei offene Fälle derselben Person (Quelle `offline_v2`). Wer den jüngeren zuerst
entscheidet, bekommt vom Server `conflict`: Die Entscheidung muss beim ältesten offenen Fall dieser Person beginnen
(`expected_prefix`, sortiert nach `recorded_at` und `work_event_id`, Migration 049, um Zeile 440 bis 497; für
`server_legacy` entsprechend nach `received_at`). Das Portal zeigt dann die Rückfallmeldung aus
`adjudicationConflictNotice` („Der Prüffall wurde inzwischen geändert …“). Das ist irreführend, der PO konnte den Fall
nicht schließen.

### Umfang

1. In `ReviewsView`: Für Fälle der Quellen `offline_v2` und `server_legacy`, vor denen in der Liste ein offener Fall
   derselben Person und Quelle steht, sind die Entscheidungsknöpfe gesperrt. Darunter steht genau:
   „Erst den älteren Fall dieser Person entscheiden. Er steht weiter oben.“
   Die Liste kommt bereits in der Reihenfolge des Servers; prüfe im Bericht, dass das für beide Quellen gilt.
2. Kommt trotzdem `conflict` (zum Beispiel, weil der ältere Fall für eine Standortleitung nicht sichtbar ist), zeigt das
   Portal: „Ein älterer Fall dieser Person muss zuerst entschieden werden. Laden Sie „Zeiten prüfen“ neu.“ Die übrigen
   Meldungen bleiben.
3. Tests: zwei Fälle derselben Person, der zweite gesperrt mit Hinweis, der erste entscheidbar; nach der Entscheidung
   des ersten ist der zweite frei. Fälle verschiedener Personen bleiben unabhängig. Die Layout-Tests bei 320 und 1440
   Pixeln bleiben grün.
4. CHANGELOG.md: ein Eintrag.

### Nicht-Ziele und Git

Keine Serveränderung, keine neue Abhängigkeit, nichts installieren, keine Image-Pulls, kein manueller Workflow-Start.
Eigener Branch `task/t169`, Pull Request gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen.

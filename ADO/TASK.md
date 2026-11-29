# Aktuelle Aufgabe

> **Stand 29.11.2026:** T-055c ist auf main (`674aec3`; CI-Nachbesserungen `15bd548` und `32ff849`, CI und Images
> grün). Jetzt T-055d. Danach ein App-Build und ein Deploy mit T-144, dann T-148 (online / vor Ort).

## T-055d · App: Wiederaufnahme erkennen und Belege erneut anbieten (D-162)

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Es geht um erfasste Zeiten auf dem Gerät: Nichts darf
verloren gehen, nichts doppelt zählen · **Zeitbox:** zwei Sitzungen. Reißt sie, wird geschnitten und gemeldet
(AGENTS 3).

**Grundlage:** D-162, `.t055-review/entwurf.md` (Abschnitt 4 und „Gemeinsame Voraussetzung“), `restoreRecovery.ts` und
`restoreEvidence.ts` im Offline-Vertrag, die TL-Reviews zu T-055a bis c.

### Umfang

1. **Erkennen:** Die App liest `GET /v1/restore-recovery` beim Start mit Netz, nach der Anmeldung und wenn der Abgleich
   einen bestätigten Beleg nicht kennt. Sie merkt sich je Konto die zuletzt gesehene Vorgangs-ID. Eine neue ID startet
   die Wiederaufnahme für dieses Konto. Eine fehlende Antwort im Abgleich ist allein kein Restore-Nachweis.
2. **Erneut anbieten:** Alle Belege dieses Kontos, die beim Erkennen auf dem Gerät liegen, gehen über
   `POST /v1/restore-recovery/evidence`: bestätigte, die auf den Archivnachweis warten (`localState: confirmed`), und
   noch nicht bestätigte (`pending`). Unverändert, einzeln und in Gerätefolge: gleiche IDs, Lease, Bindung, Sequenz,
   Uhrbeleg und Quittung. Der Server entscheidet je Beleg. Neue Erfassungen warten, bis alle älteren eine Antwort haben.
3. **Antworten:**
   - Normales Ergebnis: wie heute weiterverarbeiten.
   - `recovery_pending`: Die Quittung gilt nur, wenn Ereignis-ID, Quittungs-ID, Sequenz und der selbst berechnete
     Digest (`encodeRestoreEvidenceV1`) passen. Den Beleg behalten und als „wird nach Wiederherstellung geprüft“ führen.
   - `recovery_rejected`: bei `capture_after_activation` den normalen Weg nehmen, bei `operation_unavailable` behalten
     und später erneut versuchen.
   - Alles andere, auch Netzfehler und unlesbare Antworten: nichts löschen, mit Wartezeit wiederholen. Der exakte
     Retry ist erlaubt und repariert den Archivbedarf.
4. **Löschen:** Die Telefonkopie eines Wiederaufnahme-Belegs wird erst gelöscht, wenn genau diese Eingangsquittung
   `offsite_archived` meldet. Eine alte Ereignisquittung oder ein Abschluss in der Prüfung reicht nicht.
5. **Anzeige:** Unter „Übertragung“ und bei den eigenen Zeiten steht der Zustand in Klartext. Keine neue Entscheidung
   für die Lehrkraft, kein Knopf. Dass neue Erfassungen zur Prüfung gehen und der Sperrbildschirm keine Knöpfe zeigt,
   liefert der Server schon; die App erklärt es mit einem Satz.
6. **Gerätedatenbank:** additive Migration auf Schema 9 (Vorgangs-ID je Konto, Wiederaufnahme-Zustand je Beleg). Der
   Aufstieg von 8 ist mit Bestand getestet. Die Kontowechselregeln bleiben: Belege eines anderen Kontos werden weder
   angeboten noch gelöscht.
7. **Alte App-Versionen** lassen bestätigte Belege liegen. Der Weg ist der Mindest-Build in `minimumAppBuilds.json`
   (426, „Bitte App aktualisieren“). Die Zahlen hebt ein eigener kleiner Commit an, sobald der PO die Build-Nummern
   nennt. Den PO-Schritt in `infrastructure/DEPLOY.md` beschreiben (AGENTS 7).
8. **Lebenszyklus (AGENTS 1.5):** Die App legt die lokalen Zustände an, ändert sie nur nach exakt passenden Antworten
   und entfernt sie mit dem archivierten Beleg.

### Tests und Nachweis

- **Reihenfolge und Unverändertheit:** bytegleiche Belege in Gerätefolge; neue Erfassungen warten.
- **Kein Verlust:** Bei jeder Antwort außer dem exakten Archivnachweis bleibt der Beleg. Das gilt auch nach einem
  App-Neustart mitten im Lauf, bei Kontowechsel und bei abweichendem Digest.
- **Kein Doppel:** Ein dem Server bekanntes Ereignis behält sein Ergebnis; ein Retry erzeugt nichts Neues.
- **Ende zu Ende:** der echte App-Code (Datenbank, Scheduler, Client) gegen den echten Server nach verlorenem Stand,
  einmal mit verlorener Entscheidung und einmal mit verlorener Herkunft, bis zum Abschluss in der Prüfung und zur
  Freigabe.
- **Migration:** 8 → 9 mit Bestand; ein erneuter Start ändert nichts.
- **Rot zuerst** gegen `32ff849`. Die CI ganz lokal nachbauen. Ein unabhängiges Review (AGENTS 4).
- **Bericht:** `.t055d-review/bericht.md` mit den PO-Schritten für Build, Mindest-Build und Deploy.

### Grenzen

- Keine Server-Änderung außer Punkt 7. Fehlt dem Server etwas, melden statt erweitern.
- Keine nativen Änderungen (Swift, Kotlin), keine Vorbeugung aus T-055e.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, keine Image-Pulls, nichts
  installieren.
- Kein Commit vor `APPROVED`. `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

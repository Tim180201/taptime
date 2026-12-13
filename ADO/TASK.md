# Aktuelle Aufgabe

> **Stand 13.12.2026:** Produktion läuft auf `484ae70` (T-073a), T-173 ist gemergt (`3f4c2db`). Diese Datei enthält
> T-073b, Teil 1 (Server). Teil 2 (App als Durchreiche) folgt als eigener Brief. Format, Schlüssel und Regeln stehen
> in `ADO/01_Architecture/ADR/ADR-0026-ntag424-sun-cards.md` (D-201), die Ablehnungsgründe aus T-073a in
> `ADO/BEKANNTE_KLEINIGKEITEN.md`. Der Brief für T-173 steht in `git show e48342c:ADO/TASK.md`.

## T-073b, Teil 1 · NTAG-424-Karten über den Server einrichten

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Kryptografie, Schlüssel einer Karte werden
unumkehrbar gesetzt · **Zeitbox:** zwei Sitzungen. Vorher ADR-0026 ganz lesen, dazu im NXP-Datenblatt NT4H2421Gx
(NTAG 424 DNA) die Abschnitte zu AuthenticateEV2First, Sitzungsschlüsseln, Secure Messaging, ChangeKey,
ChangeFileSettings, WriteData, ReadData, GetKeyVersion, GetVersion und SDM, und NXP AN12196 Rev. 2.0.

**Ziel:** Der Server kann eine neue NTAG-424-DNA-Karte so einrichten, wie ADR-0026 es beschreibt. Er erzeugt jeden
Befehl selbst; kein Schlüssel und kein Hauptgeheimnis wird im Klartext übertragen. Für das erste Einrichten mit dem
öffentlichen Werkschlüssel gilt die Grenze aus D-204 (Vorabreview vom 13.12., `.t073b1-review/Vorabreview.md`); sie wird
nicht wegprogrammiert, sondern dokumentiert. Die App wird in Teil 2 nur Befehle (APDUs) an die Karte weiterreichen und
die Antworten zurückschicken. Nach dem Deploy von Teil 1 ändert sich für Produktion nichts, weil noch keine App die
Schnittstelle nutzt.

### Umfang

1. **Kartenprotokoll auf dem Server**, eine Implementierung mit `node:crypto`, keine neue Abhängigkeit, AES-Modus
   (kein LRP):
   - AuthenticateEV2First mit Schlüssel 0, Sitzungsschlüssel (SV1/SV2), Secure Messaging mit TI und CmdCtr
     (MAC gekürzt auf die geraden Bytes, Verschlüsselung mit dem IV aus dem Datenblatt), ChangeKey für den
     Authentisierungsschlüssel und für andere Schlüssel (XOR mit dem alten Schlüssel, Schlüsselversion, CRC32),
     ChangeFileSettings mit SDM, WriteData, ReadData, GetKeyVersion, GetVersion, ISOSelect der NDEF-Anwendung.
     Die Rahmengröße der Karte beachten (Verkettung nach Datenblatt).
   - **Testvektoren aus AN12196 Rev. 2.0** für Authentisierung und Sitzungsschlüssel, ChangeKey (beide Fälle),
     ChangeFileSettings und WriteData, jeweils byte-genau mit Tabellennummer im Test. Der TL rechnet sie nach.
     Zusätzlich ein Karten-Simulator im Test (Teilmenge der Befehle, SDM-Spiegelung beim Lesen), gegen den der
     ganze Ablauf läuft. Der Simulator darf keine Krypto-Funktion mit der Implementierung teilen, die nicht selbst
     durch NXP-Vektoren belegt ist.
2. **Inhalt und Einstellungen der Karte** genau nach ADR-0026:
   - NDEF-Datei: erster Datensatz External Type `taptura.de:t` mit leerer Nutzlast, zweiter Datensatz URI
     `https://taptura.de/tag?k=1&e=<32 Platzhalter>&c=<16 Platzhalter>`, kein AAR, korrekte NLEN.
   - SDM an: UID und Lesezähler gespiegelt, verschlüsselt mit Schlüssel 2 (`SDMMetaRead`), Signatur mit Schlüssel 1
     (`SDMFileRead`), ASCII, `SDMMACInputOffset` = `SDMMACOffset` (leere CMAC-Eingabe, wie T-073a prüft).
   - Zugriff: Lesen frei, Schreiben und Lesen/Schreiben nur mit Schlüssel 0, Dateieinstellungen ändern mit
     Schlüssel 3 (ADR-0026, Tabelle Schlüssel).
   - Schlüssel 0, 1, 3, 4 je Betrieb und Karte abgeleitet (`K_i(Betrieb, UID)`, D-205), Schlüssel 2 =
     META-Schlüssel der Fassung, alle mit Schlüsselversion `01`. Schlüssel 0 immer zuletzt; danach erneute
     Authentisierung mit dem neuen Schlüssel 0 als Beleg.
   - Die Ableitung `K_i` und die Bezeichner aus T-073a wiederverwenden, nicht duplizieren.
3. **Fortsetzen statt Neuanfang:** Der Server liest zuerst den Zustand (GetVersion, GetKeyVersion, Dateieinstellungen)
   und führt nur die fehlenden Schritte aus. Ein Ablauf, der nach jedem einzelnen Schritt abbricht, muss beim nächsten
   Versuch sauber zu Ende laufen (Test für jeden Abbruchpunkt). Eine Karte, die sich weder mit dem Werkschlüssel noch
   mit dem abgeleiteten Schlüssel 0 authentisieren lässt, wird nicht verändert (`card_not_supported`). Eine schon
   vollständig eingerichtete Karte wird nicht neu beschrieben, nur geprüft und gebucht.
4. **Probelesen und Buchen:** Zum Schluss liest die Karte ihre NDEF-Datei (Lesen frei). Der Server prüft den
   SUN-Nachweis mit der Prüfung aus T-073a und verlangt die UID der Karte. Erst dann setzt er die Karte in einer
   Transaktion auf `sun` (Fassung 1, `sun_provisioned_at`) und speichert den Zähler dieses Probelesens. Ein Audit-
   Ereignis hält fest, wer welche Karte wann eingerichtet hat, ohne Schlüssel und ohne Nachweis.
5. **Schnittstelle** (versioniert wie die übrigen Admin-Routen): Ablauf in Schritten. Start mit der bestehenden
   Karte (`nfcTagId`) und der von der App gelesenen UID; die Karte muss in diesem Betrieb schon als `uid`-Karte mit
   genau dieser UID registriert sein (das bestehende Zuordnen bleibt unverändert davor). Jede Antwort enthält die
   nächsten Befehle als Hex, jede Anfrage die Antworten der Karte. Berechtigt ist, wer heute die Karte einrichten
   darf (`has_current_nfc_tag_setup_authority_v1`). Sitzung höchstens 60 Sekunden und 40 Runden, an Mitgliedschaft
   und Karte gebunden, nur im Arbeitsspeicher des Backends (kein Sitzungsschlüssel in Datenbank oder Protokoll).
   Grenze je Mitgliedschaft wie bei den übrigen Admin-Aktionen. Fehlen die SUN-Schlüssel auf dem Server:
   `sun_not_configured`, vor dem ersten Befehl an die Karte.
6. **Migration 080:** `nfc_tags.sun_provisioned_counter` (Zähler des Probelesens, bei `sun` Pflicht, sonst leer;
   Prüfregel wie in 078). Funktion zum Umschalten auf `sun` mit Sperre der Karte (`FOR UPDATE`) und derselben
   Advisory-Sperre wie die Erfassung (`'sun:' || nfc_tag_id`). Rechte nach dem Muster der Nachbartabellen.
7. **Nachträge zu T-073a** (BEKANNTE):
   - `sunCaptureReview` nimmt die Advisory-Sperre der Karte, bevor es die Kartenart liest, damit Einrichten und
     Erfassen derselben Karte sich ausschließen (auch ohne Netz).
   - Ein Zähler kleiner oder gleich `sun_provisioned_counter` gilt als `sun_counter_stale`.
   - **Ableitung mit Betrieb (D-205):** `K_i(Betrieb, UID) = HMAC-SHA256(MASTER_k, "taptura/ntag424/v<k>/key<i>" ||
     organization_id (16 Byte, aus der UUID) || UID)[0..15]`. Die Prüfung aus T-073a nimmt den Betrieb der Erfassung.
     Keine globale Bindungstabelle, keine Auskunft über andere Betriebe. Die Ableitungstests aus T-073a mit neuen,
     unabhängig berechneten Werten ersetzen (Betrieb aus Nullen und ein zweiter Betrieb). Zulässig, weil in Produktion
     noch keine Karte `sun` ist.
   - Betreiber-Web, Seite „Betriebszustand“: „SUN-Schlüssel: vorhanden / fehlen“ (nur ob beide Namen gesetzt und
     gültig sind, nie Werte). Damit fällt die stille Prüffall-Lage aus BEKANNTE auf.
8. **Unterlagen:** ADR-0026 Abschnitt 3 um die genauen Schritte ergänzen; DEPLOY.md: Teil 1 braucht keinen
   Konsolenschritt; CHANGELOG: ein Eintrag; die erledigten Punkte aus BEKANNTE entfernen.

**Deploy-Controller:** keine neue Betriebsdatei und keine Änderung an `infrastructure/deploy`. Falls doch, im Bericht
ausdrücklich nennen.

### Belege

- Alle AN12196-Vektoren grün. Simulator: Einrichten einer Werkskarte von Anfang bis Ende; Abbruch nach jedem Schritt
  und Fortsetzen; fertige Karte bleibt unverändert; fremde Schlüssel → `card_not_supported` ohne Schreibbefehl;
  Schlüssel 0 wird nie vor den anderen geändert; falsche UID im Start oder im Probelesen → abgelehnt, nichts gebucht.
- Nach dem Einrichten im Simulator: Eine Erfassung mit dem dann gelesenen Nachweis geht durch die Prüfung aus T-073a
  (Ende-zu-Ende über den echten Erfassungsweg mit PostgreSQL); das Probelesen selbst taugt nicht als Erfassung.
- Rechte: fremder Betrieb, Mitarbeiter, abgelaufene oder fremde Sitzung → abgelehnt. RLS-Matrix und Ledger grün.
- Mandanten (D-205): Dieselbe UID in zwei Betrieben ergibt verschiedene Schlüssel. Eine in Betrieb A eingerichtete
  Karte lässt sich in Betrieb B weder einrichten noch prüfen (`card_not_supported` ohne Schreibbefehl, Erfassung →
  `sun_proof_invalid`). Eine nachgemachte Werkskarte mit der UID einer Karte aus A bekommt in B nur Schlüssel von B.
  Fortsetzen nach Abbruch im selben Betrieb bleibt möglich.
- Gleichzeitigkeit mit echtem PostgreSQL: Einrichten und Erfassen derselben Karte schließen sich aus.
- Keine Schlüssel, Sitzungsschlüssel, Antworten der Karte oder Nachweise in Logs, Fehlern oder Audit (Test).
- Schwächungsproben: Reihenfolge der Schlüssel, Probelesen, UID-Prüfung, Bindung der Sitzung, Zeitgrenze,
  Sperre gegen gleichzeitiges Erfassen, Zählergrenze des Probelesens je einzeln abschalten → Tests rot.
- Unabhängiges Review durch den Zweitprüfer (`.codex/agents/taptime_reviewer.toml`) vor dem Bericht; CI grün.

### Nicht-Ziele und Git

Keine App-Änderung (Teil 2), kein Erfassen über `taptura.de:t` oder Universal Link (T-073c), kein Zurücksetzen von
Karten, keine echten Schlüssel außer in der Server-`.env`, keine neue Abhängigkeit, nichts installieren, keine
Image-Pulls, kein manueller Workflow-Start, kein Deploy. `/opt/taptime/.env` nie lesen. `acceptance.yml`, `.dossier/`
und `Claude outputs/` nicht anfassen. Eigener Branch `task/t073b1`, PR gegen `main`, nicht mergen. Bericht: Head-SHA,
PR-Nummer, CI-Lauf, Testzahlen je Workspace vorher und nachher, Belege, Ergebnis des Zweitprüfers.

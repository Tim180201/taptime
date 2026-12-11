# Aktuelle Aufgabe

> **Stand 10.12.2026:** Produktion läuft seit dem 10.12. auf `9113fa5`. Der PO zieht die fälschungssicheren Karten
> vor den Pilot (D-200); Format, Schlüssel und Regeln stehen in `ADO/01_Architecture/ADR/ADR-0026-ntag424-sun-cards.md`
> (D-201). Diese Datei enthält Stufe 1, T-073a. T-073b (Einrichten) und T-073c (Erfassen, iPhone) folgen danach.
> Die Briefe bis T-165 stehen in `git show 151a8a4:ADO/TASK.md` und früher.

## T-073a · SUN-Nachweis auf dem Server prüfen

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Kryptografie, Geheimnisse, Migration, Erfassungsregeln
· **Zeitbox:** ein bis zwei Sitzungen. Vorher ADR-0026 ganz lesen.

**Ziel:** Der Server kann einen SUN-Nachweis (`k`, `e`, `c`) einer NTAG-424-Karte prüfen und bei der Erfassung
anwenden. Nach dem Deploy ändert sich für Produktion nichts: Bis T-073b gibt es keinen Weg, eine Karte als SUN-Karte
einzurichten. Keine App-Änderung in dieser Stufe.

### Umfang

1. **Prüfbibliothek**, eine gemeinsame Implementierung mit `node:crypto`, keine neue Abhängigkeit:
   - `e` (32 Hex) mit dem META-Schlüssel der Fassung `k` per AES-128-CBC, IV null, entschlüsseln. Erstes Byte muss
     `C7` sein (UID 7 Byte und Zähler gespiegelt), dann UID (7 Byte), Zähler (3 Byte, LSB zuerst), Rest ignorieren.
   - Dateischlüssel der Karte: `K1 = HMAC-SHA256(MASTER_k, "taptura/ntag424/v<k>/key1" || UID)[0..15]`
     (ADR-0026, Abschnitt 2).
   - Sitzungsschlüssel: `AES-CMAC(K1, 3C C3 00 01 00 80 || UID || Zähler)` (SV2, AN12196 Tabelle 1; die drei
     Zähler-Bytes genau in der Reihenfolge aus PICCData); MAC:
     `AES-CMAC(Sitzungsschlüssel, leere Eingabe)`, gekürzt auf die Bytes 1, 3, 5, …, 15 (AN12196 Abschnitt 2);
     Vergleich mit `c` zeitkonstant (`timingSafeEqual`).
   - AES-CMAC nach NIST SP 800-38B selbst über `node:crypto`. Hex streng prüfen (Länge, Alphabet, Großbuchstaben
     wie von der Karte).
   - **Testvektoren aus NXP AN12196 Rev. 2.0** (die Werte gegen das PDF prüfen und die Tabellennummer im Test
     nennen): Tabelle 1 (UID `04C767F2066180`, Zähler `010000`, `KSDMFileRead` `5ACE7E50AB65D5D51FD5BF5A16B8205B`
     → `KSesSDMFileReadMAC` `3A3E8110E05311F7A3FCF0D969BF2B48`); Tabelle 2 (`KSDMMetaRead` null,
     `EF963FF7828658A599F3041510671E88` → `C704DE5F1EACC0403D0000DA5CF60941`); Tabelle 4 (Dateischlüssel null, SV2
     `3CC30001008004DE5F1EACC0403D0000` → Sitzungsschlüssel `3FB5F6E3A807A03D5E3570ACE393776F` → SDMMAC
     `94EED9EE65337086`); Tabelle 5 als Test der CMAC mit Eingabe (Sitzungsschlüssel
     `3ED0920E5E6A0320D823D5987FEAFBB1`, Eingabe ASCII `CEE9A53E3E463EF1F459635736738962&cmac=` → SDMMAC
     `ECC1E7F6C6C73BF6`). Der TL hat alle vier Ergebnisse unabhängig nachgerechnet. Die Vektoren prüfen die
     NXP-Schritte mit vorgegebenem Dateischlüssel; die HMAC-Ableitung davor bekommt eigene Tests.
2. **Geheimnisse:** `TAPTIME_SUN_V<k>_META_KEY` (32 Hex) und `TAPTIME_SUN_V<k>_MASTER_SECRET` (64 Hex) aus der
   Laufzeitumgebung, Fassung 1 zuerst. Fehlen sie, ist SUN aus; ein Nachweis wird dann wie ein fehlender behandelt.
   Werte nie in Logs, Fehlern, Diagnosen oder Tests mit echten Werten.
3. **root-Befehl `taptime-sun-keys`** im Operations-Abbild, nach dem Muster von `taptime-runtime-rotate`: legt
   Fassung 1 an, wenn sie fehlt (`openssl rand`), verweigert sonst, sichert die `.env` vorher, behält 0600 und root,
   gibt nur Schlüsselnamen und „angelegt“ aus, nie Werte, und macht das Backend danach mit den neuen Werten wirksam
   (wie das Muster). Mit Tests wie die übrigen Betriebsskripte. Der Deploy installiert ihn wie die anderen
   Betriebsdateien.
4. **Migration 078:** `nfc_tags` bekommt `card_kind` (`uid` als Vorgabe oder `sun`), `sun_key_version` und
   `sun_provisioned_at`, mit Check, dass beide nur bei `sun` gesetzt sind. Neue Tabelle für angenommene Zähler je
   Karte (Organisation, Karte, Zähler, Erfassung, angenommen um), Primärschlüssel Karte und Zähler, RLS erzwungen,
   Rechte nach dem Muster der Nachbartabellen. Bestehende Karten bleiben `uid`. Angewendete Migrationen nicht
   ändern.
5. **Verträge:** Die Erfassung (online und ohne Netz) nimmt einen optionalen SUN-Nachweis an, versioniert wie bisher
   üblich. Ältere Apps schicken weiter nur die Seriennummer und verhalten sich unverändert.
6. **Regeln** (ADR-0026, Abschnitt 4):
   - Karte `uid`: wie heute; ein gültiger Nachweis darf mitkommen.
   - Karte `sun`: Gültiger Nachweis mit unbenutztem Zähler → Erfassung wie heute, Zähler gespeichert, in derselben
     Transaktion. Fehlender, ungültiger oder schon benutzter Nachweis → Prüffall statt Ablehnung, mit eigenem Grund.
     Ein Zähler unter dem höchsten angenommenen gilt nur ohne Netz und nur, wenn seine Erfassungszeit vor der Annahme
     jedes höheren Zählers liegt (also vor der frühesten dieser Annahmen); sonst Prüffall.
   - Die UID aus dem Nachweis muss zur Karte der Erfassung passen (gleiche Organisation, `payload_value`); sonst
     Prüffall.
   - Zwei gleichzeitige Erfassungen mit demselben Zähler: genau eine gewinnt (Primärschlüssel), die andere wird
     Prüffall.
7. **Portal:** lesbare Texte für die neuen Prüfgründe unter „Zeiten prüfen“, ohne den Nachweis selbst anzuzeigen.
8. **Unterlagen:** `infrastructure/DEPLOY.md`: PO-Schritte nach dem Deploy (an der Konsole `taptime-sun-keys`, dann
   die `.env`-Kopie im Passwortmanager erneuern); `ADO/04_Operations/Betriebsfakten.md`: die zwei Schlüsselnamen,
   keine Werte. CHANGELOG: ein Eintrag.

### Belege

- Alle NXP-Vektoren grün; negative Tests: falsches `c`, falsche Fassung, `e` mit anderem Tag-Byte, falsche Länge,
  Kleinbuchstaben, wiederholter Zähler, niedrigerer Zähler online und ohne Netz, fremde UID, fehlende Geheimnisse.
- Gleichzeitigkeit mit echtem PostgreSQL: zwei Erfassungen mit demselben Zähler.
- RLS-Matrix für die neue Tabelle wie bei den Nachbartabellen; Migrations-Ledger grün.
- Schwächungsproben: zeitkonstanten Vergleich, Zählerprüfung, Fassungsprüfung je einzeln abschalten → Tests rot.
- `taptime-sun-keys`: Tests für „fehlt → angelegt“, „vorhanden → verweigert“, Rechte, keine Ausgabe von Werten.
- Unabhängiges Review durch den Zweitprüfer (`.codex/agents/taptime_reviewer.toml`) vor dem Bericht; CI grün.

### Nicht-Ziele und Git

Kein Einrichten von Karten (T-073b), keine App-Änderung, kein iPhone-Universal-Link (T-073c), keine neue
Abhängigkeit, nichts installieren, keine Image-Pulls, kein manueller Workflow-Start, kein Deploy, keine echten
Schlüssel irgendwo außer in der künftigen Server-`.env`. `/opt/taptime/.env` nie lesen. `acceptance.yml`, `.dossier/`
und `Claude outputs/` nicht anfassen. Eigener Branch `task/t073a`, PR gegen `main`, nicht mergen. Bericht: Head-SHA,
PR-Nummer, CI-Lauf, Testzahlen, Belege, Ergebnis des Zweitprüfers.

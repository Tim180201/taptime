# ADR-0026: Fälschungssichere Karten mit NTAG 424 DNA (SUN)

**Status:** Angenommen · **Datum:** 10.12.2026
**Entschieden von:** Tim (PO) auf Vorschlag des Technical Lead · **Grundlage:** `D-200`, `D-201`, `D-037`,
`D-088`, `D-119`, `D-189`, `D-190`
**Löst ab:** `D-111` (Zeitpunkt) · **Ergänzt:** `D-119` (Kartenformat)
**Umsetzung:** `T-073a` (Server-Prüfung), `T-073b` (Einrichten), `T-073c` (Erfassen, iPhone) · **Nachtrag:** `D-204`
(13.12.2026, erstes Einrichten), `D-206` (15.12.2026, iPhone ohne Netz)

## Ziel

Jede Berührung einer Taptura-Karte liefert einen einmaligen, vom Server geprüften Nachweis. Am iPhone erfasst das
Antippen der Mitteilung die Zeit ohne geöffnete App. Am Android meldet sich nur Taptura, ohne „App oder Chrome?“.

## Befunde, auf denen die Entscheidung beruht (10.12.2026)

| Thema | Befund | Quelle |
|---|---|---|
| Neue Karten in den heutigen Apps | NTAG 424 DNA funktioniert als normale Karte am Android und am iPhone in der geöffneten App | Gerätetests PO |
| Chrome-Dialog | Samsung, Android 15: Eine Karte nur mit Adresse löst „Taptura oder Chrome“ aus, obwohl die App-Links für beide Domains geprüft sind (`assetlinks:check` → `linked:true`) | PO, Google Digital Asset Links |
| Android-Dispatch | Der erste Datensatz bestimmt, wie Android die Karte behandelt. Bis Android 15 kommen Weblink-Karten als `NDEF_DISCOVERED`; ab 16 als `ACTION_VIEW`; ab 17 erst nach Antippen einer Mitteilung „Link öffnen“ | Android, NFC basics |
| iPhone im Hintergrund | iOS nutzt den ersten URI-Datensatz, braucht Universal Links, ab iPhone XS; die App erhält die Datensätze (`ndefMessagePayload`), nicht die Seriennummer | Apple, Background Tag Reading |
| SUN | Die Karte spiegelt bei jedem Lesen verschlüsselte Seriennummer und Zähler sowie eine 8-Byte-Signatur in die Adresse | NXP AN12196, Abschnitt 3 |

## Entscheidung

### 1. Inhalt der Karte (D-201)

1. **Erster Datensatz:** NFC-Forum External Type `taptura.de:t`, kein Weblink. Android startet darüber nur
   Taptura (`vnd.android.nfc://ext/taptura.de:t`).
2. **Zweiter Datensatz:** URI `https://taptura.de/tag?k=<Fassung>&e=<32 Hex>&c=<16 Hex>`. `e` = verschlüsselte
   PICCData (Tag `C7`, UID, Zähler), `c` = SDMMAC, `k` = Schlüsselfassung im Klartext. Die CMAC-Eingabe ist leer
   (`SDMMACInputOffset` = `SDMMACOffset`, AN12196 Abschnitt 5).
3. **Kein AAR.** Es würde Apps mit anderer Kennung in den Play Store schicken.

Bevor die Karten für frogs eingerichtet werden, wird das Format an Android 15, wenn möglich an Android 16 oder 17 und am
iPhone geprüft (Mitteilung, Universal Link).

### 2. Schlüssel

| Schlüssel | Rolle | Wert |
|---|---|---|
| 0 | Hauptschlüssel der Karte | je Karte abgeleitet |
| 1 | SDMFileRead (Signatur) | je Karte abgeleitet |
| 2 | SDMMetaRead (PICCData) | ein Schlüssel je Fassung für alle Karten; nicht je Karte ableitbar, weil der Server die Karte vor dem Entschlüsseln nicht kennt (AN12196, Abschnitt 3.4.2) |
| 3 | Dateieinstellungen ändern | je Karte abgeleitet |
| 4 | ungenutzt | je Karte abgeleitet |

- **Ableitung je Betrieb und Karte (D-205):** nur auf dem Server, deshalb ohne Bindung an AN10922:
  `K_i(Betrieb, UID) = HMAC-SHA256(Hauptgeheimnis_k, "taptura/ntag424/v<k>/key<i>" || organization_id || UID)[0..15]`
  mit der UUID des Betriebs als 16 Byte. Eine Karte funktioniert damit nur in dem Betrieb, der sie eingerichtet hat;
  ein anderer Betrieb bekommt bei derselben UID andere Schlüssel. Für fertig eingerichtete Karten aus dem Vorrat
  (T-175) wird die Bindung dort neu festgelegt.
- **Geheimnisse je Fassung:** `TAPTIME_SUN_V<k>_META_KEY` (16 Byte) und `TAPTIME_SUN_V<k>_MASTER_SECRET` (32 Byte),
  nur in `/opt/taptime/.env`. Erzeugt an der Konsole von einem root-Befehl, der sie nie ausgibt. Gesichert mit der
  verschlüsselten Kopie der `.env` im Passwortmanager. Verlust heißt: Karten nicht mehr prüfbar und nicht änderbar.
- Nach dem Einrichten ist die Karte nur mit Schlüssel 0 beschreibbar; Lesen bleibt frei.

### 3. Einrichten

Ein Administrator startet mit einer im Betrieb registrierten UID-Karte. Der Server erzeugt die APDUs, die App
überträgt sie in der vorgegebenen Reihenfolge und gibt die Antworten zurück. Der Ablauf braucht eine Netzverbindung.
Für die Vertraulichkeit der Ersteinrichtung gilt D-204 im Abschnitt „Grenzen“.

1. NDEF-Anwendung wählen. Mit GetVersion Chiptyp und UID prüfen. Einstellungen der NDEF-Datei und die fünf
   Schlüsselversionen lesen. Vor dem ersten Schreibbefehl jeden Schlüssel mit AuthenticateEV2First prüfen.
   Fassung 00 verwendet den Werkswert. Für Fassung 01 gilt die Ableitung aus Abschnitt 2 mit dem Betrieb der
   angemeldeten Mitgliedschaft. Schlüssel 2 verwendet den META-Schlüssel der Fassung.
2. Fehlende Schlüssel 1 bis 4 mittels verschlüsseltem ChangeKey setzen. Den statischen NDEF-Inhalt in der
   authentisierten Sitzung vergleichen und nur abweichende Abschnitte schreiben. Die Lese- und Schreibbefehle
   verwenden Abschnitte von höchstens 32 Nutzdatenbytes. Die SDM-Einstellungen einmal mit ChangeFileSettings setzen.
   Schlüssel 3 erhält das Recht zum Ändern der Einstellungen, Schlüssel 0 die Schreibrechte. Das direkte
   Auslesen des SDM-Zählers ist gesperrt.
3. Schlüssel 0 zuletzt ändern und mit dem neuen Wert erneut authentisieren. Nach einem Abbruch den Kartenzustand
   erneut lesen. Bereits abgeschlossene Schreibschritte entfallen. Bei einer vollständig eingerichteten Karte
   folgen auf die Kontrolle unmittelbar das Probelesen und die Buchung.
4. Über die Hauptdatei die authentisierte Anwendung verlassen, die NDEF-Anwendung erneut wählen und die Datei
   frei lesen. Der Server prüft beide Datensätze, den SUN-Nachweis und dessen UID. Die Datenbank speichert in
   einer Transaktion Kartenart, Schlüsselfassung, Zeitpunkt und Zähler des Probelesens sowie das Audit-Ereignis.
   Jede spätere Erfassung muss einen höheren Zähler als dieses Probelesen tragen. Einrichtung und Erfassung
   verwenden den Betrieb ihres jeweils angemeldeten Akteurs. Nach dem Buchen ist ein neuer Einrichtungsstart
   für denselben Datenbankeintrag gesperrt.

### 4. Erfassen und Prüfen

- Android mit geschlossener App, iPhone über die Mitteilung, die geöffnete App auf beiden: Die App schickt `k`, `e`,
  `c` mit; die geöffnete App zusätzlich die Seriennummer.
- Der Server entschlüsselt, prüft die Signatur (zeitkonstant), leitet daraus die Karte ab und nimmt jede Kombination
  aus Karte und Zähler genau einmal an.
- Ein Zähler unter dem bisher höchsten gilt nur für eine Erfassung ohne Netz, deren Erfassungszeit vor der Annahme
  jedes höheren Zählers liegt (also vor der frühesten dieser Annahmen).
- **Ohne Netz:** Der Nachweis wird mit der Erfassung gespeichert und beim Abgleich geprüft. Über die Mitteilung am
  iPhone kennt die App ohne Netz die Karte nicht; dann hält die Person die Karte ein zweites Mal an (D-206).
- **Ungültig, wiederholt oder fehlend bei einer SUN-Karte:** Prüffall statt Ablehnung.
- **Alte Karten** (Seriennummer allein) bleiben gültig, bis sie getauscht oder neu eingerichtet sind.

### 5. iPhone

`https://taptura.de/.well-known/apple-app-site-association` für die App-ID mit dem Pfad `/tag`; in der App
„Associated Domains“ mit `applinks:taptura.de`. Öffnet die Adresse die App, erkennt der Server die Karte aus dem
Nachweis (`/v3/scan-context/resolve`, nur lesen, ohne Zähler); danach folgt eine gewöhnliche Erfassung mit Nachweis.

## Grenzen

- SUN beweist, dass die Karte gelesen wurde, nicht wann. Wer die Karte in der Hand hat, kann Adressen sammeln und
  später nutzen, bis eine echte Berührung sie überholt. Das Kopieren der Seriennummer allein genügt nicht mehr.
- Ohne installierte App öffnet die Adresse den Browser; `taptura.de/tag` erklärt den Weg zur App.
- **Erstes Einrichten (D-204):** Eine neue Karte hat ab Werk öffentlich bekannte Schlüssel. Wer den Austausch beim
  ersten Einrichten mitschneidet (das einrichtende Gerät oder ein Lesegerät wenige Zentimeter neben der Karte in
  diesen Sekunden), kann daraus die neuen Schlüssel dieser Karte und den META-Schlüssel der Fassung berechnen. Das
  ist bei jedem Einrichten über Funk so und lässt sich nicht wegprogrammieren (NT4H2421Gx 9.1.5, 10.6.1). Folge: Mit
  den Schlüsseln einer Karte lassen sich Nachweise dieser Karte fälschen; mit dem META-Schlüssel nur Seriennummer und
  Zähler lesen, nichts fälschen. Das Hauptgeheimnis auf dem Server bleibt unberührt. Deshalb richten nur
  Administratoren mit der Taptura-App ein; der Kunde wird darüber offen informiert. Fertig eingerichtete Karten von
  Taptura (T-175) beseitigen die Grenze später.

## Quellen

- NXP, AN12196 Rev. 2.0: https://www.nxp.jp/docs/en/application-note/AN12196.pdf
- Apple, Adding Support for Background Tag Reading: https://developer.apple.com/documentation/corenfc/adding-support-for-background-tag-reading
- Android, NFC basics: https://developer.android.com/develop/connectivity/nfc/nfc

# Datenschutzerklärung · Text für `taptura.de/datenschutz`

> **Hinweise (nicht veröffentlichen)**
>
> **Entwurf des Technical Lead, keine Rechtsberatung, vom PO am 09.12.2026 freigegeben (Änderungen nach D-192 und
> den Befunden zu T-164 ebenfalls 09.12.).** Geschrieben aus dem Code (Stand `9d2aef7` mit T-164) und den
> Unterlagen in `ADO/06_Recht/`. Nicht anwaltlich geprüft; eine Prüfung folgt erst nach dem Pilot (D-197).
> Abschnitte 7 und 8 am 17.12.2026 an T-073 (Karten mit Echtheitsnachweis) angepasst, vom PO freigegeben; nicht anwaltlich geprüft.
>
> **Erst veröffentlichen, wenn alles hiervon stimmt (PO, vor dem Deploy von T-164):**
> 1. ✓ Verträge zur Auftragsverarbeitung (Abschnitt 11): Hetzner online abgeschlossen am 09.12.2026; INWX
>    unterschrieben und am 09.12.2026 an `datenschutz@inwx.de` geschickt; bei Supabase ist der Vertrag mit den
>    EU-Standardvertragsklauseln Teil der Nutzungsbedingungen („No separate signed DPA is needed“, Dashboard,
>    09.12.2026), eine Kopie liegt beim PO. Ablage: `~/Dokumente/Taptura/Verträge/AVV/`.
> 2. ✓ Anmelde-Mails ohne Verfolgen von Klicks und Öffnungen (Abschnitt 6): Seit dem 09.12.2026 verschickt
>    Supabase über das INWX-Postfach `no-reply@taptura.de` (D-192); geprüft an einer Passwort-Mail (SPF, DKIM und
>    DMARC bestanden, Link ohne Umleitung). Brevo wird nicht mehr genutzt.
> 3. ✓ Die zwei Wochen in Abschnitt 3 gelten seit dem Deploy von T-164 am 09.12.2026 (`c2763f8`): Der
>    Caddy-Container schreibt sein Protokoll wie das Backend nach journald
>    (`MaxRetentionSec=14day`, `MaxFileSec=1day`, `infrastructure/logging/taptime-journald.conf`). Die täglichen
>    Hetzner-Kopien der ganzen Platte (sieben Plätze, D-151) enthalten das Journal; daher „spätestens sieben Tage
>    später“. Abschnitte 3, 5, 6, 8 und 10 am 09.12. nach den Befunden von Development zu T-164 präzisiert.
>
> 4. **KI-Support (Mistral AI), Abschnitte 4 und 11, nicht anwaltlich geprüft (D-195, T-166).** Ergänzt am
>    09.12.2026 aus Teil D der Vorlagen des Technical Lead der Company AI Platform, Angaben zu Mistral am Vertrag
>    (DPA vom 27.07.2026), an der Liste der Unterauftragsverarbeiter und an der Verwaltungskonsole (09.12.2026)
>    geprüft, vom PO am 09.12.2026 freigegeben. Veröffentlichen spätestens, bevor echte Supportmails an Mistral
>    gehen, und erst wenn die Schwärzung fertig ist (C-015) und das Postfach nach den genannten Fristen löscht
>    (C-016). Noch nicht unter der Linie: T-166 setzt den folgenden Wortlaut unverändert als letzten Absatz in
>    Abschnitt 4 und die Zeile in die Tabelle von Abschnitt 11, zusammen mit `apps/landing-web/datenschutz.html`.
>
>    **Kundensupport mit KI-Unterstützung.** Mails an support@taptura.de bearbeiten wir mit Unterstützung eines
>    KI-Assistenten. Er ordnet Ihre Anfrage ein und schreibt einen Antwortentwurf aus unseren Hilfetexten. Vorher
>    entfernen wir Namen, Kontaktdaten und Nummern aus dem Text, soweit das automatisch möglich ist; Anhänge geben
>    wir nicht weiter. Jeden Entwurf prüfen wir vor dem Versand und geben ihn selbst frei. Der KI-Dienst ist
>    Mistral AI, Paris, Frankreich. Mistral verarbeitet die Daten in unserem Auftrag in Rechenzentren in der EU und
>    im EWR, speichert sie nicht über die Erstellung der Antwort hinaus und nutzt sie nicht zum Training. Einzelne
>    Dienstleister von Mistral, etwa für Netzwerk und Sicherheit, sitzen auch in den USA. Übermittlungen dorthin
>    erlaubt der Vertrag mit Mistral nur auf Grundlage eines Angemessenheitsbeschlusses der EU-Kommission oder
>    geeigneter Garantien wie der EU-Standardvertragsklauseln (Art. 45 und 46 DSGVO). In unserem Support-System
>    speichern wir Ihre Anfrage und unseren Entwurf verschlüsselt und löschen sie 30 Tage nach der letzten
>    Bearbeitung, aus unseren verschlüsselten Sicherungen spätestens 15 Tage danach. Im Postfach löschen wir Ihre Anfrage 30 Tage nach ihrer Erledigung; unsere Antworten bewahren
>    wir als Geschäftsbriefe sechs Jahre auf. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO, sonst Art. 6 Abs. 1
>    lit. f DSGVO mit unserem Interesse, Anfragen schnell und einheitlich zu beantworten. Wenn Sie mit einem
>    Menschen sprechen möchten, schreiben Sie „Bitte Rückruf“ in Ihre Mail.
>
>    Zeile für Abschnitt 11: Mistral AI, Paris | KI-Unterstützung im Kundensupport | EU und EWR; Sitz Frankreich;
>    einzelne Dienstleister in den USA
>
> **Belege im Code:** Caddy ohne Zugriffsprotokoll (keine `log`-Direktive in `infrastructure/caddy/Caddyfile`);
> Backend hält je Anfrage einen HMAC der IP-Adresse mit zufälligem Schlüssel je Prozess, Fenster 60 s
> (`RequestRateLimiter.ts`, `BackendHttpServer.ts`); Nutzungszahl je Monat aus den wirksamen Zeiten (D-170, D-176,
> Migration 077); Diagnosen ohne IP-Adresse (`diagnosticLog.ts`); Portal ohne Cookies, Sitzung nur im
> Speicher (`persistSession: false` in `SupabaseMemoryAuth.ts`), im Browser nur Erscheinungsbild und ausgeblendete
> Paket-Hinweise (`theme.ts`, `QuotaNotice.tsx`); keine fremden Skripte, Schriften gebündelt (`@fontsource`,
> `@expo-google-fonts`); App ohne Analyse-, Absturz-, Update- oder Push-Dienst und ohne Standortrecht
> (`apps/mobile/package.json`, `app.json`); Sperrbildschirm mit Initialen (D-160, D-161); „App laden“ wählt den
> Store im Browser (`appDownload.ts`). Orte laut PO vom 22.10.2026 und Betriebsfakten (Postfach 07.12.2026,
> Versand über INWX 09.12.2026).
> Nachweis der Karte nur zur Prüfung und in der Sicherung des Belegs (sunCapture.ts, restoreEvidence.ts),
> Merkliste geöffneter Kartenadressen nur als SHA-256 (SunLink.ts; berücksichtigt 24 Stunden, höchstens 100
> Einträge, ältere werden beim Speichern neuer Einträge entfernt), keine Protokollierung von Adresse, UID oder
> Nachweis.
> Aufsichtsbehörde laut [BfDI](https://www.bfdi.bund.de/SharedDocs/Adressen/EN/LfD/Rheinland-Pfalz.html).
>
> **Bei jeder Änderung an Diensten, Speicherorten, Protokollen oder App-Rechten diese Seite mitziehen.**

---

# Datenschutzerklärung

Stand: Dezember 2026

## 1. Wer verantwortlich ist

Tim Bartz - Software Solutions
Hauptstraße 94, 56727 Mayen-Kürrenberg
E-Mail: kontakt@taptura.de · Telefon: +49 151 56875983

Taptura ist eine Software zur Arbeitszeiterfassung für Betriebe: eine App für das Handy und ein Portal im Browser.
Diese Erklärung beschreibt, welche personenbezogenen Daten wir auf dieser Website, in der App und im Portal
verarbeiten, wozu und auf welcher Grundlage.

## 2. Zwei Rollen: Ihr Betrieb und wir

**Im Auftrag Ihres Betriebs.** Alles, was ein Betrieb in Taptura einträgt und erfasst, verarbeiten wir in seinem
Auftrag (Art. 28 DSGVO): Konten, Arbeitszeiten, Kunden, Projekte, Einsatzorte. Verantwortlich ist dann der Betrieb.
Er entscheidet, welche Daten erfasst werden, wer sie sieht und wie lange sie bleiben, und er informiert seine
Beschäftigten darüber. Fragen dazu und Anträge auf Auskunft, Berichtigung oder Löschung richten Sie bitte an Ihren
Betrieb. Erreicht uns ein solcher Antrag, leiten wir ihn an den Betrieb weiter.

**Selbst verantwortlich** sind wir für diese Website, für Anfragen an uns und für die Verträge mit Betrieben.

## 3. Diese Website

Die Website liegt auf einem Server der Hetzner Online GmbH in Nürnberg. Beim Aufruf einer Seite verarbeitet der
Server technisch notwendige Angaben: Ihre IP-Adresse, die aufgerufene Adresse, den Zeitpunkt und Angaben Ihres
Browsers. Ohne sie kann die Seite nicht ausgeliefert werden. Wir führen keine Zugriffsprotokolle. Meldet der
Webserver einen technischen Fehler, kann die Meldung eine IP-Adresse enthalten. Solche Meldungen werden nach etwa
zwei Wochen gelöscht, in den täglichen Kopien des ganzen Servers spätestens sieben Tage später.

Die Website setzt keine Cookies und nutzt keine Analyse- oder Werbedienste. Schriften und Bilder liegen auf unserem
Server; Ihr Browser lädt nichts von anderen Anbietern. Die Seite „App laden“ erkennt in Ihrem Browser, ob Sie ein
iPhone oder ein Android-Gerät nutzen, um den passenden Weg zur App zu zeigen. Wir speichern dazu nichts.

Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist eine sichere und funktionierende
Website.

## 4. Kontakt per E-Mail

Wenn Sie uns schreiben, verarbeiten wir Ihre E-Mail-Adresse, Ihren Namen und Ihre Nachricht, um zu antworten,
zum Beispiel um eine Vorführung zu vereinbaren. Das Postfach betreibt die INWX GmbH auf Servern in Berlin.

Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO, wenn es um einen Vertrag oder dessen Anbahnung geht, sonst
Art. 6 Abs. 1 lit. f DSGVO mit unserem Interesse, Anfragen zu beantworten. Wir löschen die Nachrichten, wenn die
Anfrage erledigt ist, soweit keine gesetzliche Pflicht zur Aufbewahrung besteht, etwa für Geschäftsbriefe.

## 5. Verträge mit Betrieben

Für Angebot, Vertrag und Abrechnung verarbeiten wir die Kontaktdaten der Ansprechpersonen eines Betriebs (Name,
E-Mail-Adresse, Telefonnummer, Rechnungsangaben) und die Zahl der Personen, die im jeweiligen Monat Zeiten erfasst
haben; nach ihr richtet sich der Preis. Diese Zahl berechnet das System aus den erfassten Zeiten. Für die Abrechnung
sehen und nutzen wir nur die Zahl je Monat, keine einzelnen Arbeitszeiten.

Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO für den Vertrag, Art. 6 Abs. 1 lit. f DSGVO für die
Ansprechpersonen und Art. 6 Abs. 1 lit. c DSGVO für die gesetzlichen Aufbewahrungsfristen, bei Buchungsbelegen bis
zu zehn Jahre.

## 6. Konto, Anmeldung und E-Mails

Zugänge legt Ihr Betrieb an, den ersten Zugang eines Betriebs legen wir an; Sie erhalten dann eine Einladung per
E-Mail. Für Anmeldung und Passwort nutzen wir
Supabase (Supabase Inc.) mit Servern in Frankfurt am Main. App und Browser senden Ihre E-Mail-Adresse und Ihr
Passwort direkt an Supabase; unser eigener Server sieht Ihr Passwort nicht. Supabase verarbeitet dabei auch Ihre
IP-Adresse und Angaben zur Sitzung. Supabase Inc. hat ihren Sitz in den USA, Zugriffe aus den USA sind daher nicht
ausgeschlossen. Grundlage dafür sind die EU-Standardvertragsklauseln im Vertrag mit Supabase (Art. 46 Abs. 2 lit. c
DSGVO).

Einladungen und Mails zum Zurücksetzen des Passworts verschicken wir über unser Postfach bei der INWX GmbH auf
Servern in Berlin. INWX erhält dafür Ihre E-Mail-Adresse und den Inhalt der Mail. Ob Sie diese Mails öffnen oder
Links darin anklicken, wird nicht erfasst.

Dies geschieht im Auftrag Ihres Betriebs (Abschnitt 2).

## 7. Arbeitszeiterfassung in App und Portal

Im Auftrag Ihres Betriebs verarbeiten wir:

- Name, E-Mail-Adresse, Rolle und, falls der Betrieb sie pflegt, die Personalnummer;
- die Zuordnung zu Standorten;
- Beginn, Ende und Pausen Ihrer Arbeit sowie den Kunden oder das Projekt, für das Sie arbeiten;
- die Kennung der Karte, die Sie antippen, und bei Karten mit Echtheitsnachweis, ob die Prüfung bestanden hat,
  samt Zähler der Karte;
- Kommentare, Änderungen samt Grund und offene Prüffälle;
- technische Angaben für das Erfassen ohne Netz, etwa die Kennung der Installation und die Uhr des Geräts.

Taptura ortet Sie nicht; die App nutzt kein GPS. Welche Karte Sie antippen, kann aber zeigen, wo Sie gearbeitet
haben.

Wer was sieht, legt Ihr Betrieb über Rollen fest: Mitarbeiter sehen ihre eigenen Zeiten, Standortleitungen ihren
Bereich, Administratoren den ganzen Betrieb.

Die Daten liegen auf unserem Server bei Hetzner in Nürnberg. Verschlüsselte Sicherungen liegen bei Hetzner in
Falkenstein, tägliche Kopien des ganzen Servers bei Hetzner in Nürnberg. Wie lange die Daten bleiben, bestimmt Ihr
Betrieb im Rahmen der gesetzlichen Pflichten; Nachweise über Arbeitszeiten sind mindestens zwei Jahre aufzubewahren.
Nach dem Ende des Vertrags löschen wir die Daten nach dem Vertrag zur Auftragsverarbeitung. In Sicherungskopien
können sie danach noch enthalten sein, bis diese Kopien ersetzt werden; genutzt werden sie dann nicht mehr.

## 8. Die App auf Ihrem Gerät

- Die App speichert erfasste Zeiten verschlüsselt auf dem Gerät, damit Sie auch ohne Netz erfassen können. Die
  Anmeldung liegt im geschützten Speicher des Geräts.
- Beim Antippen einer Karte liest die App deren Seriennummer und die auf der Karte gespeicherte Adresse. Bei
  Karten mit Echtheitsnachweis enthält die Adresse einen Code, den die Karte bei jeder Berührung neu bildet; die
  App schickt ihn mit der Erfassung an unseren Server, der damit die Echtheit der Karte prüft. Beim Einrichten
  einer Karte liest die App zusätzlich technische Angaben zur Karte, sonst nichts.
- Auf dem iPhone kann das System die Adresse einer Karte auch ohne geöffnete App lesen und eine Mitteilung
  zeigen. Tippen Sie darauf, öffnet sich Taptura mit dieser Adresse; mit Netz erkennt unser Server daraus die
  Karte. Damit dieselbe Mitteilung nur einmal zählt, merkt sich die App auf dem Gerät einen nicht umkehrbaren
  Fingerabdruck der Adresse.
- Während eine Zeit läuft, zeigt die App auf dem Sperrbildschirm eine Mitteilung mit Zustand und Dauer. Kunden
  erscheinen dort nur mit ihren Initialen. Auf Android lassen sich Pause und Ende dort ohne Entsperren auslösen,
  auf dem iPhone nur bei entsperrtem Gerät.
- Bei jeder Verbindung sendet die App ihre Versionsnummer mit, damit unser Server zu alte Versionen erkennt.
- Die App enthält keine Werbung, keine Analyse- oder Absturzdienste anderer Anbieter und fragt nicht nach Ihrem
  Standort. Mitteilungen erzeugt sie selbst, ohne Push-Dienst.
- Sie erhalten die App über den App Store oder TestFlight von Apple, über Google Play oder als Testversion von
  Ihrem Betrieb. Beim Herunterladen über einen Store gelten dessen Datenschutzbestimmungen.

## 9. Das Portal im Browser

Das Portal setzt keine Cookies. Ihre Anmeldung bleibt nur im Arbeitsspeicher des Browsers; schließen oder laden
Sie die Seite neu, sind Sie abgemeldet. Im Browser gespeichert werden nur Ihre Wahl des Erscheinungsbilds (hell,
dunkel oder automatisch) und, ob Sie einen Hinweis zum Paket schon ausgeblendet haben. Das ist für diese von Ihnen
gewählten Funktionen erforderlich (§ 25 Abs. 2 Nr. 2 TDDDG). Logo und Name Ihres Betriebs können im Zwischenspeicher
des Browsers liegen.

## 10. Sicherheit

Verbindungen zu Website, Portal und App sind mit HTTPS verschlüsselt; Aufrufe über HTTP leiten wir auf HTTPS um.
Damit niemand unseren Dienst mit Anfragen überlastet, zählt der Server Anfragen je IP-Adresse; dafür hält er einen
aus der Adresse berechneten Prüfwert etwa eine Minute im Arbeitsspeicher. Die Fehlermeldungen der Anwendung
enthalten keine IP-Adressen und werden nach etwa zwei Wochen gelöscht, in den täglichen Kopien des ganzen Servers
spätestens sieben Tage später.

## 11. Dienstleister

| Dienstleister | Aufgabe | Ort |
|---|---|---|
| Hetzner Online GmbH, Gunzenhausen | Server und Sicherungen | Nürnberg und Falkenstein, Deutschland |
| Supabase Inc. | Anmeldung und Konten | Frankfurt am Main, Deutschland; Sitz USA |
| INWX GmbH | Domain, Postfach und Versand der Anmelde-Mails | Berlin, Deutschland |

Mit allen bestehen Verträge zur Auftragsverarbeitung nach Art. 28 DSGVO. Wir verkaufen keine Daten und nutzen sie
nicht für Werbung.

## 12. Ihre Rechte

Sie haben das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der
Verarbeitung (Art. 18) und Datenübertragbarkeit (Art. 20). Verarbeiten wir Daten auf Grundlage unseres berechtigten
Interesses, können Sie aus Gründen, die sich aus Ihrer besonderen Situation ergeben, widersprechen (Art. 21). Schreiben
Sie uns dazu an kontakt@taptura.de. Für Daten, die wir im Auftrag eines Betriebs verarbeiten, ist der Betrieb
zuständig (Abschnitt 2).

Sie können sich bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel bei der für uns zuständigen:
Der Landesbeauftragte für den Datenschutz und die Informationsfreiheit Rheinland-Pfalz, Hintere Bleiche 34,
55116 Mainz, www.datenschutz.rlp.de.

## 13. Keine automatisierten Entscheidungen

Wir treffen keine Entscheidungen allein automatisiert (Art. 22 DSGVO) und bilden keine Profile. Prüfungen in
Taptura markieren auffällige Einträge; darüber entscheidet ein Mensch im Betrieb.

## 14. Änderungen

Ändert sich Taptura, passen wir diese Erklärung an. Es gilt die auf dieser Seite veröffentlichte Fassung.

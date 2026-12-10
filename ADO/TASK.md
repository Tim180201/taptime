# Aktuelle Aufgabe

> **Stand 10.12.2026:** Produktion läuft seit dem 09.12. auf `c2763f8` (T-160, T-163, T-164). Diese Aufgabe bringt
> den Betreibernamen auf die Pflichtseiten (D-196). Der Brief für T-165 folgt; T-166 wartet auf C-015 und C-016.

## T-167 · Betreibername auf den Pflichtseiten (D-196)

**Für:** Development (Astra, Extra High) · **Risiko:** niedrig. Nur Text der öffentlichen Seiten `taptura.de/impressum`
und `taptura.de/datenschutz` und ihre Vorlagen; kein Datenmodell, keine Anmeldung, keine Caddy-Änderung ·
**Zeitbox:** eine kurze Sitzung. Reißt sie: melden, nichts weglassen.

**Ziel:** Impressum und Datenschutzerklärung nennen den Betreiber „Tim Bartz - Software Solutions“ (D-196), in den
Vorlagen unter `ADO/06_Recht/` und gleichlautend auf den Seiten. Der Wortlaut ist vom PO am 09.12.2026 freigegeben
und nicht anwaltlich geprüft. Schreibweise genau so: Bindestrich mit je einem Leerzeichen, kein Gedankenstrich.

### Umfang (alt → neu, jeweils genau eine Stelle)

1. `ADO/06_Recht/Impressum.md`, unter „Angaben nach § 5 DDG“, erste Zeile der Anschrift:
   „Tim Bartz“ → „Tim Bartz - Software Solutions“.
2. `ADO/06_Recht/Impressum.md`, unter „Kontakt“:
   „Taptura ist ein Angebot von Tim Bartz.“ → „Taptura ist ein Angebot von Tim Bartz - Software Solutions.“
3. `ADO/06_Recht/Impressum.md`, Hinweisblock über der Linie, die Zeile
   „> **Nachtragen, sobald vorhanden:** Umsatzsteuer-ID oder Wirtschafts-ID; eine eingetragene Geschäftsbezeichnung.“
   wird zu zwei Zeilen:
   „> **Nachtragen, sobald vorhanden:** Umsatzsteuer-ID oder Wirtschafts-ID.“
   „> **Name „Tim Bartz - Software Solutions“:** laut PO der Name aus der Gewerbeanmeldung (09.12.2026), nicht
   anwaltlich geprüft (D-196).“
4. `ADO/06_Recht/Datenschutzerklaerung.md`, unter „1. Wer verantwortlich ist“, erste Zeile:
   „Tim Bartz“ → „Tim Bartz - Software Solutions“.
5. `apps/landing-web/impressum.html`: dieselben Stellen wie 1 und 2.
6. `apps/landing-web/datenschutz.html`: dieselbe Stelle wie 4.
7. `CHANGELOG.md`: ein Eintrag nach dem Muster von T-164.

Unverändert bleiben: „Inhaltlich verantwortlich nach § 18 Abs. 2 MStV: Tim Bartz, Anschrift wie oben“ (dort muss eine
natürliche Person stehen) und alles andere in beiden Dateien, auch Punkt 4 der Hinweise in der Datenschutzerklärung
(T-166).

### Tests

`apps/landing-web/tests/browser.test.mjs` vergleicht beide Seiten Wort für Wort mit dem Text unter der Linie und zählt
die Telefon- und Mail-Links. Der Test bleibt unverändert grün. Braucht er doch eine Änderung: melden.

### Nicht-Ziele

Kein anderer Text, keine Umformulierung. Steht im Wortlaut etwas, das nicht stimmt: melden, nicht umschreiben.
Keine neue Abhängigkeit, nichts installieren, keine Image-Pulls, kein manueller Workflow-Start.

### Abnahme

- Diff nur in den vier Textdateien und `CHANGELOG.md`, insgesamt die sieben Stellen oben.
- Browser-Test der Startseite lokal grün (beide Breiten), CI im PR grün.

### Git

Eigener Branch `task/t167`, Pull Request gegen `main`. Kein Merge, kein Deploy durch Development. Bericht mit
Head-SHA, CI-Lauf und den ausgeführten Tests.

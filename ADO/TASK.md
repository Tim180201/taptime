# Aktuelle Aufgabe

> **Stand 30.11.2026:** T-148b ist auf main (`280e912`, Pull Request #8). Jetzt T-149a. Danach T-149b (App), T-147,
> dann ein Deploy und die App-Builds (D-166).

## T-149a · White Label „Marke“: Server, Betreiber-Bereich, Web (D-165, D-169)

**Für:** Development (Astra, Extra High) · **Risiko:** mittel bis hoch. Ein neuer Schreibweg des Betreibers nimmt
Dateien an, und ein neuer Leseweg muss die Betriebe sauber trennen · **Zeitbox:** zwei Sitzungen. Reißt sie, wird
zuerst die Vorschau im Betreiber-Bereich (Punkt 6) vereinfacht und gemeldet (AGENTS 3).

**Grundlage:** D-165 und D-169. Vorbild für den Schreibweg ist `operator_set_organization_work_mode_v1` (072).

### Umfang

1. **Daten (Migration 073):** Je Betrieb höchstens eine „Marke“: Akzentfarbe für hell und für dunkel, Logo für
   hellen und für dunklen Hintergrund (PNG), Version. Mandantenbindung, RLS mit ENABLE und FORCE und keine
   Tabellenrechte für Laufzeitrollen, wie in 070 bis 072.
2. **Schreiben (Betreiber):** `POST /v1/operator/organizations/branding` setzt oder entfernt die Marke: mit Grund,
   Zeilenversion des Betriebs, Kommando-Quittung und Protokolleintrag, wie beim Schalter „Online / vor Ort“. Das
   Protokoll nennt Farben und Prüfsummen der Logos, nie die Bilddaten.
3. **Prüfung beim Speichern (Server, maßgeblich):**
   - Farbe: `#RRGGBB`. Als Text erreicht sie auf jeder Fläche, auf der sie in Web und App steht, 4,5 : 1, getrennt
     für hell und dunkel. Die Schrift auf der Farbe wählt das System (weiß oder dunkel); auch sie erreicht 4,5 : 1.
   - Logo: echtes PNG laut Kopfdaten, höchstens 768 × 256 Pixel, höchstens 64 KiB je Datei, nicht animiert. Dafür
     wird keine Bildbibliothek installiert.
   - Jede Ablehnung nennt ihren Grund. Gespeichert wird dann nichts.
4. **Anfragegröße:** Nur diese eine Route nimmt mehr als 16 KiB an, höchstens 256 KiB. Alle anderen bleiben, wie sie
   sind.
5. **Lesen (Mitglieder):** `GET /v1/branding` liefert dem angemeldeten Mitglied die Marke des eigenen Betriebs oder
   „keine“: Vertragsversion 1, Version, beide Farben mit ihrer Schriftfarbe, beide Logos. Mit ETag; unverändert
   antwortet der Server mit 304. Die Sitzung bleibt unverändert, alte Apps merken nichts.
6. **Betreiber-Bereich:** Beim Betrieb „Marke ändern“ mit zwei Farben, zwei Dateien und Grund. Eine Vorschau zeigt
   hell und dunkel und sagt vor dem Speichern, was der Server ablehnen würde (dieselbe Rechenregel aus einem
   gemeinsamen Paket). Dazu „Marke entfernen“. Die Übersicht zeigt, ob eine Marke gesetzt ist.
7. **Web:** Nach der Anmeldung gelten Akzent- und Aktionsfarbe des Betriebs, in hell und dunkel. Kopfband und mobile
   Kopfzeile zeigen das Logo für dunklen Hintergrund mit dem Betriebsnamen als Alternativtext, daneben klein „von
   Taptura“. Ohne Marke und nach dem Abmelden sieht alles aus wie heute. Anmeldung, Willkommensseite und
   Passwort-Reset bleiben Taptura.
8. **Unverändert:** die Farben für „läuft“, Hinweis und Fehler, alle Flächen und Texte, die Schrift, die
   Druckansicht, E-Mails und die CSP (`img-src 'self' data:` reicht für das Logo).
9. **Lebenszyklus (AGENTS 1.5):** Die Marke entsteht, ändert sich und verschwindet nur durch den Betreiber. Sie
   übersteht das Pausieren des Betriebs und ist in Sicherung und Restore enthalten.
10. **`infrastructure/DEPLOY.md`:** die PO-Schritte zum Einrichten: Dateien vorbereiten, Grenzen, Kontrolle im Web.

### Tests und Nachweis

- **Mandantentrennung:** Ein Mitglied liest nie die Marke eines anderen Betriebs, ein entzogener Zugang liest
  nichts. Ohne zweite Anmeldestufe schreibt der Betreiber nicht.
- **Schreiben:** Dieselbe Kommando-ID ergibt dasselbe Ergebnis, eine veraltete Zeilenversion einen Konflikt.
  Entfernen erhöht die Version.
- **Ablehnungen**, je ein Test, nichts gespeichert: kein PNG, zu viele Bytes, zu viele Pixel, animiert, falsche
  Farbe, zu wenig Kontrast.
- **Anfragegröße:** Die Route nimmt eine gültige große Anfrage an; eine andere Route lehnt dieselbe Größe weiter ab.
- **Lesen:** ETag und 304; „keine“ ohne Marke.
- **Web:** Farben und Logo nach der Anmeldung in hell und dunkel; ohne Marke unveränderter Kopf; nach dem Abmelden
  wieder Taptura. Ein sehr breites und ein fast quadratisches Logo sprengen Kopfband und mobile Kopfzeile nicht
  (Layout-Tests). Die Barrierefreiheitsprüfung läuft mit einer Beispielmarke.
- **Migration:** Wiederholung, Rechte, RLS.
- **Testdaten:** erfundene Farben und ein selbst erzeugtes Test-PNG, kein fremdes Logo.
- **Rot zuerst** gegen den Stand vor der Änderung. Die volle CI läuft auf dem Pull Request. Ein unabhängiges Review
  (AGENTS 4). **Bericht:** `.t149a-review/bericht.md`; die vier Punkte daraus sind der Text des Pull Requests.

### Ablauf (AGENTS 7)

Zweig `task/t149a` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Kein „Marke Plus“ (weitere Farben), keine App-Änderung (T-149b), keine CSP-Änderung, keine neue Abhängigkeit,
  nichts unter `ADO/`. Fehlt etwas, melden statt erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht ändern, nicht committen,
  nicht löschen.

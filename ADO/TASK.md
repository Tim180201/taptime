# Aktuelle Aufgabe

> **Stand 13.12.2026:** T-073b Teil 1 (Server) ist abgenommen und gemergt, der gemeinsame Deploy mit T-173 folgt.
> Diese Datei enthält T-073b, Teil 2 (App als Durchreiche). Format, Schlüssel und Regeln: ADR-0026, D-201, D-204,
> D-205; die Schnittstelle steht in `apps/backend-api/README.md`. Der Brief zu Teil 1 steht in
> `git show 721aaf9:ADO/TASK.md`.

## T-073b, Teil 2 · NTAG-424-Karten in der App einrichten

**Für:** Development (Astra, Extra High) · **Risiko:** hoch. Schreibt Schlüssel unumkehrbar auf echte Karten, App auf
beiden Plattformen · **Zeitbox:** zwei Sitzungen. Kein Gerätetest durch Development; der PO prüft mit zwei Testkarten
im Test-Build (unten).

**Ziel:** Ein Administrator richtet in „Karte einrichten“ eine NTAG-424-DNA-Karte als SUN-Karte ein. Die App reicht
nur die Befehle des Servers an die Karte und die Antworten zurück. Für andere Karten (etwa NTAG 21x) bleibt alles wie
heute.

### Umfang

1. **Ablauf in „Karte einrichten“:** Das bestehende Zuordnen der Karte als UID-Karte bleibt unverändert davor. Danach,
   in derselben Berührung, startet die App die SUN-Einrichtung (`/v1/administration/nfc-tags/sun/start`, dann
   `…/sun/step`) und hält die Karte, bis der Server `succeeded` meldet. Unterstützt die Karte die Befehle nicht
   (`card_not_supported`) oder ist sie keine NTAG 424 DNA, bleibt sie eine gewöhnliche UID-Karte, ohne Fehlermeldung an
   den Nutzer. `sun_not_configured` verhält sich genauso, mit einem Eintrag nur im Diagnosepfad (ohne Inhalte).
2. **Transport:** Android über ISO-DEP (`IsoDep.transceive`), iPhone über ISO 7816 (`NFCISO7816Tag`, Kennung
   `D2760000850101` in `selectIdentifiers`, nötige Berechtigungen in der Expo-Konfiguration) oder, falls die Karte dort
   nur als MIFARE erscheint, über den ISO-7816-Weg von `NFCMiFareTag`. Mit dem vorhandenen
   `react-native-nfc-manager`, keine neue Abhängigkeit. Befehle strikt in der Reihenfolge des Servers, je Befehl genau
   eine Antwort (Daten plus Statuswort als Hex).
3. **Abbruch und Fortsetzen:** Wird die Karte zu früh weggenommen, zeigt die App ruhig „Halte die Karte noch einmal
   kurz an dein Handy.“ Beim nächsten Halten startet sie neu; der Server setzt fort. Kein Wiederholen einzelner Befehle
   auf eigene Faust, keine Schleife ohne Berührung.
4. **Anzeige nach D-203:** Während der Einrichtung ein ruhiger Zustand „Karte wird eingerichtet … nicht wegnehmen“,
   danach eine klare Bestätigung „Karte eingerichtet“. Keine Fachbegriffe (APDU, SUN, Schlüssel) in der Oberfläche.
5. **Hinweis D-204:** Beim ersten Einrichten in einem Betrieb einmal ein kurzer Hinweis mit „Mehr erfahren“, in der
   Anrede der übrigen App-Texte. Text (Development darf sprachlich glätten, nicht inhaltlich ändern): „Richte Karten
   nur mit deinem eigenen Handy in der Taptura-App ein.“ Unter „Mehr erfahren“: „Neue Karten haben ab Werk bekannte
   Schlüssel. Wer das erste Einrichten mit Spezialgerät aus wenigen Zentimetern mitschneidet, könnte die Schlüssel
   dieser einen Karte erfahren und nur für diese Karte Stempel fälschen. Deine anderen Karten bleiben geschützt. Auf
   Wunsch liefert Taptura später fertig eingerichtete Karten.“ Die Bestätigung wird je Gerät gemerkt.
6. **Server-Nachtrag (BEKANNTE, P2):** Beim Einrichten setzt der Server im Capability Container (Datei 01) das
   Schreibrecht der NDEF-Datei auf „nicht schreibbar“ (`FFh`), damit Standardleser die Karte nicht als frei
   beschreibbar anzeigen. Mit Fortsetzen nach Abbruch, im Simulator geprüft, vor dem Ändern von Schlüssel 0. Eine schon
   eingerichtete Karte ohne diesen Schritt bekommt ihn beim nächsten Einrichten nachgeholt.
7. **Datenschutz der Diagnose:** Keine APDUs, Kartenantworten, Nachweise, UIDs oder Sitzungskennungen in Logs,
   Absturzberichten oder Diagnosen der App.
8. **Unterlagen:** `infrastructure/DEPLOY.md`: Geräteprüfung des PO (unten). CHANGELOG: ein Eintrag.

### Belege

- Einheitentests mit nachgebildetem Transport: Reihenfolge, eine Antwort je Befehl, Abbruch an jeder Runde und
  Fortsetzen, `card_not_supported` und `sun_not_configured` ohne Fehlermeldung, Karte bleibt UID-Karte.
- Konfiguration: `selectIdentifiers` und Berechtigungen im erzeugten iOS-Projekt (Konfigurationstest wie bei T-104c).
- Diagnosen ohne Inhalte (Test). Oberfläche ohne Fachbegriffe (Test der Texte).
- CC-Nachtrag im Simulator aus Teil 1, inklusive Fortsetzen; NXP-Vektoren bleiben grün.
- Schwächungsproben: Reihenfolge, Antwortzahl, Abbruchbehandlung, CC-Schritt je einzeln abschalten → Tests rot.
- Unabhängiges Review durch den Zweitprüfer vor dem Bericht; CI grün.

**Geräteprüfung des PO** (in DEPLOY.md, mit einem Test-Build nur für den PO, vor T-172): zwei neue Testkarten je auf
Android und iPhone einrichten; einmal die Karte mitten in der Einrichtung wegnehmen und erneut halten; danach
Probelesen über die normale Erfassung (bis T-073c noch als Prüffall „Nachweis fehlt“ möglich, weil die heutige App den
Nachweis noch nicht mitschickt).

### Nicht-Ziele und Git

Kein Erfassen mit Nachweis und kein Universal Link (T-073c), kein Knopf „Stempeln“ (T-073d), kein Zurücksetzen von
Karten, keine neue Abhängigkeit, nichts installieren, keine Image-Pulls, kein manueller Workflow-Start, kein Deploy,
kein EAS-Build. `/opt/taptime/.env` nie lesen. `acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen.
Eigener Branch `task/t073b2`, PR gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen je
Workspace vorher und nachher, Belege, Ergebnis des Zweitprüfers.

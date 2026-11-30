# Aktuelle Aufgabe

> **Stand 30.11.2026:** T-149a ist auf main (`8f19105`, Pull Request #9). Jetzt T-149b. Danach T-147, dann ein Deploy
> und die App-Builds (D-166).

## T-149b · White Label „Marke“: App, dazu ein kleiner Web-Nachzug (D-165, D-169)

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Die Marke greift in das Farbschema jeder Ansicht und
in den Start ohne Netz · **Zeitbox:** zwei Sitzungen. Reißt sie, bleibt das Logo zuerst auf „Erfassen“ beschränkt
(Punkt 4) und wird gemeldet (AGENTS 3).

**Grundlage:** D-165, D-169 und der Lesevertrag aus T-149a: `GET /v1/branding` und `parseBrandingResponse` in
`@taptime/core`. Der Server ändert sich nicht.

### Umfang

1. **Holen:** Nach jeder erfolgreichen Sitzungsauflösung mit Netz fragt die App einmal `GET /v1/branding`. Sie schickt
   das gespeicherte ETag selbst als `If-None-Match` und behandelt 304 selbst. Kein Netz, 404 (Server vor T-149a), 5xx
   oder eine ungültige Antwort ändern nichts und zeigen keinen Fehler. Keine Wiederholung in Schleife.
2. **Prüfen:** Eine 200-Antwort gilt nur, wenn `parseBrandingResponse` sie annimmt und der Betrieb zur Sitzung passt.
   Diese volle Prüfung läuft einmal je heruntergeladener Fassung und hält das erste Bild nicht auf.
3. **Behalten:** Marke und ETag liegen im verschlüsselten lokalen Speicher, gebunden an den Besitzer (Betrieb, Zugang,
   Person): eigene Tabelle, lokales Schema 11, rein additiv. Nicht als Spalte von `offline_owner`, denn diese Zeile
   wird oft ganz gelesen. Beim Start kommt die Marke von dort, auch ohne Netz und in der Offline-Ansicht. Ziel: kein
   angemeldetes Bild mit Taptura-Marke vor dem Bild mit der Marke des Betriebs. Ist der lokale Speicher später bereit
   als die Sitzung, meldet Development das, statt den Start zu verzögern. Beim Laden prüft die App Besitzer und Farben
   (`brandingColor`), nicht erneut die Bilddaten. Abmelden, anderer Besitzer und „keine Marke“ löschen den Eintrag.
4. **Zeigen:** Im Kopf jeder Hauptansicht steht das Logo des Betriebs, daneben klein „von Taptura“, mit dem
   Betriebsnamen als Bezeichnung für Vorlesehilfen (heute steht die Taptura-Marke nur bei „Erfassen“). Im hellen
   Schema das Logo für hellen Hintergrund, im dunklen das für dunklen (`Image` mit `data:`-Adresse, eingepasst). Ein
   sehr breites und ein fast quadratisches Logo sprengen den Kopf nicht, auch bei 320 Punkt Breite und 200 % Schrift.
5. **Farben:** Die Akzentfarbe des Betriebs ersetzt in beiden Schemata Akzent- und Aktionsfarbe samt Schrift darauf
   (`accent`, `onAccent`, `action`, `onAction` und das daraus Abgeleitete: `primary`, `primaryPressed`,
   `callToAction`, `focus`). Der Ring beim Erfassen liegt in beiden Schemata auf der dunklen Scheibe; `scanAccent`
   und `scanOnResult` nehmen darum immer die dunklen Werte. Unverändert bleiben `success` (Taptura-Grün), „läuft“,
   Hinweis, Fehler, alle Flächen und Texte. Die Farben kommen über `MobileThemeProvider`; keine Ansicht wird einzeln
   umgefärbt.
6. **Bleibt Taptura:** Anmeldung, Einlösen einer Einladung, Sperrbildschirm und Mitteilungen, App-Symbol, Startbild,
   Store. Ohne Marke sieht die App aus wie heute.
7. **Web-Nachzug (P3 aus T-149a):** Das Web holt die Marke parallel zu den ersten Daten. Liegt sie vor, wenn das erste
   fertige Bild entsteht, trägt schon dieses Bild Logo und Farben; sonst kommt sie wie heute nach. Das Laden der Daten
   wartet nie auf die Marke.
8. **`infrastructure/DEPLOY.md`:** lokales Schema 11 (keine ältere App darüber), Kontrolle der Marke am Gerät.

### Tests und Nachweis

- **Zustände:** erste Anmeldung mit Marke; Start ohne Netz aus dem Speicher; 304 behält; eine neue Fassung ersetzt;
  „keine Marke“ löscht; ungültige Antwort, 404 und Netzfehler ändern nichts; ein anderer Betrieb wird verworfen.
- **Trennung:** Nach dem Abmelden und bei einem anderen Besitzer zeigt die App die alte Marke in keinem Bild. Die
  Bindung an den Besitzer besteht die Schwächungsprobe (AGENTS 4).
- **Farben:** Der Kontrasttest der App (`T122Contrast`) läuft zusätzlich mit einer Beispielmarke in beiden Schemata,
  samt Ring auf der Scheibe. `success`, „läuft“, Hinweis und Fehler sind mit Marke unverändert.
- **Kopf:** breites und fast quadratisches Logo bei 320 Punkt und 200 % Schrift; Betriebsname als Bezeichnung.
- **Schema:** Aufstieg von 10 auf 11 mit wartenden Belegen, nichts geht verloren; Wiederholung.
- **Start:** Die Marke wird mit einer eigenen Abfrage gelesen; bestehende Abfragen werden nicht größer. Die Messung am
  Gerät macht der PO mit dem nächsten Build.
- **Laufzeit:** `parseBrandingResponse` braucht `atob` und `btoa`. Development belegt an der Quelle, dass die
  Hermes-Fassung der App (React Native 0.86) beide kennt, und meldet es sonst, statt etwas zu installieren.
- **Web:** Das erste fertige Bild trägt die Marke, wenn die Antwort schon da ist; eine langsame Marke hält nichts auf.
- **Testdaten:** erfundene Farben, selbst erzeugtes PNG. **Rot zuerst.** Volle CI auf dem Pull Request, unabhängiges
  Review (AGENTS 4). **Bericht:** `.t149b-review/bericht.md`; die vier Punkte daraus sind der Text des Pull Requests.

### Ablauf (AGENTS 7)

Zweig `task/t149b` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Grenzen

- Keine Änderung am Server und an Migrationen, kein „Marke Plus“, keine neue Abhängigkeit, kein nativer Code,
  nichts unter `ADO/`. Fehlt etwas, melden statt erweitern.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht ändern, nicht committen,
  nicht löschen.

# Aktuelle Aufgabe

> **Stand 08.12.2026:** Produktion läuft seit dem 08.12. auf `14c8225` (T-159b). Server, Überwachung und Mails nutzen
> die Adressen unter `taptura.de`; die bisherigen gelten weiter. Vor den App-Builds für den Pilot bekommt die
> Android-App ihre endgültige Kennung (D-189), damit der PO nur einmal baut.

## T-160 · Android-Kennung `de.taptura.app` (D-182, D-189)

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Die Kennung ist nach dem ersten Upload in den Play
Store nicht mehr änderbar; kein Server, kein Datenmodell, keine Anmeldung · **Zeitbox:** eine Sitzung. Reißt sie:
melden, nichts weglassen.

**Ziel:** Jeder Android-Build trägt eine Kennung unter `de.taptura.app`. Das iPhone bleibt unverändert. Der PO weiß
aus der Anleitung, wie er vor dem ersten Build die Build-Nummer fortsetzt und woher die Fingerabdrücke für
`assetlinks.json` kommen.

### Umfang

1. **Kennungen:** `apps/mobile/app.json` setzt `android.package` auf `de.taptura.app`. `apps/mobile/app.config.js`
   setzt die beiden Varianten auf `de.taptura.app.productionvalidation` und `de.taptura.app.validation`.
   `ios.bundleIdentifier`, die Schema-Namen, das EAS-Projekt und alle iOS-Kennungen (Live-Aktivität,
   Schlüsselbund-Dienst in `LockScreenStorage.swift`) bleiben.
2. **Tests:** Jede Prüfung, die eine Android-Kennung nennt, zieht mit (`T109StoreProfile.test.ts`,
   `productionValidationConfiguration.test.ts` und was die Suche sonst findet). Neu belegt: Die Profile `store`,
   `production-validation` und `physical-validation` lösen je genau eine der drei neuen Kennungen auf, keine zwei
   dieselbe; `ios.bundleIdentifier` ist in allen drei unverändert.
3. **Erzeugtes Android-Projekt:** Belegen, dass `applicationId`, `namespace`, Manifest und der Pfad der
   `MainActivity` zur neuen Kennung passen und dass der NFC-Filter aus `withNfcTagDispatch` weiter genau an dieser
   Activity hängt. Wenn es ohne Netz und ohne Installation geht, mit `expo prebuild --platform android --no-install`
   in einem Wegwerf-Ordner außerhalb des Repositorys; sonst über die Plugin-Tests und die aufgelöste Konfiguration,
   mit Begründung im Bericht. Die eigenen Module (`apps/mobile/modules/*`, Namensräume `com.taptime.*`) und die
   Plugins dürfen keine feste App-Kennung voraussetzen; das Ergebnis der Suche steht im Bericht.
4. **`assetlinks.json` bleibt in dieser Aufgabe unverändert.** Die neuen Kennungen brauchen die Fingerabdrücke neuer
   Signaturschlüssel; die liefert der PO (Punkt 6). Der Nachtrag ist T-160b. Die bisherigen drei Einträge bleiben,
   bis kein Gerät mehr eine App mit alter Kennung hat (D-119).
5. **Build-Nummer:** `eas.json` nutzt `appVersionSource: remote`; die Server-Grenze steht in
   `apps/backend-api/src/minimumAppBuilds.json` (Android 12). An der Expo-Dokumentation klären und mit Quelle
   berichten: Führt EAS die Android-Build-Nummer je Kennung, beginnt eine neue Kennung also wieder bei 1? Dann lehnt
   der Server den ersten Build ab. Die Anleitung nennt in diesem Fall den Schritt des PO vor dem ersten Build je
   neuer Kennung (`eas build:version:set`; Zielwert höher als der höchste bisherige Android-Build).
6. **Anleitung für den PO** dort, wo die App-Builds beschrieben sind (`apps/mobile/README.md`, dazu ein Verweis in
   `docs/store/README.md`), in dieser Reihenfolge: (a) je neuer Kennung den Signaturschlüssel anlegen lassen und den
   SHA-256-Fingerabdruck ablesen (`eas credentials`, ohne Build); (b) die Fingerabdrücke an den TL, danach T-160b
   und ein Deploy; (c) Build-Nummer fortsetzen; (d) Builds; (e) am Testgerät zuerst synchronisieren, dann die
   bisherige Prüf-App entfernen. Zwei installierte Apps melden sich sonst beide für dieselbe Karte. Die Anleitung
   enthält keinen Schlüssel, kein Passwort und keine Kontodaten.
7. **Dokumente:** `docs/store/README.md` und `apps/mobile/README.md` nennen die neuen Android-Kennungen. Stellen zu
   iOS bleiben.
8. **`CHANGELOG.md`:** eine Zeile unter „Unveröffentlicht“.

### Tests und Nachweis

- **Restliste:** `git grep -n 'com\.tim180201' -- . ':!ADO' ':!CHANGELOG.md'` steht im Bericht, jede Stelle mit ihrem
  Grund: iOS-Kennung oder bisherige Android-Kennung im Übergang (`assetlinks.json` und ihr Caddy-Test). Jede andere
  Stelle ist umgestellt.
- **Aufgelöste Konfiguration ohne Build** für die drei Profile (vorhandene Tests oder `expo config`):
  Android-Kennung, iOS-Kennung, Server-Adresse und beide Karten-Adressen in unveränderter Reihenfolge.
- **Schwächungsproben** nach AGENTS 4, mindestens: alte Kennung in `app.json`; zwei Varianten mit derselben
  Kennung; geänderte `ios.bundleIdentifier`.
- **Kein Testname entfällt.** Ändert sich ein Name, weil er eine Kennung nennt, steht er alt und neu im Bericht.
- Volle CI auf dem Pull Request, unabhängiges Review (AGENTS 4), die Ausgabe von `gh pr checks` in
  `.t160-review/`. **Bericht:** `.t160-review/bericht.md` nach AGENTS 8, mit Quelle zu jeder Entscheidung.

### Ablauf (AGENTS 7)

Zweig `task/t160` vom aktuellen `main`, Commits dort, Pull Request gegen `main`. Die Meldung an den TL nennt Zweig,
Commit-SHA, Pull Request und den CI-Lauf zu genau diesem Commit. Kein Merge vor `APPROVED`.

### Danach (nicht Teil dieser Aufgabe)

T-160b: Der PO nennt die Fingerabdrücke; Development ergänzt `assetlinks.json` und die Liste im Caddy-Test um die
neuen Kennungen, die alten Einträge bleiben. Dann Deploy, Build-Nummer, App-Builds und die Mindest-Builds
(DEPLOY.md).

### Grenzen

- `apps/landing-web/public/.well-known/assetlinks.json` und `infrastructure/caddy/tests/taptime-landing-web.test.mjs`
  bleiben (T-160b). `apps/backend-api/src/minimumAppBuilds.json` bleibt.
- iOS: keine Kennung, kein Entitlement und keine App-Gruppe ändert sich.
- Keine Datei unter `apps/backend-api/src`, `infrastructure/` und `.github/`, keine Migration, kein Lockfile, keine
  neue Abhängigkeit, nichts unter `ADO/`.
- Passt eine Vorgabe nicht zum Stand oder fehlt etwas: melden statt erweitern.
- Kein Deploy, kein Server, kein DNS, kein Supabase, kein Brevo, kein EAS-Build, kein `eas credentials`, keine Play
  Console, keine GHCR-Paketaktion, kein manueller Workflow-Start, keine Image-Pulls, nichts installieren.
  `/opt/taptime/.env` und `/etc/taptime-*` liest Development nie.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

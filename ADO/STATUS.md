# TapTim.e — Status

**Stand 02.12.2026.** Höchstens eine Seite, überschreiben statt anhängen (AGENTS 6). Frühere Fassung mit allen
Befunden und Deploys: `git show b50e85a:ADO/STATUS.md`.

## Jetzt

- **Produktion:** `a81de55` seit dem gemeinsamen Deploy am 01.12. (Migrationen bis 077, vorher `05bcf51`). Die
  Mindest-Builds sind unverändert, die bisherigen Apps arbeiten weiter. Der Server läuft mit Ubuntu 24.04.
- **Sicherung:** Aufräumen täglich `ok` (09.11.: 53 Basen, 2 Marker). WAL wächst weiter bis zur ältesten
  aufbewahrten Basis, das ist gewollt. Die Wochenprobe ist grün, seit dem 01.11. kommt keine Morgenmeldung mehr.
  Am 09.11. um 13:48 UTC kam ein Fehlalarm „WAL-Segment wartet seit 2 min“ ohne Datenverlust; der Status war danach
  wieder `ok` (T-144).
- **Apps:** iPhone aus `62266b4` (Build 14, iOS 26.5), Android aus `5ba70b8`. Geräteprüfung PO 10.11. bestanden:
  Initialen auf dem Sperrbildschirm; iPhone-Knöpfe wirken nach Face ID, auch bei geschlossener App (D-161); „Meine
  Zeiten“ am iPhone sofort, am Android 0,85–1,5 s. Lokales Schema 8: keine ältere App darüber installieren.
- **Aufgabe:** Kein Auftrag an Development offen (TASK). Ausgeliefert sind T-144, T-055a bis d, T-148a/b, T-149a/b,
  T-147a/b, T-154, T-156 und die Migration 077 aus T-146 (`a81de55`, Pull Request #15). Die Apps brauchen dafür
  neue Builds (lokales Schema 11). T-150 bis T-152 und T-123b warten auf die Antworten von frogs.
- **Ablauf:** Seit dem 30.11. läuft jede Umsetzung über einen Pull Request (D-167, AGENTS 7), bisher #8 bis #15 mit
  grüner CI auf `main`. Ein CI-Lauf verbraucht 49 Minuten Kontingent. Der TL prüft nach Risiko und baut die CI nur
  noch vor einem Deploy ganz nach (D-171). Der technische Schutz von `main` folgt mit T-155.
- **CI:** läuft seit dem 29.11. fest auf `ubuntu-24.04`, wie der Server. `ubuntu-latest` ist jetzt Ubuntu 26.04; dessen
  `timeout` bricht die Frist der Retention (T-153, BEKANNTE).
- **frogs:** Der Pilot ist zugesagt (CEO, Ende November). Wünsche: nur zugeordnete Schüler, Gruppenstunden, online und
  vor Ort getrennt, White Label, später ein Identity Provider. Der Folgetermin klärt die Fragen im PLAN. Ein Entwurf
  für das White Label ging am 30.11. an den CEO (`Claude outputs/`). Preis nach Nutzung (D-170), Betrag offen.

## Weg zum Pilot

App-Builds aus `a81de55` und Geräteabnahme, danach die Mindest-Builds anheben (DEPLOY.md) → Inventur (T-157) →
T-150 (strenge Zuordnung) → T-151 (Gruppenstunden, Entwurf zuerst) → T-152 (Monatsabschluss) → T-123b (Lohnformat)
→ Pilot (D-152). Ziel des TL: 1. März 2027. Vorschlag an den PO vom 02.12., noch nicht entschieden: Stufe 1 im
Januar mit einem Standort, alle Standorte zum 1. Februar.

**Vor echten Daten (D-116):**
- Gewerbeanmeldung, danach Supabase Pro (D-130) und D-U-N-S;
- AVV und eine IT-Haftpflicht (Vermögensschäden) mit Betriebshaftpflicht- und Cyber-Baustein;
- beide Apps in den Stores (D-129).

Fertig ist das Produkt, wenn das ausgelieferte, wiederherstellbare System einen vollständigen Monatsabschluss übersteht.

## Beim PO

- **Gewerbe:** Die Anmeldung bei der Stadt Mayen ist eingereicht (29.11.). Die steuerliche Erfassung über ELSTER folgt,
  sobald das Zertifikat erneuert ist. Mit der Bestätigung: Supabase Pro (D-130) und D-U-N-S.
- **AVV mit frogs:** Entwurf liegt vor (D-178, `ADO/06_Recht/AVV_Vertrag_Entwurf.md`). Platzhalter füllen (Anschrift
  und Kontakt, T-134), an frogs schicken. Vorher die AVV mit Hetzner, Supabase und Brevo abschließen (D-006).
- **Deploy 01.12.:** Belege und die Messung zu T-144 nach dem Deploy sichern (`status-nach-deploy.log`).
- **Haftpflicht:** Angebot einholen (Recherche TL 30.11.). Vorher schriftlich bestätigen lassen: SaaS als
  Auftragsverarbeiter mit Daten Minderjähriger, Art. 82 DSGVO und AVV, Inhalt des Cyber-Bausteins.
- **Abnahme:** Testnamen aus `.t146-review/zuordnung.yml` in `acceptance.yml` übernehmen; LK-10, DS-5, DS-10 fassen.
- **Einladungsvorlage:** `docs/T-047-Einladungsvorlage.md` in Supabase übertragen, `https://tb-infra.de/app` prüfen.
- **Store-Links:** TestFlight- und Play-Test-Link liefern (Development trägt sie in `appLinks.json` ein).
- **Nach Supabase Pro:** Schutz vor geleakten Passwörtern einschalten (D-130, DEPLOY.md).

## Restliche Geräteabnahme (PO)

- je 20 Einrichtungen am iPhone und am Android; Einladung eines zweiten Kontos bis „App laden“;
- VoiceOver und TalkBack einmal, große Schrift;
- T-115: über Nacht am Ladekabel und zehnmal nach langer Sperre;
- T-149b: Marke am Gerät (Logo, Farbe, Start ohne Netz, anderes Konto), Schritte in DEPLOY.md;
- T-147: eigene Zeit im laufenden Monat ändern, ältere Zeit ohne Knöpfe, Liste „Selbst geändert“ im Web;
- T-148: „Online / vor Ort“ erst nach den Mindest-Builds einschalten; T-156: Nutzungszahlen im Web ansehen;
- Android ohne Antippen: offene App, Hintergrund, beendete App, zwei Karten nacheinander, morgens als Erstes.

Einzelheiten zu früheren Abnahmen in der früheren Fassung (Link oben).

## Beobachten

- GHCR-Aufräumen brach am 14.10. ab (`unexpected end of JSON input`) und am 01.12. (HTTP 502; Image-Lauf zu
  `7c92580` rot, Images veröffentlicht). Der nächste Lauf räumte ohne Eingriff nach. Kein manuelles Löschen.
- Fehlt zu einem laufenden Eintrag die Zusatzprojektion (043), scheitert das Lesen der eigenen Zeiten (T-103). Bei
  wiederhergestellten Einträgen prüfen.
- Android 16 hebt laufende Benachrichtigungen als „Live Update“ hervor. Android 17 meldet Tags mit Web-Adresse (D-037).
  Am ersten solchen Gerät prüfen.
- Android: Bleibt eine Karte nach dem Lesemodus am Handy liegen, könnte Android sie erneut an die App geben (T-112). In
  der Android-Abnahme prüfen.

## Weitere Dateien

- Bekannte Kleinigkeiten (P2/P3): `ADO/BEKANNTE_KLEINIGKEITEN.md`.
- Fakten für den Betrieb (Orte, Mac, Supabase, frogs, Android-Varianten, Konsole): `ADO/04_Operations/Betriebsfakten.md`.

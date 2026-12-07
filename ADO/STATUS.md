# TapTim.e — Status

**Stand 07.12.2026.** Höchstens eine Seite, überschreiben statt anhängen (AGENTS 6). Frühere Fassung mit allen
Befunden und Deploys: `git show b50e85a:ADO/STATUS.md`.

## Jetzt

- **Produktion:** `175c223` seit dem Deploy am 07.12. (T-158, T-157a, T-159a; keine Migration, vorher `a81de55`). Die
  neuen Adressen unter `taptura.de` antworten neben den bisherigen (PO geprüft). Mindest-Builds unverändert.
- **Sicherung:** Aufräumen täglich `ok` (06.12.: 55 Basen, 4 Marker). WAL wächst weiter bis zur ältesten
  aufbewahrten Basis, das ist gewollt. Die Wochenprobe ist grün. T-144 wirkt: Der Durchlauf nach einer neuen Basis
  dauert 6 s statt 59 s (gemessen 06.12.), kein Alarm seit dem Deploy. Der erste Durchlauf mit Upload nach einer
  neuen Basis ist noch nicht gemessen (BEKANNTE).
- **Apps:** in Benutzung iPhone aus `62266b4` (Build 14) und Android aus `5ba70b8`, Geräteprüfung PO 10.11.
  bestanden. Prüf-Builds aus `2ffcd34`: iPhone-Build 16 liegt in TestFlight (06.12.), das Ergebnis für Android ist offen
  (lokales Schema 11: keine ältere App darüber installieren). Die Builds für den Pilot entstehen nach T-159b und T-160.
- **Aufgabe:** T-159b, Umstellung auf die neuen Adressen (D-182, Brief in TASK). Auf `main` liegt T-159a (`175c223`,
  #18; CI `47827522267` und Image-Lauf `47829338292` laut Development grün, Baum vom TL geprüft, CI vom TL vor dem
  Deploy nachgebaut). T-150 bis T-152 und T-123b warten auf frogs.
- **Ablauf:** Jede Umsetzung läuft über einen Pull Request (D-167, AGENTS 7), bisher #8 bis #18. Ein CI-Lauf
  verbraucht 49 Minuten Kontingent und läuft fest auf `ubuntu-24.04`, wie der Server (Ubuntu 26.04: T-153). Der TL
  prüft nach Risiko und baut die CI nur vor einem Deploy ganz nach (D-171). Schutz von `main`: T-155.
- **frogs:** Der Pilot ist zugesagt (CEO, Ende November). Wünsche: nur zugeordnete Schüler, Gruppenstunden, online und
  vor Ort getrennt, White Label, später ein Identity Provider. Der Folgetermin klärt die Fragen im PLAN. Ein Entwurf
  für das White Label ging am 30.11. an den CEO (`Claude outputs/`). Preis nach Nutzung (D-170), Betrag offen.

## Weg zum Pilot

Geräteabnahme der Prüf-Builds → Umzug auf `taptura.de`: T-159b, dann T-160, danach App-Builds und Mindest-Builds
(DEPLOY.md); daneben die Inventur (T-157) und die Website (T-161) → T-150 (strenge Zuordnung) → T-151 (Gruppenstunden,
Entwurf zuerst) → T-152 (Monatsabschluss) → T-123b (Lohnformat) → Pilot (D-152). Ziel des TL: 1. März 2027.
Vorschlag an den PO vom 02.12., noch nicht entschieden: Stufe 1 im Januar mit einem Standort, alle zum 1. Februar.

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
- **Haftpflicht:** Angebot einholen (Recherche TL 30.11.). Vorher schriftlich bestätigen lassen: SaaS als
  Auftragsverarbeiter mit Daten Minderjähriger, Art. 82 DSGVO und AVV, Inhalt des Cyber-Bausteins.
- **Umzug (D-182):** mit T-159b: Absenderdomain bei Brevo, Redirect und Site URL bei Supabase, an der Konsole der
  Deploy-Controller und die Einladungsadresse; danach die Einladungsvorlage mit dem neuen Link. Schritte in DEPLOY.md.
- **Karten:** ein Musterset NTAG 424 DNA bestellen und an beiden Geräten prüfen (BEKANNTE).
- **Inventur (D-181):** Die Löschliste ist ausgeführt (07.12., Sicherung in `~/taptime-archiv/`). Offen ist
  `acceptance.yml` (60 Testnamen, drei Texte; der TL legt die Texte erneut vor). Rechte-Hinweis nach dem Gewerbe.
- **Entscheidungen (D-183, D-184, T-160):** Paketpreise bestätigen, den Weg für Demo-Anfragen festlegen, vor den
  Pilot-Builds die Android-Kennung (Vorschlag TL: `de.taptura.app`). Prüfbericht zum Website-Entwurf: 07.12.
- **Store-Links:** TestFlight- und Play-Test-Link liefern. Nach Supabase Pro: Schutz vor geleakten Passwörtern (D-130).

## Restliche Geräteabnahme (PO)

- je 20 Einrichtungen am iPhone und am Android; Einladung eines zweiten Kontos bis „App laden“;
- VoiceOver und TalkBack einmal, große Schrift;
- T-115: über Nacht am Ladekabel und zehnmal nach langer Sperre;
- T-149b: Marke am Gerät (Logo, Farbe, Start ohne Netz, anderes Konto), Schritte in DEPLOY.md;
- T-147: eigene Zeit im laufenden Monat ändern, ältere Zeit ohne Knöpfe, Liste „Selbst geändert“ im Web;
- T-158: Ziel beim Ändern abwählen, Grundfeld beim Tippen des Datums, Logo im Kopf (Schritte in DEPLOY.md);
- T-148: „Online / vor Ort“ erst nach den Mindest-Builds einschalten; T-156: Nutzungszahlen im Web ansehen;
- Android ohne Antippen: offene App, Hintergrund, beendete App, zwei Karten nacheinander, morgens als Erstes.

## Beobachten

- GHCR-Aufräumen brach am 14.10. und am 01.12. ab (Images veröffentlicht); der nächste Lauf räumte nach. Nie von Hand.
- Fehlt zu einem laufenden Eintrag die Zusatzprojektion (043), scheitert das Lesen der eigenen Zeiten (T-103). Bei
  wiederhergestellten Einträgen prüfen.
- Android 16 hebt laufende Benachrichtigungen als „Live Update“ hervor. Android 17 meldet Tags mit Web-Adresse (D-037).
  Am ersten solchen Gerät prüfen.
- Android: Bleibt eine Karte nach dem Lesemodus am Handy liegen, könnte Android sie erneut an die App geben (T-112). In
  der Android-Abnahme prüfen.

## Weitere Dateien

- Bekannte Kleinigkeiten (P2/P3): `ADO/BEKANNTE_KLEINIGKEITEN.md`.
- Fakten für den Betrieb (Orte, Mac, Supabase, frogs, Android-Varianten, Konsole): `ADO/04_Operations/Betriebsfakten.md`.

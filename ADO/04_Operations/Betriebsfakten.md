# Taptura — Fakten für den Betrieb

Dauerhafte Fakten zu Orten, Werkzeugen und Einstellungen, die der Betrieb und die Entwicklung brauchen. Überschreiben,
nicht anhängen. Stand bis 31.10.: aus `ADO/STATUS.md` hierher verschoben.

- Taptura ist der Produktname (D-182); Code, Pakete und Abbilder heißen weiter `taptime`, der sichtbare Name kommt
  aus `shared/product.json`.
- **SUN, ab Migration 078.** Der root-Befehl `taptime-sun-keys` legt `TAPTIME_SUN_V1_META_KEY`
  und `TAPTIME_SUN_V1_MASTER_SECRET` einmalig in der Server-`.env` an. Danach erneuert der PO
  die geschützte Kopie im Passwortmanager. Vor dem Deploy von T-073a hat der PO den Deploy-Controller
  für die neue Betriebsdatei erneuert.
- Server-Betriebssystem (PO 29.11.): Ubuntu 24.04.4 LTS mit GNU coreutils. Die CI läuft fest auf `ubuntu-24.04`. Vor
  einem Upgrade auf 26.04 erst T-153 (anderes `timeout`).
- Orte (PO 22.10.): Server `taptime-prod` (CX23) in Nürnberg, Storage Box in Falkenstein, Supabase Central EU
  (Frankfurt). Hetzner Cloud Backups aktiv: täglich gegen 10:45 UTC, sieben Plätze, je etwa 2,5 GB, ganze Platte samt
  Zugangsdaten (D-151); keine Hetzner Cloud Snapshots.
- Verträge zur Auftragsverarbeitung (09.12.): Hetzner online abgeschlossen (Version 1.2, gilt für alle Leistungen,
  abrufbar unter `accounts.hetzner.com/account/dpa`); INWX unterschrieben und an `datenschutz@inwx.de` geschickt
  (Vorlage vom 18.5.2018 mit Anlagen 1 und 2, Bestätigung von INWX offen); Supabase: Teil der Nutzungsbedingungen,
  „No separate signed DPA is needed“ (Dashboard → Organisation → Legal Documents). Ablage beim PO:
  `~/Dokumente/Taptura/Verträge/AVV/`. Neue Unterauftragnehmer kündigt Hetzner per Mail an; Widerspruch binnen
  14 Tagen.
- Mac des PO (21.10.): Xcode 26.5 (die aktive Auswahl zeigt auf die Command Line Tools, deshalb je Befehl
  `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`), CocoaPods 1.17.0 über Homebrew, iOS-26.5-Simulator
  (8,5 GB, von Codex ohne Rückfrage geladen; in Xcode unter Einstellungen → Components entfernbar). Damit baut Codex die
  iPhone-App samt Erweiterung lokal unsigniert.
- Jeder Image-Lauf warnt einmal: 74 fehlende Kind-Manifeste von 16 alten Ständen aus dem September. Gewollt (T-098c);
  die Stände bleiben in `known_versions`, ihre Indizes bleiben erhalten.
- Supabase (PO): Registrierung aus, E-Mail-Bestätigung an, Linkdauer 1 h (D-113). Seit dem 08.12. Site URL
  `https://portal.taptura.de`, Absender `no-reply@taptura.de`, in der Redirect-Liste beide Willkommen-Adressen.
  Grenzen je 5 min und IP: „sign-ups and sign-ins“ 30 (Passwort setzen, Zurücksetzen, Codes) und „token
  verifications“ 30 (Einladungs- und Rücksetzlinks), beide hebt D-139 auf 100; die Anmeldung mit Passwort zählt unter
  „token refreshes“, 150 samt Sitzungserneuerungen (Quellcode supabase/auth, TL 22.10.). Dazu 30 Mails je Stunde; mit eigenem
  SMTP (seit 09.12. INWX, D-192) ist die Grenze in Supabase einstellbar, INWX erlaubt 500 Mails je Stunde und Domain;
  vor dem Einladen aller anheben.
- frogs (PO 28.09.): etwa 200 Lehrer, 5 Standorte mit je einer Standortleitung, 400–500 Schüler als Kunden; Start
  womöglich mit wenigen Lehrern. Offene Fragen für den CEO-Termin stehen im PLAN.
- Apps ohne Versionskopf (vor T-096) werden weiter angenommen; Pflicht erst, wenn alle Pilotgeräte einen Build ab T-096
  haben.
- ntfy am Telefon ist an (PO 06.10.). Letzte Meldungen „WAL-Archivierung steht“ (Phase base, einmal lock) am 29.09.
  und 04.10. um 01:20 und 03:45 UTC, also vor dem Deploy von T-093b; seitdem keine. Thema am 23.10. erneuert (T-024).
- Supabase Pro mit der Gewerbeanmeldung, vor den ersten echten Konten (D-130): der kostenlose Tarif pausiert das
  Projekt und sichert die Konten nicht.
- Android: Prüf-APK (`com.tim180201.mobile.productionvalidation`) und Store-App (`com.tim180201.mobile`, EAS-Profil
  `store`) sind verschiedene Apps mit getrennten Daten. Pilotnutzer bekommen nur die Store-App; „App aktualisieren“
  führt immer dorthin. Unter iOS teilen sich beide Profile eine App.
- Lokale Prüfordner, nie committen: UI/UX-Durchsicht und Persona-Walkthrough vom 06.10. in `.audit-ux-2026-10/`,
  Einordnung der 191 Befunde in `.audit-2026-09/`, Reviews in `.tXXX-review/`.
- Hetzner-Konsole: US-Tastatur ohne Einfügen. Auf einer deutschen Mac-Tastatur: `=` ist ´, `-` ist ß, `_` ist
  Umschalt+ß, `/` ist -, `:` ist Umschalt+ö, `$` ist Umschalt+4, `"` ist Umschalt+ä, `^` ist Umschalt+6, `*` ist
  Umschalt+8, `(` und `)` sind Umschalt+9 und Umschalt+0, `>` ist Umschalt+Punkt, y und z sind vertauscht. Die
  Feststelltaste stört die Umschalt-Kombinationen und bleibt aus. Lange Namen in Großbuchstaben sucht besser der
  Server heraus (`grep -io` mit Punkten statt Unterstrichen). Pfeil nach oben holt frühere Befehle. Der PO bekommt
  zu jedem Konsolenbefehl die Tastenfolge (Wunsch 07.12.). Vor jedem Konsolenfoto `clear`.
- Domain und Post (07.12.): `taptura.de` liegt bei INWX. DNS: vier A-Einträge auf `46.225.58.30` (Apex, `www`,
  `portal`, `api`), seit 10.12. dazu `leitstand` auf `159.69.215.207` (Support-Server der Company AI Platform im
  Hetzner-Projekt „Leitstand“, nicht Taptura; laut Meldung vom 10.12.; HSTS mit `includeSubDomains` gilt auch dort);
  für Brevo ein TXT am Apex (`brevo-code`), die CNAME `brevo1._domainkey` und `brevo2._domainkey`
  und genau ein `_dmarc` (`p=none`, Berichte an Brevo); für das Postfach zwei MX auf `smtp-in0.prod0.webspace.bz` und
  `smtp-in1.prod0.webspace.bz`, der TXT `prod0.webspacebz._domainkey` und SPF `v=spf1 a mx include:_spf.webspace.bz
  ~all`. Paket „Mail Starter“ (Server in Berlin, 50 Postfächer, 10 GB, Versand per SMTP bis 500 Mails je Stunde und
  Domain, Laufzeit 6 Monate, kündbar frühestens zum 07.06.2027), Verwaltung über INWX → Hosting → verwalten
  (Froxlor), Webmail `webmail.webspace.bz`, am Mac in der App Mail (IMAP `mail.webspace.bz` 993, SMTP
  `smtp.webspace.bz` 587, Benutzer ist die ganze Adresse). Eine Domain wird über Domainliste → Weiterleitung →
  Hosting („Mailspace verknüpfen“) verbunden; INWX legt dabei einen zweiten `_dmarc`-Eintrag an, der zu löschen ist.
- Postfächer (09.12.): `kontakt@` (Anfragen, Impressum), `support@` (für das Agenten-System), `verwaltung@` (Konten
  und Abos, D-193), `no-reply@` (500 MiB, Versandkonto für Supabase nach D-192, leitet an `verwaltung@` weiter).
  Passwörter nur im Passwortmanager; das von `no-reply@` zusätzlich im Supabase-Dashboard.
- Brevo (09.12.): nicht mehr genutzt (D-192), SMTP- und API-Schlüssel gelöscht. Offen beim PO: das Konto nach
  einigen stabilen Tagen schließen (damit fällt auch der alte Absender unter `tb-infra.de`), danach bei INWX die
  Einträge `brevo-code`, `brevo1._domainkey` und `brevo2._domainkey` löschen und im `_dmarc` die Berichte an Brevo
  (`rua=mailto:rua@dmarc.brevo.com`) entfernen.
- Passwortmanager des PO: Die vollständige Kopie der `/opt/taptime/.env` (26 Zeilen) wurde am 08.12. neu verwahrt,
  Namensvorschlag „Taptura Produktions-.env Stand 08.12.2026“. Die Transport-Passphrase heißt „Taptura
  env-Transport“. Die Einträge „Taptime Produktions-.env“ und „Taptura.env Stand 22.10.2026“ sind überholt.

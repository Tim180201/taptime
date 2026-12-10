# Aktuelle Aufgabe

> **Stand 10.12.2026:** Produktion läuft seit dem 09.12. auf `c2763f8`; auf `main` liegen zusätzlich T-167, T-168,
> T-169 und T-157g (bis `d8e7b16`, #24 bis #27). Diese Datei enthält T-165, ein eigener Chat und ein eigener PR.
> T-166 wartet auf C-015 und C-016.

## T-165 · Einladung nur per E-Mail, Meldungen richtigstellen

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Die App-Anmeldung wird angefasst (toter Weg raus),
der Server bleibt unverändert · **Zeitbox:** eine Sitzung.

**Hintergrund (D-194, Support-Katalog):** Neue Personen kommen nur noch über die E-Mail-Einladung
(`employee-account-invitations`): Passwort über den Link setzen, dann in der App „Anmelden“. So steht es in
`docs/mail/Einladung.md`. Der alte Weg mit Einladungsgeheimnis ist nicht mehr erreichbar oder verwirrt: Im Portal ruft
keine Ansicht mehr `createEmployeeInvitation` auf; in der App führt „Mit Einladung beitreten“ zur Eingabe eines
Geheimnisses, das niemand mehr bekommt. Dazu zwei Meldungen, die nicht stimmen.

### Umfang

1. **App, Anmeldung:** In `LoginScreen.tsx` entfallen der Hinweis „Einladung erhalten? …“ und der Knopf „Mit Einladung
   beitreten“. Es bleiben „Anmelden“ und „Passwort vergessen“. Den dann toten Weg im Client vollständig entfernen:
   `EmployeeEnrollmentScreen`, der Zustand `enrollment_only` samt `enrollmentIntentGeneration`,
   `signInForEmployeeEnrollment`, `redeemEmployeeInvitation` (Coordinator, Runtime, Verträge, Navigator,
   `LockScreenCoordinator`) und `TapTimeEmployeeEnrollmentApiClient`. Gleiches Verhalten für alles andere: Anmelden,
   Erneuern, Abmelden, Sperre, Marke und Erfassung ändern sich nicht. Tests, die nur den entfernten Weg prüfen,
   entfallen; Tests, die ihn nur nebenbei erwähnen, werden angepasst. Nenne im Bericht jeden entfernten Test mit Grund.
2. **Portal:** Den toten Weg mit Einladungsgeheimnis entfernen: `createEmployeeInvitation` (Coordinator, API-Client,
   `contracts.ts`), Zustand `invitation`, `dismissInvitation` samt Effekt in `App.tsx`, die Zähler und der Ablauf-Timer
   der Anzeige, `VolatileInvitationSecret`, `completedAction: 'invitation_created'`, die zugehörigen Meldungen und nur
   noch ungenutztes CSS (vorher prüfen, ob `.invitation-panel` noch vom E-Mail-Formular genutzt wird). Die
   E-Mail-Einladung und „Einladung erneut senden“ bleiben unverändert.
3. **Server: unverändert.** Die Routen `/v1/administration/employee-invitations` und `/v1/employee-enrollment/redeem`
   bleiben, solange ältere Apps im Umlauf sind (Abbau später, BEKANNTE). Keine Migration.
4. **„Einladung erneut senden“, Meldung bei `invitation_rate_limited`:** Der Server lässt je Person höchstens alle zehn
   Minuten eine neue Einladung zu (Migration 040, `reserve_account_invitation_resend_v1`). Nur beim erneuten Senden
   gilt künftig genau dieser Text:
   - Portal (`PersonView`): „Eine Einladung an diese Person kann höchstens alle zehn Minuten verschickt werden. Bitte
     versuchen Sie es später erneut.“
   - App (`PersonTimeScreen`): „Eine Einladung an diese Person kann höchstens alle zehn Minuten verschickt werden. Bitte
     versuche es später erneut.“
   Die Meldungen beim ersten Einladen bleiben. In der App lautet `rate_limited` (Grenze je Minute in
   `RequestRateLimiter`) künftig „Zu viele Anfragen. Bitte warte eine Minute und versuche es dann erneut.“, weil sie
   auch beim ersten Einladen erscheint.
5. **Portal, Prüffälle (Nachtrag zu T-169):** `time_review_conflict` kommt bei `offline_v2` und `server_legacy` auch,
   wenn sich die Arbeitszeit inzwischen geändert hat (049, `base_row_version`/`effective_revision_number`). Der Text in
   `adjudicationConflictNotice` lautet deshalb genau: „Nicht gespeichert. Entweder ist ein älterer Fall dieser Person
   noch offen, oder dieser Fall wurde inzwischen geändert. Die Liste ist neu geladen.“ Prüfe, dass die Liste vor der
   Meldung tatsächlich neu geladen ist (bestehender Test aus T-169).
6. **Unterlagen:** `ADO/04_Operations/Smoke_Test_Checkliste.md`, Zeilen 7 und 8: „Link aus der Einladungs-Mail öffnen,
   Passwort setzen“ (Erwartung: Seite bestätigt) und „App öffnen, mit E-Mail und Passwort „Anmelden““ (Erwartung:
   Anmeldung gelingt); Nummern bleiben. `infrastructure/DEPLOY.md`: ein Abschnitt „Geräteprüfung nach den App-Builds für
   T-165“ für den PO, mit Testkonten: Die Anmeldeseite zeigt nur „Anmelden“ und „Passwort vergessen“; eine neu
   eingeladene Testperson meldet sich nach „Passwort setzen“ über „Anmelden“ an. Weitere Fundstellen des alten Wegs in
   Dokumenten von App und Portal anpassen; Server-Dokumente bleiben.
7. `CHANGELOG.md`: ein Eintrag.

### Belege

- Vorher rot, nachher grün: Anmeldeseite ohne den Knopf; Portal ohne `createEmployeeInvitation`; die zwei neuen Texte
  beim erneuten Senden (Portal und App) samt Abgrenzung zum ersten Einladen; der neue Konflikttext.
- `git grep` im Bericht: keine Fundstelle mehr für `Mit Einladung beitreten`, `Einladungsgeheimnis`, `enrollment_only`,
  `signInForEmployeeEnrollment`, `redeemEmployeeInvitation` und `createEmployeeInvitation` in `apps/mobile` und
  `apps/admin-web` (außer im CHANGELOG).
- Typecheck und alle Tests von App und Portal, Layoutprüfungen; CI grün. Testzahlen vorher und nachher je Workspace,
  die Differenz erklärt durch die Liste der entfernten Tests.
- Weil die Anmeldung betroffen ist: vor dem Bericht ein unabhängiges Review des Diffs durch den Zweitprüfer
  (`.codex/agents/taptime_reviewer.toml`), Ergebnis in den Bericht.

### Nicht-Ziele und Git

Keine Serveränderung, keine Migration, keine neue Abhängigkeit, nichts installieren, keine Image-Pulls, kein manueller
Workflow-Start. `acceptance.yml`, `.dossier/` und `Claude outputs/` nicht anfassen. Keine echten Daten. Eigener Branch
`task/t165`, Pull Request gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf, Testzahlen und die Belege.

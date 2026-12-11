# Aktuelle Aufgabe

> **Stand 11.12.2026:** Produktion läuft seit dem 11.12. auf `484ae70` (T-073a). Diese Datei enthält T-173. Danach
> folgen T-073b, T-172, T-073c und T-073d (PLAN). Der Brief für T-073a steht in `git show 9586107:ADO/TASK.md`, die
> Briefe bis T-165 in `git show 151a8a4:ADO/TASK.md` und früher.

## T-173 · Einladung des ersten Administrators im Betreiber-Web erneut senden

**Für:** Development (Astra, Extra High) · **Risiko:** mittel. Betreiberrechte, Konten bei Supabase, Migration
· **Zeitbox:** eine Sitzung. Keine App-Änderung, kein App-Build.

**Anlass:** Der Einladungslink von Supabase gilt eine Stunde („Email OTP Expiration“ 3600 s, DEPLOY.md T-094).
Mitarbeiter und weitere Administratoren kann die Verwaltung seit T-094/T-165 erneut einladen
(`reserve_account_invitation_resend_v1`, Migration 040, `SupabaseAccountInviter.resend`). Den **ersten
Administrator** eines Betriebs legt der Betreiber aber im Betreiber-Web an (`operator_create_organization_v4`), und
im Betrieb gibt es noch niemanden, der erneut senden könnte. Läuft dieser Link ab, gibt es heute keinen Weg im
Produkt. Das muss vor dem Pilot geschlossen sein.

**Ziel:** Der Betreiber kann für einen Betrieb die Einladung des ersten Administrators erneut senden, mit denselben
Regeln wie die Verwaltung (zehn Minuten Abstand, kein Versand an ein schon angenommenes Konto). Er sieht in der
Übersicht, ob der erste Administrator sich schon angemeldet hat.

### Umfang

1. **Migration 079** (angewendete Migrationen nicht ändern):
   - Funktion `operator_reserve_administrator_invitation_resend_v1(command uuid, organization uuid,
     requested_issuer text)`, `SECURITY DEFINER`, `search_path=pg_catalog`, Eigentümer und Rechte nach dem Muster
     der übrigen `operator_*`-Funktionen (Betreiber nur über `require_platform_operator_v1()`, sonst keine Rolle).
   - Ziel ist die aktive Administrator-Mitgliedschaft, die beim Anlegen des Betriebs entstand (in
     `operator_create_organization_v2` bis `v4`: Rolle `administrator`, `created_by_user_id = user_id`). Gibt es
     keine oder mehr als eine solche, ist das Ergebnis `invitation_needs_attention`. Der Client nennt nie eine
     Person, nur den Betrieb.
   - Bindung mit `requested_issuer` muss aktiv sein, sonst `invitation_needs_attention`.
   - Gleiche Idempotenz wie die übrigen Betreiberbefehle (`platform_command_receipts`, gleicher Befehl gleiche
     Antwort, anderer Inhalt `command_id_conflict`). Höchstens ein Versand je Betrieb in zehn Minuten:
     `invitation_rate_limited`.
   - Jede Reservierung schreibt ein Ereignis in `platform_audit_events` (Aktion
     `administrator_invitation_resend_requested`, Betrieb, Befehl, Betreiber). Keine E-Mail-Adresse in der
     Datenbank, im Ereignis oder in einer Antwort.
   - Lesefunktion der Übersicht in neuer Fassung (nach dem Muster der bisherigen `read_operator_overview_v*`):
     zusätzlich je Betrieb, ob sich der erste Administrator schon einmal angemeldet hat (aus `membership_sign_ins`,
     Migration 059; prüfen, dass Web- und App-Anmeldung dort ankommen). Alte Fassung bleibt für ältere Oberflächen.
2. **Server:** In `apps/backend-api/src/OperatorCoordinator.ts` eine Aktion für den Versand, Route
   `/v1/operator/organizations/administrator-invitation/resend` (POST, `{commandId, organizationId}`, sonst 400).
   Ablauf wie bei der Verwaltung: reservieren, dann `SupabaseAccountInviter.resend(subject, context)` mit
   Korrelations-ID und Betreiber-ID. Ergebnisse: `succeeded`, `invitation_already_accepted`,
   `invitation_rate_limited`, `invitation_needs_attention`, `invitation_service_unavailable`,
   `account_creation_not_configured`, `forbidden`, `command_id_conflict`, `invalid_request`. Ein Fehler beim
   Versand nach der Reservierung gibt die Sperre nicht frei (wie bei der Verwaltung). Keine Adresse, kein Token,
   kein Supabase-Fehlertext in Antwort oder Protokoll.
3. **Betreiber-Web:**
   - In der Übersicht eine Spalte „Erster Admin“ mit „angemeldet“ oder „noch nicht angemeldet“.
   - In der Spalte „Aktion“ der Knopf „Einladung erneut senden“, nur solange der erste Administrator noch nicht
     angemeldet ist. Ein Seitenbereich mit dem Hinweis „Der Link in der Einladung gilt eine Stunde.“ und dem Knopf
     zum Bestätigen, wie bei den anderen Aktionen.
   - Meldungen (Sie-Form, wie im Portal): „Einladung verschickt.“ · „Bereits angemeldet. Bitte „Passwort
     vergessen“ nutzen.“ · „Eine Einladung an diese Person kann höchstens alle zehn Minuten verschickt werden.
     Bitte versuchen Sie es später erneut.“ · übrige Fehler mit den vorhandenen Texten aus `OperatorRuntime.ts`,
     sonst „Erneutes Senden ist derzeit nicht erreichbar.“
   - Layout- und Barrierefreiheitstests wie die übrigen Seitenbereiche (Axe ohne Befund, schmale Breite).
4. **Unterlagen:** `infrastructure/DEPLOY.md`: kurzer Abschnitt zu T-173 mit der Prüfung durch den PO (unten).
   Den Satz „Ist die Einladung abgelaufen, kann die Verwaltung …“ im Abschnitt T-094 um den ersten Administrator
   ergänzen. Dabei auch die zwei P3 aus BEKANNTE zu DEPLOY.md und Betriebsfakten erledigen: den SUN-Abschnitt an
   die passende Stelle verschieben (nicht vor die Einleitung) und dort nachtragen, dass vor dem Deploy von T-073a
   der Deploy-Controller zu erneuern war; die beiden Zeilen aus BEKANNTE entfernen. CHANGELOG: ein Eintrag.

**Deploy-Controller:** Diese Aufgabe darf keine neue Betriebsdatei und keine Änderung an `infrastructure/deploy`
brauchen. Falls doch, im Bericht ausdrücklich nennen (dann muss der PO vor dem Deploy den Controller erneuern).

### Belege

- SQL gegen echtes PostgreSQL: nur der Betreiber darf aufrufen (alle anderen Rollen verweigert), Ziel genau die beim
  Anlegen entstandene Administrator-Mitgliedschaft, weitere Administratoren werden nie gewählt, widerrufene
  Mitgliedschaft und fehlende Bindung ergeben `invitation_needs_attention`, zehn Minuten Abstand, Idempotenz und
  `command_id_conflict`, Ereignis im Protokoll, keine Adresse gespeichert. Anmeldestatus in der Übersicht richtig
  für „nie angemeldet“ und „angemeldet“. Migrations-Ledger und RLS-Matrix grün.
- API mit nachgebildetem Supabase: alle Ergebnisse oben, keine Adresse und kein Token in Antwort oder Protokoll,
  400 bei fremden Feldern.
- Betreiber-Web: Knopf nur bei „noch nicht angemeldet“, alle Meldungen, Layout und Axe.
- Schwächungsproben: Betreiberprüfung, Zehn-Minuten-Sperre und Auswahl der Ziel-Mitgliedschaft je einzeln
  abschalten → Tests rot.
- Unabhängiges Review durch den Zweitprüfer (`.codex/agents/taptime_reviewer.toml`) vor dem Bericht; CI grün.

**Prüfung durch den PO nach dem Deploy** (in DEPLOY.md): Im Betreiber-Web einen Testbetrieb mit einem Testpostfach
anlegen. „Einladung erneut senden“ wählen: Die Mail kommt an. Sofort erneut wählen: Hinweis auf zehn Minuten.
Passwort über den neuesten Link setzen und im Portal anmelden: In der Übersicht steht „angemeldet“, und der Knopf ist
weg.

### Nicht-Ziele und Git

Keine Änderung an der Gültigkeit des Links bei Supabase, keine Einstellung bei Supabase, keine App-Änderung, keine
neue Abhängigkeit, nichts installieren, keine Image-Pulls, kein manueller Workflow-Start, kein Deploy, keine echten
Konten oder Adressen in Tests. `/opt/taptime/.env` nie lesen. `acceptance.yml`, `.dossier/` und `Claude outputs/`
nicht anfassen. Eigener Branch `task/t173`, PR gegen `main`, nicht mergen. Bericht: Head-SHA, PR-Nummer, CI-Lauf,
Testzahlen je Workspace vorher und nachher, Belege, Ergebnis des Zweitprüfers.

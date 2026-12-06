# Aktuelle Aufgabe

> **Stand 02.12.2026:** T-146 ist auf main (`a81de55`, Pull Request #15). Der gemeinsame Deploy lief am 01.12.
> (`05bcf51` → `a81de55`, Migrationen 069 bis 077). **Zurzeit ist kein Auftrag an Development offen.**

## Was als Nächstes kommt

Development beginnt erst mit einem neuen Brief des TL an dieser Stelle. Bis dahin gilt:

1. **PO:** Belege und Messung nach dem Deploy sichern (T-144), App-Builds aus `a81de55`, Geräteabnahme
   (`infrastructure/DEPLOY.md`, `ADO/STATUS.md`). Danach nennt der PO die Build-Nummern, und ein kleiner Auftrag
   hebt die Mindest-Builds an.
2. **PO und TL:** Inventur nach dem Deploy (T-157 im PLAN).
3. **Warten auf frogs:** T-150 (strenge Zuordnung), T-151 (Gruppenstunden, Entwurf zuerst), T-152
   (Monatsabschluss), T-123b (Lohnformat mit Beispieldatei).
4. **Ohne frogs möglich, wenn der PO es freigibt:** Kleinigkeiten in der App aus `BEKANNTE_KLEINIGKEITEN.md`
   und T-155 (Ablauf der CI, Schutz von `main`).

## Grenzen bis zum nächsten Brief

- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, kein manueller Workflow-Start,
  keine Image-Pulls, nichts installieren.
- `acceptance.yml`, `.dossier/`, die `junit-*.xml` im Hauptordner und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

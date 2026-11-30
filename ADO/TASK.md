# Aktuelle Aufgabe

> **Stand 30.11.2026:** T-055d ist auf main (`3ce835a`). Der Deploy mit T-144 und T-055 kommt nach T-147 (D-166).
> Jetzt T-148a. Danach T-148b (App), T-149, T-147, dann ein Deploy und die App-Builds.

## T-148a · Online oder vor Ort: Server, Web und Export (D-164, D-166)

**Für:** Development (Astra, Extra High) · **Risiko:** mittel bis hoch. Eine neue Angabe an Zeiten, neue
Vertragsversionen und der Export, an dem Lohn und Abrechnung hängen · **Zeitbox:** zwei Sitzungen. Reißt sie, wird
geschnitten und gemeldet (AGENTS 3).

**Grundlage:** D-164, D-166, D-156 (feste Exportformate), D-070 (Nachtragen bleibt gekennzeichnet).

### Festlegungen des TL

1. **Schalter:** Jeder Betrieb hat einen Schalter „Online / vor Ort“, Standard aus. Nur der Betreiber setzt ihn, im
   Betreiber-Bereich, mit Grund und Protokolleintrag wie bei der Paketgröße. Web und App erfahren ihn über neue
   Vertragsversionen.
2. **Angabe:** Es gibt genau zwei Werte, „vor Ort“ und „online“. Die Angabe entsteht am Ereignis und kommt über die
   Business Engine an den Zeiteintrag (Vision-Check 2). Gespeichert wird nur, was ein Mensch gewählt hat. Die wirksame
   Angabe eines Eintrags ist: der gespeicherte Wert, sonst „vor Ort“, wenn der Start per Karte kam, sonst „nicht
   angegeben“.
3. **Nie eine Erfassung abweisen:** Fehlt die Angabe (alte App, alter Web-Stand), wird trotzdem gebucht; der Eintrag
   ist dann „nicht angegeben“. Eine mitgeschickte Angabe wird auch bei ausgeschaltetem Schalter gespeichert, aber
   nirgends gezeigt.
4. **Ändern:** Verwaltung und Standortleitung (eigener Bereich) ändern die Angabe über den bestehenden Korrekturweg,
   als Revision mit Grund.
5. **Verträge:** nur neue, versionierte Verträge und Lesefunktionen; bestehende Versionen bleiben unverändert. Dazu
   gehört die nächste Belegversion des Offline-Vertrags für manuelle Starts mit der Angabe, samt Testvektoren. Der
   Server nimmt sie an; die App folgt in T-148b.

### Umfang

1. **Migration:** Schalter, Angabe an Ereignis, Zeiteintrag und Revision, wirksame Angabe in neuen Lesefunktionen,
   Betreiberfunktion mit Protokoll. Mandantenbindung, RLS und minimale Rechte wie bisher; Lebenszyklus benennen
   (AGENTS 1.5).
2. **Erfassen im Web:** Beim manuellen Starten und bei jedem Nachtragen (eigene Zeit, „Zeit hinzufügen“ der
   Verwaltung, „Zeit nachtragen“ in der Prüfung) wählt man „Vor Ort“ oder „Online“, ohne Vorauswahl; ohne Wahl kein
   Absenden. Nur bei eingeschaltetem Schalter sichtbar. Pause, Weiter und Stopp fragen nicht.
3. **Anzeigen im Web:** Zeitenlisten, Personen- und Kundenansicht und die Prüfung zeigen die wirksame Angabe als
   Text. Farbe trägt die Bedeutung nie allein.
4. **Export:** die nächste Version der Einzelzeiten-CSV mit einer Spalte für die wirksame Angabe („vor Ort“,
   „online“, leer) und die nächste Version der Monatsübersicht mit den Stunden vor Ort, online und nicht angegeben je
   Person. Das Web fordert die neuen Versionen nur bei eingeschaltetem Schalter an; sonst bleibt der Export bytegleich.
5. **Betreiber-Bereich:** Schalter je Betrieb mit Grund; die Übersicht zeigt den Zustand.
6. **`infrastructure/DEPLOY.md`:** der PO-Schritt, den Schalter für einen Betrieb zu setzen (AGENTS 7).

### Tests und Nachweis

- **Schalter aus:** alle bisherigen Antworten und Exporte bytegleich.
- **Wirksame Angabe:** Karte, manuell mit Wahl, manuell ohne Wahl, Nachtragen, Korrektur mit Revision, alte Einträge.
- **Rechte:** Nur der Betreiber schaltet. Die Standortleitung ändert nur im eigenen Bereich; ein fremder Betrieb wird
  abgewiesen.
- **Export:** Spalte und Summen stimmen mit den Einzelzeiten überein, auch über Mitternacht und Monatsgrenze; der
  Formelschutz bleibt.
- **Offline-Vertrag:** neue Belegversion mit Vektoren; alte Versionen werden unverändert angenommen.
- **Web:** Layout- und Barrierefreiheitsprüfung (alle Chrome-Shards), Tastatur, schmale Breite.
- **Rot zuerst** gegen `3ce835a`. Die CI ganz lokal nachbauen. Ein unabhängiges Review (AGENTS 4).
- **Bericht:** `.t148a-review/bericht.md` mit den PO-Schritten.

### Grenzen

- Keine App-Änderung (T-148b). Keine Preise, Löhne oder Lohnarten (T-123b). Keine Gruppen (T-151).
- Widerspricht der Code einer Festlegung oben, melden statt umdeuten.
- Kein Deploy, kein Server, kein Supabase, kein EAS-Build, keine GHCR-Paketaktion, keine Image-Pulls, nichts
  installieren.
- Kein Commit vor `APPROVED`. `acceptance.yml`, `.dossier/`, `junit-*.xml` und `Claude outputs/` gehören dem PO: nicht
  ändern, nicht committen, nicht löschen.

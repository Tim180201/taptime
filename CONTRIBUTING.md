# An Taptura mitarbeiten

Die verbindliche Arbeitsanweisung steht in [AGENTS.md](AGENTS.md). Der Technical Lead beschreibt den
Auftrag und seine Grenzen im [aktuellen Brief](ADO/TASK.md).

## Vom Brief zum Merge

1. Development legt für die Umsetzung `task/<aufgabe>` vom aktuellen `main` an. Änderungen am Auftrag
   und an den Arbeitsregeln gehören in einen eigenen, ausdrücklich beauftragten Dokumentations-Commit
   des Technical Lead. Development pusht diesen vor der Umsetzung direkt auf `main`.
2. Development committet die Umsetzung auf dem Aufgabenzweig, führt die Prüfungen nach AGENTS 4 durch
   und holt das unabhängige Review ein, wenn Aufgabe oder Risiko es verlangen.
3. Nach bestandenen eigenen Prüfungen und dem erforderlichen Review öffnet Development den Pull Request
   gegen `main`. Der Text ist der Abschlussbericht nach AGENTS 8. Die CI läuft automatisch.
4. Development meldet dem Technical Lead Zweig, Kopf-Commit, Pull Request sowie CI-Lauf und Ergebnis zu
   diesem Commit. Die Ausgabe der PR-Prüfungen liegt im lokalen Prüfordner.
5. Der Technical Lead prüft den Diff und nimmt die Umsetzung technisch ab. Nachbesserungen sind weitere
   Commits auf demselben Zweig. Änderungen von `main` kommen per Merge in den Zweig.
6. Erst mit `APPROVED` des Technical Lead für den aktuellen Kopf-Commit und grüner CI führt Development
   den beauftragten Squash-Merge aus, gebunden an diesen Commit und mit der Nachricht des Technical Lead.
   Danach löscht Development den Zweig und meldet den Commit auf `main` sowie Lauf-IDs und Ergebnisse
   von CI und Image-Workflow.

## Sprache, Namen und Kommentare

Die [Entscheidung D-180](ADO/DECISIONS.md) legt folgende Regeln fest.

1. Dokumente auf Deutsch schreiben. Code, Bezeichner, Kommentare und Commit-Nachrichten auf Englisch schreiben.
2. In Dokumenten den Produktnamen aus [shared/product.json](shared/product.json) verwenden. Der technische Name ist `taptime`.
3. Kommentare erklären den Grund einer Regel. Aufgaben-Kennungen gehören nicht in den Code. Eine D-Nummer
   oder ein ADR nur dann anführen, wenn die Regel aus dem Code allein nicht hervorgeht.
4. Dateien nach ihrem Inhalt benennen.
5. Angewendete Migrationen einschließlich ihrer Kommentare unverändert lassen.
6. Jeder Pull Request ergänzt eine Zeile in der [Änderungsliste](CHANGELOG.md).

# Framewell

Mac-App für App-Store-Screenshots in den von Apple verlangten Größen: Screenshots in Geräterahmen einsetzen, Hintergründe und Texte gestalten, mehrere Sprachen, Export als PNG direkt in einen Ordner. Ohne Konto, ohne Server, ohne externe Dienste. Ab macOS 14.

## Bauen

    cd mac && xcodegen generate && open Framewell.xcodeproj

Benötigt Xcode und [XcodeGen](https://github.com/yonaskolb/XcodeGen). Zum Signieren das eigene Team in `mac/project.yml` eintragen.

## Daten und Sicherung

Projekte und Bilder liegen in `~/Library/Containers/de.fastmovingbytes.framewell/Data/Library/Application Support/Framewell`. Für ein Backup diesen Ordner kopieren.

## Frühere Web-Version

Bis Version 1.1.0 gab es Framewell als selbst gehostete Web-App. Sie wird nicht weiterentwickelt, der Quellcode steht unter dem Tag `v1.1.0`. Ihre Projekte übernimmt **Ablage → Aus der Web-Version importieren** (Ordner `data` wählen).

## Lizenz

Framewell ist freie Software unter der **GNU Affero General Public License 3.0** ([`LICENSE`](LICENSE)), Copyright © 2026 Harry Nope und Mitwirkende.

- Du darfst Framewell kostenlos nutzen, weitergeben und verändern.
- Wer eine **veränderte** Fassung anderen zur Nutzung anbietet (auch nur im Browser), muss deren Quellcode ebenfalls unter der AGPL zugänglich machen.
- Es gibt keine Gewährleistung (siehe Abschnitte 15 und 16 der Lizenz).

## Entwicklung

- `public/` ist der Editor (JavaScript, ohne Abhängigkeiten), `mac/` die App darum herum (Swift, WKWebView).
- `public/render.js` zeichnet Vorschau und Export mit demselben Code. Ausgabegrößen und Vorlagen stehen in `public/model.js`.
- Tests: `npm test` (Node 22+) für das Modell, in Xcode ⌘U für App und Oberfläche. `swiftlint lint --quiet` muss ohne Meldung durchlaufen.

# Framewell

Web-App für App-Store-Screenshots in den von Apple verlangten Größen. Selbst gehostet, ohne externe Dienste und ohne Abhängigkeiten.

## Start

    docker compose up -d --build     # http://localhost:8095

Beim ersten Aufruf legst du das Admin-Konto an. **Erledige das sofort nach dem Start**, denn bis dahin könnte es jede Person tun, die die Adresse erreicht.

## Konten

- Neue Nutzer registrieren sich selbst. Ein Admin schaltet sie unter **Administration** frei oder lehnt sie ab.
- Mit eingerichtetem Mailversand müssen sie vorher ihre Adresse bestätigen und können ihr Passwort selbst zurücksetzen. Ohne Mailversand erstellt der Admin einen Passwort-Link.
- Jedes Konto sieht nur eigene Projekte und Bilder.
- Admin-Passwort vergessen: `docker compose exec framewell node bin/admin.mjs mail@example.org`

## Für andere erreichbar machen

`.env.example` nach `.env` kopieren, `BASE_URL` auf die öffentliche HTTPS-Adresse setzen und einen Reverse-Proxy (Caddy, nginx, Traefik) auf `127.0.0.1:8095` zeigen lassen. Ohne HTTPS nicht ins Netz stellen. Der Proxy muss den Host-Header durchreichen und Uploads bis 40 MB erlauben.

## Updates

- **Administration → Updates** installiert das neueste GitHub-Release oder ein ZIP von Hand. Updates liegen in `data/app/`. Startet eine Version nicht, läuft automatisch die vorige weiter.
- Git-Installation: `bin/update.sh` (macht `git pull` und baut den Container neu). Nötig, wenn sich `Dockerfile` oder `start.mjs` ändern.

Neues Release: `VERSION` und `package.json` erhöhen, committen, `node bin/build-release.mjs`, dann `gh release create v<version> build/framewell-<version>.zip`.

## Daten und Sicherung

Alles liegt in `data/`: `accounts.json` (Konten, Mailzugang), `projects/`, `assets/`, `app/` (Updates). Für ein Backup diesen Ordner kopieren und vertraulich behandeln.

## Mac-App

`mac/` enthält eine eigenständige Mac-App (ab macOS 14) ohne Server, Konten und Docker. Sie benutzt den Editor aus `public/` mit, speichert Projekte in der eigenen Ablage und exportiert direkt in einen Ordner. Projekte der Web-Version übernimmt **Ablage → Aus der Web-Version importieren** (Ordner `data` wählen).

    cd mac && xcodegen generate && open Framewell.xcodeproj

## Lizenz

Framewell ist freie Software unter der **GNU Affero General Public License 3.0** ([`LICENSE`](LICENSE)), Copyright © 2026 Harry Nope und Mitwirkende.

- Du darfst Framewell kostenlos installieren, nutzen, weitergeben und verändern.
- Wer eine **veränderte** Fassung anderen zur Nutzung anbietet (auch nur im Browser), muss deren Quellcode ebenfalls unter der AGPL zugänglich machen.
- Es gibt keine Gewährleistung (siehe Abschnitte 15 und 16 der Lizenz).

## Entwicklung

`npm test` (Node 22+). `public/render.js` zeichnet Vorschau und Export mit demselben Code, Ausgabegrößen und Vorlagen stehen in `public/model.js`.

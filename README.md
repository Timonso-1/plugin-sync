# PluginSync

Verteilt Minecraft-Plugins über die Pelican Client-API auf mehrere Server. Alte Versionen werden anhand des
Plugin-Namens aus `plugin.yml`, `paper-plugin.yml` oder `velocity-plugin.json` erkannt und ersetzt, nicht anhand des
Dateinamens.

## Funktionen

- **Deploy**: JARs hochladen, Server auswählen, alte Version sichern und ersetzen, optional Neustart
- **Auto-Update**: GitHub Releases (auch private Repos mit Token) und Modrinth, Intervall per `UPDATE_INTERVAL_MINUTES`,
  auf Wunsch sofort per GitHub-Webhook. Der Versionsstand wird pro Server geführt.
- **Rollback**: die letzten Versionen jedes Plugins liegen auf dem Server und lassen sich im Verlauf zurückspielen
- **Bestand**: Gegenüberstellung, welches Plugin in welcher Version auf welchem Server liegt
- **Verlauf**: jede Aktion pro Server und Plugin, mit Filter
- **Benachrichtigung**: Updates und neue Fehler optional per Discord-Webhook
- **Login**: GitHub oder Discord, nur Accounts aus `ALLOWED_USERS`

## Voraussetzungen

- Node.js 22 oder neuer
- MySQL 8 oder MariaDB 10.6+ (Tabellen werden beim ersten Zugriff automatisch angelegt)
- Pelican **Client**-API-Key (Konto -> API-Schlüssel), kein Application-Key. Das Konto braucht auf den Servern
  Rechte zum Lesen, Erstellen, Ändern und Löschen von Dateien sowie zum Neustarten.

## Lokal starten

```bash
docker compose up -d         # optional: lokale MySQL-Datenbank
npm install
cp .env.example .env.local   # Werte eintragen
npx auth secret              # schreibt AUTH_SECRET
npm run dev
```

OAuth-Callback-URLs:

- GitHub: `http://localhost:3000/api/auth/callback/github`
- Discord: `http://localhost:3000/api/auth/callback/discord`

## Plugin-Quellen

| Quelle | Feld | Beispiel |
| --- | --- | --- |
| Modrinth | Projekt-Slug aus der URL | `modrinth.com/plugin/worldedit` -> `worldedit`, Loader `paper` |
| GitHub | `owner/repo` | `Timonso-1/mein-plugin`, optional Asset-Regex wie `-all\.jar$` |

"Nur stabile Releases" überspringt Beta- und Alpha-Versionen (Modrinth) bzw. Pre-Releases (GitHub).

Prüfsummen von Modrinth und GitHub werden vor dem Verteilen verglichen.

## So läuft ein Austausch ab

1. Die alte JAR wird nach `/.pluginsync-backups` auf dem Server verschoben.
2. Die neue JAR wird hochgeladen, danach werden Name und Größe auf dem Server geprüft.
3. Scheitert ein Schritt, kommt die alte JAR zurück an ihren Platz.
4. Läuft der Server, wird er einmal neu gestartet. Ausgeschaltete Server bleiben aus.

Pro Plugin und Server bleiben `BACKUPS_PER_PLUGIN` alte Versionen erhalten. Nach einem Rollback rollt das Auto-Update die
verworfene Version auf diesem Server nicht erneut aus, erst die nächste. "Aktualisieren" beim Plugin hebt das auf.

## GitHub-Webhook (optional)

Damit ein neues Release sofort verteilt wird, im Plugin-Repo unter Settings -> Webhooks anlegen:

- Payload URL: `https://<deine-domain>/api/webhooks/github`
- Content type: `application/json`
- Secret: derselbe Wert wie `GITHUB_WEBHOOK_SECRET`
- Events: nur "Releases"

Hängt eine CI die JAR erst nach dem Veröffentlichen an, findet der Webhook noch keine Datei. Dann übernimmt der nächste
reguläre Check.

## Tests

```bash
npm test                                                        # ohne Datenbank
TEST_DATABASE_URL=mysql://user:pw@127.0.0.1:3306/test npm test  # mit Deploy, Rollback und Updates
```

Die Tests löschen alle Tabellen in der angegebenen Datenbank. Pelican und Wings werden nachgebildet.

## Deploy mit Coolify

- Build Pack: Dockerfile
- MySQL als eigene Ressource in Coolify anlegen und deren interne URL als `DATABASE_URL` setzen
- Umgebungsvariablen aus `.env.example` setzen, zusätzlich `AUTH_URL=https://<deine-domain>`
- Callback-URLs in GitHub und Discord auf die Domain umstellen
- Healthcheck: `/api/health` (im Dockerfile bereits eingetragen)
- Nur eine Instanz betreiben, die Sperre gegen parallele Deploys gilt pro Prozess

## Hinweise

- Upload und Download laufen über signierte URLs direkt zu Wings. Der Wings-Node muss daher von der App aus erreichbar
  sein.
- Ist dieselbe Version bereits installiert (gleicher Name, gleiche Version, gleiche Dateigröße), wird übersprungen und
  nicht neu gestartet.

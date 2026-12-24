# PluginSync

Verteilt Minecraft-Plugins über die Pelican Client-API auf mehrere Server. Alte Versionen werden anhand des
Plugin-Namens aus `plugin.yml`, `paper-plugin.yml` oder `velocity-plugin.json` erkannt und ersetzt, nicht anhand des
Dateinamens.

## Funktionen

- **Deploy**: JARs hochladen, Server auswählen, alte Version sichern und ersetzen, optional Neustart
- **Vorschau**: zeigt vor dem Installieren pro Server, was ersetzt wird, und warnt bei fehlenden Abhängigkeiten, falscher
  Plattform oder zu alter Minecraft-Version
- **Startprüfung**: lädt ein Plugin nach dem Neustart nicht oder stürzt der Server ab, kommt die alte Version zurück
- **Auto-Update**: GitHub Releases (auch private Repos mit Token), Modrinth und Hangar, Intervall per `UPDATE_INTERVAL_MINUTES`,
  auf Wunsch sofort per GitHub-Webhook. Der Versionsstand wird pro Server geführt.
- **Rollback**: die letzten Versionen jedes Plugins liegen auf dem Server und lassen sich unter Verlauf, Alte Versionen zurückholen
- **Stufenweise**: automatische Updates erst auf dem Testserver, nach sauberem Start auf den übrigen
- **Wartungsfenster**: automatische Updates nur zu bestimmten Zeiten und auf Wunsch nur, wenn niemand online ist
- **Plugins, Auf den Servern**: Gegenüberstellung, welches Plugin in welcher Version auf welchem Server liegt, mit Entfernen und
  Erkennung von Modrinth-Plugins
- **Serverseite**: Auslastung und offene Punkte auf einen Blick, dazu Tabs für Plugins, Verlauf, alte Versionen und Details
- **Verlauf**: jede Installation pro Server und Plugin mit Filter, alles, was im Hintergrund läuft, mit Log, und wer sich
  angemeldet und was geändert hat, auch abgelehnte Anmeldungen, 180 Tage lang
- **Benachrichtigung**: Updates und neue Fehler optional per Discord-Webhook
- **Module**, einzeln abschaltbar: [Server-Updater](#modul-server-updater) und [PR-Testserver](#modul-pr-testserver)
- **Konsole**: Ausgabe eines Servers live ansehen und Befehle senden. Die Verbindung läuft über das Panel, jeder Befehl wird
  protokolliert.
- **Configs**: Dateien im Plugin-Ordner ansehen, ändern und zwischen Servern vergleichen. Vor jeder Änderung wird die alte
  Fassung auf dem Server gesichert, zehn pro Datei.
- **Login**: GitHub oder Discord, nur freigegebene Accounts
- **Zugriff**: Rollen und Einzelrechte, je Aktion und Server, siehe [Zugriff und Rechte](#zugriff-und-rechte)

## Voraussetzungen

- Node.js 22 oder neuer
- MySQL 8 oder MariaDB 10.6+ (Tabellen werden beim ersten Zugriff automatisch angelegt). Meldet MySQL 8 lokal einen
  Fehler zu `caching_sha2_password`, häng `?allowPublicKeyRetrieval=true` an `DATABASE_URL`.
- Pelican **Client**-API-Key (Konto -> API-Schlüssel), kein Application-Key. Das Konto braucht auf den Servern
  Rechte zum Lesen, Erstellen, Ändern und Löschen von Dateien sowie zum Neustarten.

## Lokal starten

```bash
docker compose up -d         # optional: lokale MySQL-Datenbank
npm install
cp .env.example .env.local   # Werte eintragen
npx auth secret              # schreibt AUTH_SECRET
npm run dev                  # Panel
npm run dev:worker           # Worker, in einem zweiten Terminal
```

OAuth-Callback-URLs:

- GitHub: `http://localhost:3000/api/auth/callback/github`
- Discord: `http://localhost:3000/api/auth/callback/discord`

## Plugin-Quellen

| Quelle | Feld | Beispiel |
| --- | --- | --- |
| Modrinth | Projekt-Slug aus der URL | `modrinth.com/plugin/worldedit` -> `worldedit`, Loader `paper` |
| Hangar | Projekt-Slug oder URL | `ViaVersion`, Plattform `paper` |
| GitHub | `owner/repo` | `Timonso-1/mein-plugin`, optional Asset-Regex wie `-all\.jar$` |

"Nur stabile Releases" überspringt Beta- und Alpha-Versionen (Modrinth) bzw. Pre-Releases (GitHub).

Prüfsummen von Modrinth und GitHub werden vor dem Verteilen verglichen.

## So läuft ein Austausch ab

1. Die alte JAR wird nach `/.pluginsync-backups` auf dem Server verschoben.
2. Die neue JAR wird hochgeladen, danach werden Name und Größe auf dem Server geprüft.
3. Scheitert ein Schritt, kommt die alte JAR zurück an ihren Platz.
4. Läuft der Server, wird er einmal neu gestartet. Ausgeschaltete Server bleiben aus.
5. Der Worker wartet, bis der Server läuft, und sucht in `logs/latest.log` nach Ladefehlern der getauschten Plugins.
   Bei einem Fehler oder Absturz kommt die alte Version zurück und der Server startet erneut. Ein neues Plugin wird
   dann wieder entfernt. War der Server aus, folgt die Prüfung nach dem nächsten Start.

Die Startprüfung verlässt sich darauf, dass Pelican den Server als "running" erkennt. Das hängt an der Done-Meldung im
Egg. Galt der Server schon vorher nicht als laufend, setzt PluginSync nach einem Zeitlimit nichts zurück.

Pro Plugin und Server bleiben `BACKUPS_PER_PLUGIN` alte Versionen erhalten. Nach einem Rollback rollt das Auto-Update die
verworfene Version auf diesem Server nicht erneut aus, erst die nächste. "Aktualisieren" beim Plugin hebt das auf.

## Reihenfolge und Zeitpunkt automatischer Updates

Pro Server einstellbar unter Server -> Bearbeiten:

- **Testserver**: bekommt neue Versionen zuerst. Die anderen folgen erst, wenn er damit sauber gestartet ist. Wird er
  zurückgesetzt, bleibt diese Version auch auf den anderen aus.
- **Wartungsfenster**: darf über Mitternacht gehen. Es sollte länger sein als `UPDATE_INTERVAL_MINUTES`.
- **Nur ohne Spieler**: fragt die Spielerzahl beim Server ab. Klappt das nicht, wird vorsichtshalber nicht aktualisiert.
  Erreicht der Container die Adresse aus Pelican nicht, trag eine andere ein.

Der Button "Aktualisieren" ignoriert all das und rollt sofort überall aus.

## Worker

`npm start` und das Docker-Image starten Panel und Worker als zwei Prozesse. Der Worker arbeitet Aufgaben aus der
Tabelle `jobs` ab, mit Zeitlimit und Wiederholung. Es ist immer nur einer aktiv, ein zweiter wartet. Nach einem Absturz
oder Deploy übernimmt er unterbrochene Aufgaben.

## GitHub-Webhook (optional)

Damit ein neues Release sofort verteilt wird, im Plugin-Repo unter Settings -> Webhooks anlegen:

- Payload URL: `https://<deine-domain>/api/webhooks/github`
- Content type: `application/json`
- Secret: derselbe Wert wie `GITHUB_WEBHOOK_SECRET`
- Events: nur "Releases"

Hängt eine CI die JAR erst nach dem Veröffentlichen an, findet der Webhook noch keine Datei. Dann übernimmt der nächste
reguläre Check.

## Modul Server-Updater

Hält Paper und Velocity aktuell. Einschalten unter Einstellungen, danach pro Server unter Server-Software einrichten.
PluginSync erkennt Version und Build über die Prüfsumme der JAR.

Ablauf: Backup in Pelican, JAR tauschen, Neustart, Startprüfung. Scheitert der Start oder lädt ein Plugin nicht, das
vorher lud, kommt die alte JAR zurück und dieser Build wird auf dem Server übersprungen.

- Automatisch kommen nur neue Builds **derselben** Minecraft-Version.
- Der erste Server, der als Testserver markiert ist, bekommt den Build zuerst. Ohne Testserver mit derselben Version
  passiert automatisch nichts.
- Versionswechsel gehen nur von Hand. Scheitert einer, spielt PluginSync das ganze Backup zurück. Dabei löscht Pelican
  vorher alle Dateien des Servers.
- Das Backup-Limit des Servers in Pelican muss mindestens 2 sein. Nach einem Erfolg löscht PluginSync sein voriges Backup.

## Modul PR-Testserver

Jeder Pull Request eines freigegebenen Accounts bekommt einen eigenen Server mit der JAR aus GitHub Actions. Status und
Adresse stehen als Kommentar am PR. Ein neuer Commit aktualisiert den Server, Schließen oder Ablauf löscht ihn.

Einrichten:

1. `PELICAN_APPLICATION_KEY` und `GITHUB_PR_TOKEN` setzen, siehe `.env.example`.
2. In Pelican freie Allocations auf dem Node anlegen.
3. Im Repo den Workflow auf `pull_request` laufen lassen und die JAR mit `actions/upload-artifact` hochladen.
4. Im Webhook des Repos zusätzlich "Pull requests" und "Workflow runs" auswählen.
5. Unter Einstellungen ausfüllen und einschalten.

Grenzen und Schutz:

- Keine Forks, nur eingetragene Repos und Accounts. Geprüft wird über die GitHub-API, nicht anhand des Webhooks.
- Höchstens 2 Server gleichzeitig, mit RAM-, CPU- und Speicherlimit. Weitere PRs warten.
- Gelöscht wird nur, was das Modul selbst angelegt hat. Dafür bekommt jeder Server vorab eine zufällige `external_id`,
  die beim Löschen in Pelican übereinstimmen muss.
- Whitelist und `online-mode` sind an. Die Testdatenbank gehört nur diesem Server und wird mit ihm gelöscht.
- Der Code aus dem PR läuft auf deinem Node und erreicht dessen Netzwerk. Gib deshalb nur Accounts frei, denen du
  vertraust.
- Ist das Modul aus, entstehen keine neuen Server. Bestehende werden weiter aufgeräumt.

## Konsole

Wings nimmt die Verbindung nur an, wenn `PELICAN_URL` genau der Adresse entspricht, die in der `config.yml` von Wings unter
`remote` steht. Nutzt PluginSync eine andere, etwa eine interne, trag sie dort unter `allowed_origins` ein.

## Zugriff und Rechte

Accounts aus `ALLOWED_USERS` sind immer Administrator. Trag dort nur dich selbst ein, dann kann dich niemand im Panel
aussperren. Alle anderen gibst du unter Zugriff frei, per GitHub-Name oder Discord-ID.

Rechte kommen aus Rollen und aus Einzelrechten einer Person, beides zählt zusammen:

- **Auf Servern**: ansehen, Plugins installieren, zurücksetzen, entfernen, neu starten, Einstellungen ändern,
  Paper und Velocity verwalten, Configs ansehen und ändern, Konsole nutzen. Jeweils für einen Server oder für alle, auch künftige.
- **Im ganzen Panel**: Plugin-Quellen, Server, PR-Testserver, Einstellungen und Zugriff verwalten, im
  Verlauf Hintergrund und Änderungen ansehen.

Beim ersten Start entstehen die Rollen Administrator, Deployer und Zuschauer.

- Wer die Konsole nutzen darf, kann damit alles auf dem Server, auch OP vergeben oder ihn stoppen. Configs enthalten oft
  Passwörter. Beide Rechte hat am Anfang nur der Administrator.
- Installieren schließt den Neustart nach dem Deploy ein.
- Eine Plugin-Quelle ändern oder zuweisen braucht zusätzlich das Recht zum Installieren auf den betroffenen Servern.
- Die Reiter Hintergrund und Wer hat was getan zeigen auch Namen von Servern, die jemand sonst nicht sieht.
- Wer Zugriffe verwaltet, kann nur vergeben und entziehen, was er selbst darf.

## Sicherheit

- Ein Upload wird erst gelesen, wenn die Anmeldung geprüft ist. Höchstens 200 MB pro Deploy.
- Eine Sitzung endet nach 7 Tagen ohne Nutzung. Wem der Zugang entzogen wird, der ist sofort draußen, bei
  `ALLOWED_USERS` nach dem Neustart.
- Eine Content Security Policy sperrt fremde Skripte, das Panel lässt sich nicht in andere Seiten einbetten.
- Fehlende oder unsichere Umgebungsvariablen stehen beim Start im Log und unter Einstellungen, ohne ihre Werte.
- Jede Aktion prüft die Rechte auf dem Server. Ausgeblendete Buttons sind nur Komfort.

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

## Hinweise

- Upload und Download laufen über signierte URLs direkt zu Wings. Der Wings-Node muss daher von der App aus erreichbar
  sein.
- Ist dieselbe Version bereits installiert (gleicher Name, gleiche Version, gleiche Dateigröße), wird übersprungen und
  nicht neu gestartet.
